import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import { and, desc, eq, gt, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  masterAccounts,
  masterAuditLogs,
  masterCustomers,
  masterSessions,
  users,
} from '../../db/schema.ts';
import {
  createRateLimiter,
  generateSessionToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../crypto.ts';
import { requireAuth, requireAdmin, type AuthenticatedRequest } from '../auth.ts';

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

masterRouter.get('/dashboard', requireMasterAuth, async (req: MasterAuthenticatedRequest, res) => {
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
      .where(eq(masterCustomers.masterId, req.masterAccount!.id))
      .orderBy(desc(masterCustomers.attributedAt))
      .limit(200);

    const customers = rows.map((r) => ({
      id: r.id,
      username: r.username || r.displayName || `Player#${r.id}`,
      status: r.status,
      registeredAt: r.registeredAt,
    }));

    const totalCustomers = customers.length;
    const activeCustomers = customers.filter((c) => c.status === 'active').length;

    return res.json({
      master: formatMasterProfile(req.masterAccount!),
      stats: {
        totalCustomers,
        activeCustomers,
      },
      customers,
    });
  } catch (error) {
    console.error('Master dashboard error:', error);
    return res.status(500).json({ error: 'Unable to load Master dashboard.' });
  }
});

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
