import { Router } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  bankAccounts,
  depositRequests,
  ledgerTransactions,
  platformSettings,
  playerUsdtWallets,
  withdrawalRequests,
} from '../../db/schema.ts';
import {
  createRateLimiter,
  decryptSensitive,
  encryptSensitive,
  generateRef,
  maskAccountNumber,
} from '../crypto.ts';
import {
  applyWalletMutationTx,
  ensureWallet,
  recordAuditLog,
} from '../ledger.ts';
import { formatMoney, roundMoney } from '../rules.ts';
import {
  ADMIN_ROLES,
  requireAuth,
  requireVerifiedAccount,
  type AuthenticatedRequest,
} from '../auth.ts';
import {
  buildDepositSnapshot,
  getUploadedFileByFilename,
  listDepositChannels,
  saveDepositProofFromBase64,
} from '../depositChannels.ts';
import {
  BLOCKED_BANK_COUNTRIES,
  maskTronAddress,
  validateInternationalBankPayload,
  validateTronTrc20Address,
} from '../bankValidation.ts';

export const walletRouter = Router();

const financeLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, label: 'finance' });

export interface PaymentChannelConfig {
  code: string;
  label: string;
  subtitle: string;
  minAmount: number;
  maxAmount: number;
  bonusRate: number;
  presets: number[];
  enabled: boolean;
  configured: boolean;
  requiresUtr: boolean;
  qrPayloadTemplate: string;
  instructions: string[];
}

export interface CountryPayoutRule {
  enabled: boolean;
  currency: string;
  minAmount: number;
  maxAmount: number;
  feePercent: number;
  flatFee: number;
  exchangeRateNote?: string;
}

export interface WithdrawalRailConfig {
  configured: boolean;
  enabled: boolean;
  minAmount: number;
  maxAmount: number;
  feePercent?: number;
  flatFee?: number;
  providerLabel: string;
  supportedCountries?: string[];
  countryConfigs?: Record<string, CountryPayoutRule>;
}

// All payment channels default to NOT CONFIGURED and DISABLED until an authorized administrator
// configures real settlement details in Admin Panel -> Platform Settings.
export const DEFAULT_PAYMENT_CHANNELS: PaymentChannelConfig[] = [
  {
    code: 'qr_standard',
    label: 'Instant QR Pay',
    subtitle: 'Not configured',
    minAmount: 10,
    maxAmount: 50000,
    bonusRate: 0,
    presets: [100, 200, 300, 500, 1000, 2000, 3000, 5000],
    enabled: false,
    configured: false,
    requiresUtr: true,
    qrPayloadTemplate: '',
    instructions: [
      'Scan the verified merchant QR code and pay the exact order amount.',
      'Submit your payment reference / UTR for finance verification.',
      'Balances are credited ONLY after authorized payment verification.',
    ],
  },
  {
    code: 'ewallet',
    label: 'E-Wallet Transfer',
    subtitle: 'Not configured',
    minAmount: 10,
    maxAmount: 25000,
    bonusRate: 0,
    presets: [100, 250, 500, 1000, 2500, 5000],
    enabled: false,
    configured: false,
    requiresUtr: true,
    qrPayloadTemplate: '',
    instructions: [
      'Transfer the exact amount via your configured e-wallet provider.',
      'Submit the transfer reference ID for finance reconciliation.',
    ],
  },
  {
    code: 'bank_transfer',
    label: 'Direct Bank Transfer',
    subtitle: 'Not configured',
    minAmount: 50,
    maxAmount: 100000,
    bonusRate: 0,
    presets: [100, 500, 1000, 5000, 10000],
    enabled: false,
    configured: false,
    requiresUtr: true,
    qrPayloadTemplate: '',
    instructions: [
      'Include your exact Order ID in the bank transfer memo.',
      'Finance team verifies settlement before crediting available balance.',
    ],
  },
  {
    code: 'crypto_usdt',
    label: 'USDT (TRC20)',
    subtitle: 'Not configured',
    minAmount: 20,
    maxAmount: 100000,
    bonusRate: 0,
    presets: [20, 50, 100, 500, 1000, 5000],
    enabled: false,
    configured: false,
    requiresUtr: true,
    qrPayloadTemplate: '',
    instructions: [
      'Send only to the administrator-configured settlement wallet address.',
      'Submit the on-chain transaction hash (TxID) for verification.',
    ],
  },
];

export const DEFAULT_WITHDRAWAL_RAIL: WithdrawalRailConfig = {
  configured: false,
  enabled: false,
  minAmount: 10,
  maxAmount: 50000,
  providerLabel: 'Not configured',
};

export async function getPaymentChannels(): Promise<PaymentChannelConfig[]> {
  try {
    const [setting] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, 'payment_channels'))
      .limit(1);

    if (setting && Array.isArray(setting.valueJson)) {
      return (setting.valueJson as Partial<PaymentChannelConfig>[]).map((ch) => ({
        code: String(ch.code || 'custom'),
        label: String(ch.label || 'Payment Channel'),
        subtitle: String(ch.subtitle || (ch.configured ? 'Configured' : 'Not configured')),
        minAmount: Number(ch.minAmount || 10),
        maxAmount: Number(ch.maxAmount || 50000),
        bonusRate: Number(ch.bonusRate || 0),
        presets: Array.isArray(ch.presets) ? ch.presets.map(Number) : [100, 500, 1000],
        enabled: Boolean(ch.enabled) && Boolean(ch.configured),
        configured: Boolean(ch.configured),
        requiresUtr: ch.requiresUtr !== false,
        qrPayloadTemplate: String(ch.qrPayloadTemplate || ''),
        instructions: Array.isArray(ch.instructions) ? ch.instructions.map(String) : [],
      }));
    }
    return DEFAULT_PAYMENT_CHANNELS;
  } catch {
    return DEFAULT_PAYMENT_CHANNELS;
  }
}

export async function getWithdrawalRailConfig(): Promise<WithdrawalRailConfig> {
  try {
    const [setting] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, 'withdrawal_rail'))
      .limit(1);

    if (setting && setting.valueJson && typeof setting.valueJson === 'object') {
      const val = setting.valueJson as Partial<WithdrawalRailConfig>;
      return {
        configured: Boolean(val.configured),
        enabled: Boolean(val.enabled) && Boolean(val.configured),
        minAmount: Number(val.minAmount || 10),
        maxAmount: Number(val.maxAmount || 50000),
        feePercent: Number(val.feePercent || 0),
        flatFee: Number(val.flatFee || 0),
        providerLabel: String(val.providerLabel || (val.configured ? 'Configured Bank Payout' : 'Not configured')),
        supportedCountries: Array.isArray(val.supportedCountries) ? val.supportedCountries.map(String) : undefined,
        countryConfigs:
          val.countryConfigs && typeof val.countryConfigs === 'object'
            ? (val.countryConfigs as Record<string, CountryPayoutRule>)
            : undefined,
      };
    }
    return DEFAULT_WITHDRAWAL_RAIL;
  } catch {
    return DEFAULT_WITHDRAWAL_RAIL;
  }
}

walletRouter.get('/summary', requireAuth, async (req: AuthenticatedRequest, res) => {
  const typeFilter = String(req.query.type || 'all');
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const pageSize = Math.min(50, Math.max(5, parseInt(String(req.query.pageSize || '20'), 10) || 20));

  try {
    const wallet = await ensureWallet(req.authUser!.id);
    const conditions = [eq(ledgerTransactions.userId, req.authUser!.id)];
    if (typeFilter !== 'all') {
      conditions.push(eq(ledgerTransactions.type, typeFilter));
    }

    const whereClause = and(...conditions);

    const [countRow] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(ledgerTransactions)
      .where(whereClause);

    const transactions = await db
      .select()
      .from(ledgerTransactions)
      .where(whereClause)
      .orderBy(desc(ledgerTransactions.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize);

    const [pendingWdRow] = await db
      .select({
        total: sql<string>`COALESCE(SUM(${withdrawalRequests.amount}::numeric), 0)::text`,
      })
      .from(withdrawalRequests)
      .where(
        and(
          eq(withdrawalRequests.userId, req.authUser!.id),
          sql`${withdrawalRequests.status} IN ('pending', 'approved', 'processing')`
        )
      );

    return res.json({
      wallet,
      pendingWithdrawals: pendingWdRow?.total || '0.00',
      page,
      pageSize,
      total: countRow?.total || 0,
      transactions,
    });
  } catch (error) {
    console.error('Wallet summary error:', error);
    return res.status(500).json({ error: 'Unable to load wallet summary.' });
  }
});

// Demo faucet permanently removed — zero fake credits allowed
walletRouter.post('/demo-faucet', (_req, res) => {
  return res.status(410).json({
    error: 'Demo test funds faucet is permanently disabled. All wallet credits must come from real verified transactions or authorized auditable administrator ledger adjustments.',
  });
});

walletRouter.get('/qr-images/:filename', async (req, res) => {
  try {
    const file = await getUploadedFileByFilename(req.params.filename, 'qr_image');
    if (!file) {
      return res.status(404).json({ error: 'QR image not found.' });
    }
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.send(file.buffer);
  } catch (error) {
    console.error('Serve QR image error:', error);
    return res.status(500).json({ error: 'Unable to load QR image.' });
  }
});

walletRouter.post(
  '/deposits/proof-upload',
  requireAuth,
  financeLimiter,
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      mimeType: z.string().min(5).max(40),
      dataBase64: z.string().min(10).max(3_200_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid payment proof upload payload.' });
    }
    try {
      const saved = await saveDepositProofFromBase64({
        ...parsed.data,
        userId: req.authUser!.id,
      });
      return res.status(201).json(saved);
    } catch (error: any) {
      return res.status(400).json({ error: error?.message || 'Unable to store payment proof.' });
    }
  }
);

walletRouter.get('/proof-images/:filename', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const file = await getUploadedFileByFilename(req.params.filename, 'deposit_proof');
    if (!file) {
      return res.status(404).json({ error: 'Payment proof not found.' });
    }
    const isAdmin = ADMIN_ROLES.has(req.authUser!.role);
    if (!isAdmin && file.createdByUserId !== req.authUser!.id) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(file.buffer);
  } catch (error) {
    console.error('Serve proof image error:', error);
    return res.status(500).json({ error: 'Unable to load payment proof.' });
  }
});

walletRouter.get('/payment-channels', requireAuth, async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const [activeChannels, withdrawalRail] = await Promise.all([
    listDepositChannels({ onlyEnabled: true }),
    getWithdrawalRailConfig(),
  ]);
  return res.json({
    depositProviderConfigured: activeChannels.length > 0,
    withdrawalProviderConfigured: withdrawalRail.configured && withdrawalRail.enabled,
    sandboxWithdrawalEnabled: true,
    withdrawalRail,
    channels: activeChannels,
  });
});

walletRouter.post(
  '/deposits',
  requireAuth,
  requireVerifiedAccount,
  financeLimiter,
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      channelCode: z.string().min(2).max(60),
      amount: z.number().positive(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Select a valid payment channel and amount.' });
    }

    try {
      const activeChannels = await listDepositChannels({ onlyEnabled: true });
      const channel = activeChannels.find((c) => c.code === parsed.data.channelCode);
      if (!channel) {
        return res.status(400).json({
          error: 'Payment provider is not configured or this deposit channel is currently disabled.',
        });
      }
      if (parsed.data.amount < channel.minAmount || parsed.data.amount > channel.maxAmount) {
        return res.status(400).json({
          error: `Deposit amount must be between ${channel.minAmount} and ${channel.maxAmount}.`,
        });
      }

      const orderRef = generateRef('DEP');
      const bonusAmount = roundMoney(parsed.data.amount * (channel.bonusRate / 100));
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      const snapshot = buildDepositSnapshot(channel);

      const [deposit] = await db
        .insert(depositRequests)
        .values({
          orderRef,
          userId: req.authUser!.id,
          channelId: channel.id,
          channelVersion: channel.version,
          channelCode: channel.code,
          channelLabel: channel.name,
          currency: channel.currency,
          amount: formatMoney(parsed.data.amount),
          bonusRate: channel.bonusRate.toFixed(2),
          bonusAmount: formatMoney(bonusAmount),
          instructionsSnapshotJson: snapshot,
          status: 'pending',
          expiresAt,
        })
        .returning();

      let qrPayload = '';
      if (channel.category === 'qr_payment' && 'qrPayload' in channel.details && channel.details.qrPayload) {
        qrPayload = channel.details.qrPayload
          .replace('{ORDER}', orderRef)
          .replace('{AMOUNT}', formatMoney(parsed.data.amount));
      } else if (channel.category === 'usdt_trc20' && 'walletAddress' in channel.details) {
        qrPayload = channel.details.walletAddress;
      }

      const qrDataUrl = qrPayload ? await QRCode.toDataURL(qrPayload, { width: 240, margin: 2 }) : null;

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.phone || req.authUser!.username,
        action: 'deposit.created',
        entityType: 'deposit_request',
        entityId: orderRef,
        details: {
          amount: deposit.amount,
          currency: channel.currency,
          channelId: channel.id,
          channelCode: channel.code,
          channelVersion: channel.version,
        },
        ipAddress: req.ip,
      });

      return res.status(201).json({
        deposit,
        channel,
        snapshot,
        qrDataUrl,
        qrPayload,
      });
    } catch (error) {
      console.error('Create deposit error:', error);
      return res.status(500).json({ error: 'Unable to initiate deposit order.' });
    }
  }
);

// Submitting a UTR / reference records it for review and NEVER auto-credits balance
walletRouter.post(
  '/deposits/:id/utr',
  requireAuth,
  financeLimiter,
  async (req: AuthenticatedRequest, res) => {
    const depositId = parseInt(req.params.id, 10);
    const schema = z.object({
      utrReference: z.string().trim().min(6, 'Reference / UTR must be at least 6 characters').max(80),
      proofImagePath: z.string().trim().max(200).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(depositId) || !parsed.success) {
      return res.status(400).json({ error: parsed.success ? 'Invalid deposit ID.' : parsed.error.issues[0]?.message });
    }

    try {
      const [existing] = await db
        .select()
        .from(depositRequests)
        .where(and(eq(depositRequests.id, depositId), eq(depositRequests.userId, req.authUser!.id)))
        .limit(1);

      if (!existing) {
        return res.status(404).json({ error: 'Deposit order not found.' });
      }
      if (existing.status !== 'pending' && existing.status !== 'awaiting_verification') {
        return res.status(400).json({ error: `Deposit order is already ${existing.status}.` });
      }
      if (Date.now() > existing.expiresAt.getTime()) {
        await db
          .update(depositRequests)
          .set({ status: 'expired' })
          .where(eq(depositRequests.id, existing.id));
        return res.status(400).json({ error: 'This deposit order has expired. Please create a new order.' });
      }

      let safeProofPath = existing.proofImagePath;
      if (parsed.data.proofImagePath) {
        const fname = parsed.data.proofImagePath.replace('/api/wallet/proof-images/', '');
        const proofFile = await getUploadedFileByFilename(fname, 'deposit_proof');
        if (!proofFile || proofFile.createdByUserId !== req.authUser!.id) {
          return res.status(400).json({ error: 'Uploaded payment proof was not found.' });
        }
        safeProofPath = `/api/wallet/proof-images/${fname}`;
      }

      const [updated] = await db
        .update(depositRequests)
        .set({
          utrReference: parsed.data.utrReference,
          proofImagePath: safeProofPath,
          status: 'awaiting_verification',
        })
        .where(eq(depositRequests.id, existing.id))
        .returning();

      return res.json({
        message: 'Transaction reference submitted for review. Funds will be credited only after payment verification.',
        deposit: updated,
      });
    } catch (error) {
      console.error('Submit UTR error:', error);
      return res.status(500).json({ error: 'Unable to submit transaction reference.' });
    }
  }
);

walletRouter.get('/deposits', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(depositRequests)
      .where(eq(depositRequests.userId, req.authUser!.id))
      .orderBy(desc(depositRequests.createdAt))
      .limit(50);

    return res.json({
      items: rows.map((d) => ({
        id: d.id,
        orderRef: d.orderRef,
        channelCode: d.channelCode,
        channelLabel: d.channelLabel,
        currency: d.currency,
        amount: d.amount,
        bonusAmount: d.bonusAmount,
        utrReference: d.utrReference,
        status: d.status,
        rejectionReason: d.status === 'rejected' ? d.reviewNote : null,
        rejectedAt:
          d.status === 'rejected'
            ? ((d.instructionsSnapshotJson as Record<string, unknown> | null)?.rejectedAt as string | undefined) || null
            : null,
        expiresAt: d.expiresAt,
        completedAt: d.completedAt,
        createdAt: d.createdAt,
      })),
    });
  } catch (error) {
    console.error('Get deposits error:', error);
    return res.status(500).json({ error: 'Unable to load deposit history.' });
  }
});

const bankCountrySchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => v === 'GLOBAL' || /^[A-Z]{2}$/.test(v), 'Please select a valid ISO 3166-1 country code.');

// Player Saved USDT (TRC20) Wallet Information (AES-256-GCM encrypted at rest)
const FORBIDDEN_WALLET_KEYS = [
  'privateKey',
  'private_key',
  'seedPhrase',
  'seed_phrase',
  'recoveryPhrase',
  'recovery_phrase',
  'mnemonic',
  'walletPassword',
  'wallet_password',
];

function hasForbiddenWalletKey(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  return FORBIDDEN_WALLET_KEYS.some((k) => k in (body as Record<string, unknown>));
}

walletRouter.get('/usdt-wallet', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const [walletRow] = await db
      .select({
        id: playerUsdtWallets.id,
        cryptocurrency: playerUsdtWallets.cryptocurrency,
        network: playerUsdtWallets.network,
        walletAddressMasked: playerUsdtWallets.walletAddressMasked,
        verificationStatus: playerUsdtWallets.verificationStatus,
        createdAt: playerUsdtWallets.createdAt,
        updatedAt: playerUsdtWallets.updatedAt,
      })
      .from(playerUsdtWallets)
      .where(eq(playerUsdtWallets.userId, req.authUser!.id))
      .limit(1);

    return res.json({ usdtWallet: walletRow || null });
  } catch (error) {
    console.error('Get USDT wallet error:', error);
    return res.status(500).json({ error: 'Unable to load saved USDT wallet information.' });
  }
});

walletRouter.put(
  '/usdt-wallet',
  requireAuth,
  requireVerifiedAccount,
  financeLimiter,
  async (req: AuthenticatedRequest, res) => {
    if (hasForbiddenWalletKey(req.body)) {
      return res.status(400).json({
        error: 'Security violation: never submit wallet passwords, private keys, or recovery phrases.',
      });
    }

    const schema = z.object({
      cryptocurrency: z.literal('USDT').default('USDT'),
      network: z.literal('TRON (TRC20)').default('TRON (TRC20)'),
      walletAddress: z.string().trim().min(30).max(64),
      confirmWalletAddress: z.string().trim().min(30).max(64),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid USDT (TRC20) wallet details.',
      });
    }

    const { walletAddress, confirmWalletAddress } = parsed.data;
    if (walletAddress !== confirmWalletAddress) {
      return res.status(400).json({ error: 'Wallet address and confirmation address do not match.' });
    }

    const addrErr = validateTronTrc20Address(walletAddress);
    if (addrErr) {
      return res.status(400).json({ error: addrErr });
    }

    try {
      const encrypted = encryptSensitive(walletAddress);
      const masked = maskTronAddress(walletAddress);

      const [saved] = await db
        .insert(playerUsdtWallets)
        .values({
          userId: req.authUser!.id,
          cryptocurrency: 'USDT',
          network: 'TRON (TRC20)',
          walletAddressEncrypted: encrypted,
          walletAddressMasked: masked,
          verificationStatus: 'verified',
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: playerUsdtWallets.userId,
          set: {
            cryptocurrency: 'USDT',
            network: 'TRON (TRC20)',
            walletAddressEncrypted: encrypted,
            walletAddressMasked: masked,
            verificationStatus: 'verified',
            updatedAt: new Date(),
          },
        })
        .returning({
          id: playerUsdtWallets.id,
          cryptocurrency: playerUsdtWallets.cryptocurrency,
          network: playerUsdtWallets.network,
          walletAddressMasked: playerUsdtWallets.walletAddressMasked,
          verificationStatus: playerUsdtWallets.verificationStatus,
          createdAt: playerUsdtWallets.createdAt,
          updatedAt: playerUsdtWallets.updatedAt,
        });

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.phone || req.authUser!.username,
        action: 'usdt_wallet.saved',
        entityType: 'player_usdt_wallet',
        entityId: String(saved.id),
        details: { cryptocurrency: saved.cryptocurrency, network: saved.network, masked: saved.walletAddressMasked },
        ipAddress: req.ip,
      });

      return res.json({ usdtWallet: saved });
    } catch (error) {
      console.error('Save USDT wallet error:', error);
      return res.status(500).json({ error: 'Unable to save USDT wallet information.' });
    }
  }
);

// Bank Accounts (Country-specific & AES-256-GCM encrypted at rest)
walletRouter.get('/bank-accounts', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const items = await db
      .select({
        id: bankAccounts.id,
        countryCode: bankAccounts.countryCode,
        bankName: bankAccounts.bankName,
        recipientName: bankAccounts.recipientName,
        accountNumberMasked: bankAccounts.accountNumberMasked,
        routingCodeLabel: bankAccounts.routingCodeLabel,
        routingCodeValue: bankAccounts.routingCodeValue,
        currency: bankAccounts.currency,
        additionalInfo: bankAccounts.additionalInfo,
        phoneNumber: bankAccounts.phoneNumber,
        isDefault: bankAccounts.isDefault,
        createdAt: bankAccounts.createdAt,
      })
      .from(bankAccounts)
      .where(eq(bankAccounts.userId, req.authUser!.id))
      .orderBy(desc(bankAccounts.isDefault), desc(bankAccounts.createdAt));

    return res.json({ items });
  } catch (error) {
    console.error('Get bank accounts error:', error);
    return res.status(500).json({ error: 'Unable to load saved bank accounts.' });
  }
});

walletRouter.post(
  '/bank-accounts',
  requireAuth,
  requireVerifiedAccount,
  financeLimiter,
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      countryCode: bankCountrySchema,
      bankName: z.string().trim().min(2).max(80),
      recipientName: z.string().trim().min(2).max(80),
      accountNumber: z.string().trim().min(4).max(34),
      routingCodeLabel: z.string().trim().min(2).max(40).default('SWIFT / BIC'),
      routingCodeValue: z.string().trim().min(2).max(34).default('LOCAL'),
      currency: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{3}$/, 'Please select a valid 3-letter currency code.')
        .default('USD'),
      additionalInfo: z.string().trim().max(240).optional(),
      phoneNumber: z.string().trim().min(6).max(24),
      isDefault: z.boolean().optional().default(true),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bank account details.' });
    }

    const d = parsed.data;
    const bankErr = validateInternationalBankPayload(d);
    if (bankErr) {
      return res.status(400).json({ error: bankErr });
    }
    const cleanAccount = d.accountNumber.replace(/\s+/g, '').toUpperCase();
    const cleanRouting = d.routingCodeValue.replace(/\s+/g, '').toUpperCase();
    try {
      const created = await db.transaction(async (tx) => {
        if (d.isDefault) {
          await tx
            .update(bankAccounts)
            .set({ isDefault: false })
            .where(eq(bankAccounts.userId, req.authUser!.id));
        }

        const [row] = await tx
          .insert(bankAccounts)
          .values({
            userId: req.authUser!.id,
            countryCode: d.countryCode,
            bankName: d.bankName,
            recipientName: d.recipientName,
            accountNumberEncrypted: encryptSensitive(cleanAccount),
            accountNumberMasked: maskAccountNumber(cleanAccount),
            routingCodeLabel: d.routingCodeLabel,
            routingCodeValue: cleanRouting,
            currency: d.currency,
            additionalInfo: d.additionalInfo || null,
            phoneNumber: d.phoneNumber,
            isDefault: d.isDefault,
          })
          .returning({
            id: bankAccounts.id,
            countryCode: bankAccounts.countryCode,
            bankName: bankAccounts.bankName,
            recipientName: bankAccounts.recipientName,
            accountNumberMasked: bankAccounts.accountNumberMasked,
            routingCodeLabel: bankAccounts.routingCodeLabel,
            routingCodeValue: bankAccounts.routingCodeValue,
            currency: bankAccounts.currency,
            additionalInfo: bankAccounts.additionalInfo,
            phoneNumber: bankAccounts.phoneNumber,
            isDefault: bankAccounts.isDefault,
            createdAt: bankAccounts.createdAt,
          });
        return row;
      });

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.phone || req.authUser!.username,
        action: 'bank_account.added',
        entityType: 'bank_account',
        entityId: String(created.id),
        details: { countryCode: created.countryCode, bankName: created.bankName, masked: created.accountNumberMasked },
        ipAddress: req.ip,
      });

      return res.status(201).json({ bankAccount: created });
    } catch (error) {
      console.error('Add bank account error:', error);
      return res.status(500).json({ error: 'Unable to save bank account.' });
    }
  }
);

walletRouter.patch(
  '/bank-accounts/:id',
  requireAuth,
  requireVerifiedAccount,
  financeLimiter,
  async (req: AuthenticatedRequest, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: 'Invalid bank account ID.' });
    }

    const schema = z.object({
      countryCode: bankCountrySchema.optional(),
      bankName: z.string().trim().min(2).max(80).optional(),
      recipientName: z.string().trim().min(2).max(80).optional(),
      accountNumber: z.string().trim().min(4).max(34).optional(),
      routingCodeLabel: z.string().trim().min(2).max(40).optional(),
      routingCodeValue: z.string().trim().min(2).max(34).optional(),
      currency: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{3}$/, 'Please select a valid 3-letter currency code.')
        .optional(),
      additionalInfo: z.string().trim().max(240).nullable().optional(),
      phoneNumber: z.string().trim().min(6).max(24).optional(),
      isDefault: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bank account update.' });
    }

    try {
      const [existing] = await db
        .select()
        .from(bankAccounts)
        .where(and(eq(bankAccounts.id, id), eq(bankAccounts.userId, req.authUser!.id)))
        .limit(1);
      if (!existing) {
        return res.status(404).json({ error: 'Bank account not found.' });
      }

      const d = parsed.data;
      const changingSensitiveFields =
        d.countryCode !== undefined ||
        d.bankName !== undefined ||
        d.recipientName !== undefined ||
        d.accountNumber !== undefined ||
        d.routingCodeValue !== undefined;

      if (changingSensitiveFields) {
        const activeWithdrawals = await db
          .select({ id: withdrawalRequests.id })
          .from(withdrawalRequests)
          .where(
            and(
              eq(withdrawalRequests.bankAccountId, id),
              eq(withdrawalRequests.userId, req.authUser!.id),
              sql`${withdrawalRequests.status} IN ('pending', 'approved', 'processing')`
            )
          )
          .limit(1);
        if (activeWithdrawals.length > 0) {
          return res.status(400).json({
            error: 'Cannot edit bank account details while a withdrawal is pending or approved.',
          });
        }
        const nextCountry = (d.countryCode || existing.countryCode).toUpperCase();
        const nextRouting = d.routingCodeValue ?? existing.routingCodeValue;
        if (d.accountNumber !== undefined) {
          const bankErr = validateInternationalBankPayload({
            countryCode: nextCountry,
            accountNumber: d.accountNumber,
            routingCodeValue: nextRouting,
          });
          if (bankErr) return res.status(400).json({ error: bankErr });
        }
      }

      const updated = await db.transaction(async (tx) => {
        if (d.isDefault) {
          await tx
            .update(bankAccounts)
            .set({ isDefault: false })
            .where(eq(bankAccounts.userId, req.authUser!.id));
        }

        const updates: Record<string, unknown> = {};
        if (d.countryCode !== undefined) updates.countryCode = d.countryCode;
        if (d.bankName !== undefined) updates.bankName = d.bankName;
        if (d.recipientName !== undefined) updates.recipientName = d.recipientName;
        if (d.routingCodeLabel !== undefined) updates.routingCodeLabel = d.routingCodeLabel;
        if (d.routingCodeValue !== undefined) updates.routingCodeValue = d.routingCodeValue.replace(/\s+/g, '').toUpperCase();
        if (d.currency !== undefined) updates.currency = d.currency;
        if (d.additionalInfo !== undefined) updates.additionalInfo = d.additionalInfo || null;
        if (d.phoneNumber !== undefined) updates.phoneNumber = d.phoneNumber;
        if (d.isDefault !== undefined) updates.isDefault = d.isDefault;
        if (d.accountNumber !== undefined) {
          const cleanAcct = d.accountNumber.replace(/\s+/g, '').toUpperCase();
          updates.accountNumberEncrypted = encryptSensitive(cleanAcct);
          updates.accountNumberMasked = maskAccountNumber(cleanAcct);
        }

        const [row] = await tx
          .update(bankAccounts)
          .set(updates)
          .where(and(eq(bankAccounts.id, id), eq(bankAccounts.userId, req.authUser!.id)))
          .returning({
            id: bankAccounts.id,
            countryCode: bankAccounts.countryCode,
            bankName: bankAccounts.bankName,
            recipientName: bankAccounts.recipientName,
            accountNumberMasked: bankAccounts.accountNumberMasked,
            routingCodeLabel: bankAccounts.routingCodeLabel,
            routingCodeValue: bankAccounts.routingCodeValue,
            currency: bankAccounts.currency,
            additionalInfo: bankAccounts.additionalInfo,
            phoneNumber: bankAccounts.phoneNumber,
            isDefault: bankAccounts.isDefault,
            createdAt: bankAccounts.createdAt,
          });
        return row;
      });

      await recordAuditLog({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email || req.authUser!.phone || req.authUser!.username,
        action: 'bank_account.updated',
        entityType: 'bank_account',
        entityId: String(updated.id),
        details: { countryCode: updated.countryCode, bankName: updated.bankName, masked: updated.accountNumberMasked },
        ipAddress: req.ip,
      });

      return res.json({ bankAccount: updated });
    } catch (error) {
      console.error('Update bank account error:', error);
      return res.status(500).json({ error: 'Unable to update bank account.' });
    }
  }
);

walletRouter.delete('/bank-accounts/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: 'Invalid bank account ID.' });
  }

  try {
    const [existing] = await db
      .select({ id: bankAccounts.id, bankName: bankAccounts.bankName, masked: bankAccounts.accountNumberMasked })
      .from(bankAccounts)
      .where(and(eq(bankAccounts.id, id), eq(bankAccounts.userId, req.authUser!.id)))
      .limit(1);
    if (!existing) {
      return res.status(404).json({ error: 'Bank account not found.' });
    }

    const activeWithdrawals = await db
      .select({ id: withdrawalRequests.id })
      .from(withdrawalRequests)
      .where(
        and(
          eq(withdrawalRequests.bankAccountId, id),
          eq(withdrawalRequests.userId, req.authUser!.id),
          sql`${withdrawalRequests.status} IN ('pending', 'approved', 'processing')`
        )
      )
      .limit(1);

    if (activeWithdrawals.length > 0) {
      return res.status(400).json({ error: 'Cannot remove a bank account with active or pending withdrawals.' });
    }

    await db
      .delete(bankAccounts)
      .where(and(eq(bankAccounts.id, id), eq(bankAccounts.userId, req.authUser!.id)));

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email || req.authUser!.phone || req.authUser!.username,
      action: 'bank_account.deleted',
      entityType: 'bank_account',
      entityId: String(id),
      details: { bankName: existing.bankName, masked: existing.masked },
      ipAddress: req.ip,
    });

    return res.json({ message: 'Bank account removed.' });
  } catch (error) {
    console.error('Delete bank account error:', error);
    return res.status(500).json({ error: 'Unable to delete bank account.' });
  }
});

// Withdrawals (independent USDT TRC20 & Bank Transfer; sandbox active, real-money gated by payout rail)
walletRouter.post(
  '/withdrawals',
  requireAuth,
  requireVerifiedAccount,
  financeLimiter,
  async (req: AuthenticatedRequest, res) => {
    if (hasForbiddenWalletKey(req.body)) {
      return res.status(400).json({
        error: 'Security violation: never submit wallet passwords, private keys, or recovery phrases.',
      });
    }

    const rail = await getWithdrawalRailConfig();
    const schema = z.object({
      method: z.enum(['usdt_trc20', 'bank_transfer']).default('bank_transfer'),
      mode: z.enum(['sandbox', 'real']).default('sandbox'),
      bankAccountId: z.number().int().positive().optional(),
      usdtWalletId: z.number().int().positive().optional(),
      walletAddress: z.string().trim().min(30).max(64).optional(),
      confirmWalletAddress: z.string().trim().min(30).max(64).optional(),
      amount: z.number().finite().positive(),
      idempotencyKey: z.string().min(8).max(96),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid withdrawal request parameters.',
      });
    }

    const { method, mode, amount, idempotencyKey } = parsed.data;
    const isSandbox = mode === 'sandbox';

    if (!isSandbox && (!rail.configured || !rail.enabled)) {
      return res.status(403).json({
        error:
          'Real-money withdrawal execution is disabled until an authorized payout provider and compliance checks are verified.',
      });
    }

    try {
      let bankId: number | null = null;
      let usdtWalletId: number | null = null;
      let destinationMasked = '';
      let destinationSnapshotEncrypted = '';
      let currency = 'USD';
      let feeAmount = 0;
      let netAmount = 0;
      let ledgerNote = '';
      let auditDestDetails: Record<string, unknown> = {};

      if (method === 'usdt_trc20') {
        let savedWallet:
          | {
              id: number;
              walletAddressEncrypted: string;
              walletAddressMasked: string;
              verificationStatus: string;
            }
          | undefined;

        if (parsed.data.walletAddress) {
          if (
            parsed.data.confirmWalletAddress &&
            parsed.data.walletAddress !== parsed.data.confirmWalletAddress
          ) {
            return res.status(400).json({
              error: 'Wallet address and confirmation address do not match.',
            });
          }
          const addrErr = validateTronTrc20Address(parsed.data.walletAddress);
          if (addrErr) return res.status(400).json({ error: addrErr });

          const encrypted = encryptSensitive(parsed.data.walletAddress);
          const masked = maskTronAddress(parsed.data.walletAddress);
          const [upserted] = await db
            .insert(playerUsdtWallets)
            .values({
              userId: req.authUser!.id,
              cryptocurrency: 'USDT',
              network: 'TRON (TRC20)',
              walletAddressEncrypted: encrypted,
              walletAddressMasked: masked,
              verificationStatus: 'verified',
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: playerUsdtWallets.userId,
              set: {
                cryptocurrency: 'USDT',
                network: 'TRON (TRC20)',
                walletAddressEncrypted: encrypted,
                walletAddressMasked: masked,
                verificationStatus: 'verified',
                updatedAt: new Date(),
              },
            })
            .returning({
              id: playerUsdtWallets.id,
              walletAddressEncrypted: playerUsdtWallets.walletAddressEncrypted,
              walletAddressMasked: playerUsdtWallets.walletAddressMasked,
              verificationStatus: playerUsdtWallets.verificationStatus,
            });
          savedWallet = upserted;
        } else {
          const [existing] = await db
            .select({
              id: playerUsdtWallets.id,
              walletAddressEncrypted: playerUsdtWallets.walletAddressEncrypted,
              walletAddressMasked: playerUsdtWallets.walletAddressMasked,
              verificationStatus: playerUsdtWallets.verificationStatus,
            })
            .from(playerUsdtWallets)
            .where(
              parsed.data.usdtWalletId
                ? and(
                    eq(playerUsdtWallets.id, parsed.data.usdtWalletId),
                    eq(playerUsdtWallets.userId, req.authUser!.id)
                  )
                : eq(playerUsdtWallets.userId, req.authUser!.id)
            )
            .limit(1);
          savedWallet = existing;
        }

        if (!savedWallet) {
          return res.status(400).json({
            error: 'Please enter and save a valid USDT (TRC20) wallet address first.',
          });
        }

        const minUsdt = isSandbox ? 2 : Math.max(2, rail.minAmount || 10);
        const maxUsdt = rail.maxAmount || 50000;
        if (amount < minUsdt || amount > maxUsdt) {
          return res.status(400).json({
            error: `USDT (TRC20) withdrawal amount must be between ${minUsdt} and ${maxUsdt}.`,
          });
        }

        usdtWalletId = savedWallet.id;
        currency = 'USDT';
        feeAmount = 1.0; // Standard TRC20 network fee
        netAmount = Math.max(0, Number((amount - feeAmount).toFixed(2)));
        if (netAmount <= 0) {
          return res.status(400).json({
            error: 'Withdrawal amount must exceed the applicable network fee.',
          });
        }

        destinationMasked = `TRON (TRC20) · ${savedWallet.walletAddressMasked}`;
        const rawAddress = decryptSensitive(savedWallet.walletAddressEncrypted);
        destinationSnapshotEncrypted = encryptSensitive(
          JSON.stringify({
            method: 'usdt_trc20',
            cryptocurrency: 'USDT',
            network: 'TRON (TRC20)',
            walletAddress: rawAddress,
            walletAddressMasked: savedWallet.walletAddressMasked,
          })
        );
        ledgerNote = `${isSandbox ? '[SANDBOX] ' : ''}USDT (TRC20) withdrawal to ${savedWallet.walletAddressMasked}`;
        auditDestDetails = {
          method: 'usdt_trc20',
          network: 'TRON (TRC20)',
          masked: savedWallet.walletAddressMasked,
          isSandbox,
        };
      } else {
        if (!parsed.data.bankAccountId) {
          return res.status(400).json({ error: 'Please select a bank account for Bank Transfer withdrawal.' });
        }

        const [bank] = await db
          .select()
          .from(bankAccounts)
          .where(and(eq(bankAccounts.id, parsed.data.bankAccountId), eq(bankAccounts.userId, req.authUser!.id)))
          .limit(1);

        if (!bank) {
          return res.status(404).json({ error: 'Selected bank account not found.' });
        }

        const bankCountry = bank.countryCode.toUpperCase();
        if (BLOCKED_BANK_COUNTRIES.has(bankCountry)) {
          return res.status(403).json({ error: 'Withdrawals to the selected jurisdiction are prohibited.' });
        }

        const cRule = rail.countryConfigs?.[bankCountry];
        if (!isSandbox) {
          if (
            rail.supportedCountries &&
            rail.supportedCountries.length > 0 &&
            !rail.supportedCountries.includes(bankCountry)
          ) {
            return res.status(400).json({
              error: `Withdrawals to ${bankCountry} are not supported by the configured payout rail.`,
            });
          }
          if (cRule && !cRule.enabled) {
            return res.status(400).json({
              error: `Withdrawals to ${bankCountry} are currently disabled.`,
            });
          }
        }

        const activeMin = isSandbox ? 1 : cRule ? Number(cRule.minAmount || rail.minAmount) : rail.minAmount;
        const activeMax = cRule ? Number(cRule.maxAmount || rail.maxAmount) : rail.maxAmount || 50000;
        if (amount < activeMin || amount > activeMax) {
          return res.status(400).json({
            error: `Withdrawal amount for ${bankCountry} must be between ${activeMin} and ${activeMax}.`,
          });
        }

        const feePercent = Number(cRule ? cRule.feePercent : rail.feePercent || 0);
        const flatFee = Number(cRule ? cRule.flatFee : rail.flatFee || 0);
        feeAmount = Math.max(0, Number(((amount * feePercent) / 100 + flatFee).toFixed(2)));
        netAmount = Math.max(0, Number((amount - feeAmount).toFixed(2)));
        if (netAmount <= 0) {
          return res.status(400).json({ error: 'Withdrawal amount must exceed applicable fees.' });
        }

        bankId = bank.id;
        currency = bank.currency || cRule?.currency || 'USD';
        destinationMasked = `${bank.bankName} (${bank.accountNumberMasked})`;
        const rawAccountNumber = decryptSensitive(bank.accountNumberEncrypted);
        destinationSnapshotEncrypted = encryptSensitive(
          JSON.stringify({
            method: 'bank_transfer',
            countryCode: bank.countryCode,
            bankName: bank.bankName,
            recipientName: bank.recipientName,
            accountNumber: rawAccountNumber,
            accountNumberMasked: bank.accountNumberMasked,
            routingCodeLabel: bank.routingCodeLabel,
            routingCodeValue: bank.routingCodeValue,
            currency,
            additionalInfo: bank.additionalInfo || null,
          })
        );
        ledgerNote = `${isSandbox ? '[SANDBOX] ' : ''}Bank withdrawal to ${bank.bankName} (${bank.accountNumberMasked})`;
        auditDestDetails = {
          method: 'bank_transfer',
          bankName: bank.bankName,
          masked: bank.accountNumberMasked,
          countryCode: bank.countryCode,
          isSandbox,
        };
      }

      const result = await db.transaction(async (tx) => {
        const orderRef = generateRef('WDR');
        const fullIdemKey = `withdraw:${req.authUser!.id}:${idempotencyKey}`;
        const { wallet, duplicate } = await applyWalletMutationTx(tx, {
          userId: req.authUser!.id,
          type: 'withdrawal',
          amount: -amount,
          idempotencyKey: fullIdemKey,
          sourceType: 'withdrawal_request',
          sourceId: orderRef,
          note: ledgerNote,
          totalsDelta: { withdrawn: amount },
        });

        if (duplicate) {
          const [ledgerRow] = await tx
            .select({ sourceId: ledgerTransactions.sourceId })
            .from(ledgerTransactions)
            .where(eq(ledgerTransactions.idempotencyKey, fullIdemKey))
            .limit(1);
          const [existing] = ledgerRow?.sourceId
            ? await tx
                .select()
                .from(withdrawalRequests)
                .where(
                  and(
                    eq(withdrawalRequests.orderRef, ledgerRow.sourceId),
                    eq(withdrawalRequests.userId, req.authUser!.id)
                  )
                )
                .limit(1)
            : await tx
                .select()
                .from(withdrawalRequests)
                .where(eq(withdrawalRequests.userId, req.authUser!.id))
                .orderBy(desc(withdrawalRequests.createdAt))
                .limit(1);
          return { withdrawal: existing, wallet, duplicate: true };
        }

        const [withdrawal] = await tx
          .insert(withdrawalRequests)
          .values({
            orderRef,
            userId: req.authUser!.id,
            method,
            bankAccountId: bankId,
            usdtWalletId,
            destinationMasked,
            destinationSnapshotEncrypted,
            amount: formatMoney(amount),
            feeAmount: formatMoney(feeAmount),
            netAmount: formatMoney(netAmount),
            currency,
            verificationStatus: 'verified',
            isSandbox,
            status: 'pending',
          })
          .returning({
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
            reviewNote: withdrawalRequests.reviewNote,
            rejectionReason: withdrawalRequests.rejectionReason,
            payoutReference: withdrawalRequests.payoutReference,
            createdAt: withdrawalRequests.createdAt,
            completedAt: withdrawalRequests.completedAt,
          });

        return { withdrawal, wallet, duplicate: false };
      });

      if (!result.duplicate) {
        await recordAuditLog({
          actorUserId: req.authUser!.id,
          actorEmail: req.authUser!.email || req.authUser!.phone || req.authUser!.username,
          action: 'withdrawal.requested',
          entityType: 'withdrawal_request',
          entityId: result.withdrawal?.orderRef || 'unknown',
          details: { amount, feeAmount, netAmount, ...auditDestDetails },
          ipAddress: req.ip,
        });
      }

      return res.status(result.duplicate ? 200 : 201).json({
        message: isSandbox
          ? 'Sandbox withdrawal request submitted for finance review.'
          : 'Withdrawal request submitted for security and finance review.',
        withdrawal: result.withdrawal,
        feeAmount,
        netPayout: netAmount,
        wallet: result.wallet,
      });
    } catch (error: any) {
      if (error?.message === 'INSUFFICIENT_BALANCE') {
        return res.status(400).json({ error: 'Insufficient available balance for withdrawal.' });
      }
      console.error('Withdrawal request error:', error);
      return res.status(500).json({ error: 'Unable to create withdrawal request.' });
    }
  }
);

walletRouter.get('/withdrawals', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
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
        reviewNote: withdrawalRequests.reviewNote,
        rejectionReason: withdrawalRequests.rejectionReason,
        payoutReference: withdrawalRequests.payoutReference,
        processedAt: withdrawalRequests.processedAt,
        completedAt: withdrawalRequests.completedAt,
        createdAt: withdrawalRequests.createdAt,
        bankName: bankAccounts.bankName,
        accountNumberMasked: bankAccounts.accountNumberMasked,
        recipientName: bankAccounts.recipientName,
        countryCode: bankAccounts.countryCode,
        cryptocurrency: playerUsdtWallets.cryptocurrency,
        network: playerUsdtWallets.network,
        walletAddressMasked: playerUsdtWallets.walletAddressMasked,
      })
      .from(withdrawalRequests)
      .leftJoin(bankAccounts, eq(withdrawalRequests.bankAccountId, bankAccounts.id))
      .leftJoin(playerUsdtWallets, eq(withdrawalRequests.usdtWalletId, playerUsdtWallets.id))
      .where(eq(withdrawalRequests.userId, req.authUser!.id))
      .orderBy(desc(withdrawalRequests.createdAt))
      .limit(50);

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
    console.error('Get withdrawals error:', error);
    return res.status(500).json({ error: 'Unable to load withdrawal history.' });
  }
});
