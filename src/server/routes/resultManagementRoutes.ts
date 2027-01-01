import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, ilike, lte, ne, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  bets,
  demoNextResults,
  gameRounds,
  gameRulesets,
  platformSettings,
  resultAuditLogs,
} from '../../db/schema.ts';
import { requireAdmin, requireAuth, type AuthenticatedRequest } from '../auth.ts';
import { recordAuditLog } from '../ledger.ts';
import {
  correctPublishedRoundResult,
  getActiveRuleset,
  getLiveModeState,
  getPausedModes,
  getUpcomingRoundsPreview,
  invalidateRulesetCache,
  preCommitUpcomingRound,
  publishVerifiedRoundResult,
  settleDueRounds,
  verifyOfficialRoundResult,
} from '../roundManager.ts';
import { WINGO_MODES, classifyNumber, type WinGoMode } from '../rules.ts';

export const resultManagementRouter = Router();

resultManagementRouter.use(requireAuth, requireAdmin(['super_admin', 'admin', 'finance', 'support']));

function getClientIp(req: AuthenticatedRequest): string | null {
  return (
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.ip) || null
  );
}

resultManagementRouter.get('/overview', async (req, res) => {
  const modeParam = String(req.query.mode || '3m') as WinGoMode;
  const safeMode: WinGoMode = WINGO_MODES[modeParam] ? modeParam : '1m';
  const search = String(req.query.search || '').trim();
  const from = String(req.query.from || '').trim();
  const to = String(req.query.to || '').trim();
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const pageSize = Math.min(50, Math.max(5, parseInt(String(req.query.pageSize || '20'), 10) || 20));

  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    await settleDueRounds();
    const [liveState, pausedModes, upcomingRounds, ruleset] = await Promise.all([
      getLiveModeState(safeMode),
      getPausedModes(),
      getUpcomingRoundsPreview(safeMode, 6),
      getActiveRuleset(),
    ]);

    const currentExposure = await db
      .select({
        category: bets.category,
        selection: bets.selection,
        betCount: sql<number>`count(*)::int`,
        totalStake: sql<string>`COALESCE(SUM(${bets.totalStake}), 0)::numeric(18,2)::text`,
        potentialPayout: sql<string>`COALESCE(SUM(${bets.potentialPayout}), 0)::numeric(18,2)::text`,
      })
      .from(bets)
      .where(eq(bets.periodId, liveState.currentRound.periodId))
      .groupBy(bets.category, bets.selection)
      .orderBy(desc(sql`SUM(${bets.totalStake})`));

    const pendingReviewRounds = await db
      .select()
      .from(gameRounds)
      .where(and(eq(gameRounds.mode, safeMode), ne(gameRounds.status, 'settled')))
      .orderBy(desc(gameRounds.endsAt))
      .limit(10);

    const histConditions: any[] = [eq(gameRounds.mode, safeMode), eq(gameRounds.status, 'settled')];
    if (search) histConditions.push(ilike(gameRounds.periodId, `%${search}%`));
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
      histConditions.push(gte(gameRounds.endsAt, new Date(`${from}T00:00:00.000Z`)));
    }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      histConditions.push(lte(gameRounds.endsAt, new Date(`${to}T23:59:59.999Z`)));
    }

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(gameRounds)
      .where(and(...histConditions));

    const historyItems = await db
      .select()
      .from(gameRounds)
      .where(and(...histConditions))
      .orderBy(desc(gameRounds.endsAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize);

    const auditLogs = await db
      .select()
      .from(resultAuditLogs)
      .where(eq(resultAuditLogs.mode, safeMode))
      .orderBy(desc(resultAuditLogs.createdAt))
      .limit(50);

    return res.json({
      mode: safeMode,
      modePaused: liveState.modePaused,
      pausedModes,
      serverTimeMs: liveState.serverTimeMs,
      serverNow: liveState.serverNow,
      ruleset,
      currentRound: liveState.currentRound,
      upcomingRounds,
      pendingReviewRounds,
      currentExposure,
      history: {
        items: historyItems,
        pagination: {
          page,
          pageSize,
          total: total || 0,
          totalPages: Math.max(1, Math.ceil((total || 0) / pageSize)),
        },
      },
      auditLogs,
    });
  } catch (error) {
    console.error('Result management overview error:', error);
    return res.status(500).json({ error: 'Unable to load Result Management data.' });
  }
});

resultManagementRouter.get('/rounds/lookup', async (req, res) => {
  const rawPeriodId = String(req.query.periodId || '').trim().slice(0, 32);
  const modeParam = String(req.query.mode || '3m') as WinGoMode;
  const safeMode: WinGoMode = WINGO_MODES[modeParam] ? modeParam : '1m';
  if (!rawPeriodId) {
    return res.json({ matches: [] });
  }
  try {
    const escaped = rawPeriodId.replace(/[\\%_]/g, (m) => `\\${m}`);
    const likePattern = `%${escaped}%`;
    const [dbRows, upcoming] = await Promise.all([
      db
        .select()
        .from(gameRounds)
        .where(and(eq(gameRounds.mode, safeMode), sql`${gameRounds.periodId} ILIKE ${likePattern} ESCAPE '\\'`))
        .orderBy(desc(gameRounds.endsAt))
        .limit(15),
      getUpcomingRoundsPreview(safeMode, 10),
    ]);

    const seen = new Set(dbRows.map((r) => r.periodId));
    const upcomingMatches = upcoming
      .filter((u) => u.periodId.includes(rawPeriodId) && !seen.has(u.periodId))
      .map((u) => ({
        id: u.id,
        periodId: u.periodId,
        mode: u.mode,
        status: u.status,
        publicationStatus: u.publicationStatus,
        startsAt: u.startsAt,
        closesAt: u.closesAt,
        endsAt: u.endsAt,
        winningNumber: null,
        resultSource: null,
        serverSeedHash: u.serverSeedHash,
        isUpcoming: true,
      }));

    return res.json({
      matches: [
        ...dbRows.map((r) => ({ ...r, isUpcoming: false })),
        ...upcomingMatches,
      ],
    });
  } catch (error) {
    console.error('Round lookup error:', error);
    return res.status(500).json({ error: 'Unable to look up Period ID.' });
  }
});

resultManagementRouter.get('/rounds/:id', async (req, res) => {
  const roundId = parseInt(req.params.id, 10);
  if (!Number.isInteger(roundId)) {
    return res.status(400).json({ error: 'Invalid round ID.' });
  }
  try {
    const [round] = await db.select().from(gameRounds).where(eq(gameRounds.id, roundId)).limit(1);
    if (!round) {
      return res.status(404).json({ error: 'Round not found.' });
    }
    const [betStats] = await db
      .select({
        betCount: sql<number>`count(*)::int`,
        totalStake: sql<string>`COALESCE(SUM(${bets.totalStake}), 0)::numeric(18,2)::text`,
        totalPayout: sql<string>`COALESCE(SUM(${bets.actualPayout}), 0)::numeric(18,2)::text`,
      })
      .from(bets)
      .where(eq(bets.roundId, round.id));

    const logs = await db
      .select()
      .from(resultAuditLogs)
      .where(eq(resultAuditLogs.roundId, round.id))
      .orderBy(desc(resultAuditLogs.createdAt));

    return res.json({ round, betStats, auditLogs: logs });
  } catch (error) {
    console.error('Result round detail error:', error);
    return res.status(500).json({ error: 'Unable to load round details.' });
  }
});

resultManagementRouter.post(
  '/rounds/:id/verify',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const roundId = parseInt(req.params.id, 10);
    if (!Number.isInteger(roundId)) {
      return res.status(400).json({ error: 'Invalid round ID.' });
    }
    const schema = z.object({
      winningNumber: z.number().int().min(0).max(9),
      officialSource: z.string().trim().min(4, 'Official result source is required (min 4 chars).').max(120),
      reason: z.string().trim().min(5, 'Verification reason is required (min 5 chars).').max(300),
      evidence: z.string().trim().min(8, 'Verifiable evidence is required (min 8 chars).').max(500),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid verification payload.' });
    }

    try {
      const verifiedRound = await verifyOfficialRoundResult({
        roundId,
        winningNumber: parsed.data.winningNumber,
        officialSource: parsed.data.officialSource,
        reason: parsed.data.reason,
        evidence: parsed.data.evidence,
        adminUserId: req.authUser!.id,
        adminEmail: req.authUser!.email || req.authUser!.username || null,
        ipAddress: getClientIp(req),
      });

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.username,
        action: 'admin.result_verified',
        entityType: 'game_round',
        entityId: verifiedRound.periodId,
        details: {
          mode: verifiedRound.mode,
          winningNumber: verifiedRound.winningNumber,
          officialSource: verifiedRound.resultSource,
        },
        ipAddress: getClientIp(req) || undefined,
      });

      return res.json({ round: verifiedRound });
    } catch (error: any) {
      const status = error?.statusCode || 500;
      return res.status(status).json({ error: error?.message || 'Unable to verify official result.' });
    }
  }
);

resultManagementRouter.post(
  '/rounds/:id/publish',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const roundId = parseInt(req.params.id, 10);
    if (!Number.isInteger(roundId)) {
      return res.status(400).json({ error: 'Invalid round ID.' });
    }
    const schema = z.object({
      resultSource: z.enum(['csprng_auto', 'official_verified']).default('csprng_auto'),
      winningNumber: z.number().int().min(0).max(9).optional(),
      reason: z.string().trim().max(300).optional(),
      evidence: z.string().trim().max(500).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid publish payload.' });
    }

    try {
      const settledRound = await publishVerifiedRoundResult({
        roundId,
        winningNumber: parsed.data.winningNumber,
        resultSource: parsed.data.resultSource,
        reason: parsed.data.reason,
        evidence: parsed.data.evidence,
        adminUserId: req.authUser!.id,
        adminEmail: req.authUser!.email || req.authUser!.username || null,
        ipAddress: getClientIp(req),
      });

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.username,
        action: 'admin.result_published',
        entityType: 'game_round',
        entityId: settledRound.periodId,
        details: {
          mode: settledRound.mode,
          winningNumber: settledRound.winningNumber,
          resultSource: settledRound.resultSource,
        },
        ipAddress: getClientIp(req) || undefined,
      });

      return res.json({ round: settledRound });
    } catch (error: any) {
      const status = error?.statusCode || 500;
      return res.status(status).json({ error: error?.message || 'Unable to publish verified result.' });
    }
  }
);

resultManagementRouter.post(
  '/rounds/:id/correct',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const roundId = parseInt(req.params.id, 10);
    if (!Number.isInteger(roundId)) {
      return res.status(400).json({ error: 'Invalid round ID.' });
    }
    const schema = z.object({
      newWinningNumber: z.number().int().min(0).max(9),
      reason: z.string().trim().min(8, 'Correction reason must be at least 8 characters.').max(400),
      evidence: z.string().trim().min(8, 'Verifiable evidence must be at least 8 characters.').max(600),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid correction payload.' });
    }

    try {
      const updatedRound = await correctPublishedRoundResult({
        roundId,
        newWinningNumber: parsed.data.newWinningNumber,
        reason: parsed.data.reason,
        evidence: parsed.data.evidence,
        adminUserId: req.authUser!.id,
        adminEmail: req.authUser!.email || req.authUser!.username || null,
        ipAddress: getClientIp(req),
      });

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.username,
        action: 'admin.result_corrected',
        entityType: 'game_round',
        entityId: updatedRound.periodId,
        details: {
          mode: updatedRound.mode,
          newWinningNumber: updatedRound.winningNumber,
          reason: parsed.data.reason,
        },
        ipAddress: getClientIp(req) || undefined,
      });

      return res.json({ round: updatedRound });
    } catch (error: any) {
      const status = error?.statusCode || 500;
      return res.status(status).json({ error: error?.message || 'Unable to apply audited correction.' });
    }
  }
);

resultManagementRouter.post(
  '/pause',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      mode: z.enum(['30s', '1m', '3m', '5m']),
      paused: z.boolean(),
      reason: z.string().trim().max(300).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid pause request.' });
    }

    try {
      const current = await getPausedModes();
      const next = { ...current, [parsed.data.mode]: parsed.data.paused };
      await db
        .insert(platformSettings)
        .values({
          key: 'paused_modes',
          valueJson: next,
          updatedByUserId: req.authUser!.id,
        })
        .onConflictDoUpdate({
          target: platformSettings.key,
          set: {
            valueJson: next,
            updatedByUserId: req.authUser!.id,
            updatedAt: new Date(),
          },
        });

      const [latestRound] = await db
        .select()
        .from(gameRounds)
        .where(eq(gameRounds.mode, parsed.data.mode))
        .orderBy(desc(gameRounds.endsAt))
        .limit(1);

      if (latestRound) {
        await db.insert(resultAuditLogs).values({
          roundId: latestRound.id,
          periodId: latestRound.periodId,
          mode: parsed.data.mode,
          action: parsed.data.paused ? 'schedule.paused' : 'schedule.resumed',
          reason: parsed.data.reason || (parsed.data.paused ? 'Maintenance pause by admin' : 'Resumed by admin'),
          adminUserId: req.authUser!.id,
          adminEmail: req.authUser!.email || req.authUser!.username || null,
          ipAddress: getClientIp(req),
        });
      }

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.username,
        action: parsed.data.paused ? 'admin.mode_paused' : 'admin.mode_resumed',
        entityType: 'game_mode',
        entityId: parsed.data.mode,
        details: { paused: parsed.data.paused, reason: parsed.data.reason || null },
        ipAddress: getClientIp(req) || undefined,
      });

      return res.json({ pausedModes: next });
    } catch (error) {
      console.error('Result pause error:', error);
      return res.status(500).json({ error: 'Unable to update game schedule pause state.' });
    }
  }
);

resultManagementRouter.post(
  '/upcoming/commit',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      mode: z.enum(['3m']),
      periodId: z.string().trim().min(8).max(32),
      winningNumber: z.number().int().min(0).max(9).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid upcoming round commit payload.' });
    }

    try {
      const round = await preCommitUpcomingRound({
        mode: parsed.data.mode,
        periodId: parsed.data.periodId,
        winningNumber: parsed.data.winningNumber,
        adminUserId: req.authUser!.id,
        adminEmail: req.authUser!.email || req.authUser!.username || null,
        ipAddress: getClientIp(req),
      });

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.username,
        action:
          typeof parsed.data.winningNumber === 'number'
            ? 'admin.upcoming_round_result_configured'
            : 'admin.upcoming_round_committed',
        entityType: 'game_round',
        entityId: round.periodId,
        details: {
          mode: round.mode,
          winningNumber: parsed.data.winningNumber ?? null,
          serverSeedHash: round.serverSeedHash,
        },
        ipAddress: getClientIp(req) || undefined,
      });

      return res.json({ round });
    } catch (error: any) {
      const status = error?.statusCode || 500;
      return res.status(status).json({ error: error?.message || 'Unable to pre-commit upcoming round.' });
    }
  }
);

resultManagementRouter.put(
  '/schedule-config',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      mode: z.enum(['30s', '1m', '3m', '5m']),
      bettingCutoffSeconds: z.number().int().min(3).max(60),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Cutoff seconds must be between 3 and 60.' });
    }

    try {
      const ruleset = await getActiveRuleset();
      const maxDuration = WINGO_MODES[parsed.data.mode].durationSeconds;
      if (parsed.data.bettingCutoffSeconds >= maxDuration) {
        return res.status(400).json({ error: `Cutoff must be less than ${maxDuration}s for WinGo ${parsed.data.mode}.` });
      }

      const nextConfig = {
        ...ruleset.config,
        cutoffs: {
          ...ruleset.config.cutoffs,
          [parsed.data.mode]: parsed.data.bettingCutoffSeconds,
        },
      };

      await db
        .update(gameRulesets)
        .set({ configJson: nextConfig })
        .where(eq(gameRulesets.id, ruleset.id));

      invalidateRulesetCache();

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.username,
        action: 'admin.schedule_config_updated',
        entityType: 'game_ruleset',
        entityId: ruleset.version,
        details: { mode: parsed.data.mode, bettingCutoffSeconds: parsed.data.bettingCutoffSeconds },
        ipAddress: getClientIp(req) || undefined,
      });

      return res.json({ ruleset: { ...ruleset, config: nextConfig } });
    } catch (error) {
      console.error('Schedule config update error:', error);
      return res.status(500).json({ error: 'Unable to update schedule configuration.' });
    }
  }
);

// =========================================================================
// DEMO / NONCASH NEXT RESULT SETUP (ISOLATED FROM REAL-MONEY ROUNDS/WALLETS)
// =========================================================================
resultManagementRouter.get('/demo-results', async (req, res) => {
  const modeParam = String(req.query.mode || '3m') as WinGoMode;
  const safeMode: WinGoMode = WINGO_MODES[modeParam] ? modeParam : '1m';
  const now = new Date();

  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

    // Automatically mark scheduled demo rounds as completed once their scheduled resultAt passes
    await db
      .update(demoNextResults)
      .set({
        status: 'completed',
        publishedAt: sql`COALESCE(${demoNextResults.publishedAt}, ${demoNextResults.endsAt})`,
        updatedAt: now,
      })
      .where(
        and(
          eq(demoNextResults.mode, safeMode),
          eq(demoNextResults.status, 'scheduled'),
          lte(demoNextResults.endsAt, now)
        )
      );

    const items = await db
      .select()
      .from(demoNextResults)
      .where(eq(demoNextResults.mode, safeMode))
      .orderBy(desc(demoNextResults.endsAt))
      .limit(50);

    return res.json({
      isDemo: true,
      noncashOnly: true,
      mode: safeMode,
      serverNow: now.getTime(),
      items,
    });
  } catch (error) {
    console.error('Demo next results list error:', error);
    return res.status(500).json({ error: 'Unable to load demo result setup.' });
  }
});

resultManagementRouter.post(
  '/demo-results',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      mode: z.enum(['30s', '1m', '3m', '5m']),
      periodId: z.string().trim().min(8).max(32),
      testNumber: z.number().int().min(0).max(9),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid demo result setup payload.' });
    }

    const { mode, periodId, testNumber } = parsed.data;
    const nowMs = Date.now();

    try {
      const [upcoming, ruleset] = await Promise.all([
        getUpcomingRoundsPreview(mode, 10, nowMs),
        getActiveRuleset(),
      ]);
      const match = upcoming.find((u) => u.periodId === periodId);
      if (!match) {
        return res.status(400).json({
          error: 'Demo results can only be configured for upcoming scheduled rounds before they finish.',
        });
      }

      const classified = classifyNumber(testNumber, ruleset.config);

      const [existing] = await db
        .select()
        .from(demoNextResults)
        .where(
          and(
            eq(demoNextResults.mode, mode),
            eq(demoNextResults.periodId, periodId),
            eq(demoNextResults.status, 'scheduled')
          )
        )
        .limit(1);

      let saved;
      if (existing) {
        const [updated] = await db
          .update(demoNextResults)
          .set({
            testNumber,
            colorsJson: classified.colors,
            size: classified.size,
            configuredByAdminId: req.authUser!.id,
            configuredByEmail: req.authUser!.email || req.authUser!.username || null,
            updatedAt: new Date(),
          })
          .where(eq(demoNextResults.id, existing.id))
          .returning();
        saved = updated;
      } else {
        const [created] = await db
          .insert(demoNextResults)
          .values({
            mode,
            periodId,
            testNumber,
            colorsJson: classified.colors,
            size: classified.size,
            status: 'scheduled',
            isDemo: true,
            startsAt: new Date(match.startAt),
            closesAt: new Date(match.bettingClosesAt),
            endsAt: new Date(match.resultAt),
            configuredByAdminId: req.authUser!.id,
            configuredByEmail: req.authUser!.email || req.authUser!.username || null,
          })
          .returning();
        saved = created;
      }

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.username,
        action: 'admin.demo_result_configured',
        entityType: 'demo_next_result',
        entityId: periodId,
        details: { mode, testNumber, colors: classified.colors, size: classified.size, isDemo: true },
        ipAddress: getClientIp(req) || undefined,
      });

      return res.status(201).json({ isDemo: true, item: saved });
    } catch (error) {
      console.error('Demo next result save error:', error);
      return res.status(500).json({ error: 'Unable to save demo result configuration.' });
    }
  }
);

resultManagementRouter.delete(
  '/demo-results/:id',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: 'Invalid demo result ID.' });
    }

    try {
      const [existing] = await db
        .select()
        .from(demoNextResults)
        .where(eq(demoNextResults.id, id))
        .limit(1);

      if (!existing) {
        return res.status(404).json({ error: 'Demo configuration not found.' });
      }
      if (existing.status !== 'scheduled') {
        return res.status(400).json({ error: 'Only unpublished scheduled demo configurations can be cancelled.' });
      }

      const [cancelled] = await db
        .update(demoNextResults)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(eq(demoNextResults.id, id))
        .returning();

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.username,
        action: 'admin.demo_result_cancelled',
        entityType: 'demo_next_result',
        entityId: existing.periodId,
        details: { mode: existing.mode, testNumber: existing.testNumber, isDemo: true },
        ipAddress: getClientIp(req) || undefined,
      });

      return res.json({ item: cancelled });
    } catch (error) {
      console.error('Demo next result cancel error:', error);
      return res.status(500).json({ error: 'Unable to cancel demo result configuration.' });
    }
  }
);
