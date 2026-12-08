import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, ilike, inArray, lte, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  bankAccounts,
  crmCustomerAssignments,
  crmCustomerNotes,
  crmCustomerTags,
  crmDashboardPreferences,
  crmSettings,
  crmTasks,
  depositRequests,
  playerUsdtWallets,
  supportMessages,
  supportTickets,
  users,
  wallets,
  withdrawalRequests,
} from '../../db/schema.ts';
import { requireAdmin, requireAuth, type AuthenticatedRequest } from '../auth.ts';
import { generateRef } from '../crypto.ts';
import { recordAuditLog, reconcileWalletLedger } from '../ledger.ts';

export const crmRouter = Router();
crmRouter.use(requireAuth);

const CRM_ALL_ROLES = ['super_admin', 'admin', 'finance', 'support', 'compliance', 'read_only'];
const CRM_WRITE_ROLES = ['super_admin', 'admin', 'finance', 'support', 'compliance'];
const CRM_FINANCE_ROLES = ['super_admin', 'finance'];

const FORBIDDEN_TAG_PATTERNS = /vip_loss|chase|high_loser|exploit|target_deposit|vulnerable_spender/i;

function maskEmail(email: string | null | undefined): string {
  if (!email) return '—';
  const parts = email.split('@');
  if (parts.length !== 2) return '***';
  const local = parts[0];
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${parts[1]}`;
}

function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '—';
  const clean = phone.trim();
  if (clean.length <= 4) return '****';
  return `***${clean.slice(-4)}`;
}

function parseDateBounds(fromRaw: unknown, toRaw: unknown): { from: Date | null; to: Date | null } {
  const fStr = String(fromRaw || '').trim();
  const tStr = String(toRaw || '').trim();
  const from = fStr && !Number.isNaN(Date.parse(fStr)) ? new Date(fStr) : null;
  const to = tStr && !Number.isNaN(Date.parse(tStr)) ? new Date(tStr) : null;
  if (to) to.setHours(23, 59, 59, 999);
  return { from, to };
}

// =========================================================================
// 1. CRM DASHBOARD OVERVIEW & ANALYTICS
// =========================================================================
crmRouter.get('/overview', requireAdmin(CRM_ALL_ROLES), async (req: AuthenticatedRequest, res) => {
  const { from, to } = parseDateBounds(req.query.from, req.query.to);
  const canSeeFinance = CRM_FINANCE_ROLES.includes(req.authUser!.role);

  try {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const weekStart = new Date(todayStart);
    weekStart.setDate(weekStart.getDate() - 6);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);

    const playerCond = sql`${users.role} IN ('player', 'agent')`;
    const depDateCond = [
      from ? gte(depositRequests.createdAt, from) : undefined,
      to ? lte(depositRequests.createdAt, to) : undefined,
    ].filter(Boolean) as any[];
    const wdDateCond = [
      from ? gte(withdrawalRequests.createdAt, from) : undefined,
      to ? lte(withdrawalRequests.createdAt, to) : undefined,
    ].filter(Boolean) as any[];

    const [allPlayers, allDeposits, allWithdrawals, allTickets, allTasks] = await Promise.all([
      db
        .select({
          id: users.id,
          status: users.status,
          isVerified: users.isVerified,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(playerCond),
      db
        .select({
          id: depositRequests.id,
          amount: depositRequests.amount,
          status: depositRequests.status,
          createdAt: depositRequests.createdAt,
        })
        .from(depositRequests)
        .where(depDateCond.length ? and(...depDateCond) : undefined),
      db
        .select({
          id: withdrawalRequests.id,
          amount: withdrawalRequests.amount,
          status: withdrawalRequests.status,
          isSandbox: withdrawalRequests.isSandbox,
          method: withdrawalRequests.method,
          createdAt: withdrawalRequests.createdAt,
        })
        .from(withdrawalRequests)
        .where(wdDateCond.length ? and(...wdDateCond) : undefined),
      db
        .select({
          id: supportTickets.id,
          category: supportTickets.category,
          status: supportTickets.status,
          createdAt: supportTickets.createdAt,
          updatedAt: supportTickets.updatedAt,
        })
        .from(supportTickets),
      db
        .select({
          id: crmTasks.id,
          status: crmTasks.status,
          dueAt: crmTasks.dueAt,
        })
        .from(crmTasks),
    ]);

    const totalCustomers = allPlayers.length;
    const newToday = allPlayers.filter((p) => new Date(p.createdAt) >= todayStart).length;
    const newThisWeek = allPlayers.filter((p) => new Date(p.createdAt) >= weekStart).length;
    const newThisMonth = allPlayers.filter((p) => new Date(p.createdAt) >= monthStart).length;
    const activeAccounts = allPlayers.filter((p) => p.status === 'active').length;
    const suspendedAccounts = allPlayers.filter((p) => p.status === 'suspended').length;
    const verifiedAccounts = allPlayers.filter((p) => Boolean(p.isVerified)).length;
    const unverifiedAccounts = totalCustomers - verifiedAccounts;
    const pendingReviews = allPlayers.filter((p) =>
      ['pending_approval', 'pending_verification'].includes(p.status)
    ).length;

    const sum = (arr: { amount: string }[]) =>
      arr.reduce((acc, r) => acc + (parseFloat(r.amount || '0') || 0), 0);

    const completedDeps = allDeposits.filter((d) => d.status === 'completed');
    const pendingDeps = allDeposits.filter((d) =>
      ['pending', 'awaiting_verification', 'approved'].includes(d.status)
    );
    const completedWds = allWithdrawals.filter((w) => w.status === 'completed');
    const pendingWds = allWithdrawals.filter((w) =>
      ['pending', 'approved', 'processing'].includes(w.status)
    );

    const openTickets = allTickets.filter((t) => !['resolved', 'closed'].includes(t.status)).length;
    const resolvedTickets = allTickets.filter((t) => ['resolved', 'closed'].includes(t.status)).length;
    const pendingTasks = allTasks.filter((t) => ['open', 'in_progress'].includes(t.status)).length;
    const overdueTasks = allTasks.filter(
      (t) => ['open', 'in_progress'].includes(t.status) && t.dueAt && new Date(t.dueAt) < now
    ).length;

    // Daily time-series for registrations, deposits, withdrawals
    const dailyMap = new Map<
      string,
      {
        date: string;
        registrations: number;
        completedDeposits: number;
        completedWithdrawalsReal: number;
        completedWithdrawalsSandbox: number;
      }
    >();
    const ensureDay = (d: Date) => {
      const key = d.toISOString().slice(0, 10);
      if (!dailyMap.has(key)) {
        dailyMap.set(key, {
          date: key,
          registrations: 0,
          completedDeposits: 0,
          completedWithdrawalsReal: 0,
          completedWithdrawalsSandbox: 0,
        });
      }
      return dailyMap.get(key)!;
    };

    for (const p of allPlayers) {
      const dt = new Date(p.createdAt);
      if ((!from || dt >= from) && (!to || dt <= to)) {
        ensureDay(dt).registrations += 1;
      }
    }
    if (canSeeFinance) {
      for (const d of completedDeps) {
        ensureDay(new Date(d.createdAt)).completedDeposits += parseFloat(d.amount || '0') || 0;
      }
      for (const w of completedWds) {
        const b = ensureDay(new Date(w.createdAt));
        if (w.isSandbox) b.completedWithdrawalsSandbox += parseFloat(w.amount || '0') || 0;
        else b.completedWithdrawalsReal += parseFloat(w.amount || '0') || 0;
      }
    }

    // Ticket category & status breakdown
    const ticketByStatus: Record<string, number> = {};
    const ticketByCategory: Record<string, number> = {};
    let totalResolveMs = 0;
    let resolvedCountForAvg = 0;
    for (const t of allTickets) {
      ticketByStatus[t.status] = (ticketByStatus[t.status] || 0) + 1;
      ticketByCategory[t.category] = (ticketByCategory[t.category] || 0) + 1;
      if (['resolved', 'closed'].includes(t.status) && t.updatedAt && t.createdAt) {
        const diff = new Date(t.updatedAt).getTime() - new Date(t.createdAt).getTime();
        if (diff >= 0) {
          totalResolveMs += diff;
          resolvedCountForAvg += 1;
        }
      }
    }

    const avgResolutionHours =
      resolvedCountForAvg > 0 ? Number((totalResolveMs / resolvedCountForAvg / 3600000).toFixed(1)) : 0;

    return res.json({
      financeAuthorized: canSeeFinance,
      kpis: {
        totalCustomers,
        newToday,
        newThisWeek,
        newThisMonth,
        activeAccounts,
        suspendedAccounts,
        verifiedAccounts,
        unverifiedAccounts,
        pendingReviews,
        openTickets,
        resolvedTickets,
        pendingTasks,
        overdueTasks,
        avgResolutionHours,
        totalCompletedDeposits: canSeeFinance ? sum(completedDeps).toFixed(2) : null,
        pendingDepositsAmount: canSeeFinance ? sum(pendingDeps).toFixed(2) : null,
        totalCompletedWithdrawalsReal: canSeeFinance
          ? sum(completedWds.filter((w) => !w.isSandbox)).toFixed(2)
          : null,
        totalCompletedWithdrawalsSandbox: canSeeFinance
          ? sum(completedWds.filter((w) => w.isSandbox)).toFixed(2)
          : null,
        pendingWithdrawalsReal: canSeeFinance
          ? sum(pendingWds.filter((w) => !w.isSandbox)).toFixed(2)
          : null,
        pendingWithdrawalsSandbox: canSeeFinance
          ? sum(pendingWds.filter((w) => w.isSandbox)).toFixed(2)
          : null,
      },
      timeSeries: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      ticketByStatus,
      ticketByCategory,
    });
  } catch (error) {
    console.error('CRM overview error:', error);
    return res.status(500).json({ error: 'Unable to load CRM overview.' });
  }
});

// =========================================================================
// 2. AUTHORIZED STAFF LIST
// =========================================================================
crmRouter.get('/staff', requireAdmin(CRM_ALL_ROLES), async (_req, res) => {
  try {
    const items = await db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        role: users.role,
        status: users.status,
      })
      .from(users)
      .where(sql`${users.role} IN ('super_admin', 'admin', 'finance', 'support', 'compliance')`)
      .orderBy(users.id);
    return res.json({ items });
  } catch (error) {
    console.error('CRM staff list error:', error);
    return res.status(500).json({ error: 'Unable to load staff list.' });
  }
});

// =========================================================================
// 3. CUSTOMER MANAGEMENT TABLE (SEARCH, FILTER, SORT, PAGINATE)
// =========================================================================
crmRouter.get('/customers', requireAdmin(CRM_ALL_ROLES), async (req: AuthenticatedRequest, res) => {
  const canSeeFinance = CRM_FINANCE_ROLES.includes(req.authUser!.role);
  const search = String(req.query.search || '').trim().toLowerCase();
  const statusFilter = String(req.query.status || 'all').toLowerCase();
  const verifiedFilter = String(req.query.verified || 'all').toLowerCase();
  const tagFilter = String(req.query.tag || '').trim().toLowerCase();
  const newOnly = String(req.query.newOnly || 'false') === 'true';
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const pageSize = Math.min(50, Math.max(5, parseInt(String(req.query.pageSize || '15'), 10) || 15));
  const { from, to } = parseDateBounds(req.query.from, req.query.to);

  try {
    const [playerRows, tagRows, assignRows, staffRows, depRows, wdRows] = await Promise.all([
      db
        .select({
          user: {
            id: users.id,
            uid: users.uid,
            username: users.username,
            displayName: users.displayName,
            email: users.email,
            phone: users.phone,
            countryCode: users.countryCode,
            jurisdictionCode: users.jurisdictionCode,
            status: users.status,
            isVerified: users.isVerified,
            lastLoginAt: users.lastLoginAt,
            createdAt: users.createdAt,
          },
          wallet: wallets,
        })
        .from(users)
        .leftJoin(wallets, eq(users.id, wallets.userId))
        .where(sql`${users.role} IN ('player', 'agent')`)
        .orderBy(desc(users.createdAt)),
      db.select().from(crmCustomerTags),
      db.select().from(crmCustomerAssignments),
      db
        .select({ id: users.id, username: users.username, displayName: users.displayName, role: users.role })
        .from(users)
        .where(sql`${users.role} IN ('super_admin', 'admin', 'finance', 'support', 'compliance')`),
      canSeeFinance
        ? db
            .select({
              userId: depositRequests.userId,
              amount: depositRequests.amount,
              status: depositRequests.status,
            })
            .from(depositRequests)
        : Promise.resolve([]),
      canSeeFinance
        ? db
            .select({
              userId: withdrawalRequests.userId,
              amount: withdrawalRequests.amount,
              status: withdrawalRequests.status,
              isSandbox: withdrawalRequests.isSandbox,
            })
            .from(withdrawalRequests)
        : Promise.resolve([]),
    ]);

    const staffMap = new Map(staffRows.map((s) => [s.id, s]));
    const tagsByUser = new Map<number, { tag: string; category: string }[]>();
    for (const t of tagRows) {
      if (!tagsByUser.has(t.userId)) tagsByUser.set(t.userId, []);
      tagsByUser.get(t.userId)!.push({ tag: t.tag, category: t.category });
    }
    const assignByUser = new Map(assignRows.map((a) => [a.userId, a]));

    const weekAgo = new Date(Date.now() - 7 * 86400000);

    const enriched = playerRows
      .map((r) => {
        const u = r.user;
        const uTags = tagsByUser.get(u.id) || [];
        const assign = assignByUser.get(u.id);
        const staff = assign?.assignedStaffId ? staffMap.get(assign.assignedStaffId) : null;

        let completedDeposits = 0;
        let completedWithdrawalsReal = 0;
        let completedWithdrawalsSandbox = 0;
        let pendingWithdrawals = 0;

        if (canSeeFinance) {
          for (const d of depRows as any[]) {
            if (d.userId === u.id && d.status === 'completed') {
              completedDeposits += parseFloat(d.amount || '0') || 0;
            }
          }
          for (const w of wdRows as any[]) {
            if (w.userId === u.id) {
              const amt = parseFloat(w.amount || '0') || 0;
              if (w.status === 'completed') {
                if (w.isSandbox) completedWithdrawalsSandbox += amt;
                else completedWithdrawalsReal += amt;
              } else if (['pending', 'approved', 'processing'].includes(w.status)) {
                pendingWithdrawals += amt;
              }
            }
          }
        }

        return {
          id: u.id,
          uid: u.uid,
          username: u.username || u.displayName || `user_${u.id}`,
          displayName: u.displayName,
          emailMasked: maskEmail(u.email),
          phoneMasked: maskPhone(u.phone),
          countryCode: u.jurisdictionCode || u.countryCode,
          status: u.status,
          isVerified: u.isVerified,
          lastLoginAt: u.lastLoginAt,
          createdAt: u.createdAt,
          tags: uTags,
          assignedStaff: staff
            ? { id: staff.id, name: staff.displayName || staff.username, role: staff.role }
            : null,
          finance: canSeeFinance
            ? {
                completedDeposits: completedDeposits.toFixed(2),
                completedWithdrawalsReal: completedWithdrawalsReal.toFixed(2),
                completedWithdrawalsSandbox: completedWithdrawalsSandbox.toFixed(2),
                pendingWithdrawals: pendingWithdrawals.toFixed(2),
                availableBalance: r.wallet?.availableBalance || '0.00',
              }
            : null,
        };
      })
      .filter((c) => {
        if (newOnly && new Date(c.createdAt) < weekAgo) return false;
        if (from && new Date(c.createdAt) < from) return false;
        if (to && new Date(c.createdAt) > to) return false;
        if (statusFilter !== 'all' && c.status !== statusFilter) return false;
        if (verifiedFilter === 'verified' && !c.isVerified) return false;
        if (verifiedFilter === 'unverified' && c.isVerified) return false;
        if (tagFilter && !c.tags.some((t) => t.tag.toLowerCase() === tagFilter)) return false;
        if (search) {
          return (
            String(c.id).includes(search) ||
            c.username.toLowerCase().includes(search) ||
            String(c.displayName || '').toLowerCase().includes(search) ||
            c.emailMasked.toLowerCase().includes(search)
          );
        }
        return true;
      });

    const total = enriched.length;
    const items = enriched.slice((page - 1) * pageSize, page * pageSize);

    return res.json({
      financeAuthorized: canSeeFinance,
      total,
      page,
      pageSize,
      items,
    });
  } catch (error) {
    console.error('CRM customers error:', error);
    return res.status(500).json({ error: 'Unable to load CRM customers.' });
  }
});

// =========================================================================
// 4. CUSTOMER 360 PROFILE
// =========================================================================
crmRouter.get('/customers/:id/360', requireAdmin(CRM_ALL_ROLES), async (req: AuthenticatedRequest, res) => {
  const userId = parseInt(req.params.id, 10);
  if (!Number.isInteger(userId)) return res.status(400).json({ error: 'Invalid customer ID.' });

  const canSeeFinance = CRM_FINANCE_ROLES.includes(req.authUser!.role);

  try {
    const [player] = await db
      .select({
        id: users.id,
        uid: users.uid,
        username: users.username,
        displayName: users.displayName,
        email: users.email,
        phone: users.phone,
        countryCode: users.countryCode,
        jurisdictionCode: users.jurisdictionCode,
        role: users.role,
        status: users.status,
        isVerified: users.isVerified,
        ageConfirmed: users.ageConfirmed,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(and(eq(users.id, userId), sql`${users.role} IN ('player', 'agent')`))
      .limit(1);

    if (!player) return res.status(404).json({ error: 'Customer not found.' });

    const [
      walletRow,
      tagRows,
      assignRow,
      noteRows,
      taskRows,
      ticketRows,
      auditRows,
      depRows,
      wdRows,
      bankRows,
      usdtRows,
      reconciliation,
    ] = await Promise.all([
      canSeeFinance
        ? db.select().from(wallets).where(eq(wallets.userId, userId)).limit(1)
        : Promise.resolve([]),
      db.select().from(crmCustomerTags).where(eq(crmCustomerTags.userId, userId)),
      db.select().from(crmCustomerAssignments).where(eq(crmCustomerAssignments.userId, userId)).limit(1),
      db
        .select()
        .from(crmCustomerNotes)
        .where(eq(crmCustomerNotes.userId, userId))
        .orderBy(desc(crmCustomerNotes.createdAt))
        .limit(50),
      db
        .select()
        .from(crmTasks)
        .where(eq(crmTasks.userId, userId))
        .orderBy(desc(crmTasks.createdAt))
        .limit(30),
      db
        .select()
        .from(supportTickets)
        .where(eq(supportTickets.userId, userId))
        .orderBy(desc(supportTickets.createdAt))
        .limit(30),
      db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          entityType: auditLogs.entityType,
          entityId: auditLogs.entityId,
          actorEmail: auditLogs.actorEmail,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(eq(auditLogs.actorUserId, userId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(40),
      canSeeFinance
        ? db
            .select()
            .from(depositRequests)
            .where(eq(depositRequests.userId, userId))
            .orderBy(desc(depositRequests.createdAt))
            .limit(50)
        : Promise.resolve([]),
      canSeeFinance
        ? db
            .select({
              id: withdrawalRequests.id,
              orderRef: withdrawalRequests.orderRef,
              method: withdrawalRequests.method,
              destinationMasked: withdrawalRequests.destinationMasked,
              amount: withdrawalRequests.amount,
              feeAmount: withdrawalRequests.feeAmount,
              netAmount: withdrawalRequests.netAmount,
              currency: withdrawalRequests.currency,
              isSandbox: withdrawalRequests.isSandbox,
              status: withdrawalRequests.status,
              rejectionReason: withdrawalRequests.rejectionReason,
              payoutReference: withdrawalRequests.payoutReference,
              createdAt: withdrawalRequests.createdAt,
              completedAt: withdrawalRequests.completedAt,
            })
            .from(withdrawalRequests)
            .where(eq(withdrawalRequests.userId, userId))
            .orderBy(desc(withdrawalRequests.createdAt))
            .limit(50)
        : Promise.resolve([]),
      canSeeFinance
        ? db
            .select({
              id: bankAccounts.id,
              countryCode: bankAccounts.countryCode,
              bankName: bankAccounts.bankName,
              recipientName: bankAccounts.recipientName,
              accountNumberMasked: bankAccounts.accountNumberMasked,
              currency: bankAccounts.currency,
              isDefault: bankAccounts.isDefault,
            })
            .from(bankAccounts)
            .where(eq(bankAccounts.userId, userId))
        : Promise.resolve([]),
      canSeeFinance
        ? db
            .select({
              id: playerUsdtWallets.id,
              cryptocurrency: playerUsdtWallets.cryptocurrency,
              network: playerUsdtWallets.network,
              walletAddressMasked: playerUsdtWallets.walletAddressMasked,
              verificationStatus: playerUsdtWallets.verificationStatus,
            })
            .from(playerUsdtWallets)
            .where(eq(playerUsdtWallets.userId, userId))
        : Promise.resolve([]),
      canSeeFinance ? reconcileWalletLedger(userId).catch(() => null) : Promise.resolve(null),
    ]);

    let assignedStaff = null;
    if (assignRow[0]?.assignedStaffId) {
      const [st] = await db
        .select({ id: users.id, username: users.username, displayName: users.displayName, role: users.role })
        .from(users)
        .where(eq(users.id, assignRow[0].assignedStaffId))
        .limit(1);
      if (st) assignedStaff = st;
    }

    const alerts: { severity: 'info' | 'warning' | 'danger'; message: string }[] = [];
    if (!player.isVerified) {
      alerts.push({ severity: 'warning', message: 'Customer account verification is pending.' });
    }
    if (player.status === 'suspended') {
      alerts.push({ severity: 'danger', message: 'Account is currently suspended.' });
    }
    if (tagRows.some((t) => t.tag === 'self_excluded' || t.tag === 'account_protection_review')) {
      alerts.push({ severity: 'warning', message: 'Account protection / responsible-play flag active.' });
    }
    const reconRow = Array.isArray(reconciliation) ? (reconciliation[0] as any) : null;
    const reconDiscrepancy = reconRow ? parseFloat(String(reconRow.discrepancy || '0')) : 0;
    const isReconciled = !reconRow || Math.abs(reconDiscrepancy) < 0.01;
    if (!isReconciled) {
      alerts.push({
        severity: 'danger',
        message: `Wallet ledger reconciliation discrepancy detected (${reconRow.discrepancy}).`,
      });
    }
    const overdueCount = taskRows.filter(
      (t) => ['open', 'in_progress'].includes(t.status) && t.dueAt && new Date(t.dueAt) < new Date()
    ).length;
    if (overdueCount > 0) {
      alerts.push({ severity: 'warning', message: `${overdueCount} overdue support follow-up task(s).` });
    }

    // Chronological activity timeline
    const timeline = [
      ...auditRows.map((a) => ({
        type: 'audit',
        title: a.action,
        ref: a.entityId,
        createdAt: a.createdAt,
      })),
      ...ticketRows.map((t) => ({
        type: 'ticket',
        title: `Ticket ${t.ticketRef} (${t.status})`,
        ref: t.subject,
        createdAt: t.createdAt,
      })),
      ...noteRows.map((n) => ({
        type: 'note',
        title: `Staff Note (${n.category}) by ${n.staffName}`,
        ref: n.content.slice(0, 80),
        createdAt: n.createdAt,
      })),
      ...(depRows as any[]).map((d) => ({
        type: 'deposit',
        title: `Deposit ${d.status} (${d.amount} ${d.currency || 'USD'})`,
        ref: d.orderRef,
        createdAt: d.createdAt,
      })),
      ...(wdRows as any[]).map((w) => ({
        type: 'withdrawal',
        title: `${w.isSandbox ? '[Sandbox] ' : ''}Withdrawal ${w.status} (${w.amount} ${w.currency})`,
        ref: w.orderRef,
        createdAt: w.createdAt,
      })),
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const sum = (arr: any[]) => arr.reduce((a, r) => a + (parseFloat(r.amount || '0') || 0), 0);

    return res.json({
      financeAuthorized: canSeeFinance,
      profile: {
        id: player.id,
        uid: player.uid,
        username: player.username || player.displayName || `user_${player.id}`,
        displayName: player.displayName,
        emailMasked: maskEmail(player.email),
        phoneMasked: maskPhone(player.phone),
        countryCode: player.jurisdictionCode || player.countryCode,
        status: player.status,
        isVerified: player.isVerified,
        ageConfirmed: player.ageConfirmed,
        lastLoginAt: player.lastLoginAt,
        createdAt: player.createdAt,
        assignedStaff,
        tags: tagRows,
      },
      finance: canSeeFinance
        ? {
            availableBalance: walletRow[0]?.availableBalance || '0.00',
            reservedBalance: walletRow[0]?.reservedBalance || '0.00',
            totalCompletedDeposits: sum((depRows as any[]).filter((d) => d.status === 'completed')).toFixed(2),
            pendingDeposits: sum(
              (depRows as any[]).filter((d) => ['pending', 'awaiting_verification', 'approved'].includes(d.status))
            ).toFixed(2),
            totalCompletedWithdrawalsReal: sum(
              (wdRows as any[]).filter((w) => w.status === 'completed' && !w.isSandbox)
            ).toFixed(2),
            totalCompletedWithdrawalsSandbox: sum(
              (wdRows as any[]).filter((w) => w.status === 'completed' && w.isSandbox)
            ).toFixed(2),
            pendingWithdrawals: sum(
              (wdRows as any[]).filter((w) => ['pending', 'approved', 'processing'].includes(w.status))
            ).toFixed(2),
            transactionCount: depRows.length + wdRows.length,
            deposits: depRows,
            withdrawals: wdRows,
            bankAccounts: bankRows,
            usdtWallets: usdtRows,
            reconciliation: reconRow
              ? { isReconciled, discrepancy: String(reconRow.discrepancy || '0.00') }
              : null,
          }
        : null,
      notes: noteRows,
      tasks: taskRows,
      tickets: ticketRows,
      timeline,
      alerts,
    });
  } catch (error) {
    console.error('CRM customer 360 error:', error);
    return res.status(500).json({ error: 'Unable to load Customer 360 profile.' });
  }
});

// =========================================================================
// 5. TAGS, STAFF ASSIGNMENT & CUSTOMER NOTES
// =========================================================================
crmRouter.post('/customers/:id/tags', requireAdmin(CRM_WRITE_ROLES), async (req: AuthenticatedRequest, res) => {
  const userId = parseInt(req.params.id, 10);
  const schema = z.object({
    tag: z.string().trim().min(2).max(40),
    category: z.enum(['system', 'custom']).default('custom'),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(userId) || !parsed.success) {
    return res.status(400).json({ error: 'Invalid tag payload.' });
  }
  const cleanTag = parsed.data.tag.toLowerCase().replace(/\s+/g, '_');
  if (FORBIDDEN_TAG_PATTERNS.test(cleanTag)) {
    return res.status(400).json({ error: 'Tag violates responsible-play policy.' });
  }

  try {
    await db
      .insert(crmCustomerTags)
      .values({
        userId,
        tag: cleanTag,
        category: parsed.data.category,
        assignedByAdminId: req.authUser!.id,
      })
      .onConflictDoNothing();

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.username || req.authUser!.email,
      action: 'crm.tag_added',
      entityType: 'user',
      entityId: String(userId),
      details: { tag: cleanTag },
      ipAddress: req.ip,
    });

    const tags = await db.select().from(crmCustomerTags).where(eq(crmCustomerTags.userId, userId));
    return res.status(201).json({ tags });
  } catch (error) {
    console.error('Add CRM tag error:', error);
    return res.status(500).json({ error: 'Unable to add tag.' });
  }
});

crmRouter.delete(
  '/customers/:id/tags/:tag',
  requireAdmin(CRM_WRITE_ROLES),
  async (req: AuthenticatedRequest, res) => {
    const userId = parseInt(req.params.id, 10);
    const tag = String(req.params.tag || '').trim().toLowerCase();
    if (!Number.isInteger(userId) || !tag) return res.status(400).json({ error: 'Invalid tag delete request.' });

    try {
      await db
        .delete(crmCustomerTags)
        .where(and(eq(crmCustomerTags.userId, userId), eq(crmCustomerTags.tag, tag)));

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'crm.tag_removed',
        entityType: 'user',
        entityId: String(userId),
        details: { tag },
        ipAddress: req.ip,
      });

      const tags = await db.select().from(crmCustomerTags).where(eq(crmCustomerTags.userId, userId));
      return res.json({ tags });
    } catch (error) {
      console.error('Remove CRM tag error:', error);
      return res.status(500).json({ error: 'Unable to remove tag.' });
    }
  }
);

crmRouter.put('/customers/:id/assign', requireAdmin(CRM_WRITE_ROLES), async (req: AuthenticatedRequest, res) => {
  const userId = parseInt(req.params.id, 10);
  const schema = z.object({
    assignedStaffId: z.number().int().positive().nullable(),
    notes: z.string().trim().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(userId) || !parsed.success) {
    return res.status(400).json({ error: 'Invalid staff assignment request.' });
  }

  try {
    await db
      .insert(crmCustomerAssignments)
      .values({
        userId,
        assignedStaffId: parsed.data.assignedStaffId,
        assignedByAdminId: req.authUser!.id,
        notes: parsed.data.notes || null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: crmCustomerAssignments.userId,
        set: {
          assignedStaffId: parsed.data.assignedStaffId,
          assignedByAdminId: req.authUser!.id,
          notes: parsed.data.notes || null,
          updatedAt: new Date(),
        },
      });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.username || req.authUser!.email,
      action: 'crm.customer_assigned',
      entityType: 'user',
      entityId: String(userId),
      details: { assignedStaffId: parsed.data.assignedStaffId },
      ipAddress: req.ip,
    });

    return res.json({ ok: true });
  } catch (error) {
    console.error('Assign customer error:', error);
    return res.status(500).json({ error: 'Unable to assign staff.' });
  }
});

crmRouter.post('/customers/:id/notes', requireAdmin(CRM_WRITE_ROLES), async (req: AuthenticatedRequest, res) => {
  const userId = parseInt(req.params.id, 10);
  const schema = z.object({
    category: z
      .enum(['general', 'support', 'verification', 'payment_inquiry', 'account_protection'])
      .default('general'),
    ticketId: z.number().int().positive().optional(),
    content: z.string().trim().min(2).max(1500),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(userId) || !parsed.success) {
    return res.status(400).json({ error: 'Invalid customer note.' });
  }

  try {
    const [note] = await db
      .insert(crmCustomerNotes)
      .values({
        userId,
        staffUserId: req.authUser!.id,
        staffName: req.authUser!.displayName || req.authUser!.username || req.authUser!.email || 'Staff',
        ticketId: parsed.data.ticketId || null,
        category: parsed.data.category,
        content: parsed.data.content,
      })
      .returning();

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.username || req.authUser!.email,
      action: 'crm.note_added',
      entityType: 'user',
      entityId: String(userId),
      details: { noteId: note.id, category: note.category },
      ipAddress: req.ip,
    });

    return res.status(201).json({ note });
  } catch (error) {
    console.error('Add CRM note error:', error);
    return res.status(500).json({ error: 'Unable to save note.' });
  }
});

// =========================================================================
// 6. SUPPORT TICKETS & FOLLOW-UP TASKS
// =========================================================================
crmRouter.get('/tickets', requireAdmin(CRM_ALL_ROLES), async (req, res) => {
  const status = String(req.query.status || 'all').toLowerCase();
  const category = String(req.query.category || 'all').toLowerCase();
  try {
    const conds = [];
    if (status !== 'all') conds.push(eq(supportTickets.status, status));
    if (category !== 'all') conds.push(eq(supportTickets.category, category));

    const rows = await db
      .select({
        ticket: supportTickets,
        username: users.username,
        displayName: users.displayName,
      })
      .from(supportTickets)
      .leftJoin(users, eq(supportTickets.userId, users.id))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(supportTickets.updatedAt))
      .limit(100);

    return res.json({
      items: rows.map((r) => ({
        ...r.ticket,
        customerUsername: r.username || r.displayName || `user_${r.ticket.userId}`,
      })),
    });
  } catch (error) {
    console.error('CRM tickets list error:', error);
    return res.status(500).json({ error: 'Unable to load support tickets.' });
  }
});

crmRouter.patch('/tickets/:id', requireAdmin(CRM_WRITE_ROLES), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const schema = z.object({
    status: z.enum(['open', 'assigned', 'in_progress', 'waiting_for_customer', 'resolved', 'closed']).optional(),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
    assignedAdminId: z.number().int().positive().nullable().optional(),
    internalNotes: z.string().trim().max(1500).optional(),
    resolutionDetails: z.string().trim().max(1500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    return res.status(400).json({ error: 'Invalid ticket update payload.' });
  }

  try {
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.status !== undefined) updates.status = parsed.data.status;
    if (parsed.data.priority !== undefined) updates.priority = parsed.data.priority;
    if (parsed.data.assignedAdminId !== undefined) updates.assignedAdminId = parsed.data.assignedAdminId;
    if (parsed.data.internalNotes !== undefined) updates.internalNotes = parsed.data.internalNotes;
    if (parsed.data.resolutionDetails !== undefined) updates.resolutionDetails = parsed.data.resolutionDetails;

    const [updated] = await db
      .update(supportTickets)
      .set(updates)
      .where(eq(supportTickets.id, id))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Ticket not found.' });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.username || req.authUser!.email,
      action: 'crm.ticket_updated',
      entityType: 'support_ticket',
      entityId: updated.ticketRef,
      details: { status: updated.status, priority: updated.priority, assignedAdminId: updated.assignedAdminId },
      ipAddress: req.ip,
    });

    return res.json({ ticket: updated });
  } catch (error) {
    console.error('Update CRM ticket error:', error);
    return res.status(500).json({ error: 'Unable to update ticket.' });
  }
});

crmRouter.get('/tasks', requireAdmin(CRM_ALL_ROLES), async (req, res) => {
  const status = String(req.query.status || 'all').toLowerCase();
  try {
    const conds = [];
    if (status !== 'all') conds.push(eq(crmTasks.status, status));

    const rows = await db
      .select({
        task: crmTasks,
        customerUsername: users.username,
        customerDisplay: users.displayName,
      })
      .from(crmTasks)
      .leftJoin(users, eq(crmTasks.userId, users.id))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(crmTasks.createdAt))
      .limit(100);

    const now = new Date();
    return res.json({
      items: rows.map((r) => ({
        ...r.task,
        customerUsername: r.task.userId ? r.customerUsername || r.customerDisplay || `#${r.task.userId}` : null,
        isOverdue: Boolean(
          ['open', 'in_progress'].includes(r.task.status) && r.task.dueAt && new Date(r.task.dueAt) < now
        ),
      })),
    });
  } catch (error) {
    console.error('CRM tasks list error:', error);
    return res.status(500).json({ error: 'Unable to load tasks.' });
  }
});

crmRouter.post('/tasks', requireAdmin(CRM_WRITE_ROLES), async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    title: z.string().trim().min(2).max(160),
    description: z.string().trim().max(1000).optional(),
    userId: z.number().int().positive().nullable().optional(),
    ticketId: z.number().int().positive().nullable().optional(),
    assignedStaffId: z.number().int().positive().nullable().optional(),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
    dueAt: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid task payload.' });

  try {
    const dueDate =
      parsed.data.dueAt && !Number.isNaN(Date.parse(parsed.data.dueAt)) ? new Date(parsed.data.dueAt) : null;
    const [task] = await db
      .insert(crmTasks)
      .values({
        taskRef: generateRef('TSK'),
        title: parsed.data.title,
        description: parsed.data.description || null,
        userId: parsed.data.userId || null,
        ticketId: parsed.data.ticketId || null,
        assignedStaffId: parsed.data.assignedStaffId || req.authUser!.id,
        createdByAdminId: req.authUser!.id,
        priority: parsed.data.priority,
        status: 'open',
        dueAt: dueDate,
      })
      .returning();

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.username || req.authUser!.email,
      action: 'crm.task_created',
      entityType: 'crm_task',
      entityId: task.taskRef,
      details: { title: task.title, priority: task.priority },
      ipAddress: req.ip,
    });

    return res.status(201).json({ task });
  } catch (error) {
    console.error('Create CRM task error:', error);
    return res.status(500).json({ error: 'Unable to create task.' });
  }
});

crmRouter.patch('/tasks/:id', requireAdmin(CRM_WRITE_ROLES), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const schema = z.object({
    status: z.enum(['open', 'in_progress', 'completed', 'cancelled']).optional(),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
    assignedStaffId: z.number().int().positive().nullable().optional(),
    completionNotes: z.string().trim().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) return res.status(400).json({ error: 'Invalid task update.' });

  try {
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.status !== undefined) {
      updates.status = parsed.data.status;
      if (parsed.data.status === 'completed') updates.completedAt = new Date();
    }
    if (parsed.data.priority !== undefined) updates.priority = parsed.data.priority;
    if (parsed.data.assignedStaffId !== undefined) updates.assignedStaffId = parsed.data.assignedStaffId;
    if (parsed.data.completionNotes !== undefined) updates.completionNotes = parsed.data.completionNotes;

    const [updated] = await db.update(crmTasks).set(updates).where(eq(crmTasks.id, id)).returning();
    if (!updated) return res.status(404).json({ error: 'Task not found.' });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.username || req.authUser!.email,
      action: 'crm.task_updated',
      entityType: 'crm_task',
      entityId: updated.taskRef,
      details: { status: updated.status },
      ipAddress: req.ip,
    });

    return res.json({ task: updated });
  } catch (error) {
    console.error('Update CRM task error:', error);
    return res.status(500).json({ error: 'Unable to update task.' });
  }
});

// =========================================================================
// 7. RULE-BASED CRM ASSISTANT (READ-ONLY DATABASE QUERIES)
// =========================================================================
crmRouter.post('/assistant/query', requireAdmin(CRM_ALL_ROLES), async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    promptKey: z
      .enum([
        'unresolved_tickets_today',
        'pending_withdrawals',
        'accounts_needing_verification',
        'unresolved_payment_inquiries',
        'customer_support_summary',
        'period_deposit_withdrawal_totals',
        'reconciliation_issues',
        'overdue_tasks',
        'free_text',
      ])
      .default('free_text'),
    query: z.string().trim().max(240).optional(),
    customerId: z.number().int().positive().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid assistant query.' });

  const canSeeFinance = CRM_FINANCE_ROLES.includes(req.authUser!.role);
  let key = parsed.data.promptKey;
  const q = (parsed.data.query || '').toLowerCase();

  if (key === 'free_text') {
    if (q.includes('withdraw') || q.includes('提现') || q.includes('ដក')) key = 'pending_withdrawals';
    else if (q.includes('verif') || q.includes('kyc') || q.includes('验证') || q.includes('ផ្ទៀងផ្ទាត់'))
      key = 'accounts_needing_verification';
    else if (q.includes('payment') || q.includes('deposit') || q.includes('充值') || q.includes('បង់'))
      key = 'unresolved_payment_inquiries';
    else if (q.includes('overdue') || q.includes('task') || q.includes('任务') || q.includes('កិច្ចការ'))
      key = 'overdue_tasks';
    else if (q.includes('reconcil') || q.includes('对账')) key = 'reconciliation_issues';
    else if (q.includes('total') || q.includes('period') || q.includes('统计'))
      key = 'period_deposit_withdrawal_totals';
    else if (q.includes('customer') || q.includes('summary') || parsed.data.customerId)
      key = 'customer_support_summary';
    else key = 'unresolved_tickets_today';
  }

  try {
    let summary = '';
    let rows: any[] = [];

    if (key === 'unresolved_tickets_today') {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      rows = await db
        .select({
          ticketRef: supportTickets.ticketRef,
          subject: supportTickets.subject,
          category: supportTickets.category,
          status: supportTickets.status,
          priority: supportTickets.priority,
        })
        .from(supportTickets)
        .where(
          and(
            gte(supportTickets.createdAt, today),
            sql`${supportTickets.status} NOT IN ('resolved', 'closed')`
          )
        )
        .limit(20);
      summary = `${rows.length} unresolved support ticket(s) created today.`;
    } else if (key === 'pending_withdrawals') {
      if (!canSeeFinance) {
        return res.json({
          engine: 'rule_based_sql',
          title: 'Permission Restricted',
          summary: 'Financial withdrawal details require Super Admin or Finance role authorization.',
          rows: [],
        });
      }
      rows = await db
        .select({
          orderRef: withdrawalRequests.orderRef,
          userId: withdrawalRequests.userId,
          method: withdrawalRequests.method,
          amount: withdrawalRequests.amount,
          status: withdrawalRequests.status,
          isSandbox: withdrawalRequests.isSandbox,
        })
        .from(withdrawalRequests)
        .where(sql`${withdrawalRequests.status} IN ('pending', 'approved', 'processing')`)
        .orderBy(desc(withdrawalRequests.createdAt))
        .limit(20);
      summary = `${rows.length} withdrawal request(s) currently awaiting review or processing.`;
    } else if (key === 'accounts_needing_verification') {
      rows = await db
        .select({
          id: users.id,
          username: users.username,
          status: users.status,
          isVerified: users.isVerified,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(
          and(
            sql`${users.role} IN ('player', 'agent')`,
            or(eq(users.isVerified, false), sql`${users.status} IN ('pending_approval', 'pending_verification')`)
          )
        )
        .limit(25);
      summary = `${rows.length} customer account(s) require verification or approval.`;
    } else if (key === 'unresolved_payment_inquiries') {
      rows = await db
        .select({
          ticketRef: supportTickets.ticketRef,
          userId: supportTickets.userId,
          category: supportTickets.category,
          subject: supportTickets.subject,
          status: supportTickets.status,
        })
        .from(supportTickets)
        .where(
          and(
            sql`(${supportTickets.category} ILIKE '%deposit%' OR ${supportTickets.category} ILIKE '%withdraw%' OR ${supportTickets.category} ILIKE '%payment%')`,
            sql`${supportTickets.status} NOT IN ('resolved', 'closed')`
          )
        )
        .limit(20);
      summary = `${rows.length} unresolved payment inquiry ticket(s) found.`;
    } else if (key === 'customer_support_summary') {
      if (!parsed.data.customerId) {
        summary = 'Select a customer in Customer 360° or provide a Customer ID to summarize support history.';
      } else {
        rows = await db
          .select({
            ticketRef: supportTickets.ticketRef,
            category: supportTickets.category,
            subject: supportTickets.subject,
            status: supportTickets.status,
            createdAt: supportTickets.createdAt,
          })
          .from(supportTickets)
          .where(eq(supportTickets.userId, parsed.data.customerId))
          .orderBy(desc(supportTickets.createdAt))
          .limit(20);
        summary = `Customer #${parsed.data.customerId} has ${rows.length} support ticket(s).`;
      }
    } else if (key === 'period_deposit_withdrawal_totals') {
      if (!canSeeFinance) {
        return res.json({
          engine: 'rule_based_sql',
          title: 'Permission Restricted',
          summary: 'Financial totals require Super Admin or Finance role authorization.',
          rows: [],
        });
      }
      const { from, to } = parseDateBounds(parsed.data.from, parsed.data.to);
      const [dep, wdReal, wdSbx] = await Promise.all([
        db
          .select({ total: sql<string>`COALESCE(SUM(${depositRequests.amount}), 0)::numeric(18,2)::text` })
          .from(depositRequests)
          .where(
            and(
              eq(depositRequests.status, 'completed'),
              ...(from ? [gte(depositRequests.createdAt, from)] : []),
              ...(to ? [lte(depositRequests.createdAt, to)] : [])
            )
          ),
        db
          .select({ total: sql<string>`COALESCE(SUM(${withdrawalRequests.amount}), 0)::numeric(18,2)::text` })
          .from(withdrawalRequests)
          .where(
            and(
              eq(withdrawalRequests.status, 'completed'),
              eq(withdrawalRequests.isSandbox, false),
              ...(from ? [gte(withdrawalRequests.createdAt, from)] : []),
              ...(to ? [lte(withdrawalRequests.createdAt, to)] : [])
            )
          ),
        db
          .select({ total: sql<string>`COALESCE(SUM(${withdrawalRequests.amount}), 0)::numeric(18,2)::text` })
          .from(withdrawalRequests)
          .where(
            and(
              eq(withdrawalRequests.status, 'completed'),
              eq(withdrawalRequests.isSandbox, true),
              ...(from ? [gte(withdrawalRequests.createdAt, from)] : []),
              ...(to ? [lte(withdrawalRequests.createdAt, to)] : [])
            )
          ),
      ]);
      rows = [
        { metric: 'Completed Deposits', amount: dep[0]?.total || '0.00' },
        { metric: 'Completed Withdrawals (Real)', amount: wdReal[0]?.total || '0.00' },
        { metric: 'Completed Withdrawals (Sandbox)', amount: wdSbx[0]?.total || '0.00' },
      ];
      summary = `Completed Deposits: $${rows[0].amount} | Real Withdrawals: $${rows[1].amount} | Sandbox Withdrawals: $${rows[2].amount}`;
    } else if (key === 'reconciliation_issues') {
      if (!canSeeFinance) {
        return res.json({
          engine: 'rule_based_sql',
          title: 'Permission Restricted',
          summary: 'Ledger reconciliation checks require Super Admin or Finance role authorization.',
          rows: [],
        });
      }
      const reconRows = await reconcileWalletLedger();
      const discrepancies = (reconRows as any[]).filter(
        (r) => Math.abs(parseFloat(String(r.discrepancy || '0'))) >= 0.01
      );
      rows = discrepancies;
      summary =
        discrepancies.length === 0
          ? `Checked ${reconRows.length} wallet(s): zero ledger discrepancies found.`
          : `${discrepancies.length} wallet(s) show ledger discrepancies requiring finance review.`;
    } else if (key === 'overdue_tasks') {
      const now = new Date();
      rows = await db
        .select({
          taskRef: crmTasks.taskRef,
          title: crmTasks.title,
          userId: crmTasks.userId,
          priority: crmTasks.priority,
          dueAt: crmTasks.dueAt,
          status: crmTasks.status,
        })
        .from(crmTasks)
        .where(and(sql`${crmTasks.status} IN ('open', 'in_progress')`, lte(crmTasks.dueAt, now)))
        .limit(20);
      summary = `${rows.length} overdue follow-up task(s) found.`;
    }

    return res.json({
      engine: 'rule_based_sql',
      promptKey: key,
      summary,
      rows,
    });
  } catch (error) {
    console.error('CRM assistant query error:', error);
    return res.status(500).json({ error: 'Unable to execute CRM assistant query.' });
  }
});

// =========================================================================
// 8. ACTIVITY FEED, RISK & COMPLIANCE, PREFERENCES, EXPORTS, AUDIT, SETTINGS
// =========================================================================
crmRouter.get('/activity', requireAdmin(CRM_ALL_ROLES), async (_req, res) => {
  try {
    const items = await db
      .select({
        id: auditLogs.id,
        actorUserId: auditLogs.actorUserId,
        actorEmail: auditLogs.actorEmail,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
    return res.json({ items });
  } catch (error) {
    console.error('CRM activity error:', error);
    return res.status(500).json({ error: 'Unable to load customer activity.' });
  }
});

crmRouter.get('/risk-compliance', requireAdmin(CRM_ALL_ROLES), async (_req, res) => {
  try {
    const [pendingOrFlaggedUsers, protectionTags] = await Promise.all([
      db
        .select({
          id: users.id,
          username: users.username,
          status: users.status,
          isVerified: users.isVerified,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(
          and(
            sql`${users.role} IN ('player', 'agent')`,
            or(
              eq(users.isVerified, false),
              sql`${users.status} IN ('suspended', 'pending_approval', 'pending_verification')`
            )
          )
        )
        .limit(100),
      db
        .select()
        .from(crmCustomerTags)
        .where(inArray(crmCustomerTags.tag, ['account_protection_review', 'self_excluded', 'suspended_account'])),
    ]);
    return res.json({ accounts: pendingOrFlaggedUsers, protectionTags });
  } catch (error) {
    console.error('CRM risk/compliance error:', error);
    return res.status(500).json({ error: 'Unable to load compliance records.' });
  }
});

crmRouter.get('/preferences', requireAdmin(CRM_ALL_ROLES), async (req: AuthenticatedRequest, res) => {
  try {
    const [row] = await db
      .select()
      .from(crmDashboardPreferences)
      .where(eq(crmDashboardPreferences.adminUserId, req.authUser!.id))
      .limit(1);
    return res.json({ preferences: row?.prefsJson || null });
  } catch (error) {
    console.error('CRM preferences load error:', error);
    return res.status(500).json({ error: 'Unable to load CRM preferences.' });
  }
});

crmRouter.put('/preferences', requireAdmin(CRM_ALL_ROLES), async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    preferences: z.record(z.string(), z.unknown()),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid preferences payload.' });

  try {
    await db
      .insert(crmDashboardPreferences)
      .values({
        adminUserId: req.authUser!.id,
        prefsJson: parsed.data.preferences,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: crmDashboardPreferences.adminUserId,
        set: {
          prefsJson: parsed.data.preferences,
          updatedAt: new Date(),
        },
      });
    return res.json({ ok: true });
  } catch (error) {
    console.error('CRM preferences save error:', error);
    return res.status(500).json({ error: 'Unable to save CRM preferences.' });
  }
});

crmRouter.post('/exports/log', requireAdmin(CRM_ALL_ROLES), async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    reportType: z.string().trim().min(2).max(60),
    format: z.enum(['csv', 'excel']),
    rowCount: z.number().int().min(0).max(100000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid export log payload.' });

  if (
    ['deposits', 'withdrawals'].includes(parsed.data.reportType) &&
    !CRM_FINANCE_ROLES.includes(req.authUser!.role)
  ) {
    return res.status(403).json({ error: 'Only Super Admin or Finance staff may export financial reports.' });
  }

  await recordAuditLog({
    actorUserId: req.authUser!.id,
    actorEmail: req.authUser!.username || req.authUser!.email,
    action: 'crm.report_exported',
    entityType: 'crm_report',
    entityId: parsed.data.reportType,
    details: { format: parsed.data.format, rowCount: parsed.data.rowCount },
    ipAddress: req.ip,
  });

  return res.json({ ok: true });
});

crmRouter.get('/audit-logs', requireAdmin(CRM_ALL_ROLES), async (_req, res) => {
  try {
    const items = await db
      .select({
        id: auditLogs.id,
        actorUserId: auditLogs.actorUserId,
        actorEmail: auditLogs.actorEmail,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        detailsJson: auditLogs.detailsJson,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(ilike(auditLogs.action, 'crm.%'))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
    return res.json({ items });
  } catch (error) {
    console.error('CRM audit logs error:', error);
    return res.status(500).json({ error: 'Unable to load CRM audit logs.' });
  }
});

crmRouter.get('/settings', requireAdmin(['super_admin']), async (_req, res) => {
  try {
    const rows = await db.select().from(crmSettings);
    const map: Record<string, unknown> = {};
    for (const r of rows) map[r.key] = r.valueJson;
    return res.json({ settings: map });
  } catch (error) {
    console.error('CRM settings load error:', error);
    return res.status(500).json({ error: 'Unable to load CRM settings.' });
  }
});

crmRouter.put('/settings', requireAdmin(['super_admin']), async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    key: z.string().trim().min(2).max(60),
    value: z.record(z.string(), z.unknown()),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid CRM setting.' });

  try {
    await db
      .insert(crmSettings)
      .values({
        key: parsed.data.key,
        valueJson: parsed.data.value,
        updatedByUserId: req.authUser!.id,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: crmSettings.key,
        set: {
          valueJson: parsed.data.value,
          updatedByUserId: req.authUser!.id,
          updatedAt: new Date(),
        },
      });
    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.username || req.authUser!.email,
      action: 'crm.settings_updated',
      entityType: 'crm_settings',
      entityId: parsed.data.key,
      details: parsed.data.value,
      ipAddress: req.ip,
    });
    return res.json({ ok: true });
  } catch (error) {
    console.error('CRM settings save error:', error);
    return res.status(500).json({ error: 'Unable to save CRM settings.' });
  }
});
