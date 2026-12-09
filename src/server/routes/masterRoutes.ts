import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import { and, asc, desc, eq, gt, gte, ilike, inArray, lte, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  bets,
  depositRequests,
  gameRounds,
  masterAccounts,
  masterAuditLogs,
  masterCustomers,
  masterSessions,
  users,
  withdrawalRequests,
} from '../../db/schema.ts';
import {
  createRateLimiter,
  generateSessionToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../crypto.ts';
import { requireAuth, requireAdmin, type AuthenticatedRequest } from '../auth.ts';
import { getMaster1NetworkReport } from '../master1Referral.ts';

const MASTER_INVITE_BASE_URL = 'https://wingo777.win/?invite=';
const masterAuthLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, label: 'master-auth' });

export interface MasterAuthenticatedRequest extends Request {
  masterAccount?: typeof masterAccounts.$inferSelect;
  masterTokenHash?: string;
}

function formatMasterProfile(m: typeof masterAccounts.$inferSelect) {
  return {
    id: m.id,
    username: m.username,
    inviteCode: m.inviteCode,
    inviteLink: `${MASTER_INVITE_BASE_URL}${encodeURIComponent(m.inviteCode)}`,
    status: m.status,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    lastLoginAt: m.lastLoginAt,
  };
}

function getClientIp(req: Request): string {
  return (
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.ip) || 'unknown'
  );
}

async function recordMasterAudit(params: {
  adminId?: number | null;
  masterId?: number | null;
  action: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}) {
  await db.insert(masterAuditLogs).values({
    adminId: params.adminId ?? null,
    masterId: params.masterId ?? null,
    action: params.action,
    detailsJson: params.details ?? null,
    ipAddress: params.ipAddress ?? null,
  });
}

export async function requireMasterAuth(
  req: MasterAuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) {
    return res.status(401).json({ error: 'Master authentication required.' });
  }

  try {
    const tokenHash = hashToken(token);
    const rows = await db
      .select({
        session: masterSessions,
        master: masterAccounts,
      })
      .from(masterSessions)
      .innerJoin(masterAccounts, eq(masterSessions.masterId, masterAccounts.id))
      .where(and(eq(masterSessions.tokenHash, tokenHash), gt(masterSessions.expiresAt, new Date())))
      .limit(1);

    const record = rows[0];
    if (!record) {
      return res.status(401).json({ error: 'Master session expired or invalid.' });
    }
    if (record.master.status !== 'active') {
      return res.status(403).json({
        error: 'Your Master 1 account is currently disabled or suspended. Please contact an administrator.',
      });
    }

    req.masterAccount = record.master;
    req.masterTokenHash = tokenHash;
    return next();
  } catch (error) {
    console.error('Master auth middleware error:', error);
    return res.status(500).json({ error: 'Authentication verification failed.' });
  }
}

// =========================================================================
// 1. MASTER 1 PORTAL ROUTES (/api/master/*)
// =========================================================================
export const masterRouter = Router();

masterRouter.post('/login', masterAuthLimiter, async (req, res) => {
  const schema = z.object({
    username: z.string().trim().min(2, 'Master username is required.').max(40),
    password: z.string().min(1, 'Master password is required.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials.' });
  }

  try {
    const [master] = await db
      .select()
      .from(masterAccounts)
      .where(sql`LOWER(${masterAccounts.username}) = LOWER(${parsed.data.username})`)
      .limit(1);

    if (!master || !verifyPassword(parsed.data.password, master.passwordHash)) {
      return res.status(401).json({ error: 'Invalid Master username or password.' });
    }
    if (master.status === 'disabled') {
      return res.status(403).json({ error: 'This Master account is disabled. Please contact your administrator.' });
    }
    if (master.status === 'suspended') {
      return res.status(403).json({ error: 'This Master account is suspended. Please contact your administrator.' });
    }
    if (master.status !== 'active') {
      return res.status(403).json({ error: 'This Master account is not active.' });
    }

    const token = generateSessionToken();
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const ipAddress = getClientIp(req);

    await db.insert(masterSessions).values({
      masterId: master.id,
      tokenHash,
      ipAddress,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      expiresAt,
    });

    const [updated] = await db
      .update(masterAccounts)
      .set({ lastLoginAt: new Date() })
      .where(eq(masterAccounts.id, master.id))
      .returning();

    await recordMasterAudit({
      masterId: master.id,
      action: 'master.login',
      ipAddress,
    });

    return res.json({
      token,
      expiresAt: expiresAt.toISOString(),
      master: formatMasterProfile(updated || master),
    });
  } catch (error) {
    console.error('Master login error:', error);
    return res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

masterRouter.post('/logout', requireMasterAuth, async (req: MasterAuthenticatedRequest, res) => {
  try {
    if (req.masterTokenHash) {
      await db.delete(masterSessions).where(eq(masterSessions.tokenHash, req.masterTokenHash));
    }
    return res.json({ ok: true });
  } catch (error) {
    console.error('Master logout error:', error);
    return res.status(500).json({ error: 'Unable to log out.' });
  }
});

masterRouter.get('/me', requireMasterAuth, (req: MasterAuthenticatedRequest, res) => {
  return res.json({ master: formatMasterProfile(req.masterAccount!) });
});

function getPlatformCurrency(): string {
  return process.env.WINGO_CURRENCY || 'USD';
}

function resolveDateRange(preset: string, fromStr?: string, toStr?: string): { start: Date | null; end: Date | null } {
  const now = new Date();
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
  const endOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));

  if (preset === 'today') {
    return { start: startOfToday, end: endOfToday };
  }
  if (preset === 'yesterday') {
    const start = new Date(startOfToday.getTime() - 86400000);
    const end = new Date(startOfToday.getTime() - 1);
    return { start, end };
  }
  if (preset === '7d') {
    const start = new Date(startOfToday.getTime() - 6 * 86400000);
    return { start, end: endOfToday };
  }
  if (preset === '30d') {
    const start = new Date(startOfToday.getTime() - 29 * 86400000);
    return { start, end: endOfToday };
  }
  if (preset === 'custom') {
    const start = fromStr && /^\d{4}-\d{2}-\d{2}$/.test(fromStr) ? new Date(`${fromStr}T00:00:00.000Z`) : null;
    const end = toStr && /^\d{4}-\d{2}-\d{2}$/.test(toStr) ? new Date(`${toStr}T23:59:59.999Z`) : null;
    return { start, end };
  }
  return { start: null, end: null };
}

function toMoneyNumber(val: unknown): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

masterRouter.get('/dashboard', requireMasterAuth, async (req: MasterAuthenticatedRequest, res) => {
  const masterId = req.masterAccount!.id;
  try {
    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        status: users.status,
        registeredAt: users.createdAt,
        attributedAt: masterCustomers.attributedAt,
      })
      .from(masterCustomers)
      .innerJoin(users, eq(masterCustomers.playerId, users.id))
      .where(eq(masterCustomers.masterId, masterId))
      .orderBy(desc(masterCustomers.attributedAt))
      .limit(200);

    const customers = rows.map((r) => ({
      id: r.id,
      username: r.username || r.displayName || `Player#${r.id}`,
      status: r.status,
      registeredAt: r.registeredAt,
      attributedAt: r.attributedAt,
    }));

    const [customerCounts] = await db
      .select({
        totalCustomers: sql<number>`count(*)::int`,
        activeCustomers: sql<number>`count(*) filter (where ${users.status} = 'active')::int`,
      })
      .from(masterCustomers)
      .innerJoin(users, eq(masterCustomers.playerId, users.id))
      .where(eq(masterCustomers.masterId, masterId));

    const [depositAgg] = await db
      .select({
        totalCompleted: sql<string>`coalesce(sum(${depositRequests.amount}), 0)::numeric(18,2)`,
        completedCount: sql<number>`count(*)::int`,
      })
      .from(depositRequests)
      .innerJoin(masterCustomers, eq(depositRequests.userId, masterCustomers.playerId))
      .where(and(eq(masterCustomers.masterId, masterId), eq(depositRequests.status, 'completed')));

    const [withdrawalAgg] = await db
      .select({
        totalCompleted: sql<string>`coalesce(sum(${withdrawalRequests.amount}) filter (where ${withdrawalRequests.status} = 'completed'), 0)::numeric(18,2)`,
        completedCount: sql<number>`count(*) filter (where ${withdrawalRequests.status} = 'completed')::int`,
        totalPending: sql<string>`coalesce(sum(${withdrawalRequests.amount}) filter (where ${withdrawalRequests.status} in ('pending', 'approved')), 0)::numeric(18,2)`,
        pendingCount: sql<number>`count(*) filter (where ${withdrawalRequests.status} in ('pending', 'approved'))::int`,
      })
      .from(withdrawalRequests)
      .innerJoin(masterCustomers, eq(withdrawalRequests.userId, masterCustomers.playerId))
      .where(eq(masterCustomers.masterId, masterId));

    const [betAgg] = await db
      .select({
        totalBettingAmount: sql<string>`coalesce(sum(${bets.totalStake}), 0)::numeric(18,2)`,
        totalBettingPayouts: sql<string>`coalesce(sum(${bets.actualPayout}) filter (where ${bets.status} = 'won'), 0)::numeric(18,2)`,
        totalBetsCount: sql<number>`count(*)::int`,
        pendingBetsCount: sql<number>`count(*) filter (where ${bets.status} = 'pending')::int`,
        wonBetsCount: sql<number>`count(*) filter (where ${bets.status} = 'won')::int`,
        lostBetsCount: sql<number>`count(*) filter (where ${bets.status} = 'lost')::int`,
        refundedBetsCount: sql<number>`count(*) filter (where ${bets.status} in ('refunded', 'cancelled'))::int`,
      })
      .from(bets)
      .innerJoin(masterCustomers, eq(bets.userId, masterCustomers.playerId))
      .where(eq(masterCustomers.masterId, masterId));

    return res.json({
      master: formatMasterProfile(req.masterAccount!),
      currency: getPlatformCurrency(),
      stats: {
        totalCustomers: customerCounts?.totalCustomers || 0,
        activeCustomers: customerCounts?.activeCustomers || 0,
        totalDepositsCompleted: toMoneyNumber(depositAgg?.totalCompleted),
        completedDepositCount: depositAgg?.completedCount || 0,
        totalWithdrawalsCompleted: toMoneyNumber(withdrawalAgg?.totalCompleted),
        completedWithdrawalCount: withdrawalAgg?.completedCount || 0,
        totalWithdrawalsPending: toMoneyNumber(withdrawalAgg?.totalPending),
        pendingWithdrawalCount: withdrawalAgg?.pendingCount || 0,
        totalBettingAmount: toMoneyNumber(betAgg?.totalBettingAmount),
        totalBettingPayouts: toMoneyNumber(betAgg?.totalBettingPayouts),
        totalBetsCount: betAgg?.totalBetsCount || 0,
        pendingBetsCount: betAgg?.pendingBetsCount || 0,
        wonBetsCount: betAgg?.wonBetsCount || 0,
        lostBetsCount: betAgg?.lostBetsCount || 0,
        refundedBetsCount: betAgg?.refundedBetsCount || 0,
      },
      customers,
    });
  } catch (error) {
    console.error('Master dashboard error:', error);
    return res.status(500).json({ error: 'Unable to load Master dashboard.' });
  }
});

masterRouter.get('/customers', requireMasterAuth, async (req: MasterAuthenticatedRequest, res) => {
  const schema = z.object({
    search: z.string().trim().max(80).optional().default(''),
    from: z.string().trim().optional(),
    to: z.string().trim().optional(),
    sortBy: z.enum(['registeredAt', 'attributedAt', 'username', 'totalDeposits', 'totalWithdrawals', 'totalBetting']).optional().default('attributedAt'),
    sortDir: z.enum(['asc', 'desc']).optional().default('desc'),
    page: z.coerce.number().int().min(1).max(500).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
  });
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid customer query parameters.' });
  }

  const { search, from, to, sortBy, sortDir, page, pageSize } = parsed.data;
  const masterId = req.masterAccount!.id;
  const { start, end } = resolveDateRange(from || to ? 'custom' : 'all', from, to);

  try {
    const baseConditions: any[] = [eq(masterCustomers.masterId, masterId)];
    if (search) {
      baseConditions.push(or(ilike(users.username, `%${search}%`), ilike(users.displayName, `%${search}%`)));
    }
    if (start) baseConditions.push(gte(masterCustomers.attributedAt, start));
    if (end) baseConditions.push(lte(masterCustomers.attributedAt, end));

    const customerRows = await db
      .select({
        playerId: users.id,
        username: users.username,
        displayName: users.displayName,
        status: users.status,
        registeredAt: users.createdAt,
        attributedAt: masterCustomers.attributedAt,
      })
      .from(masterCustomers)
      .innerJoin(users, eq(masterCustomers.playerId, users.id))
      .where(and(...baseConditions));

    const playerIds = customerRows.map((c) => c.playerId);
    const depMap = new Map<number, number>();
    const wdMap = new Map<number, number>();
    const betMap = new Map<number, number>();

    if (playerIds.length > 0) {
      const depRows = await db
        .select({
          userId: depositRequests.userId,
          total: sql<string>`coalesce(sum(${depositRequests.amount}), 0)::numeric(18,2)`,
        })
        .from(depositRequests)
        .where(and(inArray(depositRequests.userId, playerIds), eq(depositRequests.status, 'completed')))
        .groupBy(depositRequests.userId);
      for (const r of depRows) depMap.set(r.userId, toMoneyNumber(r.total));

      const wdRows = await db
        .select({
          userId: withdrawalRequests.userId,
          total: sql<string>`coalesce(sum(${withdrawalRequests.amount}), 0)::numeric(18,2)`,
        })
        .from(withdrawalRequests)
        .where(and(inArray(withdrawalRequests.userId, playerIds), eq(withdrawalRequests.status, 'completed')))
        .groupBy(withdrawalRequests.userId);
      for (const r of wdRows) wdMap.set(r.userId, toMoneyNumber(r.total));

      const betRows = await db
        .select({
          userId: bets.userId,
          total: sql<string>`coalesce(sum(${bets.totalStake}), 0)::numeric(18,2)`,
        })
        .from(bets)
        .where(inArray(bets.userId, playerIds))
        .groupBy(bets.userId);
      for (const r of betRows) betMap.set(r.userId, toMoneyNumber(r.total));
    }

    const enriched = customerRows.map((c) => ({
      username: c.username || c.displayName || `Player#${c.playerId}`,
      status: c.status,
      registeredAt: c.registeredAt,
      attributedAt: c.attributedAt,
      totalDeposits: depMap.get(c.playerId) || 0,
      totalWithdrawals: wdMap.get(c.playerId) || 0,
      totalBetting: betMap.get(c.playerId) || 0,
    }));

    const dir = sortDir === 'asc' ? 1 : -1;
    enriched.sort((a, b) => {
      if (sortBy === 'username') return a.username.localeCompare(b.username) * dir;
      if (sortBy === 'registeredAt') return (new Date(a.registeredAt).getTime() - new Date(b.registeredAt).getTime()) * dir;
      if (sortBy === 'attributedAt') return (new Date(a.attributedAt).getTime() - new Date(b.attributedAt).getTime()) * dir;
      if (sortBy === 'totalDeposits') return (a.totalDeposits - b.totalDeposits) * dir;
      if (sortBy === 'totalWithdrawals') return (a.totalWithdrawals - b.totalWithdrawals) * dir;
      return (a.totalBetting - b.totalBetting) * dir;
    });

    const total = enriched.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const offset = (page - 1) * pageSize;
    const items = enriched.slice(offset, offset + pageSize);

    return res.json({
      currency: getPlatformCurrency(),
      items,
      pagination: { page, pageSize, total, totalPages },
    });
  } catch (error) {
    console.error('Master customers list error:', error);
    return res.status(500).json({ error: 'Unable to load attributed customers.' });
  }
});

masterRouter.get('/reports/financial', requireMasterAuth, async (req: MasterAuthenticatedRequest, res) => {
  const schema = z.object({
    preset: z.enum(['today', 'yesterday', '7d', '30d', 'custom', 'all']).optional().default('30d'),
    from: z.string().trim().optional(),
    to: z.string().trim().optional(),
    search: z.string().trim().max(80).optional().default(''),
    page: z.coerce.number().int().min(1).max(500).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
  });
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid financial report filters.' });
  }

  const { preset, from, to, search, page, pageSize } = parsed.data;
  const masterId = req.masterAccount!.id;
  const { start, end } = resolveDateRange(preset, from, to);

  try {
    const custConditions: any[] = [eq(masterCustomers.masterId, masterId)];
    if (search) {
      custConditions.push(or(ilike(users.username, `%${search}%`), ilike(users.displayName, `%${search}%`)));
    }
    const customerRows = await db
      .select({
        playerId: users.id,
        username: users.username,
        displayName: users.displayName,
        status: users.status,
        registeredAt: users.createdAt,
        attributedAt: masterCustomers.attributedAt,
      })
      .from(masterCustomers)
      .innerJoin(users, eq(masterCustomers.playerId, users.id))
      .where(and(...custConditions))
      .orderBy(desc(masterCustomers.attributedAt));

    const playerIds = customerRows.map((c) => c.playerId);

    const depMap = new Map<number, { amount: number; count: number }>();
    const wdCompMap = new Map<number, { amount: number; count: number }>();
    const wdPendMap = new Map<number, { amount: number; count: number }>();
    const betMap = new Map<
      number,
      { stake: number; payout: number; total: number; pending: number; won: number; lost: number; refunded: number }
    >();

    if (playerIds.length > 0) {
      const depConds: any[] = [inArray(depositRequests.userId, playerIds), eq(depositRequests.status, 'completed')];
      if (start) depConds.push(gte(sql`coalesce(${depositRequests.completedAt}, ${depositRequests.createdAt})`, start));
      if (end) depConds.push(lte(sql`coalesce(${depositRequests.completedAt}, ${depositRequests.createdAt})`, end));

      const depRows = await db
        .select({
          userId: depositRequests.userId,
          total: sql<string>`coalesce(sum(${depositRequests.amount}), 0)::numeric(18,2)`,
          cnt: sql<number>`count(*)::int`,
        })
        .from(depositRequests)
        .where(and(...depConds))
        .groupBy(depositRequests.userId);
      for (const r of depRows) depMap.set(r.userId, { amount: toMoneyNumber(r.total), count: r.cnt });

      const wdCompConds: any[] = [inArray(withdrawalRequests.userId, playerIds), eq(withdrawalRequests.status, 'completed')];
      if (start) wdCompConds.push(gte(sql`coalesce(${withdrawalRequests.completedAt}, ${withdrawalRequests.createdAt})`, start));
      if (end) wdCompConds.push(lte(sql`coalesce(${withdrawalRequests.completedAt}, ${withdrawalRequests.createdAt})`, end));

      const wdCompRows = await db
        .select({
          userId: withdrawalRequests.userId,
          total: sql<string>`coalesce(sum(${withdrawalRequests.amount}), 0)::numeric(18,2)`,
          cnt: sql<number>`count(*)::int`,
        })
        .from(withdrawalRequests)
        .where(and(...wdCompConds))
        .groupBy(withdrawalRequests.userId);
      for (const r of wdCompRows) wdCompMap.set(r.userId, { amount: toMoneyNumber(r.total), count: r.cnt });

      const wdPendConds: any[] = [
        inArray(withdrawalRequests.userId, playerIds),
        inArray(withdrawalRequests.status, ['pending', 'approved']),
      ];
      if (start) wdPendConds.push(gte(withdrawalRequests.createdAt, start));
      if (end) wdPendConds.push(lte(withdrawalRequests.createdAt, end));

      const wdPendRows = await db
        .select({
          userId: withdrawalRequests.userId,
          total: sql<string>`coalesce(sum(${withdrawalRequests.amount}), 0)::numeric(18,2)`,
          cnt: sql<number>`count(*)::int`,
        })
        .from(withdrawalRequests)
        .where(and(...wdPendConds))
        .groupBy(withdrawalRequests.userId);
      for (const r of wdPendRows) wdPendMap.set(r.userId, { amount: toMoneyNumber(r.total), count: r.cnt });

      const betConds: any[] = [inArray(bets.userId, playerIds)];
      if (start) betConds.push(gte(bets.createdAt, start));
      if (end) betConds.push(lte(bets.createdAt, end));

      const betRows = await db
        .select({
          userId: bets.userId,
          stake: sql<string>`coalesce(sum(${bets.totalStake}), 0)::numeric(18,2)`,
          payout: sql<string>`coalesce(sum(${bets.actualPayout}) filter (where ${bets.status} = 'won'), 0)::numeric(18,2)`,
          total: sql<number>`count(*)::int`,
          pending: sql<number>`count(*) filter (where ${bets.status} = 'pending')::int`,
          won: sql<number>`count(*) filter (where ${bets.status} = 'won')::int`,
          lost: sql<number>`count(*) filter (where ${bets.status} = 'lost')::int`,
          refunded: sql<number>`count(*) filter (where ${bets.status} in ('refunded', 'cancelled'))::int`,
        })
        .from(bets)
        .where(and(...betConds))
        .groupBy(bets.userId);
      for (const r of betRows) {
        betMap.set(r.userId, {
          stake: toMoneyNumber(r.stake),
          payout: toMoneyNumber(r.payout),
          total: r.total,
          pending: r.pending,
          won: r.won,
          lost: r.lost,
          refunded: r.refunded,
        });
      }
    }

    let totalDepositsCompleted = 0;
    let completedDepositCount = 0;
    let totalWithdrawalsCompleted = 0;
    let completedWithdrawalCount = 0;
    let totalWithdrawalsPending = 0;
    let pendingWithdrawalCount = 0;
    let totalBettingAmount = 0;
    let totalBettingPayouts = 0;
    let totalBetsCount = 0;
    let pendingBetsCount = 0;
    let wonBetsCount = 0;
    let lostBetsCount = 0;
    let refundedBetsCount = 0;

    const perCustomer = customerRows.map((c) => {
      const dep = depMap.get(c.playerId) || { amount: 0, count: 0 };
      const wdc = wdCompMap.get(c.playerId) || { amount: 0, count: 0 };
      const wdp = wdPendMap.get(c.playerId) || { amount: 0, count: 0 };
      const b = betMap.get(c.playerId) || {
        stake: 0,
        payout: 0,
        total: 0,
        pending: 0,
        won: 0,
        lost: 0,
        refunded: 0,
      };

      totalDepositsCompleted += dep.amount;
      completedDepositCount += dep.count;
      totalWithdrawalsCompleted += wdc.amount;
      completedWithdrawalCount += wdc.count;
      totalWithdrawalsPending += wdp.amount;
      pendingWithdrawalCount += wdp.count;
      totalBettingAmount += b.stake;
      totalBettingPayouts += b.payout;
      totalBetsCount += b.total;
      pendingBetsCount += b.pending;
      wonBetsCount += b.won;
      lostBetsCount += b.lost;
      refundedBetsCount += b.refunded;

      return {
        username: c.username || c.displayName || `Player#${c.playerId}`,
        status: c.status,
        registeredAt: c.registeredAt,
        attributedAt: c.attributedAt,
        totalDeposits: dep.amount,
        totalWithdrawalsCompleted: wdc.amount,
        totalWithdrawalsPending: wdp.amount,
        totalBettingAmount: b.stake,
        totalBettingPayouts: b.payout,
      };
    });

    await recordMasterAudit({
      masterId,
      action: 'master.financial_report_viewed',
      details: { preset, from: from || null, to: to || null, search: search || null },
      ipAddress: getClientIp(req),
    });

    const total = perCustomer.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const offset = (page - 1) * pageSize;

    return res.json({
      currency: getPlatformCurrency(),
      range: { preset, start: start?.toISOString() || null, end: end?.toISOString() || null },
      summary: {
        totalDepositsCompleted: toMoneyNumber(totalDepositsCompleted),
        completedDepositCount,
        totalWithdrawalsCompleted: toMoneyNumber(totalWithdrawalsCompleted),
        completedWithdrawalCount,
        totalWithdrawalsPending: toMoneyNumber(totalWithdrawalsPending),
        pendingWithdrawalCount,
        totalBettingAmount: toMoneyNumber(totalBettingAmount),
        totalBettingPayouts: toMoneyNumber(totalBettingPayouts),
        netGamingResult: toMoneyNumber(totalBettingAmount - totalBettingPayouts),
        totalBetsCount,
        pendingBetsCount,
        wonBetsCount,
        lostBetsCount,
        refundedBetsCount,
      },
      customers: perCustomer.slice(offset, offset + pageSize),
      pagination: { page, pageSize, total, totalPages },
    });
  } catch (error) {
    console.error('Master financial report error:', error);
    return res.status(500).json({ error: 'Unable to load Customer Financial Reports.' });
  }
});

masterRouter.get('/betting-history', requireMasterAuth, async (req: MasterAuthenticatedRequest, res) => {
  const schema = z.object({
    username: z.string().trim().max(80).optional().default(''),
    periodId: z.string().trim().max(64).optional().default(''),
    mode: z.enum(['all', '30s', '1m', '3m', '5m']).optional().default('all'),
    status: z.enum(['all', 'pending', 'won', 'lost', 'refunded', 'cancelled']).optional().default('all'),
    from: z.string().trim().optional(),
    to: z.string().trim().optional(),
    sortBy: z.enum(['createdAt', 'totalStake', 'actualPayout']).optional().default('createdAt'),
    sortDir: z.enum(['asc', 'desc']).optional().default('desc'),
    page: z.coerce.number().int().min(1).max(500).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
  });
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid betting history filters.' });
  }

  const { username, periodId, mode, status, from, to, sortBy, sortDir, page, pageSize } = parsed.data;
  const masterId = req.masterAccount!.id;
  const { start, end } = resolveDateRange(from || to ? 'custom' : 'all', from, to);

  try {
    const conds: any[] = [eq(masterCustomers.masterId, masterId)];
    if (username) {
      conds.push(or(ilike(users.username, `%${username}%`), ilike(users.displayName, `%${username}%`)));
    }
    if (periodId) conds.push(ilike(bets.periodId, `%${periodId}%`));
    if (mode !== 'all') conds.push(eq(bets.mode, mode));
    if (status !== 'all') conds.push(eq(bets.status, status));
    if (start) conds.push(gte(bets.createdAt, start));
    if (end) conds.push(lte(bets.createdAt, end));

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(bets)
      .innerJoin(users, eq(bets.userId, users.id))
      .innerJoin(masterCustomers, eq(masterCustomers.playerId, users.id))
      .where(and(...conds));

    const orderColumn =
      sortBy === 'totalStake'
        ? bets.totalStake
        : sortBy === 'actualPayout'
        ? bets.actualPayout
        : bets.createdAt;
    const orderExpr = sortDir === 'asc' ? asc(orderColumn) : desc(orderColumn);

    const rows = await db
      .select({
        id: bets.id,
        username: users.username,
        displayName: users.displayName,
        mode: bets.mode,
        periodId: bets.periodId,
        createdAt: bets.createdAt,
        category: bets.category,
        selection: bets.selection,
        totalStake: bets.totalStake,
        status: bets.status,
        actualPayout: bets.actualPayout,
        winningNumber: gameRounds.winningNumber,
        winningColors: gameRounds.winningColors,
        winningSize: gameRounds.winningSize,
        roundStatus: gameRounds.status,
      })
      .from(bets)
      .innerJoin(users, eq(bets.userId, users.id))
      .innerJoin(masterCustomers, eq(masterCustomers.playerId, users.id))
      .leftJoin(gameRounds, eq(bets.roundId, gameRounds.id))
      .where(and(...conds))
      .orderBy(orderExpr, desc(bets.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);

    return res.json({
      currency: getPlatformCurrency(),
      items: rows.map((r) => ({
        id: r.id,
        username: r.username || r.displayName || 'Player',
        mode: r.mode,
        periodId: r.periodId,
        createdAt: r.createdAt,
        category: r.category,
        selection: r.selection,
        totalStake: toMoneyNumber(r.totalStake),
        status: r.status,
        actualPayout: toMoneyNumber(r.actualPayout),
        roundResult: {
          winningNumber: r.winningNumber,
          winningColors: r.winningColors,
          winningSize: r.winningSize,
          status: r.roundStatus || 'open',
        },
      })),
      pagination: {
        page,
        pageSize,
        total: total || 0,
        totalPages: Math.max(1, Math.ceil((total || 0) / pageSize)),
      },
    });
  } catch (error) {
    console.error('Master betting history error:', error);
    return res.status(500).json({ error: 'Unable to load customer betting history.' });
  }
});

masterRouter.get('/game-results', requireMasterAuth, async (req: MasterAuthenticatedRequest, res) => {
  const schema = z.object({
    mode: z.enum(['all', '30s', '1m', '3m', '5m']).optional().default('all'),
    periodId: z.string().trim().max(64).optional().default(''),
    from: z.string().trim().optional(),
    to: z.string().trim().optional(),
    page: z.coerce.number().int().min(1).max(500).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
  });
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid game results filters.' });
  }

  const { mode, periodId, from, to, page, pageSize } = parsed.data;
  const { start, end } = resolveDateRange(from || to ? 'custom' : 'all', from, to);

  try {
    const conds: any[] = [eq(gameRounds.status, 'settled')];
    if (mode !== 'all') conds.push(eq(gameRounds.mode, mode));
    if (periodId) conds.push(ilike(gameRounds.periodId, `%${periodId}%`));
    if (start) conds.push(gte(sql`coalesce(${gameRounds.settledAt}, ${gameRounds.endsAt})`, start));
    if (end) conds.push(lte(sql`coalesce(${gameRounds.settledAt}, ${gameRounds.endsAt})`, end));

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(gameRounds)
      .where(and(...conds));

    const rows = await db
      .select({
        id: gameRounds.id,
        mode: gameRounds.mode,
        periodId: gameRounds.periodId,
        settledAt: gameRounds.settledAt,
        endsAt: gameRounds.endsAt,
        winningNumber: gameRounds.winningNumber,
        winningColors: gameRounds.winningColors,
        winningSize: gameRounds.winningSize,
        status: gameRounds.status,
      })
      .from(gameRounds)
      .where(and(...conds))
      .orderBy(desc(gameRounds.endsAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize);

    return res.json({
      items: rows.map((r) => ({
        id: r.id,
        mode: r.mode,
        periodId: r.periodId,
        resultAt: r.settledAt || r.endsAt,
        winningNumber: r.winningNumber,
        winningColors: r.winningColors,
        winningSize: r.winningSize,
        status: r.status,
      })),
      pagination: {
        page,
        pageSize,
        total: total || 0,
        totalPages: Math.max(1, Math.ceil((total || 0) / pageSize)),
      },
    });
  } catch (error) {
    console.error('Master game results error:', error);
    return res.status(500).json({ error: 'Unable to load official game results.' });
  }
});

masterRouter.get('/referral-network', requireMasterAuth, async (req: MasterAuthenticatedRequest, res) => {
  const master = req.masterAccount!;
  try {
    const report = await getMaster1NetworkReport({
      masterId: master.id,
      search: String(req.query.search || ''),
      level: String(req.query.level || 'all'),
      status: String(req.query.status || 'all'),
      relation: (String(req.query.relation || 'all') as 'all' | 'direct' | 'indirect'),
      dateFrom: String(req.query.dateFrom || ''),
      dateTo: String(req.query.dateTo || ''),
    });
    return res.json(report);
  } catch (error: any) {
    console.error('Master referral network error:', error);
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Unable to load referral network.' });
  }
});

masterRouter.get(
  '/referral-network/customer/:playerId',
  requireMasterAuth,
  async (req: MasterAuthenticatedRequest, res) => {
    const master = req.masterAccount!;
    const playerId = parseInt(req.params.playerId, 10);
    if (!Number.isInteger(playerId)) {
      return res.status(400).json({ error: 'Invalid customer ID.' });
    }
    try {
      const full = await getMaster1NetworkReport({ masterId: master.id });
      const customer = full.items.find((c) => c.playerId === playerId);
      if (!customer) {
        return res.status(404).json({ error: 'Customer not found in your referral network.' });
      }
      const downstream = full.items.filter((c) => c.immediateInviterId === playerId);
      return res.json({ customer, downstream });
    } catch (error) {
      console.error('Master referral customer detail error:', error);
      return res.status(500).json({ error: 'Unable to load customer referral details.' });
    }
  }
);

masterRouter.post('/change-password', requireMasterAuth, async (req: MasterAuthenticatedRequest, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1, 'Current password is required.'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
    confirmPassword: z.string().min(8).max(128).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password payload.' });
  }

  const { currentPassword, newPassword, confirmPassword } = parsed.data;
  if (confirmPassword !== undefined && newPassword !== confirmPassword) {
    return res.status(400).json({ error: 'Passwords do not match.' });
  }
  if (!/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
    return res.status(400).json({ error: 'New password must include both letters and numbers.' });
  }
  if (!verifyPassword(currentPassword, req.masterAccount!.passwordHash)) {
    return res.status(400).json({ error: 'Current password is incorrect.' });
  }

  try {
    await db
      .update(masterAccounts)
      .set({
        passwordHash: hashPassword(newPassword),
        updatedAt: new Date(),
      })
      .where(eq(masterAccounts.id, req.masterAccount!.id));

    await recordMasterAudit({
      masterId: req.masterAccount!.id,
      action: 'master.password_changed',
      ipAddress: getClientIp(req),
    });

    return res.json({ message: 'Master password updated successfully.' });
  } catch (error) {
    console.error('Master change password error:', error);
    return res.status(500).json({ error: 'Unable to update password.' });
  }
});

// =========================================================================
// 2. ADMIN PANEL MASTER 1 MANAGEMENT ROUTES (/api/admin/masters/*)
// =========================================================================
export const masterAdminRouter = Router();

masterAdminRouter.use(requireAuth, requireAdmin(['super_admin', 'admin']));

function generateMasterInviteCode(): string {
  return `m${crypto.randomBytes(4).toString('hex').slice(0, 7)}`;
}

masterAdminRouter.get('/', async (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  try {
    const allMasters = await db
      .select()
      .from(masterAccounts)
      .orderBy(desc(masterAccounts.createdAt));

    const filtered = search
      ? allMasters.filter(
          (m) =>
            m.username.toLowerCase().includes(search) ||
            m.inviteCode.toLowerCase().includes(search)
        )
      : allMasters;

    const countsRows = await db
      .select({
        masterId: masterCustomers.masterId,
        totalCustomers: sql<number>`count(*)::int`,
        activeCustomers: sql<number>`count(*) filter (where ${users.status} = 'active')::int`,
      })
      .from(masterCustomers)
      .innerJoin(users, eq(masterCustomers.playerId, users.id))
      .groupBy(masterCustomers.masterId);

    const countsMap = new Map(countsRows.map((c) => [c.masterId, c]));

    return res.json({
      items: filtered.map((m) => {
        const counts = countsMap.get(m.id);
        return {
          ...formatMasterProfile(m),
          totalCustomers: counts?.totalCustomers || 0,
          activeCustomers: counts?.activeCustomers || 0,
        };
      }),
    });
  } catch (error) {
    console.error('Admin list masters error:', error);
    return res.status(500).json({ error: 'Unable to load Master 1 accounts.' });
  }
});

masterAdminRouter.get('/audit-logs', async (_req, res) => {
  try {
    const rows = await db
      .select({
        log: masterAuditLogs,
        adminUsername: users.username,
        masterUsername: masterAccounts.username,
      })
      .from(masterAuditLogs)
      .leftJoin(users, eq(masterAuditLogs.adminId, users.id))
      .leftJoin(masterAccounts, eq(masterAuditLogs.masterId, masterAccounts.id))
      .orderBy(desc(masterAuditLogs.createdAt))
      .limit(100);

    return res.json({
      items: rows.map((r) => ({
        ...r.log,
        adminUsername: r.adminUsername,
        masterUsername: r.masterUsername,
      })),
    });
  } catch (error) {
    console.error('Admin master audit logs error:', error);
    return res.status(500).json({ error: 'Unable to load Master audit logs.' });
  }
});

masterAdminRouter.post('/', async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    username: z
      .string()
      .trim()
      .min(3, 'Master username must be at least 3 characters.')
      .max(32)
      .regex(/^[A-Za-z0-9_.-]+$/, 'Username may contain only letters, numbers, _, ., and -.'),
    password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
    confirmPassword: z.string().min(8).max(128),
    inviteCode: z
      .string()
      .trim()
      .min(4, 'Invitation code must be at least 4 characters.')
      .max(24)
      .regex(/^[A-Za-z0-9_-]+$/, 'Invitation code may contain only letters, numbers, _, and -.')
      .optional()
      .or(z.literal('')),
    status: z.enum(['active', 'disabled']).default('active'),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Master account data.' });
  }

  const d = parsed.data;
  if (d.password !== d.confirmPassword) {
    return res.status(400).json({ error: 'Passwords do not match.' });
  }
  if (!/[A-Za-z]/.test(d.password) || !/[0-9]/.test(d.password)) {
    return res.status(400).json({ error: 'Password must include both letters and numbers.' });
  }

  const finalCode = (d.inviteCode || generateMasterInviteCode()).trim();

  try {
    const [dupMaster] = await db
      .select({ id: masterAccounts.id, username: masterAccounts.username, inviteCode: masterAccounts.inviteCode })
      .from(masterAccounts)
      .where(
        or(
          sql`LOWER(${masterAccounts.username}) = LOWER(${d.username})`,
          sql`LOWER(${masterAccounts.inviteCode}) = LOWER(${finalCode})`
        )
      )
      .limit(1);

    if (dupMaster) {
      if (dupMaster.username.toLowerCase() === d.username.toLowerCase()) {
        return res.status(409).json({ error: 'A Master account with this username already exists.' });
      }
      return res.status(409).json({ error: 'This invitation code is already assigned to another Master.' });
    }

    const [dupUserCode] = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`LOWER(${users.inviteCode}) = LOWER(${finalCode})`)
      .limit(1);
    if (dupUserCode) {
      return res.status(409).json({ error: 'This invitation code conflicts with an existing player referral code.' });
    }

    const [created] = await db
      .insert(masterAccounts)
      .values({
        username: d.username,
        passwordHash: hashPassword(d.password),
        inviteCode: finalCode,
        status: d.status,
        createdByAdminId: req.authUser!.id,
      })
      .returning();

    await recordMasterAudit({
      adminId: req.authUser!.id,
      masterId: created.id,
      action: 'master.created',
      details: { username: created.username, inviteCode: created.inviteCode, status: created.status },
      ipAddress: getClientIp(req),
    });

    return res.status(201).json({
      master: {
        ...formatMasterProfile(created),
        totalCustomers: 0,
        activeCustomers: 0,
      },
    });
  } catch (error) {
    console.error('Admin create master error:', error);
    return res.status(500).json({ error: 'Unable to create Master 1 account.' });
  }
});

masterAdminRouter.get('/:id/customers', async (req, res) => {
  const masterId = parseInt(req.params.id, 10);
  if (!Number.isInteger(masterId)) {
    return res.status(400).json({ error: 'Invalid Master ID.' });
  }

  try {
    const [master] = await db
      .select()
      .from(masterAccounts)
      .where(eq(masterAccounts.id, masterId))
      .limit(1);
    if (!master) {
      return res.status(404).json({ error: 'Master account not found.' });
    }

    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        email: users.email,
        status: users.status,
        registeredAt: users.createdAt,
        inviteCodeUsed: masterCustomers.inviteCodeUsed,
        attributedAt: masterCustomers.attributedAt,
      })
      .from(masterCustomers)
      .innerJoin(users, eq(masterCustomers.playerId, users.id))
      .where(eq(masterCustomers.masterId, masterId))
      .orderBy(desc(masterCustomers.attributedAt))
      .limit(200);

    return res.json({
      master: formatMasterProfile(master),
      items: rows,
    });
  } catch (error) {
    console.error('Admin master customers error:', error);
    return res.status(500).json({ error: 'Unable to load Master customers.' });
  }
});

masterAdminRouter.get('/:id/referral-network', async (req, res) => {
  const masterId = parseInt(req.params.id, 10);
  if (!Number.isInteger(masterId)) {
    return res.status(400).json({ error: 'Invalid Master ID.' });
  }
  try {
    const report = await getMaster1NetworkReport({
      masterId,
      search: String(req.query.search || ''),
      level: String(req.query.level || 'all'),
      status: String(req.query.status || 'all'),
      relation: (String(req.query.relation || 'all') as 'all' | 'direct' | 'indirect'),
      dateFrom: String(req.query.dateFrom || ''),
      dateTo: String(req.query.dateTo || ''),
    });
    return res.json(report);
  } catch (error: any) {
    console.error('Admin master referral network error:', error);
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Unable to load Master referral network.' });
  }
});

masterAdminRouter.patch('/:id', async (req: AuthenticatedRequest, res) => {
  const masterId = parseInt(req.params.id, 10);
  if (!Number.isInteger(masterId)) {
    return res.status(400).json({ error: 'Invalid Master ID.' });
  }

  const schema = z.object({
    inviteCode: z
      .string()
      .trim()
      .min(4)
      .max(24)
      .regex(/^[A-Za-z0-9_-]+$/, 'Invitation code may contain only letters, numbers, _, and -.')
      .optional(),
    status: z.enum(['active', 'disabled', 'suspended']).optional(),
    newPassword: z.string().min(8).max(128).optional(),
    confirmPassword: z.string().min(8).max(128).optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
  }

  const d = parsed.data;
  if (d.newPassword !== undefined) {
    if (d.confirmPassword !== undefined && d.newPassword !== d.confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }
    if (!/[A-Za-z]/.test(d.newPassword) || !/[0-9]/.test(d.newPassword)) {
      return res.status(400).json({ error: 'Password must include both letters and numbers.' });
    }
  }

  try {
    const [existing] = await db
      .select()
      .from(masterAccounts)
      .where(eq(masterAccounts.id, masterId))
      .limit(1);
    if (!existing) {
      return res.status(404).json({ error: 'Master account not found.' });
    }

    const updates: Partial<typeof masterAccounts.$inferInsert> = {
      updatedAt: new Date(),
    };
    const actions: string[] = [];

    if (d.inviteCode !== undefined && d.inviteCode.toLowerCase() !== existing.inviteCode.toLowerCase()) {
      const [dupMasterCode] = await db
        .select({ id: masterAccounts.id })
        .from(masterAccounts)
        .where(
          and(
            sql`LOWER(${masterAccounts.inviteCode}) = LOWER(${d.inviteCode})`,
            sql`${masterAccounts.id} <> ${masterId}`
          )
        )
        .limit(1);
      if (dupMasterCode) {
        return res.status(409).json({ error: 'This invitation code is already in use by another Master.' });
      }
      const [dupUserCode] = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`LOWER(${users.inviteCode}) = LOWER(${d.inviteCode})`)
        .limit(1);
      if (dupUserCode) {
        return res.status(409).json({ error: 'This invitation code conflicts with an existing player referral code.' });
      }
      updates.inviteCode = d.inviteCode;
      actions.push('master.invite_code_changed');
    }

    if (d.status !== undefined && d.status !== existing.status) {
      updates.status = d.status;
      actions.push('master.status_changed');
    }

    if (d.newPassword !== undefined) {
      updates.passwordHash = hashPassword(d.newPassword);
      actions.push('master.password_reset');
    }

    const [updated] = await db
      .update(masterAccounts)
      .set(updates)
      .where(eq(masterAccounts.id, masterId))
      .returning();

    if (d.status && d.status !== 'active') {
      await db.delete(masterSessions).where(eq(masterSessions.masterId, masterId));
    }

    for (const act of actions) {
      await recordMasterAudit({
        adminId: req.authUser!.id,
        masterId,
        action: act,
        details: {
          inviteCode: updated.inviteCode,
          status: updated.status,
        },
        ipAddress: getClientIp(req),
      });
    }

    return res.json({ master: formatMasterProfile(updated) });
  } catch (error) {
    console.error('Admin update master error:', error);
    return res.status(500).json({ error: 'Unable to update Master 1 account.' });
  }
});
