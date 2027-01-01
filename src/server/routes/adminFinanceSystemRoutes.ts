import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  bankAccounts,
  bets,
  commissions,
  depositRequests,
  gameRounds,
  giftCodes,
  giftRedemptions,
  ledgerTransactions,
  platformSettings,
  playerUsdtWallets,
  sandboxPromotionRewards,
  sessions,
  supportMessages,
  supportTickets,
  users,
  wallets,
  withdrawalRequests,
} from '../../db/schema.ts';
import {
  applyWalletMutation,
  applyWalletMutationTx,
  ensureWallet,
  reconcileWalletLedger,
  recordAuditLog,
} from '../ledger.ts';
import {
  getPaymentChannels,
  getWithdrawalRailConfig,
  type PaymentChannelConfig,
  type WithdrawalRailConfig,
} from './walletRoutes.ts';
import {
  getVerificationProviderSummary,
  saveEmailProviderConfig,
  saveSmsProviderConfig,
  testEmailProvider,
  testSmsProvider,
} from '../verificationProviders.ts';
import { decryptSensitive } from '../crypto.ts';
import { requireAdmin, type AuthenticatedRequest } from '../auth.ts';
import { verifyPassword } from '../crypto.ts';
import {
  listDepositChannels,
  mapDbChannelToDto,
  saveQrImageFromBase64,
  validateAndNormalizeChannelPayload,
} from '../depositChannels.ts';
import { depositChannels } from '../../db/schema.ts';

export const adminFinanceSystemRouter = Router();

// Helper to read/write JSON settings in platform_settings
async function getSettingJson<T>(key: string, fallback: T): Promise<T> {
  const [row] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
    .limit(1);
  return row ? (row.valueJson as T) : fallback;
}

async function upsertSettingJson(key: string, valueJson: unknown, updatedByUserId: number) {
  await db
    .insert(platformSettings)
    .values({ key, valueJson, updatedByUserId, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: { valueJson, updatedByUserId, updatedAt: new Date() },
    });
}

// =========================================================================
// 9. WALLET MANAGEMENT & AUDITABLE ADJUSTMENT
// =========================================================================
adminFinanceSystemRouter.get(
  '/wallets',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (req, res) => {
    const search = String(req.query.search || '').trim();
    try {
      const conditions = [sql`${users.role} IN ('player', 'agent')`];
      if (search) {
        conditions.push(
          or(
            ilike(users.displayName, `%${search}%`),
            ilike(users.email, `%${search}%`),
            ilike(users.phone, `%${search}%`),
            ilike(users.username, `%${search}%`)
          )!
        );
      }

      const rows = await db
        .select({
          userId: users.id,
          username: users.username,
          displayName: users.displayName,
          email: users.email,
          phone: users.phone,
          status: users.status,
          currency: wallets.currency,
          availableBalance: wallets.availableBalance,
          reservedBalance: wallets.reservedBalance,
          totalDeposited: wallets.totalDeposited,
          totalWithdrawn: wallets.totalWithdrawn,
          totalWagered: wallets.totalWagered,
          totalWon: wallets.totalWon,
          updatedAt: wallets.updatedAt,
        })
        .from(users)
        .leftJoin(wallets, eq(users.id, wallets.userId))
        .where(and(...conditions))
        .orderBy(desc(users.createdAt))
        .limit(100);

      return res.json({ items: rows });
    } catch (error) {
      console.error('Admin wallets list error:', error);
      return res.status(500).json({ error: 'Unable to load player wallets.' });
    }
  }
);

adminFinanceSystemRouter.post(
  '/wallets/:userId/adjust',
  requireAdmin(['super_admin', 'finance']),
  async (req: AuthenticatedRequest, res) => {
    const targetUserId = parseInt(req.params.userId, 10);
    const schema = z.object({
      direction: z.enum(['credit', 'debit']),
      amount: z.number().positive().max(1000000),
      reason: z.string().trim().min(4, 'Audit reason must be at least 4 characters.').max(240),
      idempotencyKey: z.string().trim().min(6).max(96),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(targetUserId) || !parsed.success) {
      return res.status(400).json({
        error: parsed.success ? 'Invalid user ID.' : parsed.error.issues[0]?.message,
      });
    }

    try {
      const [target] = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
      if (!target) return res.status(404).json({ error: 'User not found.' });

      await ensureWallet(target.id);
      const signedAmount =
        parsed.data.direction === 'credit' ? parsed.data.amount : -parsed.data.amount;

      const result = await applyWalletMutation({
        userId: target.id,
        type: 'admin_adjustment',
        amount: signedAmount,
        idempotencyKey: `adj:${target.id}:${parsed.data.idempotencyKey}`,
        sourceType: 'admin_adjustment',
        sourceId: `admin:${req.authUser!.id}`,
        note: `[Admin ${req.authUser!.username || req.authUser!.displayName}] ${parsed.data.reason}`,
      });

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: `admin.wallet_${parsed.data.direction}`,
        entityType: 'wallet',
        entityId: String(target.id),
        details: {
          amount: signedAmount,
          reason: parsed.data.reason,
          txRef: result.transaction.txRef,
          balanceAfter: result.wallet.availableBalance,
        },
        ipAddress: req.ip,
      });

      return res.status(result.duplicate ? 200 : 201).json({
        message: 'Wallet adjustment recorded in immutable ledger.',
        wallet: result.wallet,
        transaction: result.transaction,
      });
    } catch (error: any) {
      if (error?.message === 'INSUFFICIENT_BALANCE') {
        return res.status(400).json({ error: 'Insufficient available balance for debit adjustment.' });
      }
      console.error('Admin wallet adjust error:', error);
      return res.status(500).json({ error: 'Unable to apply wallet adjustment.' });
    }
  }
);

// =========================================================================
// 10. DEPOSIT MANAGEMENT
// =========================================================================
adminFinanceSystemRouter.get(
  '/finance/deposits',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (req, res) => {
    const status = String(req.query.status || 'all');
    try {
      const conditions = [];
      if (['pending', 'awaiting_verification', 'completed', 'rejected', 'expired', 'refunded'].includes(status)) {
        conditions.push(eq(depositRequests.status, status));
      }

      const rows = await db
        .select({
          deposit: depositRequests,
          userName: users.displayName,
          userUsername: users.username,
          userEmail: users.email,
          userPhone: users.phone,
        })
        .from(depositRequests)
        .leftJoin(users, eq(depositRequests.userId, users.id))
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(depositRequests.createdAt))
        .limit(100);

      return res.json({
        items: rows.map((r) => ({
          ...r.deposit,
          userName: r.userName,
          userUsername: r.userUsername,
          userEmail: r.userEmail,
          userPhone: r.userPhone,
          rejectionReason: r.deposit.status === 'rejected' ? r.deposit.reviewNote : null,
          rejectedAt:
            (r.deposit.instructionsSnapshotJson as Record<string, unknown> | null)?.rejectedAt || null,
        })),
      });
    } catch (error) {
      console.error('Admin deposits error:', error);
      return res.status(500).json({ error: 'Unable to load deposit queue.' });
    }
  }
);

adminFinanceSystemRouter.post(
  '/finance/deposits/:id/review',
  requireAdmin(['super_admin', 'finance']),
  async (req: AuthenticatedRequest, res) => {
    const depositId = parseInt(req.params.id, 10);
    const schema = z.object({
      action: z.enum(['approve', 'reject', 'refund']),
      reason: z.string().trim().max(500).optional(),
      note: z.string().trim().max(500).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(depositId) || !parsed.success) {
      return res.status(400).json({ error: 'Invalid deposit review request.' });
    }

    const rawReason = (parsed.data.reason ?? parsed.data.note ?? '')
      .replace(/[<>]/g, '')
      .trim();

    if (parsed.data.action === 'reject' && rawReason.length < 5) {
      return res.status(400).json({
        error: 'Rejection reason is required (at least 5 characters).',
      });
    }

    try {
      const result = await db.transaction(async (tx) => {
        const [dep] = await tx
          .select()
          .from(depositRequests)
          .where(eq(depositRequests.id, depositId))
          .for('update')
          .limit(1);

        if (!dep) throw new Error('NOT_FOUND');

        if (parsed.data.action === 'approve') {
          if (dep.status !== 'pending' && dep.status !== 'awaiting_verification') throw new Error('INVALID_STATE');
          const totalCredit = parseFloat(dep.amount) + parseFloat(dep.bonusAmount);

          await applyWalletMutationTx(tx, {
            userId: dep.userId,
            type: 'deposit',
            amount: totalCredit,
            idempotencyKey: `deposit-approve:${dep.orderRef}`,
            sourceType: 'deposit_request',
            sourceId: dep.orderRef,
            note: `Verified deposit ${dep.orderRef} (${dep.channelLabel})${dep.utrReference ? ` UTR:${dep.utrReference}` : ''}`,
            totalsDelta: { deposited: parseFloat(dep.amount) },
          });

          const [updated] = await tx
            .update(depositRequests)
            .set({
              status: 'completed',
              reviewedByUserId: req.authUser!.id,
              reviewNote: parsed.data.note || 'Payment verified and credited',
              completedAt: new Date(),
            })
            .where(eq(depositRequests.id, dep.id))
            .returning();

          return updated;
        }

        if (parsed.data.action === 'reject') {
          if (dep.status !== 'pending' && dep.status !== 'awaiting_verification') throw new Error('INVALID_STATE');
          const snapshot =
            dep.instructionsSnapshotJson && typeof dep.instructionsSnapshotJson === 'object'
              ? (dep.instructionsSnapshotJson as Record<string, unknown>)
              : {};
          const [updated] = await tx
            .update(depositRequests)
            .set({
              status: 'rejected',
              reviewedByUserId: req.authUser!.id,
              reviewNote: rawReason,
              instructionsSnapshotJson: {
                ...snapshot,
                rejectedAt: new Date().toISOString(),
              },
            })
            .where(eq(depositRequests.id, dep.id))
            .returning();
          return updated;
        }

        if (dep.status !== 'completed') throw new Error('INVALID_STATE');
        await applyWalletMutationTx(tx, {
          userId: dep.userId,
          type: 'deposit',
          amount: -(parseFloat(dep.amount) + parseFloat(dep.bonusAmount)),
          idempotencyKey: `deposit-refund:${dep.orderRef}`,
          sourceType: 'deposit_refund',
          sourceId: dep.orderRef,
          note: `Deposit refund/reversal ${dep.orderRef}`,
        });

        const [updated] = await tx
          .update(depositRequests)
          .set({
            status: 'refunded',
            reviewedByUserId: req.authUser!.id,
            reviewNote: parsed.data.note || 'Deposit refunded',
          })
          .where(eq(depositRequests.id, dep.id))
          .returning();
        return updated;
      });

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: `admin.deposit_${parsed.data.action}`,
        entityType: 'deposit_request',
        entityId: result.orderRef,
        details: {
          note: parsed.data.action === 'reject' ? rawReason : parsed.data.note || null,
          reason: parsed.data.action === 'reject' ? rawReason : null,
          amount: result.amount,
        },
        ipAddress: req.ip,
      });

      return res.json({ deposit: result });
    } catch (error: any) {
      if (error?.message === 'NOT_FOUND') return res.status(404).json({ error: 'Deposit not found.' });
      if (error?.message === 'INVALID_STATE')
        return res.status(400).json({ error: 'Deposit is not in a valid state for this action.' });
      if (error?.message === 'INSUFFICIENT_BALANCE')
        return res.status(400).json({ error: 'User has insufficient balance to reverse this deposit.' });
      console.error('Deposit review error:', error);
      return res.status(500).json({ error: 'Deposit review failed.' });
    }
  }
);

// =========================================================================
// 11. WITHDRAWAL MANAGEMENT
// =========================================================================
adminFinanceSystemRouter.get(
  '/finance/withdrawals',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (req, res) => {
    const status = String(req.query.status || 'all').toLowerCase();
    const method = String(req.query.method || 'all').toLowerCase();
    const search = String(req.query.search || '').trim();

    try {
      const conditions = [];
      if (['pending', 'approved', 'processing', 'completed', 'rejected', 'failed'].includes(status)) {
        conditions.push(eq(withdrawalRequests.status, status));
      }
      if (['usdt_trc20', 'bank_transfer'].includes(method)) {
        conditions.push(eq(withdrawalRequests.method, method));
      }
      if (search) {
        const pattern = `%${search}%`;
        const numericId = /^\d+$/.test(search) ? parseInt(search, 10) : null;
        conditions.push(
          numericId
            ? or(
                ilike(withdrawalRequests.orderRef, pattern),
                ilike(users.username, pattern),
                ilike(users.displayName, pattern),
                ilike(users.email, pattern),
                eq(withdrawalRequests.userId, numericId)
              )
            : or(
                ilike(withdrawalRequests.orderRef, pattern),
                ilike(users.username, pattern),
                ilike(users.displayName, pattern),
                ilike(users.email, pattern)
              )
        );
      }

      const rows = await db
        .select({
          id: withdrawalRequests.id,
          orderRef: withdrawalRequests.orderRef,
          userId: withdrawalRequests.userId,
          method: withdrawalRequests.method,
          bankAccountId: withdrawalRequests.bankAccountId,
          usdtWalletId: withdrawalRequests.usdtWalletId,
          destinationMasked: withdrawalRequests.destinationMasked,
          amount: withdrawalRequests.amount,
          feeAmount: withdrawalRequests.feeAmount,
          netAmount: withdrawalRequests.netAmount,
          currency: withdrawalRequests.currency,
          verificationStatus: withdrawalRequests.verificationStatus,
          isSandbox: withdrawalRequests.isSandbox,
          status: withdrawalRequests.status,
          reviewedByUserId: withdrawalRequests.reviewedByUserId,
          reviewNote: withdrawalRequests.reviewNote,
          rejectionReason: withdrawalRequests.rejectionReason,
          payoutReference: withdrawalRequests.payoutReference,
          settlementEvidenceJson: withdrawalRequests.settlementEvidenceJson,
          processedAt: withdrawalRequests.processedAt,
          completedAt: withdrawalRequests.completedAt,
          updatedAt: withdrawalRequests.updatedAt,
          createdAt: withdrawalRequests.createdAt,
          username: users.username,
          userName: users.displayName,
          userEmail: users.email,
          userPhone: users.phone,
          countryCode: bankAccounts.countryCode,
          bankName: bankAccounts.bankName,
          recipientName: bankAccounts.recipientName,
          accountNumberMasked: bankAccounts.accountNumberMasked,
          routingCodeLabel: bankAccounts.routingCodeLabel,
          routingCodeValue: bankAccounts.routingCodeValue,
          bankCurrency: bankAccounts.currency,
          cryptocurrency: playerUsdtWallets.cryptocurrency,
          network: playerUsdtWallets.network,
          walletAddressMasked: playerUsdtWallets.walletAddressMasked,
        })
        .from(withdrawalRequests)
        .leftJoin(users, eq(withdrawalRequests.userId, users.id))
        .leftJoin(bankAccounts, eq(withdrawalRequests.bankAccountId, bankAccounts.id))
        .leftJoin(playerUsdtWallets, eq(withdrawalRequests.usdtWalletId, playerUsdtWallets.id))
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(withdrawalRequests.createdAt))
        .limit(150);

      return res.json({
        items: rows.map((r) => ({
          ...r,
          destinationMasked:
            r.destinationMasked ||
            (r.method === 'usdt_trc20'
              ? `TRON (TRC20) · ${r.walletAddressMasked || '****'}`
              : `${r.bankName || 'Bank'} (${r.accountNumberMasked || '****'})`),
        })),
      });
    } catch (error) {
      console.error('Admin withdrawals error:', error);
      return res.status(500).json({ error: 'Unable to load withdrawal queue.' });
    }
  }
);

adminFinanceSystemRouter.get(
  '/finance/withdrawals/:id/details',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (req: AuthenticatedRequest, res) => {
    const withdrawalId = parseInt(req.params.id, 10);
    const includeSensitive = String(req.query.includeSensitive || 'false') === 'true';
    if (!Number.isInteger(withdrawalId)) {
      return res.status(400).json({ error: 'Invalid withdrawal ID.' });
    }
    if (includeSensitive && !['super_admin', 'finance'].includes(req.authUser!.role)) {
      return res.status(403).json({
        error: 'Only authorized finance personnel may access unmasked destination details.',
      });
    }

    try {
      const [row] = await db
        .select({
          id: withdrawalRequests.id,
          orderRef: withdrawalRequests.orderRef,
          userId: withdrawalRequests.userId,
          method: withdrawalRequests.method,
          bankAccountId: withdrawalRequests.bankAccountId,
          usdtWalletId: withdrawalRequests.usdtWalletId,
          destinationMasked: withdrawalRequests.destinationMasked,
          destinationSnapshotEncrypted: withdrawalRequests.destinationSnapshotEncrypted,
          amount: withdrawalRequests.amount,
          feeAmount: withdrawalRequests.feeAmount,
          netAmount: withdrawalRequests.netAmount,
          currency: withdrawalRequests.currency,
          verificationStatus: withdrawalRequests.verificationStatus,
          isSandbox: withdrawalRequests.isSandbox,
          status: withdrawalRequests.status,
          reviewedByUserId: withdrawalRequests.reviewedByUserId,
          reviewNote: withdrawalRequests.reviewNote,
          rejectionReason: withdrawalRequests.rejectionReason,
          payoutReference: withdrawalRequests.payoutReference,
          settlementEvidenceJson: withdrawalRequests.settlementEvidenceJson,
          processedAt: withdrawalRequests.processedAt,
          completedAt: withdrawalRequests.completedAt,
          updatedAt: withdrawalRequests.updatedAt,
          createdAt: withdrawalRequests.createdAt,
          username: users.username,
          userName: users.displayName,
          userEmail: users.email,
          countryCode: bankAccounts.countryCode,
          bankName: bankAccounts.bankName,
          recipientName: bankAccounts.recipientName,
          accountNumberMasked: bankAccounts.accountNumberMasked,
          accountNumberEncrypted: bankAccounts.accountNumberEncrypted,
          routingCodeLabel: bankAccounts.routingCodeLabel,
          routingCodeValue: bankAccounts.routingCodeValue,
          bankCurrency: bankAccounts.currency,
          cryptocurrency: playerUsdtWallets.cryptocurrency,
          network: playerUsdtWallets.network,
          walletAddressMasked: playerUsdtWallets.walletAddressMasked,
          walletAddressEncrypted: playerUsdtWallets.walletAddressEncrypted,
        })
        .from(withdrawalRequests)
        .leftJoin(users, eq(withdrawalRequests.userId, users.id))
        .leftJoin(bankAccounts, eq(withdrawalRequests.bankAccountId, bankAccounts.id))
        .leftJoin(playerUsdtWallets, eq(withdrawalRequests.usdtWalletId, playerUsdtWallets.id))
        .where(eq(withdrawalRequests.id, withdrawalId))
        .limit(1);

      if (!row) {
        return res.status(404).json({ error: 'Withdrawal order not found.' });
      }

      let sensitiveDestination: Record<string, unknown> | null = null;
      if (includeSensitive) {
        if (row.destinationSnapshotEncrypted) {
          try {
            sensitiveDestination = JSON.parse(decryptSensitive(row.destinationSnapshotEncrypted));
          } catch {
            sensitiveDestination = null;
          }
        }
        if (!sensitiveDestination && row.method === 'usdt_trc20' && row.walletAddressEncrypted) {
          sensitiveDestination = {
            method: 'usdt_trc20',
            cryptocurrency: row.cryptocurrency || 'USDT',
            network: row.network || 'TRON (TRC20)',
            walletAddress: decryptSensitive(row.walletAddressEncrypted),
          };
        } else if (!sensitiveDestination && row.accountNumberEncrypted) {
          sensitiveDestination = {
            method: 'bank_transfer',
            countryCode: row.countryCode,
            bankName: row.bankName,
            recipientName: row.recipientName,
            accountNumber: decryptSensitive(row.accountNumberEncrypted),
            routingCodeLabel: row.routingCodeLabel,
            routingCodeValue: row.routingCodeValue,
            currency: row.bankCurrency || row.currency,
          };
        }

        await recordAuditLog({
          actorUserId: req.authUser!.id,
          actorEmail: req.authUser!.username || req.authUser!.email,
          action: 'admin.withdrawal_sensitive_viewed',
          entityType: 'withdrawal_request',
          entityId: row.orderRef,
          details: { method: row.method, targetUserId: row.userId },
          ipAddress: req.ip,
        });
      }

      const history = await db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          actorEmail: auditLogs.actorEmail,
          details: auditLogs.detailsJson,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.entityType, 'withdrawal_request'),
            eq(auditLogs.entityId, row.orderRef)
          )
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(30);

      const {
        destinationSnapshotEncrypted: _dse,
        accountNumberEncrypted: _ane,
        walletAddressEncrypted: _wae,
        ...safeDetails
      } = row;

      return res.json({
        withdrawal: {
          ...safeDetails,
          destinationMasked:
            safeDetails.destinationMasked ||
            (safeDetails.method === 'usdt_trc20'
              ? `TRON (TRC20) · ${safeDetails.walletAddressMasked || '****'}`
              : `${safeDetails.bankName || 'Bank'} (${safeDetails.accountNumberMasked || '****'})`),
        },
        sensitiveDestination,
        auditHistory: history,
      });
    } catch (error) {
      console.error('Admin withdrawal details error:', error);
      return res.status(500).json({ error: 'Unable to load withdrawal details.' });
    }
  }
);

adminFinanceSystemRouter.post(
  '/finance/withdrawals/:id/review',
  requireAdmin(['super_admin', 'finance']),
  async (req: AuthenticatedRequest, res) => {
    const withdrawalId = parseInt(req.params.id, 10);
    const schema = z.object({
      action: z.enum(['approve', 'process', 'complete', 'reject', 'fail']),
      payoutReference: z.string().trim().max(120).optional(),
      settlementEvidence: z.string().trim().max(500).optional(),
      rejectionReason: z.string().trim().max(240).optional(),
      note: z.string().trim().max(240).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(withdrawalId) || !parsed.success) {
      return res.status(400).json({ error: 'Invalid withdrawal review request.' });
    }

    const { action, payoutReference, settlementEvidence, rejectionReason, note } = parsed.data;
    if (action === 'reject' && (!rejectionReason || rejectionReason.trim().length < 3)) {
      return res.status(400).json({
        error: 'A rejection reason (minimum 3 characters) is required when rejecting a withdrawal.',
      });
    }

    try {
      const result = await db.transaction(async (tx) => {
        const [wd] = await tx
          .select()
          .from(withdrawalRequests)
          .where(eq(withdrawalRequests.id, withdrawalId))
          .for('update')
          .limit(1);

        if (!wd) throw new Error('NOT_FOUND');

        if (action === 'approve') {
          if (wd.status !== 'pending') throw new Error('INVALID_STATE');
          const [updated] = await tx
            .update(withdrawalRequests)
            .set({
              status: 'approved',
              reviewedByUserId: req.authUser!.id,
              reviewNote: note || 'Approved for payout processing',
              updatedAt: new Date(),
            })
            .where(eq(withdrawalRequests.id, wd.id))
            .returning();
          return updated;
        }

        if (action === 'process') {
          if (!['pending', 'approved'].includes(wd.status)) throw new Error('INVALID_STATE');
          const [updated] = await tx
            .update(withdrawalRequests)
            .set({
              status: 'processing',
              reviewedByUserId: req.authUser!.id,
              reviewNote: note || 'Marked as processing',
              processedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(withdrawalRequests.id, wd.id))
            .returning();
          return updated;
        }

        if (action === 'complete') {
          if (!['pending', 'approved', 'processing'].includes(wd.status)) {
            throw new Error('INVALID_STATE');
          }
          const confirmedRef = payoutReference?.trim() || '';
          const evidenceText = settlementEvidence?.trim() || '';

          if (!wd.isSandbox) {
            if (confirmedRef.length < 6 || evidenceText.length < 8) {
              throw new Error('REAL_SETTLEMENT_EVIDENCE_REQUIRED');
            }
          }

          const finalRef = wd.isSandbox ? confirmedRef || `SBX-${wd.orderRef}` : confirmedRef;
          const [updated] = await tx
            .update(withdrawalRequests)
            .set({
              status: 'completed',
              reviewedByUserId: req.authUser!.id,
              payoutReference: finalRef,
              settlementEvidenceJson: {
                mode: wd.isSandbox ? 'sandbox' : 'real_verified',
                payoutReference: finalRef,
                evidence: evidenceText || 'Sandbox test verification',
                verifiedByUserId: req.authUser!.id,
                verifiedAt: new Date().toISOString(),
              },
              reviewNote: note || (wd.isSandbox ? 'Sandbox withdrawal completed' : 'Verified settlement completed'),
              completedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(withdrawalRequests.id, wd.id))
            .returning();
          return updated;
        }

        // reject or fail: atomically refund reserved balance (idempotent via orderRef)
        if (!['pending', 'approved', 'processing'].includes(wd.status)) {
          throw new Error('INVALID_STATE');
        }

        const finalStatus = action === 'fail' ? 'failed' : 'rejected';
        const reasonText =
          rejectionReason?.trim() ||
          note?.trim() ||
          (finalStatus === 'failed'
            ? 'Withdrawal failed; reserved balance returned to wallet'
            : 'Withdrawal rejected; reserved balance returned to wallet');

        await applyWalletMutationTx(tx, {
          userId: wd.userId,
          type: 'withdrawal_refund',
          amount: parseFloat(wd.amount),
          idempotencyKey: `wd-refund:${wd.orderRef}`,
          sourceType: 'withdrawal_refund',
          sourceId: wd.orderRef,
          note: `Withdrawal ${finalStatus} and refunded (${wd.orderRef}): ${reasonText}`,
          totalsDelta: { withdrawn: -parseFloat(wd.amount) },
        });

        const [updated] = await tx
          .update(withdrawalRequests)
          .set({
            status: finalStatus,
            reviewedByUserId: req.authUser!.id,
            rejectionReason: reasonText,
            reviewNote: note || reasonText,
            updatedAt: new Date(),
          })
          .where(eq(withdrawalRequests.id, wd.id))
          .returning();
        return updated;
      });

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: `admin.withdrawal_${action}`,
        entityType: 'withdrawal_request',
        entityId: result.orderRef,
        details: { payoutReference, rejectionReason, note, isSandbox: result.isSandbox },
        ipAddress: req.ip,
      });

      return res.json({ withdrawal: result });
    } catch (error: any) {
      if (error?.message === 'NOT_FOUND') return res.status(404).json({ error: 'Withdrawal not found.' });
      if (error?.message === 'INVALID_STATE')
        return res.status(400).json({ error: 'Withdrawal is not in a valid state for this action.' });
      if (error?.message === 'REAL_SETTLEMENT_EVIDENCE_REQUIRED')
        return res.status(400).json({
          error:
            'Real-money withdrawals require both a verified payout reference (min 6 chars) and settlement evidence (min 8 chars) before marking Completed.',
        });
      console.error('Withdrawal review error:', error);
      return res.status(500).json({ error: 'Withdrawal review failed.' });
    }
  }
);

// =========================================================================
// 12. FINANCIAL TRANSACTIONS & RECONCILIATION
// =========================================================================
adminFinanceSystemRouter.get(
  '/finance/ledger',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (req, res) => {
    const type = String(req.query.type || 'all');
    const search = String(req.query.search || '').trim();
    try {
      const conditions = [];
      if (type !== 'all') {
        conditions.push(eq(ledgerTransactions.type, type));
      }
      if (search) {
        conditions.push(
          or(
            ilike(ledgerTransactions.txRef, `%${search}%`),
            ilike(ledgerTransactions.sourceId, `%${search}%`),
            ilike(users.displayName, `%${search}%`),
            ilike(users.email, `%${search}%`),
            ilike(users.phone, `%${search}%`)
          )!
        );
      }

      const rows = await db
        .select({
          tx: ledgerTransactions,
          userName: users.displayName,
          userEmail: users.email,
          userPhone: users.phone,
        })
        .from(ledgerTransactions)
        .leftJoin(users, eq(ledgerTransactions.userId, users.id))
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(ledgerTransactions.createdAt))
        .limit(150);

      return res.json({
        items: rows.map((r) => ({
          ...r.tx,
          userName: r.userName,
          userEmail: r.userEmail,
          userPhone: r.userPhone,
        })),
      });
    } catch (error) {
      console.error('Admin ledger error:', error);
      return res.status(500).json({ error: 'Unable to load financial transactions.' });
    }
  }
);

adminFinanceSystemRouter.get(
  '/finance/reconcile',
  requireAdmin(['super_admin', 'finance']),
  async (_req, res) => {
    try {
      const rows = await reconcileWalletLedger();
      const discrepancies = rows.filter((r: any) => Math.abs(parseFloat(r.discrepancy || '0')) > 0.001);
      return res.json({
        checkedWallets: rows.length,
        discrepancyCount: discrepancies.length,
        rows,
      });
    } catch (error) {
      console.error('Reconcile error:', error);
      return res.status(500).json({ error: 'Ledger reconciliation failed.' });
    }
  }
);

// =========================================================================
// 13, 14, 15. AGENT, REFERRAL & COMMISSION MANAGEMENT
// =========================================================================
adminFinanceSystemRouter.get(
  '/agency/overview',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (_req, res) => {
    try {
      const topAgents = await db.execute(sql`
        SELECT
          u.id,
          u.username,
          u.display_name,
          u.email,
          u.phone,
          u.role,
          u.invite_code,
          (SELECT COUNT(*)::int FROM users r WHERE r.referred_by_id = u.id) AS direct_referrals,
          COALESCE((SELECT SUM(c.commission_amount)::numeric(18,2) FROM commissions c WHERE c.agent_user_id = u.id), 0) AS total_commission
        FROM users u
        WHERE u.role = 'agent' OR EXISTS (SELECT 1 FROM users r WHERE r.referred_by_id = u.id)
        ORDER BY total_commission DESC, direct_referrals DESC
        LIMIT 50
      `);

      return res.json({ agents: topAgents.rows });
    } catch (error) {
      console.error('Admin agency overview error:', error);
      return res.status(500).json({ error: 'Unable to load agent accounts.' });
    }
  }
);

adminFinanceSystemRouter.patch(
  '/agents/:id',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const id = parseInt(req.params.id, 10);
    const schema = z.object({ role: z.enum(['player', 'agent']) });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      return res.status(400).json({ error: 'Invalid agent update request.' });
    }
    try {
      const [updated] = await db
        .update(users)
        .set({ role: parsed.data.role })
        .where(eq(users.id, id))
        .returning();
      if (!updated) return res.status(404).json({ error: 'User not found.' });

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'admin.agent_role_updated',
        entityType: 'user',
        entityId: String(id),
        details: { role: parsed.data.role },
        ipAddress: req.ip,
      });

      return res.json({ user: updated });
    } catch (error) {
      console.error('Update agent role error:', error);
      return res.status(500).json({ error: 'Unable to update agent role.' });
    }
  }
);

adminFinanceSystemRouter.get(
  '/referrals',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (req, res) => {
    try {
      const rawSearch = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
      const pageSize = Math.min(100, Math.max(10, parseInt(String(req.query.pageSize || '25'), 10) || 25));
      const sortDir = String(req.query.sortDir || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc';
      const offset = (page - 1) * pageSize;

      const escapedSearch = rawSearch.replace(/[\\%_]/g, (m) => `\\${m}`);
      const likePattern = `%${escapedSearch}%`;
      const whereClause = rawSearch
        ? sql`WHERE (
            COALESCE(child.username, '') ILIKE ${likePattern} ESCAPE '\\'
            OR COALESCE(child.display_name, '') ILIKE ${likePattern} ESCAPE '\\'
            OR COALESCE(child.email, '') ILIKE ${likePattern} ESCAPE '\\'
            OR COALESCE(child.invite_code, '') ILIKE ${likePattern} ESCAPE '\\'
            OR COALESCE(parent.username, '') ILIKE ${likePattern} ESCAPE '\\'
            OR COALESCE(parent.display_name, '') ILIKE ${likePattern} ESCAPE '\\'
            OR COALESCE(parent.invite_code, '') ILIKE ${likePattern} ESCAPE '\\'
            OR COALESCE(mc.invite_code_used, '') ILIKE ${likePattern} ESCAPE '\\'
            OR COALESCE(mc.combined_invite_code, '') ILIKE ${likePattern} ESCAPE '\\'
          )`
        : sql``;

      const orderSql = sortDir === 'asc' ? sql`ORDER BY child.created_at ASC` : sql`ORDER BY child.created_at DESC`;

      const [countRes, rows] = await Promise.all([
        db.execute(sql`
          SELECT count(*)::int AS total
          FROM users child
          INNER JOIN users parent ON child.referred_by_id = parent.id
          LEFT JOIN master_customers mc ON mc.player_id = child.id
          ${whereClause}
        `),
        db.execute(sql`
          SELECT
            child.id AS referred_user_id,
            COALESCE(child.username, child.display_name) AS referred_name,
            child.username AS referred_username,
            child.email AS referred_email,
            child.phone AS referred_phone,
            child.status AS referred_status,
            child.created_at AS joined_at,
            parent.id AS referrer_user_id,
            COALESCE(parent.username, parent.display_name) AS referrer_name,
            parent.username AS referrer_username,
            COALESCE(mc.invite_code_used, parent.invite_code) AS referrer_code
          FROM users child
          INNER JOIN users parent ON child.referred_by_id = parent.id
          LEFT JOIN master_customers mc ON mc.player_id = child.id
          ${whereClause}
          ${orderSql}
          LIMIT ${pageSize}
          OFFSET ${offset}
        `),
      ]);

      const total = Number((countRes.rows[0] as any)?.total ?? 0);
      return res.json({
        items: rows.rows,
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      });
    } catch (error) {
      console.error('Admin referrals error:', error);
      return res.status(500).json({ error: 'Unable to load referrals.' });
    }
  }
);

adminFinanceSystemRouter.get(
  '/commissions',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (_req, res) => {
    try {
      const rows = await db
        .select({
          commission: commissions,
          agentName: users.displayName,
        })
        .from(commissions)
        .leftJoin(users, eq(commissions.agentUserId, users.id))
        .orderBy(desc(commissions.createdAt))
        .limit(100);

      return res.json({
        items: rows.map((r) => ({ ...r.commission, agentName: r.agentName })),
      });
    } catch (error) {
      console.error('Admin commissions error:', error);
      return res.status(500).json({ error: 'Unable to load commissions.' });
    }
  }
);

// =========================================================================
// 16 & 17. GIFT CODES & PROMOTIONS CAMPAIGNS
// =========================================================================
adminFinanceSystemRouter.get(
  '/promotions',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (_req, res) => {
    try {
      const [codes, redemptions] = await Promise.all([
        db.select().from(giftCodes).orderBy(desc(giftCodes.createdAt)).limit(50),
        db
          .select({
            redemption: giftRedemptions,
            userName: users.displayName,
            code: giftCodes.code,
          })
          .from(giftRedemptions)
          .leftJoin(users, eq(giftRedemptions.userId, users.id))
          .leftJoin(giftCodes, eq(giftRedemptions.giftCodeId, giftCodes.id))
          .orderBy(desc(giftRedemptions.redeemedAt))
          .limit(50),
      ]);

      return res.json({
        giftCodes: codes,
        redemptions: redemptions.map((r) => ({
          ...r.redemption,
          userName: r.userName,
          code: r.code,
        })),
      });
    } catch (error) {
      console.error('Admin gift codes error:', error);
      return res.status(500).json({ error: 'Unable to load gift codes.' });
    }
  }
);

adminFinanceSystemRouter.post(
  '/promotions',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      code: z.string().trim().min(4).max(32),
      title: z.string().trim().min(3).max(80),
      rewardAmount: z.number().positive().max(10000),
      maxRedemptions: z.number().int().min(1).max(100000),
      minDepositRequired: z.number().min(0).default(0),
      expiresInDays: z.number().int().min(1).max(365).default(30),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid gift code data.' });
    }

    try {
      const expiresAt = new Date(Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000);
      const [created] = await db
        .insert(giftCodes)
        .values({
          code: parsed.data.code.toUpperCase(),
          title: parsed.data.title,
          rewardAmount: parsed.data.rewardAmount.toFixed(2),
          maxRedemptions: parsed.data.maxRedemptions,
          minDepositRequired: parsed.data.minDepositRequired.toFixed(2),
          isActive: true,
          expiresAt,
          createdByUserId: req.authUser!.id,
        })
        .returning();

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'admin.gift_code_created',
        entityType: 'gift_code',
        entityId: created.code,
        details: { rewardAmount: created.rewardAmount, maxRedemptions: created.maxRedemptions },
        ipAddress: req.ip,
      });

      return res.status(201).json({ giftCode: created });
    } catch (error: any) {
      if (String(error?.message || '').includes('unique')) {
        return res.status(409).json({ error: 'A gift code with this code already exists.' });
      }
      console.error('Create gift code error:', error);
      return res.status(500).json({ error: 'Unable to create gift code.' });
    }
  }
);

adminFinanceSystemRouter.patch(
  '/promotions/:id',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const id = parseInt(req.params.id, 10);
    const schema = z.object({ isActive: z.boolean() });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      return res.status(400).json({ error: 'Invalid gift code update.' });
    }
    try {
      const [updated] = await db
        .update(giftCodes)
        .set({ isActive: parsed.data.isActive })
        .where(eq(giftCodes.id, id))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Gift code not found.' });
      return res.json({ giftCode: updated });
    } catch (error) {
      console.error('Toggle gift code error:', error);
      return res.status(500).json({ error: 'Unable to update gift code.' });
    }
  }
);

interface CampaignItem {
  id: string;
  title: string;
  description: string;
  bonusType: 'deposit_match' | 'cashback' | 'referral_boost' | 'fixed_referral_reward' | 'event';
  bonusPercent: number;
  minQualifyingAmount: number;
  fixedRewardAmount: number;
  rewardRecipient: 'referrer' | 'referred_friend' | 'both';
  firstDepositOnly: boolean;
  oneRewardPerReferredFriend: boolean;
  startDate: string | null;
  expirationDate: string | null;
  active: boolean;
  sandboxOnly: boolean;
  realMoneyEnabled: boolean;
  createdAt: string;
  updatedAt?: string;
}

const campaignInputSchema = z.object({
  title: z.string().trim().min(3, 'Campaign title must be at least 3 characters.').max(120),
  description: z.string().trim().min(5, 'Description must be at least 5 characters.').max(500),
  bonusType: z
    .enum(['deposit_match', 'cashback', 'referral_boost', 'fixed_referral_reward', 'event'])
    .default('fixed_referral_reward'),
  bonusPercent: z.coerce.number().min(0).max(100).default(0),
  minQualifyingAmount: z.coerce.number().min(0, 'Minimum qualifying deposit cannot be negative.').default(0),
  fixedRewardAmount: z.coerce.number().min(0, 'Fixed reward amount cannot be negative.').default(0),
  rewardRecipient: z.enum(['referrer', 'referred_friend', 'both']).default('referrer'),
  firstDepositOnly: z.boolean().default(true),
  oneRewardPerReferredFriend: z.boolean().default(true),
  startDate: z.string().trim().nullable().optional(),
  expirationDate: z.string().trim().nullable().optional(),
  active: z.boolean().default(true),
  realMoneyEnabled: z.boolean().optional().default(false),
});

function normalizeCampaignRecord(raw: any): CampaignItem {
  return {
    id: String(raw.id),
    title: String(raw.title || ''),
    description: String(raw.description || ''),
    bonusType: raw.bonusType || 'deposit_match',
    bonusPercent: Number(raw.bonusPercent ?? 0),
    minQualifyingAmount: Number(raw.minQualifyingAmount ?? 0),
    fixedRewardAmount: Number(raw.fixedRewardAmount ?? 0),
    rewardRecipient: raw.rewardRecipient || 'referrer',
    firstDepositOnly: raw.firstDepositOnly !== false,
    oneRewardPerReferredFriend: raw.oneRewardPerReferredFriend !== false,
    startDate: raw.startDate || null,
    expirationDate: raw.expirationDate || null,
    active: Boolean(raw.active),
    sandboxOnly: true,
    realMoneyEnabled: false,
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt,
  };
}

adminFinanceSystemRouter.get(
  '/campaigns',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (_req, res) => {
    const rawItems = await getSettingJson<any[]>('promotions_campaigns', []);
    return res.json({
      sandboxOnly: true,
      realMoneyPromotionsEnabled: false,
      items: rawItems.map(normalizeCampaignRecord),
    });
  }
);

adminFinanceSystemRouter.post(
  '/campaigns',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    if (req.body?.realMoneyEnabled === true) {
      return res.status(403).json({
        error:
          'Real-money promotions are disabled until required compliance and payment checks are completed. Use Sandbox Test Mode.',
      });
    }
    const parsed = campaignInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid campaign data.' });
    }
    const d = parsed.data;
    if (d.startDate && d.expirationDate && d.startDate > d.expirationDate) {
      return res.status(400).json({ error: 'Expiration date must be on or after the start date.' });
    }
    if (d.bonusType === 'fixed_referral_reward' && d.fixedRewardAmount <= 0) {
      return res.status(400).json({ error: 'Fixed reward amount must be greater than 0.' });
    }

    const current = (await getSettingJson<any[]>('promotions_campaigns', [])).map(normalizeCampaignRecord);
    const nowIso = new Date().toISOString();
    const item: CampaignItem = {
      id: `CMP-${Date.now().toString(36).toUpperCase()}`,
      title: d.title,
      description: d.description,
      bonusType: d.bonusType,
      bonusPercent: d.bonusPercent,
      minQualifyingAmount: d.minQualifyingAmount,
      fixedRewardAmount: d.fixedRewardAmount,
      rewardRecipient: d.rewardRecipient,
      firstDepositOnly: d.firstDepositOnly,
      oneRewardPerReferredFriend: d.oneRewardPerReferredFriend,
      startDate: d.startDate || null,
      expirationDate: d.expirationDate || null,
      active: d.active,
      sandboxOnly: true,
      realMoneyEnabled: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const next = [item, ...current];
    await upsertSettingJson('promotions_campaigns', next, req.authUser!.id);

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.username || req.authUser!.email,
      action: 'admin.campaign_created',
      entityType: 'campaign',
      entityId: item.id,
      details: {
        title: item.title,
        bonusType: item.bonusType,
        minQualifyingAmount: item.minQualifyingAmount,
        fixedRewardAmount: item.fixedRewardAmount,
        rewardRecipient: item.rewardRecipient,
        sandboxOnly: true,
      },
      ipAddress: req.ip,
    });
    return res.status(201).json({ campaign: item, items: next });
  }
);

const campaignUpdateSchema = z.object({
  title: z.string().trim().min(3, 'Campaign title must be at least 3 characters.').max(120).optional(),
  description: z.string().trim().min(5, 'Description must be at least 5 characters.').max(500).optional(),
  bonusType: z
    .enum(['deposit_match', 'cashback', 'referral_boost', 'fixed_referral_reward', 'event'])
    .optional(),
  bonusPercent: z.coerce.number().min(0).max(100).optional(),
  minQualifyingAmount: z.coerce.number().min(0, 'Minimum qualifying deposit cannot be negative.').optional(),
  fixedRewardAmount: z.coerce.number().min(0, 'Fixed reward amount cannot be negative.').optional(),
  rewardRecipient: z.enum(['referrer', 'referred_friend', 'both']).optional(),
  firstDepositOnly: z.boolean().optional(),
  oneRewardPerReferredFriend: z.boolean().optional(),
  startDate: z.string().trim().nullable().optional(),
  expirationDate: z.string().trim().nullable().optional(),
  active: z.boolean().optional(),
  realMoneyEnabled: z.boolean().optional(),
});

async function updateCampaignHandler(req: AuthenticatedRequest, res: any) {
  if (req.body?.realMoneyEnabled === true) {
    return res.status(403).json({
      error:
        'Real-money promotions are disabled until required compliance and payment checks are completed. Use Sandbox Test Mode.',
    });
  }
  const current = (await getSettingJson<any[]>('promotions_campaigns', [])).map(normalizeCampaignRecord);
  const existing = current.find((c) => c.id === req.params.id);
  if (!existing) {
    return res.status(404).json({ error: 'Promotion campaign not found.' });
  }

  const parsed = campaignUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid campaign update.' });
  }

  const merged: CampaignItem = {
    ...existing,
    ...parsed.data,
    startDate: parsed.data.startDate !== undefined ? parsed.data.startDate || null : existing.startDate,
    expirationDate:
      parsed.data.expirationDate !== undefined ? parsed.data.expirationDate || null : existing.expirationDate,
    sandboxOnly: true,
    realMoneyEnabled: false,
    updatedAt: new Date().toISOString(),
  };

  if (merged.startDate && merged.expirationDate && merged.startDate > merged.expirationDate) {
    return res.status(400).json({ error: 'Expiration date must be on or after the start date.' });
  }
  if (merged.bonusType === 'fixed_referral_reward' && merged.fixedRewardAmount <= 0) {
    return res.status(400).json({ error: 'Fixed reward amount must be greater than 0.' });
  }

  const next = current.map((c) => (c.id === req.params.id ? merged : c));
  await upsertSettingJson('promotions_campaigns', next, req.authUser!.id);

  await recordAuditLog({
    actorUserId: req.authUser!.id,
    actorEmail: req.authUser!.username || req.authUser!.email,
    action: 'admin.campaign_updated',
    entityType: 'campaign',
    entityId: merged.id,
    details: {
      title: merged.title,
      active: merged.active,
      minQualifyingAmount: merged.minQualifyingAmount,
      fixedRewardAmount: merged.fixedRewardAmount,
    },
    ipAddress: req.ip,
  });

  return res.json({ campaign: merged, items: next });
}

adminFinanceSystemRouter.patch(
  '/campaigns/:id',
  requireAdmin(['super_admin', 'admin']),
  updateCampaignHandler
);

adminFinanceSystemRouter.put(
  '/campaigns/:id',
  requireAdmin(['super_admin', 'admin']),
  updateCampaignHandler
);

adminFinanceSystemRouter.delete(
  '/campaigns/:id',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const current = (await getSettingJson<any[]>('promotions_campaigns', [])).map(normalizeCampaignRecord);
    const next = current.filter((c) => c.id !== req.params.id);
    await upsertSettingJson('promotions_campaigns', next, req.authUser!.id);
    return res.json({ items: next });
  }
);

adminFinanceSystemRouter.get(
  '/campaigns/sandbox-rewards',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (req, res) => {
    const campaignId = String(req.query.campaignId || '').trim();
    const rows = campaignId
      ? await db
          .select()
          .from(sandboxPromotionRewards)
          .where(eq(sandboxPromotionRewards.campaignId, campaignId))
          .orderBy(desc(sandboxPromotionRewards.createdAt))
          .limit(100)
      : await db
          .select()
          .from(sandboxPromotionRewards)
          .orderBy(desc(sandboxPromotionRewards.createdAt))
          .limit(100);
    return res.json({ isSandbox: true, nonWithdrawable: true, items: rows });
  }
);

adminFinanceSystemRouter.post(
  '/campaigns/:id/sandbox-simulate',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      referrerUsername: z.string().trim().min(2).max(64),
      referredUsername: z.string().trim().min(2).max(64),
      depositAmount: z.coerce.number().positive('Deposit amount must be positive.'),
      isFirstDeposit: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid sandbox simulation payload.' });
    }

    const { referrerUsername, referredUsername, depositAmount, isFirstDeposit } = parsed.data;
    if (referrerUsername.toLowerCase() === referredUsername.toLowerCase()) {
      return res.status(400).json({ error: 'Self-referral is not eligible for referral rewards.' });
    }

    const current = (await getSettingJson<any[]>('promotions_campaigns', [])).map(normalizeCampaignRecord);
    const campaign = current.find((c) => c.id === req.params.id);
    if (!campaign) {
      return res.status(404).json({ error: 'Promotion campaign not found.' });
    }
    if (!campaign.active) {
      return res.status(400).json({ error: 'Campaign is currently inactive.' });
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    if (campaign.startDate && todayStr < campaign.startDate) {
      return res.status(400).json({ error: `Campaign has not started yet (starts ${campaign.startDate}).` });
    }
    if (campaign.expirationDate && todayStr > campaign.expirationDate) {
      return res.status(400).json({ error: `Campaign expired on ${campaign.expirationDate}.` });
    }

    if (depositAmount < campaign.minQualifyingAmount) {
      return res.status(400).json({
        error: `Deposit $${depositAmount.toFixed(2)} is below the minimum qualifying deposit of $${campaign.minQualifyingAmount.toFixed(2)}.`,
      });
    }

    if (campaign.firstDepositOnly && !isFirstDeposit) {
      return res.status(400).json({
        error: 'This campaign applies to first deposit only.',
      });
    }

    const rewardAmount =
      campaign.fixedRewardAmount > 0
        ? Math.round(campaign.fixedRewardAmount * 100) / 100
        : Math.round(((depositAmount * campaign.bonusPercent) / 100) * 100) / 100;

    if (rewardAmount <= 0) {
      return res.status(400).json({ error: 'Calculated reward amount must be greater than 0.' });
    }

    const normalizedReferred = referredUsername.toLowerCase();
    const normalizedReferrer = referrerUsername.toLowerCase();

    if (campaign.oneRewardPerReferredFriend) {
      const existing = await db
        .select({ id: sandboxPromotionRewards.id })
        .from(sandboxPromotionRewards)
        .where(
          and(
            eq(sandboxPromotionRewards.campaignId, campaign.id),
            eq(sandboxPromotionRewards.referredUsername, normalizedReferred)
          )
        )
        .limit(1);
      if (existing.length > 0) {
        return res.status(409).json({
          error: `Duplicate reward blocked: referred friend "${referredUsername}" has already been rewarded under this campaign.`,
        });
      }
    }

    const recipients: { role: 'referrer' | 'referred_friend'; username: string }[] =
      campaign.rewardRecipient === 'both'
        ? [
            { role: 'referrer', username: normalizedReferrer },
            { role: 'referred_friend', username: normalizedReferred },
          ]
        : campaign.rewardRecipient === 'referred_friend'
        ? [{ role: 'referred_friend', username: normalizedReferred }]
        : [{ role: 'referrer', username: normalizedReferrer }];

    const inserted = [];
    for (const r of recipients) {
      const [row] = await db
        .insert(sandboxPromotionRewards)
        .values({
          campaignId: campaign.id,
          campaignTitle: campaign.title,
          referrerUsername: normalizedReferrer,
          referredUsername: normalizedReferred,
          recipientRole: r.role,
          recipientUsername: r.username,
          depositAmount: depositAmount.toFixed(2),
          rewardAmount: rewardAmount.toFixed(2),
          isFirstDeposit,
          isSandbox: true,
          isWithdrawable: false,
          status: 'credited_virtual',
          idempotencyKey: `sbx:${campaign.id}:${normalizedReferred}:${r.role}:${crypto.randomBytes(4).toString('hex')}`,
          adminUserId: req.authUser!.id,
          adminEmail: req.authUser!.username || req.authUser!.email || null,
        })
        .returning();
      inserted.push(row);
    }

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.username || req.authUser!.email,
      action: 'admin.sandbox_reward_simulated',
      entityType: 'sandbox_promotion_reward',
      entityId: campaign.id,
      details: {
        referrerUsername: normalizedReferrer,
        referredUsername: normalizedReferred,
        depositAmount,
        rewardAmount,
        recipient: campaign.rewardRecipient,
        isSandbox: true,
        isWithdrawable: false,
      },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      isSandbox: true,
      isWithdrawable: false,
      rewardAmount,
      rewards: inserted,
    });
  }
);

// =========================================================================
// 18. CUSTOMER SERVICE (SUPPORT TICKETS)
// =========================================================================
adminFinanceSystemRouter.get(
  '/support/tickets',
  requireAdmin(['super_admin', 'admin', 'support', 'finance']),
  async (req, res) => {
    const status = String(req.query.status || 'all');
    const search = String(req.query.search || '').trim();
    try {
      const conditions = [];
      if (['open', 'in_progress', 'resolved', 'closed'].includes(status)) {
        conditions.push(eq(supportTickets.status, status));
      }
      if (search) {
        conditions.push(
          or(
            ilike(supportTickets.ticketRef, `%${search}%`),
            ilike(supportTickets.subject, `%${search}%`),
            ilike(users.username, `%${search}%`),
            ilike(users.displayName, `%${search}%`),
            ilike(users.email, `%${search}%`),
            ilike(users.phone, `%${search}%`)
          )!
        );
      }

      const [rows, countRows] = await Promise.all([
        db
          .select({
            ticket: supportTickets,
            userName: users.displayName,
            userUsername: users.username,
            userEmail: users.email,
            userPhone: users.phone,
          })
          .from(supportTickets)
          .leftJoin(users, eq(supportTickets.userId, users.id))
          .where(conditions.length ? and(...conditions) : undefined)
          .orderBy(desc(supportTickets.updatedAt))
          .limit(100),
        db
          .select({
            status: supportTickets.status,
            count: sql<number>`count(*)::int`,
          })
          .from(supportTickets)
          .groupBy(supportTickets.status),
      ]);

      const statusCounts = { all: 0, open: 0, in_progress: 0, resolved: 0, closed: 0 };
      for (const r of countRows) {
        statusCounts.all += r.count;
        if (r.status in statusCounts) {
          (statusCounts as any)[r.status] = r.count;
        }
      }

      return res.json({
        statusCounts,
        items: rows.map((r) => ({
          ...r.ticket,
          userName: r.userName,
          userUsername: r.userUsername,
          userEmail: r.userEmail,
          userPhone: r.userPhone,
        })),
      });
    } catch (error) {
      console.error('Admin support list error:', error);
      return res.status(500).json({ error: 'Unable to load support tickets.' });
    }
  }
);

adminFinanceSystemRouter.get(
  '/support/tickets/:id',
  requireAdmin(['super_admin', 'admin', 'support', 'finance']),
  async (req, res) => {
    const ticketId = parseInt(req.params.id, 10);
    if (!Number.isInteger(ticketId)) return res.status(400).json({ error: 'Invalid ticket ID.' });

    try {
      const [row] = await db
        .select({
          ticket: supportTickets,
          userName: users.displayName,
          userUsername: users.username,
          userEmail: users.email,
          userPhone: users.phone,
        })
        .from(supportTickets)
        .leftJoin(users, eq(supportTickets.userId, users.id))
        .where(eq(supportTickets.id, ticketId))
        .limit(1);
      if (!row) return res.status(404).json({ error: 'Ticket not found.' });

      const messages = await db
        .select()
        .from(supportMessages)
        .where(eq(supportMessages.ticketId, row.ticket.id))
        .orderBy(supportMessages.createdAt);

      return res.json({
        ticket: {
          ...row.ticket,
          userName: row.userName,
          userUsername: row.userUsername,
          userEmail: row.userEmail,
          userPhone: row.userPhone,
        },
        messages,
      });
    } catch (error) {
      console.error('Admin ticket detail error:', error);
      return res.status(500).json({ error: 'Unable to load ticket conversation.' });
    }
  }
);

adminFinanceSystemRouter.post(
  '/support/tickets/:id/reply',
  requireAdmin(['super_admin', 'admin', 'support', 'finance']),
  async (req: AuthenticatedRequest, res) => {
    const ticketId = parseInt(req.params.id, 10);
    const schema = z.object({
      message: z.string().trim().min(1).max(2000),
      status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
      internalNotes: z.string().trim().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(ticketId) || !parsed.success) {
      return res.status(400).json({ error: 'Valid reply message required.' });
    }

    try {
      const [ticket] = await db
        .select()
        .from(supportTickets)
        .where(eq(supportTickets.id, ticketId))
        .limit(1);
      if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });

      const [msg] = await db
        .insert(supportMessages)
        .values({
          ticketId: ticket.id,
          senderUserId: req.authUser!.id,
          senderRole: 'admin',
          message: parsed.data.message,
        })
        .returning();

      const [updatedTicket] = await db
        .update(supportTickets)
        .set({
          status: parsed.data.status || 'in_progress',
          assignedAdminId: req.authUser!.id,
          ...(parsed.data.internalNotes !== undefined
            ? { internalNotes: parsed.data.internalNotes }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(supportTickets.id, ticket.id))
        .returning();

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'admin.ticket_replied',
        entityType: 'support_ticket',
        entityId: ticket.ticketRef,
        details: { status: updatedTicket.status },
        ipAddress: req.ip,
      });

      return res.status(201).json({ ticket: updatedTicket, message: msg });
    } catch (error) {
      console.error('Admin ticket reply error:', error);
      return res.status(500).json({ error: 'Unable to send support reply.' });
    }
  }
);

adminFinanceSystemRouter.patch(
  '/support/tickets/:id',
  requireAdmin(['super_admin', 'admin', 'support', 'finance']),
  async (req: AuthenticatedRequest, res) => {
    const ticketId = parseInt(req.params.id, 10);
    const schema = z.object({
      status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
      internalNotes: z.string().trim().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(ticketId) || !parsed.success) {
      return res.status(400).json({ error: 'Invalid ticket update payload.' });
    }
    try {
      const [updated] = await db
        .update(supportTickets)
        .set({
          ...(parsed.data.status ? { status: parsed.data.status } : {}),
          ...(parsed.data.priority ? { priority: parsed.data.priority } : {}),
          ...(parsed.data.internalNotes !== undefined
            ? { internalNotes: parsed.data.internalNotes }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(supportTickets.id, ticketId))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Ticket not found.' });
      return res.json({ ticket: updated });
    } catch (error) {
      console.error('Update ticket error:', error);
      return res.status(500).json({ error: 'Unable to update ticket.' });
    }
  }
);

// =========================================================================
// 19. ANNOUNCEMENTS (SYNCED LIVE TO GAME PAGE)
// =========================================================================
export interface AnnouncementRecord {
  id: string;
  title: string;
  content: string;
  enabled: boolean;
  createdBy: string;
  createdAt: string;
}

adminFinanceSystemRouter.get(
  '/announcements',
  requireAdmin(['super_admin', 'admin', 'support']),
  async (_req, res) => {
    const items = await getSettingJson<AnnouncementRecord[]>('announcements_list', []);
    return res.json({ items });
  }
);

adminFinanceSystemRouter.post(
  '/announcements',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      title: z.string().trim().min(2).max(120),
      content: z.string().trim().min(4).max(600),
      enabled: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid announcement.' });
    }
    const current = await getSettingJson<AnnouncementRecord[]>('announcements_list', []);
    const record: AnnouncementRecord = {
      id: `ANN-${Date.now().toString(36).toUpperCase()}`,
      title: parsed.data.title,
      content: parsed.data.content,
      enabled: parsed.data.enabled,
      createdBy: req.authUser!.username || req.authUser!.displayName,
      createdAt: new Date().toISOString(),
    };
    const next = [record, ...current];
    await upsertSettingJson('announcements_list', next, req.authUser!.id);
    if (record.enabled) {
      await upsertSettingJson('announcement', { text: record.content, enabled: true }, req.authUser!.id);
    }

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.username || req.authUser!.email,
      action: 'admin.announcement_created',
      entityType: 'announcement',
      entityId: record.id,
      details: { title: record.title, enabled: record.enabled },
      ipAddress: req.ip,
    });

    return res.status(201).json({ announcement: record, items: next });
  }
);

adminFinanceSystemRouter.patch(
  '/announcements/:id',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      enabled: z.boolean().optional(),
      title: z.string().trim().min(2).max(120).optional(),
      content: z.string().trim().min(4).max(600).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid announcement update.' });

    const current = await getSettingJson<AnnouncementRecord[]>('announcements_list', []);
    const next = current.map((a) => (a.id === req.params.id ? { ...a, ...parsed.data } : a));
    await upsertSettingJson('announcements_list', next, req.authUser!.id);

    const activeAnn = next.find((a) => a.enabled);
    await upsertSettingJson(
      'announcement',
      {
        text:
          activeAnn?.content ||
          'WinGo uses server-controlled rounds, cryptographic seed commitments, and an auditable PostgreSQL ledger.',
        enabled: Boolean(activeAnn),
      },
      req.authUser!.id
    );

    return res.json({ items: next });
  }
);

adminFinanceSystemRouter.delete(
  '/announcements/:id',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const current = await getSettingJson<AnnouncementRecord[]>('announcements_list', []);
    const next = current.filter((a) => a.id !== req.params.id);
    await upsertSettingJson('announcements_list', next, req.authUser!.id);
    const activeAnn = next.find((a) => a.enabled);
    await upsertSettingJson(
      'announcement',
      {
        text:
          activeAnn?.content ||
          'WinGo uses server-controlled rounds, cryptographic seed commitments, and an auditable PostgreSQL ledger.',
        enabled: Boolean(activeAnn),
      },
      req.authUser!.id
    );
    return res.json({ items: next });
  }
);

// =========================================================================
// 20. REPORTS (REAL SQL FINANCIAL, BETTING & USER ANALYTICS)
// =========================================================================
adminFinanceSystemRouter.get(
  '/reports',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (req, res) => {
    const fromStr = String(req.query.from || '').trim();
    const toStr = String(req.query.to || '').trim();
    const fromDate = fromStr && !Number.isNaN(Date.parse(fromStr)) ? new Date(fromStr) : new Date(Date.now() - 30 * 86400000);
    const toDate = toStr && !Number.isNaN(Date.parse(toStr)) ? new Date(toStr) : new Date();
    toDate.setHours(23, 59, 59, 999);

    try {
      const [userSummary, betSummary, depSummary, wdSummary, byMode] = await Promise.all([
        db
          .select({ newPlayers: sql<number>`count(*)::int` })
          .from(users)
          .where(
            and(
              sql`${users.role} IN ('player', 'agent')`,
              gte(users.createdAt, fromDate),
              lte(users.createdAt, toDate)
            )
          ),
        db
          .select({
            totalBets: sql<number>`count(*)::int`,
            totalStake: sql<string>`COALESCE(SUM(${bets.totalStake}), 0)::numeric(18,2)::text`,
            totalPayout: sql<string>`COALESCE(SUM(${bets.actualPayout}), 0)::numeric(18,2)::text`,
            totalFees: sql<string>`COALESCE(SUM(${bets.feeAmount}), 0)::numeric(18,2)::text`,
          })
          .from(bets)
          .where(and(gte(bets.createdAt, fromDate), lte(bets.createdAt, toDate))),
        db
          .select({
            completedDeposits: sql<string>`COALESCE(SUM(${depositRequests.amount}), 0)::numeric(18,2)::text`,
            depositCount: sql<number>`count(*)::int`,
          })
          .from(depositRequests)
          .where(
            and(
              eq(depositRequests.status, 'completed'),
              gte(depositRequests.createdAt, fromDate),
              lte(depositRequests.createdAt, toDate)
            )
          ),
        db
          .select({
            completedWithdrawals: sql<string>`COALESCE(SUM(${withdrawalRequests.amount}), 0)::numeric(18,2)::text`,
            withdrawalCount: sql<number>`count(*)::int`,
          })
          .from(withdrawalRequests)
          .where(
            and(
              eq(withdrawalRequests.status, 'completed'),
              gte(withdrawalRequests.createdAt, fromDate),
              lte(withdrawalRequests.createdAt, toDate)
            )
          ),
        db
          .select({
            mode: bets.mode,
            betCount: sql<number>`count(*)::int`,
            totalStake: sql<string>`COALESCE(SUM(${bets.totalStake}), 0)::numeric(18,2)::text`,
            totalPayout: sql<string>`COALESCE(SUM(${bets.actualPayout}), 0)::numeric(18,2)::text`,
          })
          .from(bets)
          .where(and(gte(bets.createdAt, fromDate), lte(bets.createdAt, toDate)))
          .groupBy(bets.mode),
      ]);

      const stake = parseFloat(betSummary[0]?.totalStake || '0');
      const payout = parseFloat(betSummary[0]?.totalPayout || '0');
      const ggr = (stake - payout).toFixed(2);

      const settledRounds = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(gameRounds)
        .where(
          and(
            eq(gameRounds.status, 'settled'),
            gte(gameRounds.endsAt, fromDate),
            lte(gameRounds.endsAt, toDate)
          )
        );

      return res.json({
        range: { from: fromDate.toISOString(), to: toDate.toISOString() },
        summary: {
          newPlayers: userSummary[0]?.newPlayers || 0,
          settledRounds: settledRounds[0]?.count || 0,
          totalBets: betSummary[0]?.totalBets || 0,
          totalStake: betSummary[0]?.totalStake || '0.00',
          totalPayout: betSummary[0]?.totalPayout || '0.00',
          totalFees: betSummary[0]?.totalFees || '0.00',
          grossGamingRevenue: ggr,
          completedDeposits: depSummary[0]?.completedDeposits || '0.00',
          depositCount: depSummary[0]?.depositCount || 0,
          completedWithdrawals: wdSummary[0]?.completedWithdrawals || '0.00',
          withdrawalCount: wdSummary[0]?.withdrawalCount || 0,
        },
        byMode,
      });
    } catch (error) {
      console.error('Admin reports error:', error);
      return res.status(500).json({ error: 'Unable to generate reports.' });
    }
  }
);

// =========================================================================
// 21. PLATFORM SETTINGS
// =========================================================================
adminFinanceSystemRouter.get(
  '/system/settings',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (_req, res) => {
    try {
      const [channels, withdrawalRail, maintenance, announcement, registrationPolicy, providers] = await Promise.all([
        getPaymentChannels(),
        getWithdrawalRailConfig(),
        getSettingJson<{ enabled: boolean; message: string }>('maintenance_mode', {
          enabled: false,
          message: '',
        }),
        getSettingJson<{ text: string; enabled: boolean }>('announcement', {
          text: 'WinGo uses server-controlled rounds, cryptographic seed commitments, and an auditable PostgreSQL ledger.',
          enabled: true,
        }),
        getSettingJson<{ mode: 'manual_admin_approval' | 'verified_sms_registration' }>('registration_policy', {
          mode: 'manual_admin_approval',
        }),
        getVerificationProviderSummary(),
      ]);

      return res.json({
        mode: process.env.WINGO_MODE || 'development',
        currency: process.env.WINGO_CURRENCY || 'USD',
        providers,
        announcement,
        maintenance,
        paymentChannels: channels,
        withdrawalRail,
        registrationPolicy,
      });
    } catch (error) {
      console.error('Admin settings load error:', error);
      return res.status(500).json({ error: 'Unable to load platform settings.' });
    }
  }
);

adminFinanceSystemRouter.patch(
  '/system/settings',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      announcementText: z.string().trim().min(4).max(500).optional(),
      announcementEnabled: z.boolean().optional(),
      maintenance: z
        .object({
          enabled: z.boolean(),
          message: z.string().trim().max(300).default(''),
        })
        .optional(),
      paymentChannels: z.array(z.any()).optional(),
      withdrawalRail: z
        .object({
          configured: z.boolean(),
          enabled: z.boolean(),
          minAmount: z.number().positive(),
          maxAmount: z.number().positive(),
          feePercent: z.number().min(0).max(50).optional(),
          flatFee: z.number().min(0).optional(),
          providerLabel: z.string().trim().min(2).max(80),
          supportedCountries: z.array(z.string().trim().min(2).max(6)).optional(),
          countryConfigs: z
            .record(
              z.string(),
              z.object({
                enabled: z.boolean(),
                currency: z.string().trim().min(2).max(6),
                minAmount: z.number().positive(),
                maxAmount: z.number().positive(),
                feePercent: z.number().min(0).max(50),
                flatFee: z.number().min(0),
                exchangeRateNote: z.string().trim().max(120).optional(),
              })
            )
            .optional(),
        })
        .optional(),
      registrationPolicy: z
        .object({
          mode: z.enum(['manual_admin_approval', 'verified_sms_registration']),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings payload.' });
    }

    try {
      if (parsed.data.announcementText !== undefined) {
        await upsertSettingJson(
          'announcement',
          { text: parsed.data.announcementText, enabled: parsed.data.announcementEnabled ?? true },
          req.authUser!.id
        );
      }

      if (parsed.data.maintenance !== undefined) {
        await upsertSettingJson('maintenance_mode', parsed.data.maintenance, req.authUser!.id);
      }

      if (parsed.data.paymentChannels !== undefined) {
        const sanitized: PaymentChannelConfig[] = parsed.data.paymentChannels.map((c: any) => ({
          code: String(c.code || 'custom').slice(0, 40),
          label: String(c.label || 'Channel').slice(0, 80),
          subtitle: String(c.subtitle || (c.configured ? 'Configured' : 'Not configured')).slice(0, 80),
          minAmount: Math.max(1, Number(c.minAmount || 10)),
          maxAmount: Math.max(10, Number(c.maxAmount || 50000)),
          bonusRate: Math.max(0, Math.min(50, Number(c.bonusRate || 0))),
          presets: Array.isArray(c.presets) ? c.presets.map(Number).filter((n: number) => n > 0) : [100, 500, 1000],
          configured: Boolean(c.configured) && Boolean(String(c.qrPayloadTemplate || '').trim()),
          enabled: Boolean(c.enabled) && Boolean(c.configured) && Boolean(String(c.qrPayloadTemplate || '').trim()),
          requiresUtr: c.requiresUtr !== false,
          qrPayloadTemplate: String(c.qrPayloadTemplate || '').trim().slice(0, 400),
          instructions: Array.isArray(c.instructions) ? c.instructions.map(String) : [],
        }));
        await upsertSettingJson('payment_channels', sanitized, req.authUser!.id);
      }

      if (parsed.data.withdrawalRail !== undefined) {
        const rail: WithdrawalRailConfig = {
          configured: parsed.data.withdrawalRail.configured,
          enabled: parsed.data.withdrawalRail.enabled && parsed.data.withdrawalRail.configured,
          minAmount: parsed.data.withdrawalRail.minAmount,
          maxAmount: parsed.data.withdrawalRail.maxAmount,
          feePercent: parsed.data.withdrawalRail.feePercent ?? 0,
          flatFee: parsed.data.withdrawalRail.flatFee ?? 0,
          providerLabel: parsed.data.withdrawalRail.providerLabel,
          supportedCountries: parsed.data.withdrawalRail.supportedCountries?.map((c) => c.toUpperCase()),
          countryConfigs: parsed.data.withdrawalRail.countryConfigs,
        };
        await upsertSettingJson('withdrawal_rail', rail, req.authUser!.id);
      }

      if (parsed.data.registrationPolicy !== undefined) {
        if (parsed.data.registrationPolicy.mode === 'verified_sms_registration') {
          const providers = await getVerificationProviderSummary();
          if (!providers.smsConfigured) {
            return res.status(400).json({
              error: 'Cannot enable Verified SMS Registration because no SMS provider is configured.',
            });
          }
        }
        await upsertSettingJson('registration_policy', parsed.data.registrationPolicy, req.authUser!.id);
      }

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'admin.settings_updated',
        entityType: 'platform_settings',
        entityId: 'global',
        details: {
          updatedAnnouncement: parsed.data.announcementText !== undefined,
          updatedMaintenance: parsed.data.maintenance !== undefined,
          updatedPaymentChannels: parsed.data.paymentChannels !== undefined,
          updatedWithdrawalRail: parsed.data.withdrawalRail !== undefined,
        },
        ipAddress: req.ip,
      });

      return res.json({ message: 'Platform settings saved successfully.' });
    } catch (error) {
      console.error('Admin settings update error:', error);
      return res.status(500).json({ error: 'Unable to update platform settings.' });
    }
  }
);

adminFinanceSystemRouter.put(
  '/system/verification/email',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      provider: z.enum(['brevo_smtp', 'gmail_smtp', 'custom_smtp']),
      host: z.string().trim().min(3).max(120),
      port: z.number().int().min(1).max(65535),
      username: z.string().trim().min(1).max(160),
      password: z.string().max(300).optional(),
      fromEmail: z.string().trim().email().max(160),
      senderName: z.string().trim().min(1).max(80).default('WinGo777'),
      enabled: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Email SMTP configuration.' });
    }
    try {
      const providers = await saveEmailProviderConfig(parsed.data, req.authUser!.id);
      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'admin.email_provider_updated',
        entityType: 'platform_settings',
        entityId: 'email_provider_config',
        details: { provider: parsed.data.provider, host: parsed.data.host, enabled: parsed.data.enabled },
        ipAddress: req.ip,
      });
      return res.json({ providers });
    } catch (error: any) {
      return res.status(500).json({ error: error?.message || 'Unable to save Email SMTP configuration.' });
    }
  }
);

adminFinanceSystemRouter.post(
  '/system/verification/email/test',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const testTo = typeof req.body?.testTo === 'string' ? req.body.testTo.trim() : undefined;
    try {
      const result = await testEmailProvider(testTo, req.authUser!.id);
      return res.json(result);
    } catch (error: any) {
      return res.status(400).json({ error: error?.message || 'Email SMTP test failed.' });
    }
  }
);

adminFinanceSystemRouter.put(
  '/system/verification/sms',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      provider: z.enum(['twilio_verify', 'custom_http']),
      accountSid: z.string().trim().max(120).optional(),
      apiCredential: z.string().max(300).optional(),
      serviceSid: z.string().trim().max(120).optional(),
      customUrl: z.string().trim().max(300).optional(),
      supportedCountries: z.array(z.string().trim().min(2).max(4)).default(['KH', 'IN', 'SG', 'US', 'GB']),
      enabled: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid SMS Gateway configuration.' });
    }
    try {
      const providers = await saveSmsProviderConfig(parsed.data, req.authUser!.id);
      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'admin.sms_provider_updated',
        entityType: 'platform_settings',
        entityId: 'sms_provider_config',
        details: { provider: parsed.data.provider, enabled: parsed.data.enabled },
        ipAddress: req.ip,
      });
      return res.json({ providers });
    } catch (error: any) {
      return res.status(500).json({ error: error?.message || 'Unable to save SMS Gateway configuration.' });
    }
  }
);

adminFinanceSystemRouter.post(
  '/system/verification/sms/test',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const testPhone = typeof req.body?.testPhone === 'string' ? req.body.testPhone.trim() : undefined;
    try {
      const result = await testSmsProvider(testPhone, req.authUser!.id);
      return res.json(result);
    } catch (error: any) {
      return res.status(400).json({ error: error?.message || 'SMS Gateway test failed.' });
    }
  }
);

// =========================================================================
// 22. SECURITY SETTINGS & ACTIVE SESSION MANAGEMENT
// =========================================================================
interface SecurityPolicy {
  sessionTimeoutHours: number;
  adminMinPasswordLength: number;
  playerMinPasswordLength: number;
  maxLoginAttemptsPer15Min: number;
  requireEmailOrPhoneVerification: boolean;
  enforceAdminTwoFactor: boolean;
}

const DEFAULT_SECURITY_POLICY: SecurityPolicy = {
  sessionTimeoutHours: 24,
  adminMinPasswordLength: 10,
  playerMinPasswordLength: 8,
  maxLoginAttemptsPer15Min: 30,
  requireEmailOrPhoneVerification: true,
  enforceAdminTwoFactor: false,
};

adminFinanceSystemRouter.get(
  '/security/settings',
  requireAdmin(['super_admin', 'admin']),
  async (_req, res) => {
    const policy = await getSettingJson<SecurityPolicy>('security_policy', DEFAULT_SECURITY_POLICY);
    return res.json({ policy });
  }
);

adminFinanceSystemRouter.patch(
  '/security/settings',
  requireAdmin(['super_admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      sessionTimeoutHours: z.number().int().min(1).max(720),
      adminMinPasswordLength: z.number().int().min(10).max(64),
      playerMinPasswordLength: z.number().int().min(8).max(64),
      maxLoginAttemptsPer15Min: z.number().int().min(5).max(200),
      requireEmailOrPhoneVerification: z.boolean(),
      enforceAdminTwoFactor: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid security policy.' });
    }

    await upsertSettingJson('security_policy', parsed.data, req.authUser!.id);
    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.username || req.authUser!.email,
      action: 'admin.security_policy_updated',
      entityType: 'security_policy',
      entityId: 'global',
      details: parsed.data,
      ipAddress: req.ip,
    });
    return res.json({ policy: parsed.data, message: 'Security settings updated.' });
  }
);

adminFinanceSystemRouter.get(
  '/security/sessions',
  requireAdmin(['super_admin', 'admin']),
  async (_req, res) => {
    try {
      const rows = await db
        .select({
          id: sessions.id,
          userId: sessions.userId,
          ipAddress: sessions.ipAddress,
          userAgent: sessions.userAgent,
          expiresAt: sessions.expiresAt,
          createdAt: sessions.createdAt,
          username: users.username,
          displayName: users.displayName,
          role: users.role,
        })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(gte(sessions.expiresAt, new Date()))
        .orderBy(desc(sessions.createdAt))
        .limit(100);

      return res.json({ items: rows });
    } catch (error) {
      console.error('Admin sessions list error:', error);
      return res.status(500).json({ error: 'Unable to load active sessions.' });
    }
  }
);

adminFinanceSystemRouter.delete(
  '/security/sessions/:id',
  requireAdmin(['super_admin']),
  async (req: AuthenticatedRequest, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid session ID.' });
    try {
      await db.delete(sessions).where(eq(sessions.id, id));
      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'admin.session_revoked',
        entityType: 'session',
        entityId: String(id),
        ipAddress: req.ip,
      });
      return res.json({ message: 'Session terminated.' });
    } catch (error) {
      console.error('Admin revoke session error:', error);
      return res.status(500).json({ error: 'Unable to terminate session.' });
    }
  }
);

// =========================================================================
// 23. AUDIT LOGS
// =========================================================================
adminFinanceSystemRouter.get(
  '/system/audit-logs',
  requireAdmin(['super_admin', 'admin', 'finance', 'support']),
  async (req, res) => {
    const search = String(req.query.search || '').trim();
    try {
      const whereClause = search
        ? or(
            ilike(auditLogs.action, `%${search}%`),
            ilike(auditLogs.actorEmail, `%${search}%`),
            ilike(auditLogs.entityType, `%${search}%`),
            ilike(auditLogs.entityId, `%${search}%`)
          )
        : undefined;

      const items = await db
        .select()
        .from(auditLogs)
        .where(whereClause)
        .orderBy(desc(auditLogs.createdAt))
        .limit(150);

      return res.json({ items });
    } catch (error) {
      console.error('Admin audit logs error:', error);
      return res.status(500).json({ error: 'Unable to load audit logs.' });
    }
  }
);

// =========================================================================
// 24. ADMIN DEPOSIT PAYMENT CHANNELS (Bank, QR, Payment URL, USDT TRC20)
// =========================================================================
adminFinanceSystemRouter.get(
  '/deposit-channels',
  requireAdmin(['super_admin', 'admin', 'finance']),
  async (_req, res) => {
    try {
      const items = await listDepositChannels({ onlyEnabled: false });
      return res.json({ items });
    } catch (error) {
      console.error('Admin deposit channels list error:', error);
      return res.status(500).json({ error: 'Unable to load deposit payment channels.' });
    }
  }
);

adminFinanceSystemRouter.post(
  '/deposit-channels/qr-upload',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      mimeType: z.string().min(5).max(40),
      dataBase64: z.string().min(10).max(3_200_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid QR image upload payload.' });
    }

    try {
      const saved = await saveQrImageFromBase64({
        ...parsed.data,
        userId: req.authUser!.id,
      });
      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'deposit_channel.qr_uploaded',
        entityType: 'deposit_channel',
        entityId: saved.filename,
        details: { qrImagePath: saved.qrImagePath, bytes: saved.bytes },
        ipAddress: req.ip,
      });
      return res.status(201).json(saved);
    } catch (error: any) {
      return res.status(400).json({ error: error?.message || 'Unable to store QR image.' });
    }
  }
);

adminFinanceSystemRouter.post(
  '/deposit-channels',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const normalized = await validateAndNormalizeChannelPayload(req.body);
      if (normalized.category === 'bank_transfer' || normalized.category === 'usdt_trc20') {
        const adminPassword = String(req.body?.adminPassword || '');
        if (!adminPassword || !verifyPassword(adminPassword, req.authUser!.passwordHash)) {
          return res.status(403).json({
            error: 'Administrator password reauthentication is required to configure bank accounts or crypto addresses.',
          });
        }
      }

      const code = `${normalized.category}_${crypto.randomBytes(3).toString('hex')}`;
      const [created] = await db
        .insert(depositChannels)
        .values({
          code,
          category: normalized.category,
          name: normalized.name,
          subtitle: normalized.subtitle,
          currency: normalized.currency,
          minAmount: normalized.minAmount.toFixed(2),
          maxAmount: normalized.maxAmount.toFixed(2),
          bonusRate: normalized.bonusRate.toFixed(2),
          presetsJson: normalized.presets,
          instructionsJson: normalized.instructions,
          detailsJson: normalized.details,
          enabled: normalized.enabled,
          version: 1,
          updatedByUserId: req.authUser!.id,
          updatedAt: new Date(),
        })
        .returning();

      const dto = mapDbChannelToDto(created);
      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'deposit_channel.created',
        entityType: 'deposit_channel',
        entityId: String(created.id),
        details: { previousConfig: null, updatedConfig: dto },
        ipAddress: req.ip,
      });

      return res.status(201).json({ channel: dto });
    } catch (error: any) {
      return res.status(400).json({ error: error?.message || 'Invalid deposit channel configuration.' });
    }
  }
);

adminFinanceSystemRouter.patch(
  '/deposit-channels/:id',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: 'Invalid payment channel ID.' });
    }

    try {
      const [existing] = await db.select().from(depositChannels).where(eq(depositChannels.id, id)).limit(1);
      if (!existing) {
        return res.status(404).json({ error: 'Payment channel not found.' });
      }

      const previousDto = mapDbChannelToDto(existing);
      const normalized = await validateAndNormalizeChannelPayload({
        ...req.body,
        category: existing.category,
      });

      // Require admin reauthentication when changing sensitive receiving bank account or crypto wallet address
      let sensitiveDestinationChanged = false;
      if (normalized.category === 'bank_transfer') {
        const prevAcc = (previousDto.details as any)?.accountNumber;
        const nextAcc = (normalized.details as any)?.accountNumber;
        sensitiveDestinationChanged = prevAcc !== nextAcc;
      } else if (normalized.category === 'usdt_trc20') {
        const prevAddr = (previousDto.details as any)?.walletAddress;
        const nextAddr = (normalized.details as any)?.walletAddress;
        sensitiveDestinationChanged = prevAddr !== nextAddr;
      }

      if (sensitiveDestinationChanged) {
        const adminPassword = String(req.body?.adminPassword || '');
        if (!adminPassword || !verifyPassword(adminPassword, req.authUser!.passwordHash)) {
          return res.status(403).json({
            error: 'Administrator password reauthentication is required to change receiving bank accounts or crypto wallet addresses.',
          });
        }
      }

      const [updated] = await db
        .update(depositChannels)
        .set({
          name: normalized.name,
          subtitle: normalized.subtitle,
          currency: normalized.currency,
          minAmount: normalized.minAmount.toFixed(2),
          maxAmount: normalized.maxAmount.toFixed(2),
          bonusRate: normalized.bonusRate.toFixed(2),
          presetsJson: normalized.presets,
          instructionsJson: normalized.instructions,
          detailsJson: normalized.details,
          enabled: normalized.enabled,
          version: existing.version + 1,
          updatedByUserId: req.authUser!.id,
          updatedAt: new Date(),
        })
        .where(eq(depositChannels.id, id))
        .returning();

      const updatedDto = mapDbChannelToDto(updated);
      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'deposit_channel.updated',
        entityType: 'deposit_channel',
        entityId: String(id),
        details: { previousConfig: previousDto, updatedConfig: updatedDto },
        ipAddress: req.ip,
      });

      return res.json({ channel: updatedDto });
    } catch (error: any) {
      return res.status(400).json({ error: error?.message || 'Unable to update deposit channel.' });
    }
  }
);

adminFinanceSystemRouter.post(
  '/deposit-channels/:id/toggle',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: 'Invalid payment channel ID.' });
    }

    try {
      const [existing] = await db.select().from(depositChannels).where(eq(depositChannels.id, id)).limit(1);
      if (!existing) return res.status(404).json({ error: 'Payment channel not found.' });

      const nextEnabled = req.body?.enabled !== undefined ? Boolean(req.body.enabled) : !existing.enabled;
      const previousDto = mapDbChannelToDto(existing);

      const [updated] = await db
        .update(depositChannels)
        .set({
          enabled: nextEnabled,
          version: existing.version + 1,
          updatedByUserId: req.authUser!.id,
          updatedAt: new Date(),
        })
        .where(eq(depositChannels.id, id))
        .returning();

      const updatedDto = mapDbChannelToDto(updated);
      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: nextEnabled ? 'deposit_channel.enabled' : 'deposit_channel.disabled',
        entityType: 'deposit_channel',
        entityId: String(id),
        details: { previousConfig: previousDto, updatedConfig: updatedDto },
        ipAddress: req.ip,
      });

      return res.json({ channel: updatedDto });
    } catch (error) {
      console.error('Toggle deposit channel error:', error);
      return res.status(500).json({ error: 'Unable to update channel status.' });
    }
  }
);

adminFinanceSystemRouter.delete(
  '/deposit-channels/:id',
  requireAdmin(['super_admin', 'admin']),
  async (req: AuthenticatedRequest, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: 'Invalid payment channel ID.' });
    }
    try {
      const [existing] = await db.select().from(depositChannels).where(eq(depositChannels.id, id)).limit(1);
      if (!existing) return res.status(404).json({ error: 'Payment channel not found.' });

      const [used] = await db
        .select({ id: depositRequests.id })
        .from(depositRequests)
        .where(eq(depositRequests.channelId, id))
        .limit(1);

      if (used) {
        return res.status(409).json({
          error: 'This channel has existing deposit orders and cannot be deleted. Disable it instead.',
        });
      }

      const previousDto = mapDbChannelToDto(existing);
      await db.delete(depositChannels).where(eq(depositChannels.id, id));

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.username || req.authUser!.email,
        action: 'deposit_channel.deleted',
        entityType: 'deposit_channel',
        entityId: String(id),
        details: { previousConfig: previousDto },
        ipAddress: req.ip,
      });

      return res.json({ deleted: true, id });
    } catch (error) {
      console.error('Delete deposit channel error:', error);
      return res.status(500).json({ error: 'Unable to delete payment channel.' });
    }
  }
);
