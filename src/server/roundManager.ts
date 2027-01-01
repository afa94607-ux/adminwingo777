import crypto from 'crypto';
import { and, desc, eq, gt, inArray, lte, ne, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  bets,
  gamePeriodSequences,
  gameRounds,
  gameRulesets,
  platformSettings,
  resultAuditLogs,
} from '../db/schema.ts';
import {
  DEFAULT_DEMO_RULESET,
  WINGO_MODES,
  classifyNumber,
  deriveWinningNumber,
  evaluateBetOutcome,
  formatMoney,
  generateSeedCommitment,
  getRoundSchedule,
  incrementPeriodId,
  isValidPeriodId,
  roundMoney,
  verifySeedCommitment,
  type BetCategory,
  type RulesetConfig,
  type WinGoMode,
} from './rules.ts';
import { applyWalletMutationTx, distributeReferralCommissionsTx } from './ledger.ts';

// Keep pre-committed seeds in process memory keyed by periodId until settlement reveals them.
// If process restarts before settlement, a deterministic HMAC fallback keyed by server runtime secret is used.
const pendingSeedStore = new Map<string, string>();
let activeRulesetCache: {
  id: number;
  version: string;
  config: RulesetConfig;
  ownerApprovedForProd: boolean;
  fetchedAt: number;
} | null = null;
let pausedModesCache: { value: Record<WinGoMode, boolean>; fetchedAt: number } | null = null;
const METADATA_CACHE_TTL_MS = 5000;

export async function getActiveRuleset(): Promise<{
  id: number;
  version: string;
  config: RulesetConfig;
  ownerApprovedForProd: boolean;
}> {
  if (activeRulesetCache && Date.now() - activeRulesetCache.fetchedAt < METADATA_CACHE_TTL_MS) {
    return activeRulesetCache;
  }
  try {
    const [row] = await db
      .select()
      .from(gameRulesets)
      .where(eq(gameRulesets.isActive, true))
      .orderBy(desc(gameRulesets.id))
      .limit(1);

    if (row) {
      const cfg = row.configJson as RulesetConfig;
      activeRulesetCache = {
        id: row.id,
        version: row.version,
        config: cfg,
        ownerApprovedForProd: row.ownerApprovedForProd,
        fetchedAt: Date.now(),
      };
      return activeRulesetCache;
    }

    const [created] = await db
      .insert(gameRulesets)
      .values({
        version: 'v1.0-standard',
        isActive: true,
        ownerApprovedForProd: false,
        configJson: DEFAULT_DEMO_RULESET,
        notes: 'Initial configurable WinGo ruleset. Super Administrator approval required before production activation.',
      })
      .onConflictDoNothing({ target: gameRulesets.version })
      .returning();

    if (created) {
      return {
        id: created.id,
        version: created.version,
        config: created.configJson as RulesetConfig,
        ownerApprovedForProd: created.ownerApprovedForProd,
      };
    }

    const [fallback] = await db
      .select()
      .from(gameRulesets)
      .orderBy(desc(gameRulesets.id))
      .limit(1);

    return {
      id: fallback.id,
      version: fallback.version,
      config: fallback.configJson as RulesetConfig,
      ownerApprovedForProd: fallback.ownerApprovedForProd,
    };
  } catch (error) {
    console.error('Failed to fetch active ruleset:', error);
    throw new Error('Unable to load active game ruleset.', { cause: error });
  }
}

export function invalidateRulesetCache() {
  activeRulesetCache = null;
}

export async function ensureModeRoundAndSequence(mode: WinGoMode, nowMs: number = Date.now()) {
  if (mode !== '3m') {
    throw Object.assign(new Error('Only WinGo 3 Minutes (3m) is active for new round creation.'), {
      statusCode: 400,
    });
  }
  const ruleset = await getActiveRuleset();
  const cfg = WINGO_MODES[mode];
  const durationMs = cfg.durationSeconds * 1000;
  const cutoffSec = ruleset.config.cutoffs?.[mode] ?? cfg.cutoffSeconds;
  const cutoffMs = cutoffSec * 1000;

  return db.transaction(async (tx) => {
    let [seq] = await tx
      .select()
      .from(gamePeriodSequences)
      .where(eq(gamePeriodSequences.mode, mode))
      .for('update')
      .limit(1);

    if (!seq) {
      const [latestRound] = await tx
        .select()
        .from(gameRounds)
        .where(eq(gameRounds.mode, mode))
        .orderBy(desc(gameRounds.endsAt), desc(gameRounds.id))
        .limit(1);

      if (latestRound) {
        const initPeriod = latestRound.periodId;
        await tx
          .insert(gamePeriodSequences)
          .values({
            mode,
            startingPeriodId: initPeriod,
            currentPeriodId: initPeriod,
            nextPeriodId: incrementPeriodId(initPeriod),
            durationSeconds: cfg.durationSeconds,
            cutoffSeconds: cutoffSec,
            currentRoundId: latestRound.id,
          })
          .onConflictDoNothing({ target: gamePeriodSequences.mode });
      } else {
        const initialSched = getRoundSchedule(mode, nowMs, ruleset.config);
        const { seed, hash } = generateSeedCommitment();
        pendingSeedStore.set(initialSched.periodId, seed);
        const initialStatus = nowMs >= initialSched.closesAt.getTime() ? 'closed' : 'open';

        const [createdInit] = await tx
          .insert(gameRounds)
          .values({
            periodId: initialSched.periodId,
            mode,
            rulesetVersion: ruleset.version,
            status: initialStatus,
            startsAt: initialSched.startsAt,
            closesAt: initialSched.closesAt,
            endsAt: initialSched.endsAt,
            serverSeedHash: hash,
            publicationStatus: 'scheduled',
          })
          .onConflictDoNothing({ target: gameRounds.periodId })
          .returning();

        const initRound =
          createdInit ||
          (
            await tx
              .select()
              .from(gameRounds)
              .where(eq(gameRounds.periodId, initialSched.periodId))
              .limit(1)
          )[0];

        await tx
          .insert(gamePeriodSequences)
          .values({
            mode,
            startingPeriodId: initRound.periodId,
            currentPeriodId: initRound.periodId,
            nextPeriodId: incrementPeriodId(initRound.periodId),
            durationSeconds: cfg.durationSeconds,
            cutoffSeconds: cutoffSec,
            currentRoundId: initRound.id,
          })
          .onConflictDoNothing({ target: gamePeriodSequences.mode });
      }

      [seq] = await tx
        .select()
        .from(gamePeriodSequences)
        .where(eq(gamePeriodSequences.mode, mode))
        .for('update')
        .limit(1);
    }

    // Load current round tracked by this mode's independent sequence
    let [currentRound] = seq.currentRoundId
      ? await tx.select().from(gameRounds).where(eq(gameRounds.id, seq.currentRoundId)).limit(1)
      : await tx.select().from(gameRounds).where(eq(gameRounds.periodId, seq.currentPeriodId)).limit(1);

    if (currentRound && currentRound.mode === mode && nowMs < currentRound.endsAt.getTime()) {
      if (
        currentRound.status === 'scheduled' &&
        nowMs >= currentRound.startsAt.getTime() &&
        nowMs < currentRound.closesAt.getTime()
      ) {
        const [opened] = await tx
          .update(gameRounds)
          .set({ status: 'open' })
          .where(and(eq(gameRounds.id, currentRound.id), eq(gameRounds.status, 'scheduled')))
          .returning();
        if (opened) currentRound = opened;
      } else if (
        (currentRound.status === 'open' || currentRound.status === 'scheduled') &&
        nowMs >= currentRound.closesAt.getTime() &&
        nowMs < currentRound.endsAt.getTime()
      ) {
        const [closed] = await tx
          .update(gameRounds)
          .set({ status: 'closed' })
          .where(eq(gameRounds.id, currentRound.id))
          .returning();
        if (closed) currentRound = closed;
      }

      const expectedNext = incrementPeriodId(currentRound.periodId);
      if (seq.currentPeriodId !== currentRound.periodId || seq.currentRoundId !== currentRound.id) {
        const [synced] = await tx
          .update(gamePeriodSequences)
          .set({
            currentPeriodId: currentRound.periodId,
            nextPeriodId: expectedNext,
            currentRoundId: currentRound.id,
            updatedAt: new Date(nowMs),
          })
          .where(eq(gamePeriodSequences.mode, mode))
          .returning();
        if (synced) seq = synced;
      }

      return { round: currentRound, sequence: seq };
    }

    // Advance sequentially by exact +1 for this mode ONLY
    const DISJOINT_MODE_START: Record<WinGoMode, string> = {
      '30s': '20261230010000001',
      '1m': '20261230020000001',
      '3m': '20261230030000001',
      '5m': '20261230040000001',
    };

    let candidatePeriodId = seq.nextPeriodId || incrementPeriodId(seq.currentPeriodId);
    const [maxModeRow] = await tx
      .select({ maxPid: gameRounds.periodId })
      .from(gameRounds)
      .where(eq(gameRounds.mode, mode))
      .orderBy(sql`length(${gameRounds.periodId}) DESC`, desc(gameRounds.periodId))
      .limit(1);
    if (
      maxModeRow?.maxPid &&
      isValidPeriodId(maxModeRow.maxPid) &&
      isValidPeriodId(candidatePeriodId) &&
      BigInt(maxModeRow.maxPid) >= BigInt(candidatePeriodId)
    ) {
      // Only jump past settled/expired rows so an active future 'scheduled' round can still be reused
      const [futureScheduled] = await tx
        .select({ minPid: sql<string>`MIN(${gameRounds.periodId})` })
        .from(gameRounds)
        .where(
          and(
            eq(gameRounds.mode, mode),
            eq(gameRounds.status, 'scheduled'),
            gt(gameRounds.endsAt, new Date(nowMs))
          )
        );
      if (futureScheduled?.minPid && isValidPeriodId(futureScheduled.minPid)) {
        candidatePeriodId = futureScheduled.minPid;
      } else {
        candidatePeriodId = incrementPeriodId(maxModeRow.maxPid);
      }
    }
    const aligned = getRoundSchedule(mode, nowMs, ruleset.config);
    const seamless =
      currentRound &&
      nowMs >= currentRound.endsAt.getTime() &&
      nowMs - currentRound.endsAt.getTime() < durationMs;
    const startsAtMs = seamless ? currentRound.endsAt.getTime() : aligned.startsAt.getTime();
    const endsAtMs = startsAtMs + durationMs;
    const closesAtMs = endsAtMs - cutoffMs;

    let nextRound: typeof gameRounds.$inferSelect | undefined;
    for (let attempt = 0; attempt < 25; attempt++) {
      const [existingCandidate] = await tx
        .select()
        .from(gameRounds)
        .where(eq(gameRounds.periodId, candidatePeriodId))
        .limit(1);

      if (existingCandidate) {
        // Reuse if this exact candidate was pre-committed as 'scheduled' for THIS mode and hasn't expired
        if (
          existingCandidate.mode === mode &&
          existingCandidate.status === 'scheduled' &&
          existingCandidate.endsAt.getTime() > nowMs
        ) {
          const updatedStatus = nowMs >= existingCandidate.closesAt.getTime() ? 'closed' : 'open';
          const [activated] = await tx
            .update(gameRounds)
            .set({ status: updatedStatus })
            .where(eq(gameRounds.id, existingCandidate.id))
            .returning();
          nextRound = activated || existingCandidate;
          break;
        }
        if (existingCandidate.mode !== mode) {
          const modeFallbackStart = DISJOINT_MODE_START[mode];
          if (BigInt(candidatePeriodId) < BigInt(modeFallbackStart)) {
            candidatePeriodId = modeFallbackStart;
            continue;
          }
        }
        candidatePeriodId = incrementPeriodId(candidatePeriodId);
        continue;
      }

      const { seed, hash } = generateSeedCommitment();
      pendingSeedStore.set(candidatePeriodId, seed);
      const status = nowMs >= closesAtMs ? 'closed' : 'open';

      const [created] = await tx
        .insert(gameRounds)
        .values({
          periodId: candidatePeriodId,
          mode,
          rulesetVersion: ruleset.version,
          status,
          startsAt: new Date(startsAtMs),
          closesAt: new Date(closesAtMs),
          endsAt: new Date(endsAtMs),
          serverSeedHash: hash,
          publicationStatus: 'scheduled',
        })
        .onConflictDoNothing({ target: gameRounds.periodId })
        .returning();

      if (created) {
        nextRound = created;
        break;
      }
      candidatePeriodId = incrementPeriodId(candidatePeriodId);
    }

    if (!nextRound) {
      throw new Error(`Unable to allocate next sequential periodId for mode ${mode}`);
    }

    const [updatedSeq] = await tx
      .update(gamePeriodSequences)
      .set({
        currentPeriodId: nextRound.periodId,
        nextPeriodId: incrementPeriodId(nextRound.periodId),
        currentRoundId: nextRound.id,
        durationSeconds: cfg.durationSeconds,
        cutoffSeconds: cutoffSec,
        updatedAt: new Date(nowMs),
      })
      .where(eq(gamePeriodSequences.mode, mode))
      .returning();

    return { round: nextRound, sequence: updatedSeq || seq };
  });
}

export async function ensureRoundForTime(mode: WinGoMode, nowMs: number = Date.now()) {
  const { round } = await ensureModeRoundAndSequence(mode, nowMs);
  return round;
}

export async function updateModePeriodSequence(params: {
  mode: WinGoMode;
  startingPeriodId: string;
  nextPeriodId?: string;
  adminUserId: number;
  adminEmail: string | null;
  ipAddress: string | null;
}) {
  if (!isValidPeriodId(params.startingPeriodId)) {
    throw Object.assign(new Error('Starting period ID must be 8-32 digits.'), { statusCode: 400 });
  }
  if (params.nextPeriodId && !isValidPeriodId(params.nextPeriodId)) {
    throw Object.assign(new Error('Next period ID must be 8-32 digits.'), { statusCode: 400 });
  }

  await ensureModeRoundAndSequence(params.mode, Date.now());

  return db.transaction(async (tx) => {
    const [seq] = await tx
      .select()
      .from(gamePeriodSequences)
      .where(eq(gamePeriodSequences.mode, params.mode))
      .for('update')
      .limit(1);

    if (!seq) {
      throw Object.assign(new Error('Period sequence not initialized.'), { statusCode: 404 });
    }

    let nextPid = seq.nextPeriodId;
    if (params.nextPeriodId && params.nextPeriodId.trim() !== seq.nextPeriodId) {
      const candidate = params.nextPeriodId.trim();
      if (candidate === seq.currentPeriodId) {
        throw Object.assign(new Error('Next period ID cannot equal the active current period ID.'), { statusCode: 400 });
      }
      const [collision] = await tx
        .select({ id: gameRounds.id })
        .from(gameRounds)
        .where(eq(gameRounds.periodId, candidate))
        .limit(1);
      if (collision) {
        throw Object.assign(new Error(`Period ID ${candidate} already exists in game history.`), { statusCode: 409 });
      }
      nextPid = candidate;
    }

    const [updated] = await tx
      .update(gamePeriodSequences)
      .set({
        startingPeriodId: params.startingPeriodId.trim(),
        nextPeriodId: nextPid,
        updatedByUserId: params.adminUserId,
        updatedAt: new Date(),
      })
      .where(eq(gamePeriodSequences.mode, params.mode))
      .returning();

    await tx.insert(auditLogs).values({
      actorUserId: params.adminUserId,
      actorEmail: params.adminEmail,
      action: 'admin.game.period_sequence_updated',
      entityType: 'game_period_sequence',
      entityId: params.mode,
      detailsJson: {
        mode: params.mode,
        previousStartingPeriodId: seq.startingPeriodId,
        newStartingPeriodId: updated.startingPeriodId,
        previousNextPeriodId: seq.nextPeriodId,
        newNextPeriodId: updated.nextPeriodId,
        activeCurrentPeriodIdPreserved: seq.currentPeriodId,
      },
      ipAddress: params.ipAddress,
    });

    return updated;
  });
}

export function invalidatePausedModesCache() {
  pausedModesCache = null;
}

export async function getPausedModes(): Promise<Record<WinGoMode, boolean>> {
  if (pausedModesCache && Date.now() - pausedModesCache.fetchedAt < METADATA_CACHE_TTL_MS) {
    return pausedModesCache.value;
  }
  const defaults: Record<WinGoMode, boolean> = {
    '30s': false,
    '1m': false,
    '3m': false,
    '5m': false,
  };
  try {
    const [row] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, 'paused_modes'))
      .limit(1);
    if (row && row.valueJson && typeof row.valueJson === 'object') {
      const val = row.valueJson as Partial<Record<WinGoMode, boolean>>;
      const resolved = {
        '30s': Boolean(val['30s']),
        '1m': Boolean(val['1m']),
        '3m': Boolean(val['3m']),
        '5m': Boolean(val['5m']),
      };
      pausedModesCache = { value: resolved, fetchedAt: Date.now() };
      return resolved;
    }
    pausedModesCache = { value: defaults, fetchedAt: Date.now() };
    return defaults;
  } catch {
    return defaults;
  }
}

export async function isModePaused(mode: WinGoMode): Promise<boolean> {
  const paused = await getPausedModes();
  return Boolean(paused[mode]);
}

/**
 * Atomically settles a single expired round exactly once.
 * Uses PostgreSQL FOR UPDATE lock so concurrent ticks/requests can never double-settle.
 */
export async function settleRoundById(roundId: number) {
  const ruleset = await getActiveRuleset();

  return db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(gameRounds)
      .where(eq(gameRounds.id, roundId))
      .for('update')
      .limit(1);

    if (!round || round.status === 'settled') {
      return round;
    }

    const isPreVerified =
      (round.publicationStatus === 'verified' || round.publicationStatus === 'pending_publication') &&
      round.winningNumber !== null;
    let winningNumber: number;
    let revealSeed: string | null = pendingSeedStore.get(round.periodId) ?? null;
    let updatedHash = round.serverSeedHash;

    if (isPreVerified) {
      winningNumber = round.winningNumber!;
      pendingSeedStore.delete(round.periodId);
    } else {
      if (!revealSeed) {
        const fresh = generateSeedCommitment();
        revealSeed = fresh.seed;
        updatedHash = fresh.hash;
      } else {
        pendingSeedStore.delete(round.periodId);
      }
      if (!verifySeedCommitment(revealSeed, updatedHash)) {
        throw new Error(`Cryptographic seed commitment mismatch for round #${round.periodId}`);
      }
      winningNumber = deriveWinningNumber(revealSeed, round.periodId);
    }
    const classified = classifyNumber(winningNumber, ruleset.config);

    // Fetch all pending bets for this round
    const roundBets = await tx
      .select()
      .from(bets)
      .where(and(eq(bets.roundId, round.id), eq(bets.status, 'pending')));

    let totalWagered = 0;
    let totalPayout = 0;

    for (const bet of roundBets) {
      const stake = parseFloat(bet.totalStake);
      const netStake = parseFloat(bet.netStake);
      totalWagered = roundMoney(totalWagered + stake);

      const evalResult = evaluateBetOutcome(
        bet.category as BetCategory,
        bet.selection,
        netStake,
        winningNumber,
        ruleset.config
      );

      totalPayout = roundMoney(totalPayout + evalResult.payout);

      await tx
        .update(bets)
        .set({
          status: evalResult.status,
          actualPayout: formatMoney(evalResult.payout),
          settledAt: new Date(),
        })
        .where(eq(bets.id, bet.id));

      // Release reserved wager balance; credit payout if won
      if (evalResult.status === 'won' && evalResult.payout > 0) {
        await applyWalletMutationTx(tx, {
          userId: bet.userId,
          type: 'payout',
          amount: evalResult.payout,
          idempotencyKey: `payout:${bet.ticketId}`,
          sourceType: 'bet',
          sourceId: bet.ticketId,
          note: `WinGo ${bet.mode} #${round.periodId} win (${bet.selection} -> #${winningNumber})`,
          reservedDelta: -stake,
          totalsDelta: { won: evalResult.payout },
        });
      } else {
        // Release reserved amount on loss (0 credit)
        await applyWalletMutationTx(tx, {
          userId: bet.userId,
          type: 'payout',
          amount: 0,
          idempotencyKey: `settle-loss:${bet.ticketId}`,
          sourceType: 'bet',
          sourceId: bet.ticketId,
          note: `WinGo ${bet.mode} #${round.periodId} settled (outcome #${winningNumber})`,
          reservedDelta: -stake,
        });
      }

      // Accrue transparent referral commissions on settled wager
      await distributeReferralCommissionsTx(tx, {
        sourceUserId: bet.userId,
        sourceRef: `bet:${bet.ticketId}`,
        baseAmount: stake,
        tier1Percent: ruleset.config.commissionRates.tier1Percent,
        tier2Percent: ruleset.config.commissionRates.tier2Percent,
      });
    }

    const settledNow = new Date();
    const [settledRound] = await tx
      .update(gameRounds)
      .set({
        status: 'settled',
        winningNumber,
        winningColors: classified.colors,
        winningSize: classified.size,
        serverSeedHash: updatedHash,
        serverSeedReveal: revealSeed,
        settledAt: settledNow,
        verifiedAt: round.verifiedAt ?? settledNow,
        totalWagered: formatMoney(totalWagered),
        totalPayout: formatMoney(totalPayout),
        resultSource: isPreVerified ? round.resultSource : 'csprng_auto',
        publicationStatus: 'published',
        publishedAt: settledNow,
        processingError: null,
      })
      .where(eq(gameRounds.id, round.id))
      .returning();

    await tx.insert(resultAuditLogs).values({
      roundId: round.id,
      periodId: round.periodId,
      mode: round.mode,
      action: 'result.published',
      newNumber: winningNumber,
      resultSource: isPreVerified ? round.resultSource : 'csprng_auto',
      reason: isPreVerified
        ? 'Scheduled publication of verified official result'
        : 'Automatic CSPRNG seed verification, settlement, and publication',
      evidence: isPreVerified ? 'Auto-published at scheduled resultAt' : `SHA256:${updatedHash}`,
      adminUserId: round.verifiedByUserId ?? null,
    });

    return settledRound;
  });
}

export async function getUpcomingRoundsPreview(mode: WinGoMode, count = 6, nowMs = Date.now()) {
  const ruleset = await getActiveRuleset();
  const cfg = WINGO_MODES[mode];
  const durationMs = cfg.durationSeconds * 1000;
  const cutoffMs = (ruleset.config.cutoffs?.[mode] ?? cfg.cutoffSeconds) * 1000;
  const { round: currentRound, sequence } = await ensureModeRoundAndSequence(mode, nowMs);

  const schedules: Array<{
    periodId: string;
    startsAt: Date;
    closesAt: Date;
    endsAt: Date;
  }> = [];

  let pid = sequence.nextPeriodId || incrementPeriodId(currentRound.periodId);
  let startMs = currentRound.endsAt.getTime();
  for (let i = 0; i < count; i++) {
    const endMs = startMs + durationMs;
    const closeMs = endMs - cutoffMs;
    schedules.push({
      periodId: pid,
      startsAt: new Date(startMs),
      closesAt: new Date(closeMs),
      endsAt: new Date(endMs),
    });
    pid = incrementPeriodId(pid);
    startMs = endMs;
  }
  const periodIds = schedules.map((s) => s.periodId);
  const existingRows =
    periodIds.length > 0
      ? await db.select().from(gameRounds).where(inArray(gameRounds.periodId, periodIds))
      : [];
  const rowMap = new Map(existingRows.map((r) => [r.periodId, r]));

  return schedules.map((sched) => {
    const dbRow = rowMap.get(sched.periodId);
    return {
      id: dbRow?.id ?? null,
      periodId: sched.periodId,
      roundId: sched.periodId,
      gameType: mode,
      mode,
      rulesetVersion: dbRow?.rulesetVersion || ruleset.version,
      startsAt: sched.startsAt.toISOString(),
      startAt: sched.startsAt.toISOString(),
      closesAt: sched.closesAt.toISOString(),
      bettingClosesAt: sched.closesAt.toISOString(),
      endsAt: sched.endsAt.toISOString(),
      resultAt: sched.endsAt.toISOString(),
      status: 'scheduled',
      roundStatus: 'scheduled',
      verificationStatus: dbRow ? 'committed' : 'pending_commitment',
      publicationStatus: dbRow?.publicationStatus || 'scheduled',
      serverSeedHash: dbRow?.serverSeedHash || null,
    };
  });
}

export async function preCommitUpcomingRound(params: {
  mode: WinGoMode;
  periodId: string;
  winningNumber?: number;
  adminUserId: number;
  adminEmail: string | null;
  ipAddress: string | null;
}) {
  const nowMs = Date.now();
  const upcoming = await getUpcomingRoundsPreview(params.mode, 10, nowMs);
  const match = upcoming.find((u) => u.periodId === params.periodId);
  if (!match) {
    throw Object.assign(
      new Error('Only future scheduled rounds that have not opened yet can be pre-committed.'),
      { statusCode: 400 }
    );
  }
  if (Date.parse(match.startsAt) <= nowMs) {
    throw Object.assign(new Error('Round has already opened; pre-commitment is locked.'), { statusCode: 400 });
  }

  const hasSelectedNumber =
    typeof params.winningNumber === 'number' &&
    Number.isInteger(params.winningNumber) &&
    params.winningNumber >= 0 &&
    params.winningNumber <= 9;

  const ruleset = hasSelectedNumber ? await getActiveRuleset() : null;
  const classified =
    hasSelectedNumber && ruleset ? classifyNumber(params.winningNumber!, ruleset.config) : null;

  const [existing] = await db
    .select()
    .from(gameRounds)
    .where(eq(gameRounds.periodId, params.periodId))
    .limit(1);

  if (existing) {
    if (!hasSelectedNumber) {
      return existing;
    }
    if (existing.status === 'settled' || existing.publicationStatus === 'published') {
      throw Object.assign(new Error('This round is already settled and published.'), { statusCode: 409 });
    }
    const [updated] = await db
      .update(gameRounds)
      .set({
        winningNumber: params.winningNumber!,
        winningColors: classified!.colors,
        winningSize: classified!.size,
        resultSource: 'official_verified',
        publicationStatus: 'pending_publication',
        verifiedByUserId: params.adminUserId,
        verifiedAt: new Date(),
      })
      .where(eq(gameRounds.id, existing.id))
      .returning();

    await db.insert(resultAuditLogs).values({
      roundId: updated.id,
      periodId: updated.periodId,
      mode: updated.mode,
      action: 'round.next_result_configured',
      newNumber: params.winningNumber!,
      resultSource: 'official_verified',
      reason: `Authorized Next Result #${params.winningNumber} configured by ${params.adminEmail || `Admin #${params.adminUserId}`}`,
      evidence: updated.serverSeedHash,
      adminUserId: params.adminUserId,
      adminEmail: params.adminEmail,
      ipAddress: params.ipAddress,
    });
    return updated;
  }

  const { seed, hash } = generateSeedCommitment();
  pendingSeedStore.set(params.periodId, seed);

  const [created] = await db
    .insert(gameRounds)
    .values({
      periodId: params.periodId,
      mode: params.mode,
      rulesetVersion: match.rulesetVersion,
      status: 'scheduled',
      startsAt: new Date(match.startsAt),
      closesAt: new Date(match.closesAt),
      endsAt: new Date(match.endsAt),
      serverSeedHash: hash,
      ...(hasSelectedNumber && classified
        ? {
            winningNumber: params.winningNumber!,
            winningColors: classified.colors,
            winningSize: classified.size,
            resultSource: 'official_verified',
            publicationStatus: 'pending_publication',
            verifiedByUserId: params.adminUserId,
            verifiedAt: new Date(),
          }
        : {
            publicationStatus: 'scheduled',
          }),
    })
    .onConflictDoNothing({ target: gameRounds.periodId })
    .returning();

  const round =
    created ||
    (await db.select().from(gameRounds).where(eq(gameRounds.periodId, params.periodId)).limit(1))[0];

  if (round) {
    await db.insert(resultAuditLogs).values({
      roundId: round.id,
      periodId: round.periodId,
      mode: round.mode,
      action: hasSelectedNumber ? 'round.next_result_configured' : 'round.fairness_committed',
      newNumber: hasSelectedNumber ? params.winningNumber! : null,
      resultSource: hasSelectedNumber ? 'official_verified' : 'csprng_auto',
      reason: hasSelectedNumber
        ? `Authorized Next Result #${params.winningNumber} configured by ${params.adminEmail || `Admin #${params.adminUserId}`}`
        : 'Pre-committed CSPRNG SHA-256 seed before round open',
      evidence: round.serverSeedHash,
      adminUserId: params.adminUserId,
      adminEmail: params.adminEmail,
      ipAddress: params.ipAddress,
    });
  }

  return round;
}

export async function verifyOfficialRoundResult(params: {
  roundId: number;
  winningNumber: number;
  officialSource: string;
  reason: string;
  evidence: string;
  adminUserId: number;
  adminEmail: string | null;
  ipAddress: string | null;
}) {
  if (!Number.isInteger(params.winningNumber) || params.winningNumber < 0 || params.winningNumber > 9) {
    throw Object.assign(new Error('Winning number must be an integer between 0 and 9.'), { statusCode: 400 });
  }
  if (params.officialSource.trim().length < 4 || params.evidence.trim().length < 8 || params.reason.trim().length < 5) {
    throw Object.assign(
      new Error('Official result source (min 4 chars), evidence (min 8 chars), and reason (min 5 chars) are required.'),
      { statusCode: 400 }
    );
  }

  const ruleset = await getActiveRuleset();

  return db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(gameRounds)
      .where(eq(gameRounds.id, params.roundId))
      .for('update')
      .limit(1);

    if (!round) {
      throw Object.assign(new Error('Round not found.'), { statusCode: 404 });
    }
    if (round.status === 'settled') {
      throw Object.assign(new Error('This round is already settled and published.'), { statusCode: 409 });
    }
    if (round.publicationStatus === 'verified') {
      throw Object.assign(new Error('This round already has a verified official result locked for publication.'), {
        statusCode: 409,
      });
    }
    const now = new Date();
    if (round.status === 'open' && now.getTime() < round.closesAt.getTime()) {
      throw Object.assign(
        new Error('Betting is still open. Official results can only be entered after betting closes.'),
        { statusCode: 400 }
      );
    }

    const classified = classifyNumber(params.winningNumber, ruleset.config);
    pendingSeedStore.delete(round.periodId);

    const [verifiedRound] = await tx
      .update(gameRounds)
      .set({
        status: 'closed',
        winningNumber: params.winningNumber,
        winningColors: classified.colors,
        winningSize: classified.size,
        resultSource: params.officialSource.trim(),
        publicationStatus: 'verified',
        verifiedByUserId: params.adminUserId,
        verifiedAt: now,
        processingError: null,
      })
      .where(eq(gameRounds.id, round.id))
      .returning();

    await tx.insert(resultAuditLogs).values({
      roundId: round.id,
      periodId: round.periodId,
      mode: round.mode,
      action: 'result.verified',
      previousNumber: round.winningNumber ?? null,
      newNumber: params.winningNumber,
      resultSource: params.officialSource.trim(),
      reason: params.reason.trim(),
      evidence: params.evidence.trim(),
      adminUserId: params.adminUserId,
      adminEmail: params.adminEmail,
      ipAddress: params.ipAddress,
    });

    return verifiedRound;
  });
}

export async function publishVerifiedRoundResult(params: {
  roundId: number;
  winningNumber?: number;
  resultSource: 'csprng_auto' | 'official_verified';
  officialSource?: string;
  reason?: string;
  evidence?: string;
  adminUserId: number;
  adminEmail: string | null;
  ipAddress: string | null;
}) {
  const ruleset = await getActiveRuleset();

  return db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(gameRounds)
      .where(eq(gameRounds.id, params.roundId))
      .for('update')
      .limit(1);

    if (!round) {
      throw Object.assign(new Error('Round not found.'), { statusCode: 404 });
    }
    if (round.status === 'settled') {
      throw Object.assign(new Error('This round is already settled and published. Duplicate publication is blocked.'), {
        statusCode: 409,
      });
    }
    const now = new Date();
    if (round.status === 'open' && now.getTime() < round.closesAt.getTime()) {
      throw Object.assign(
        new Error('Betting is still open for this round. Results cannot be selected or published before betting closes.'),
        { statusCode: 400 }
      );
    }

    const roundBets = await tx
      .select()
      .from(bets)
      .where(and(eq(bets.roundId, round.id), eq(bets.status, 'pending')));

    let winningNumber: number;
    let revealSeed = pendingSeedStore.get(round.periodId);
    let updatedHash = round.serverSeedHash;
    let finalResultSource: string = params.resultSource;

    if (round.publicationStatus === 'pending_publication' && round.winningNumber !== null && now.getTime() < round.endsAt.getTime()) {
      throw Object.assign(
        new Error('This round already has a verified result in PENDING_PUBLICATION state and will publish automatically when the countdown completes.'),
        { statusCode: 409 }
      );
    }

    if ((round.publicationStatus === 'verified' || round.publicationStatus === 'pending_publication') && round.winningNumber !== null) {
      if (now.getTime() < round.endsAt.getTime()) {
        throw Object.assign(
          new Error('Verified result is locked and scheduled for publication at the round result time.'),
          { statusCode: 400 }
        );
      }
      winningNumber = round.winningNumber;
      finalResultSource = round.resultSource;
      pendingSeedStore.delete(round.periodId);
    } else if (params.resultSource === 'official_verified') {
      if (
        typeof params.winningNumber !== 'number' ||
        !Number.isInteger(params.winningNumber) ||
        params.winningNumber < 0 ||
        params.winningNumber > 9
      ) {
        throw Object.assign(new Error('Winning number must be an integer between 0 and 9.'), { statusCode: 400 });
      }
      if (!params.reason || params.reason.trim().length < 5 || !params.evidence || params.evidence.trim().length < 8) {
        throw Object.assign(
          new Error('Official verified publication requires both a reason (min 5 chars) and verifiable evidence (min 8 chars).'),
          { statusCode: 400 }
        );
      }
      winningNumber = params.winningNumber;
      finalResultSource = params.officialSource?.trim() || 'official_verified';
      pendingSeedStore.delete(round.periodId);
    } else {
      if (!revealSeed) {
        const fresh = generateSeedCommitment();
        revealSeed = fresh.seed;
        updatedHash = fresh.hash;
      } else {
        pendingSeedStore.delete(round.periodId);
      }
      if (!verifySeedCommitment(revealSeed, updatedHash)) {
        throw new Error(`Cryptographic seed commitment mismatch for round #${round.periodId}`);
      }
      winningNumber = deriveWinningNumber(revealSeed, round.periodId);
    }

    const classified = classifyNumber(winningNumber, ruleset.config);

    // Delayed publication: while countdown > 0 (now < endsAt), store as PENDING_PUBLICATION without exposing to players or settling bets early
    if (now.getTime() < round.endsAt.getTime()) {
      const [pendingRound] = await tx
        .update(gameRounds)
        .set({
          status: 'closed',
          winningNumber,
          winningColors: classified.colors,
          winningSize: classified.size,
          serverSeedHash: updatedHash,
          serverSeedReveal: null,
          resultSource: finalResultSource,
          publicationStatus: 'pending_publication',
          verifiedByUserId: round.verifiedByUserId ?? params.adminUserId,
          verifiedAt: round.verifiedAt ?? now,
          publishedAt: null,
          processingError: null,
        })
        .where(eq(gameRounds.id, round.id))
        .returning();

      await tx.insert(resultAuditLogs).values({
        roundId: round.id,
        periodId: round.periodId,
        mode: round.mode,
        action: 'result.pending_publication',
        previousNumber: round.winningNumber ?? null,
        newNumber: winningNumber,
        resultSource: finalResultSource,
        reason: params.reason?.trim() || 'Verified official result queued as PENDING_PUBLICATION until countdown completes',
        evidence: params.evidence?.trim() || null,
        adminUserId: params.adminUserId,
        adminEmail: params.adminEmail,
        ipAddress: params.ipAddress,
      });

      return pendingRound;
    }

    let totalWagered = 0;
    let totalPayout = 0;

    for (const bet of roundBets) {
      const stake = parseFloat(bet.totalStake);
      const netStake = parseFloat(bet.netStake);
      totalWagered = roundMoney(totalWagered + stake);

      const evalResult = evaluateBetOutcome(
        bet.category as BetCategory,
        bet.selection,
        netStake,
        winningNumber,
        ruleset.config
      );

      totalPayout = roundMoney(totalPayout + evalResult.payout);

      await tx
        .update(bets)
        .set({
          status: evalResult.status,
          actualPayout: formatMoney(evalResult.payout),
          settledAt: now,
        })
        .where(eq(bets.id, bet.id));

      if (evalResult.status === 'won' && evalResult.payout > 0) {
        await applyWalletMutationTx(tx, {
          userId: bet.userId,
          type: 'payout',
          amount: evalResult.payout,
          idempotencyKey: `payout:${bet.ticketId}`,
          sourceType: 'bet',
          sourceId: bet.ticketId,
          note: `WinGo ${bet.mode} #${round.periodId} win (${bet.selection} -> #${winningNumber})`,
          reservedDelta: -stake,
          totalsDelta: { won: evalResult.payout },
        });
      } else {
        await applyWalletMutationTx(tx, {
          userId: bet.userId,
          type: 'payout',
          amount: 0,
          idempotencyKey: `settle-loss:${bet.ticketId}`,
          sourceType: 'bet',
          sourceId: bet.ticketId,
          note: `WinGo ${bet.mode} #${round.periodId} settled (outcome #${winningNumber})`,
          reservedDelta: -stake,
        });
      }

      await distributeReferralCommissionsTx(tx, {
        sourceUserId: bet.userId,
        sourceRef: `bet:${bet.ticketId}`,
        baseAmount: stake,
        tier1Percent: ruleset.config.commissionRates.tier1Percent,
        tier2Percent: ruleset.config.commissionRates.tier2Percent,
      });
    }

    const [settledRound] = await tx
      .update(gameRounds)
      .set({
        status: 'settled',
        winningNumber,
        winningColors: classified.colors,
        winningSize: classified.size,
        serverSeedHash: updatedHash,
        serverSeedReveal: revealSeed || null,
        settledAt: now,
        totalWagered: formatMoney(totalWagered),
        totalPayout: formatMoney(totalPayout),
        resultSource: finalResultSource,
        publicationStatus: 'published',
        verifiedByUserId: round.verifiedByUserId ?? params.adminUserId,
        verifiedAt: round.verifiedAt ?? now,
        publishedByUserId: params.adminUserId,
        publishedAt: now,
        processingError: null,
      })
      .where(eq(gameRounds.id, round.id))
      .returning();

    await tx.insert(resultAuditLogs).values({
      roundId: round.id,
      periodId: round.periodId,
      mode: round.mode,
      action: 'result.published',
      previousNumber: round.winningNumber ?? null,
      newNumber: winningNumber,
      resultSource: finalResultSource,
      reason: params.reason?.trim() || 'Verified & published by administrator',
      evidence: params.evidence?.trim() || 'Pre-committed CSPRNG verification',
      adminUserId: params.adminUserId,
      adminEmail: params.adminEmail,
      ipAddress: params.ipAddress,
    });

    return settledRound;
  });
}

export async function correctPublishedRoundResult(params: {
  roundId: number;
  newWinningNumber: number;
  reason: string;
  evidence: string;
  adminUserId: number;
  adminEmail: string | null;
  ipAddress: string | null;
}) {
  if (!Number.isInteger(params.newWinningNumber) || params.newWinningNumber < 0 || params.newWinningNumber > 9) {
    throw Object.assign(new Error('New winning number must be between 0 and 9.'), { statusCode: 400 });
  }
  if (params.reason.trim().length < 8 || params.evidence.trim().length < 8) {
    throw Object.assign(
      new Error('Audited result correction requires detailed reason and evidence (min 8 characters each).'),
      { statusCode: 400 }
    );
  }

  const ruleset = await getActiveRuleset();

  return db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(gameRounds)
      .where(eq(gameRounds.id, params.roundId))
      .for('update')
      .limit(1);

    if (!round) {
      throw Object.assign(new Error('Round not found.'), { statusCode: 404 });
    }
    if (round.status !== 'settled') {
      throw Object.assign(new Error('Only settled rounds can undergo audited result correction.'), { statusCode: 400 });
    }
    if (round.winningNumber === params.newWinningNumber) {
      throw Object.assign(new Error('New winning number matches the existing published result.'), { statusCode: 400 });
    }

    const previousNumber = round.winningNumber;
    const classified = classifyNumber(params.newWinningNumber, ruleset.config);
    const corrId = crypto.randomBytes(4).toString('hex');
    const now = new Date();

    const roundBets = await tx
      .select()
      .from(bets)
      .where(eq(bets.roundId, round.id));

    let totalWagered = 0;
    let totalPayout = 0;

    for (const bet of roundBets) {
      if (bet.status === 'refunded' || bet.status === 'pending') continue;
      const stake = parseFloat(bet.totalStake);
      const netStake = parseFloat(bet.netStake);
      const oldPayout = parseFloat(bet.actualPayout || '0');
      totalWagered = roundMoney(totalWagered + stake);

      const newEval = evaluateBetOutcome(
        bet.category as BetCategory,
        bet.selection,
        netStake,
        params.newWinningNumber,
        ruleset.config
      );
      totalPayout = roundMoney(totalPayout + newEval.payout);

      if (oldPayout > 0) {
        await applyWalletMutationTx(tx, {
          userId: bet.userId,
          type: 'admin_adjustment',
          amount: -oldPayout,
          idempotencyKey: `corr-rev:${bet.ticketId}:${corrId}`,
          sourceType: 'bet_correction',
          sourceId: `${round.periodId}:${corrId}`,
          note: `WinGo ${bet.mode} #${round.periodId} result correction reversal (#${previousNumber} -> #${params.newWinningNumber})`,
          totalsDelta: { won: -oldPayout },
        });
      }

      if (newEval.status === 'won' && newEval.payout > 0) {
        await applyWalletMutationTx(tx, {
          userId: bet.userId,
          type: 'payout',
          amount: newEval.payout,
          idempotencyKey: `corr-pay:${bet.ticketId}:${corrId}`,
          sourceType: 'bet_correction',
          sourceId: `${round.periodId}:${corrId}`,
          note: `WinGo ${bet.mode} #${round.periodId} corrected payout (#${params.newWinningNumber})`,
          totalsDelta: { won: newEval.payout },
        });
      }

      await tx
        .update(bets)
        .set({
          status: newEval.status,
          actualPayout: formatMoney(newEval.payout),
          settledAt: now,
        })
        .where(eq(bets.id, bet.id));
    }

    const [updatedRound] = await tx
      .update(gameRounds)
      .set({
        winningNumber: params.newWinningNumber,
        winningColors: classified.colors,
        winningSize: classified.size,
        totalWagered: formatMoney(totalWagered),
        totalPayout: formatMoney(totalPayout),
        resultSource: 'audited_correction',
        publicationStatus: 'published',
        verifiedByUserId: params.adminUserId,
        verifiedAt: now,
        publishedByUserId: params.adminUserId,
        publishedAt: now,
      })
      .where(eq(gameRounds.id, round.id))
      .returning();

    await tx.insert(resultAuditLogs).values({
      roundId: round.id,
      periodId: round.periodId,
      mode: round.mode,
      action: 'result.corrected',
      previousNumber,
      newNumber: params.newWinningNumber,
      resultSource: 'audited_correction',
      reason: params.reason.trim(),
      evidence: params.evidence.trim(),
      adminUserId: params.adminUserId,
      adminEmail: params.adminEmail,
      ipAddress: params.ipAddress,
    });

    return updatedRound;
  });
}

let activeTickPromise: Promise<void> | null = null;

export async function settleDueRounds(nowMs: number = Date.now()) {
  if (activeTickPromise) {
    return activeTickPromise;
  }
  activeTickPromise = (async () => {
    try {
      const due = await db
        .select({ id: gameRounds.id })
        .from(gameRounds)
        .where(and(ne(gameRounds.status, 'settled'), lte(gameRounds.endsAt, new Date(nowMs))))
        .limit(20);

      for (const r of due) {
        try {
          await settleRoundById(r.id);
        } catch (roundErr: any) {
          console.error(`Round settlement/verification error for round #${r.id}:`, roundErr);
          await db
            .update(gameRounds)
            .set({
              processingError: String(roundErr?.message || 'Automatic verification/settlement retry pending').slice(0, 240),
            })
            .where(eq(gameRounds.id, r.id))
            .catch(() => {});
        }
      }
    } catch (error) {
      console.error('Round settlement sweep error:', error);
    } finally {
      activeTickPromise = null;
    }
  })();
  return activeTickPromise;
}

export async function getLiveModeState(mode: WinGoMode) {
  const nowMs = Date.now();
  await settleDueRounds(nowMs);
  const { round: activeRound, sequence } = await ensureModeRoundAndSequence(mode, nowMs);
  const [ruleset, modePaused] = await Promise.all([getActiveRuleset(), isModePaused(mode)]);

  const recentRounds = await db
    .select()
    .from(gameRounds)
    .where(and(eq(gameRounds.mode, mode), eq(gameRounds.status, 'settled')))
    .orderBy(desc(gameRounds.endsAt))
    .limit(20);

  const remainingMs = Math.max(0, activeRound.endsAt.getTime() - nowMs);
  const cutoffRemainingMs = Math.max(0, activeRound.closesAt.getTime() - nowMs);
  const bettingOpen =
    !modePaused && nowMs < activeRound.closesAt.getTime() && activeRound.status === 'open';
  const roundStatus = bettingOpen ? 'open' : 'closed';

  return {
    serverTimeMs: nowMs,
    serverNow: nowMs,
    serverNowIso: new Date(nowMs).toISOString(),
    mode,
    gameType: mode,
    modePaused,
    modeConfig: WINGO_MODES[mode],
    sequence: {
      mode,
      startingPeriodId: sequence.startingPeriodId,
      currentPeriodId: activeRound.periodId,
      nextPeriodId: sequence.nextPeriodId,
      durationSeconds: WINGO_MODES[mode].durationSeconds,
      cutoffSeconds: WINGO_MODES[mode].cutoffSeconds,
    },
    ruleset: {
      version: ruleset.version,
      ownerApprovedForProd: ruleset.ownerApprovedForProd,
      config: ruleset.config,
    },
    currentRound: {
      id: activeRound.id,
      gameType: mode,
      roundId: activeRound.periodId,
      periodId: activeRound.periodId,
      nextPeriodId: sequence.nextPeriodId,
      startingPeriodId: sequence.startingPeriodId,
      status: roundStatus,
      roundStatus,
      resultStatus:
        activeRound.publicationStatus === 'pending_publication' || activeRound.publicationStatus === 'verified'
          ? 'settling'
          : activeRound.publicationStatus || 'scheduled',
      startsAt: activeRound.startsAt.toISOString(),
      startAt: activeRound.startsAt.toISOString(),
      closesAt: activeRound.closesAt.toISOString(),
      bettingClosesAt: activeRound.closesAt.toISOString(),
      endsAt: activeRound.endsAt.toISOString(),
      resultAt: activeRound.endsAt.toISOString(),
      serverNow: nowMs,
      remainingSeconds: Math.ceil(remainingMs / 1000),
      cutoffRemainingSeconds: Math.ceil(cutoffRemainingMs / 1000),
      bettingOpen,
      serverSeedHash: activeRound.serverSeedHash,
    },
    recentResults: recentRounds.map((r) => ({
      id: r.id,
      periodId: r.periodId,
      mode: r.mode,
      winningNumber: r.winningNumber,
      winningColors: r.winningColors as string[],
      winningSize: r.winningSize,
      endsAt: r.endsAt.toISOString(),
      settledAt: r.settledAt?.toISOString() ?? null,
      serverSeedHash: r.serverSeedHash,
      serverSeedReveal: r.serverSeedReveal,
    })),
  };
}

let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerBusy = false;

export function startRoundScheduler() {
  if (schedulerTimer) return;
  const modes: WinGoMode[] = ['3m'];
  const tick = async () => {
    if (schedulerBusy) return;
    schedulerBusy = true;
    try {
      const nowMs = Date.now();
      await settleDueRounds(nowMs);
      for (const m of modes) {
        await ensureModeRoundAndSequence(m, nowMs);
      }
    } catch (err) {
      console.error('Background round scheduler tick error:', err);
    } finally {
      schedulerBusy = false;
    }
  };
  tick().catch(() => {});
  schedulerTimer = setInterval(() => {
    tick().catch(() => {});
  }, 1000);
}
