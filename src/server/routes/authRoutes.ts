import { Router } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import { eq, or, and, ne, desc, sql, isNull, gt, isNotNull } from 'drizzle-orm';
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { db } from '../../db/index.ts';
import {
  users,
  sessions,
  platformSettings,
  otpVerifications,
  wallets,
  masterAccounts,
  masterCustomers,
  masterAuditLogs,
} from '../../db/schema.ts';
import {
  createRateLimiter,
  generateInviteCode,
  generateSessionToken,
  generateVerificationCode,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../crypto.ts';
import { ensureWallet, recordAuditLog } from '../ledger.ts';
import {
  ADMIN_ROLES,
  ADMIN_SESSION_COOKIE,
  OWNER_ADMIN_USERNAME,
  extractCookieToken,
  isAuthorizedOwnerAdmin,
  requireAuth,
  sanitizeUserProfile,
  type AuthenticatedRequest,
} from '../auth.ts';
import {
  allocateMaster1CustomerCodeTx,
  isMaster1InviteCode,
  resolveInvitationCode,
} from '../master1Referral.ts';
import {
  checkTwilioSmsOtp,
  getVerificationProviderSummary,
  inferCountryIsoFromCode,
  normalizeE164Phone,
  sendEmailOtp,
  sendSmsOtp,
} from '../verificationProviders.ts';

export const authRouter = Router();

const authLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 40, label: 'auth' });
const otpLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 12, label: 'otp' });
const recoveryLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10, label: 'recovery' });

const ADMIN_LOCKOUT_MAX_ATTEMPTS = 5;
const ADMIN_LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const adminFailedAttempts = new Map<string, { count: number; firstAt: number; lockedUntil: number }>();

function getAdminAttemptKey(req: any, identifier: string): string {
  const ip =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.ip) || 'unknown';
  return `${ip}:${identifier.toLowerCase()}`;
}

function recordAdminFailure(key: string): { locked: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const prev = adminFailedAttempts.get(key);
  if (!prev || now - prev.firstAt > ADMIN_LOCKOUT_WINDOW_MS) {
    adminFailedAttempts.set(key, { count: 1, firstAt: now, lockedUntil: 0 });
    return { locked: false, retryAfterSeconds: 0 };
  }
  const nextCount = prev.count + 1;
  const lockedUntil = nextCount >= ADMIN_LOCKOUT_MAX_ATTEMPTS ? now + ADMIN_LOCKOUT_WINDOW_MS : prev.lockedUntil;
  adminFailedAttempts.set(key, { count: nextCount, firstAt: prev.firstAt, lockedUntil });
  return {
    locked: lockedUntil > now,
    retryAfterSeconds: lockedUntil > now ? Math.ceil((lockedUntil - now) / 1000) : 0,
  };
}

function isHttpsRequest(req: any): boolean {
  return (
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production'
  );
}

function setAdminSessionCookie(res: any, token: string, expiresAtIso: string, req: any) {
  const maxAgeSec = Math.max(60, Math.floor((new Date(expiresAtIso).getTime() - Date.now()) / 1000));
  const secure = isHttpsRequest(req);
  const parts = [
    `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
    secure ? 'SameSite=None' : 'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearAdminSessionCookie(res: any, req: any) {
  const secure = isHttpsRequest(req);
  const parts = [
    `${ADMIN_SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

export async function getVerificationProviderStatus() {
  const summary = await getVerificationProviderSummary();
  return {
    emailConfigured: summary.emailConfigured,
    smsConfigured: summary.smsConfigured,
    summary,
  };
}

export type RegistrationApprovalMode =
  | 'verified_email_registration'
  | 'manual_admin_approval'
  | 'verified_sms_registration';

export async function getRegistrationPolicy(): Promise<{ mode: RegistrationApprovalMode }> {
  try {
    const [row] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, 'registration_policy'))
      .limit(1);
    const val = row?.valueJson as { mode?: string } | undefined;
    if (val?.mode === 'manual_admin_approval') {
      return { mode: 'manual_admin_approval' };
    }
    if (val?.mode === 'verified_sms_registration') {
      return { mode: 'verified_sms_registration' };
    }
  } catch {
    // Fallback to automatic activation for verified & eligible Gmail accounts
  }
  return { mode: 'verified_email_registration' };
}

const registerSchema = z.object({
  method: z.enum(['phone', 'email']),
  countryCode: z.string().min(1).max(6).default('+91'),
  phoneCountry: z.string().trim().length(2).optional(),
  phone: z.string().trim().min(4).max(24).optional(),
  email: z.string().trim().email().max(120).optional(),
  username: z.string().trim().min(3).max(32).regex(/^[A-Za-z0-9_.-]+$/).optional(),
  displayName: z.string().trim().min(2).max(50).optional(),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  confirmPassword: z.string().min(8).max(128),
  inviteCode: z.string().trim().max(64).optional().or(z.literal('')),
  acceptedTerms: z.literal(true, { message: 'You must accept the Privacy Policy and Terms.' }),
  ageConfirmed: z.literal(true, { message: 'You must confirm you meet legal age requirements.' }),
  jurisdictionCode: z.string().trim().min(2).max(12).default('IN'),
  verificationToken: z.string().trim().min(16).max(256).optional(),
});

const sendOtpSchema = z.object({
  method: z.enum(['email', 'sms']),
  email: z.string().trim().email().max(120).optional(),
  countryCode: z.string().min(1).max(6).optional().default('+855'),
  phoneCountry: z.string().trim().length(2).optional(),
  phone: z.string().trim().min(4).max(24).optional(),
});

const verifyOtpSchema = z.object({
  method: z.enum(['email', 'sms']),
  email: z.string().trim().email().max(120).optional(),
  countryCode: z.string().min(1).max(6).optional().default('+855'),
  phoneCountry: z.string().trim().length(2).optional(),
  phone: z.string().trim().min(4).max(24).optional(),
  code: z.string().trim().regex(/^\d{6}$/, 'Verification code must be 6 digits.'),
});

const loginSchema = z.object({
  method: z.enum(['phone', 'email']),
  countryCode: z.string().min(1).max(6).default('+91'),
  phoneCountry: z.string().trim().length(2).optional(),
  phone: z.string().trim().optional(),
  email: z.string().trim().email().optional(),
  password: z.string().min(1),
  rememberMe: z.boolean().optional().default(false),
});

const adminLoginSchema = z.object({
  identifier: z.string().trim().min(2, 'Username or email is required').max(120),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean().optional().default(false),
});

const verifySchema = z.object({
  identifier: z.string().trim().min(3),
  code: z.string().trim().length(6),
});

const forgotSchema = z.object({
  identifier: z.string().trim().min(3),
});

const resetSchema = z.object({
  identifier: z.string().trim().min(3),
  code: z.string().trim().length(6),
  newPassword: z.string().min(8).max(128),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
  confirmPassword: z.string().min(8).max(128).optional(),
});

const BLOCKED_JURISDICTIONS = new Set(['KP', 'IR', 'SY']);

function isGmailAddress(email: string): boolean {
  return /^[a-z0-9._%+-]+@gmail\.com$/i.test(email.trim());
}

async function createSessionForUser(userId: number, req: any, rememberMe = false) {
  const token = generateSessionToken();
  const tokenHash = hashToken(token);
  const ttlMs = rememberMe ? 14 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs);
  const ipAddress =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.ip) || 'unknown';

  await db.insert(sessions).values({
    userId,
    tokenHash,
    ipAddress,
    userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
    expiresAt,
  });

  return { token, tokenHash, expiresAt: expiresAt.toISOString() };
}

authRouter.get('/providers-status', async (_req, res) => {
  const status = await getVerificationProviderStatus();
  return res.json({
    emailConfigured: status.emailConfigured,
    smsConfigured: status.smsConfigured,
    smsSupportedCountries: status.summary.sms.supportedCountries,
  });
});

authRouter.get('/invite-info', async (req, res) => {
  const rawCode = typeof req.query.code === 'string' ? req.query.code.trim() : '';
  if (!rawCode) {
    return res.json({ valid: false, type: null });
  }

  try {
    const resolved = await resolveInvitationCode(rawCode);
    if (!resolved.valid) {
      return res.json({
        valid: false,
        type: resolved.type,
        reason: resolved.reason || 'Invalid or inactive invitation code.',
      });
    }
    return res.json({
      valid: true,
      type: resolved.type,
      kind: resolved.kind,
      inviteCode: resolved.inviteCode,
      label: resolved.label,
    });
  } catch (error) {
    console.error('Invite info lookup error:', error);
    return res.status(500).json({ valid: false, type: null, error: 'Unable to validate invitation code.' });
  }
});

authRouter.post('/send-otp', otpLimiter, async (req, res) => {
  const parsed = sendOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid verification request.' });
  }

  const data = parsed.data;
  const providers = await getVerificationProviderStatus();
  const ipAddress =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.ip) || 'unknown';

  try {
    if (data.method === 'sms') {
      return res.status(403).json({
        error: 'Phone registration has been disabled. Please register with a @gmail.com address.',
      });
    }

    if (data.method === 'email') {
      const normalizedEmail = data.email?.toLowerCase().trim();
      if (!normalizedEmail || !isGmailAddress(normalizedEmail)) {
        return res.status(400).json({ error: 'Registration requires a valid @gmail.com email address.' });
      }
      if (!providers.emailConfigured) {
        return res.status(503).json({ error: 'Email verification provider is not configured.' });
      }

      const [existingUser] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (existingUser) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }

      const cooldownCutoff = new Date(Date.now() - 60 * 1000);
      const [recentOtp] = await db
        .select({ id: otpVerifications.id })
        .from(otpVerifications)
        .where(
          and(
            eq(otpVerifications.channel, 'email'),
            eq(otpVerifications.destination, normalizedEmail),
            eq(otpVerifications.purpose, 'register'),
            gt(otpVerifications.createdAt, cooldownCutoff)
          )
        )
        .orderBy(desc(otpVerifications.createdAt))
        .limit(1);
      if (recentOtp) {
        return res.status(429).json({ error: 'Please wait 60 seconds before requesting another verification code.' });
      }

      const code = generateVerificationCode();
      const sendResult = await sendEmailOtp(normalizedEmail, code);

      await db.insert(otpVerifications).values({
        channel: 'email',
        destination: normalizedEmail,
        purpose: 'register',
        codeHash: hashToken(code),
        provider: sendResult.provider,
        providerRef: sendResult.messageId || null,
        ipAddress,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      });

      return res.json({
        ok: true,
        channel: 'email',
        expiresInSeconds: 300,
      });
    }

    return res.status(403).json({
      error: 'Phone registration has been disabled. Please register with a @gmail.com address.',
    });
  } catch (err: any) {
    console.error('Send OTP error:', err?.message || 'OTP delivery failed');
    const rawMsg = String(err?.message || '');
    const safeMsg =
      rawMsg.toLowerCase().includes('authorised_ips') || rawMsg.toLowerCase().includes('unrecognised ip')
        ? 'Email verification service is temporarily unavailable. Please try again shortly.'
        : rawMsg || 'Unable to send verification code right now.';
    return res.status(502).json({
      error: safeMsg,
    });
  }
});

authRouter.post('/verify-otp', authLimiter, async (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid verification code.' });
  }

  const data = parsed.data;
  if (data.method === 'sms') {
    return res.status(403).json({
      error: 'Phone verification has been disabled. Please verify with a @gmail.com address.',
    });
  }
  const channel = 'email';
  const destination = data.email?.toLowerCase().trim() || null;

  if (!destination || !isGmailAddress(destination)) {
    return res.status(400).json({ error: 'A valid @gmail.com email address is required.' });
  }

  try {
    const [record] = await db
      .select()
      .from(otpVerifications)
      .where(
        and(
          eq(otpVerifications.channel, channel),
          eq(otpVerifications.destination, destination),
          eq(otpVerifications.purpose, 'register'),
          isNull(otpVerifications.usedAt),
          gt(otpVerifications.expiresAt, new Date())
        )
      )
      .orderBy(desc(otpVerifications.createdAt))
      .limit(1);

    if (!record) {
      return res.status(400).json({ error: 'Verification code expired or not found. Please request a new code.' });
    }
    if (record.attempts >= 5) {
      return res.status(429).json({ error: 'Too many invalid attempts. Please request a new verification code.' });
    }

    const valid = Boolean(record.codeHash && record.codeHash === hashToken(data.code));

    if (!valid) {
      await db
        .update(otpVerifications)
        .set({ attempts: record.attempts + 1 })
        .where(eq(otpVerifications.id, record.id));
      return res.status(400).json({ error: 'Invalid verification code.' });
    }

    const verificationToken = generateSessionToken();
    await db
      .update(otpVerifications)
      .set({
        verifiedAt: new Date(),
        verificationTokenHash: hashToken(verificationToken),
      })
      .where(eq(otpVerifications.id, record.id));

    return res.json({
      verified: true,
      verificationToken,
    });
  } catch (error) {
    console.error('Verify OTP error:', error);
    return res.status(500).json({ error: 'Unable to verify code right now.' });
  }
});

authRouter.post('/register', authLimiter, async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data.' });
  }

  const data = parsed.data;
  if (data.method !== 'email') {
    return res.status(403).json({
      error: 'Phone registration has been disabled. Please register with a @gmail.com address.',
    });
  }
  if (data.password !== data.confirmPassword) {
    return res.status(400).json({ error: 'Passwords do not match.' });
  }
  if (!/[A-Za-z]/.test(data.password) || !/[0-9]/.test(data.password)) {
    return res.status(400).json({ error: 'Password must include both letters and numbers.' });
  }
  // All countries and all IPs are permitted to register

  const normalizedEmail = data.email?.toLowerCase().trim();
  const normalizedCountryCode = data.countryCode.trim().startsWith('+')
    ? data.countryCode.trim()
    : `+${data.countryCode.trim()}`;
  const e164Phone: string | undefined = undefined;
  const normalizedPhoneDigits: string | undefined = undefined;

  const normalizedUsername = data.username?.trim() || undefined;

  if (!normalizedEmail || !isGmailAddress(normalizedEmail)) {
    return res.status(400).json({ error: 'Registration requires a valid @gmail.com email address.' });
  }
  if (normalizedUsername && normalizedUsername.toLowerCase() === 'afa') {
    return res.status(403).json({ error: 'This username is reserved.' });
  }

  try {
    // Prevent duplicate accounts
    const dupConditions = [];
    if (normalizedEmail) dupConditions.push(eq(users.email, normalizedEmail));
    if (e164Phone) dupConditions.push(eq(users.phone, e164Phone));
    if (normalizedUsername) {
      dupConditions.push(sql`LOWER(${users.username}) = LOWER(${normalizedUsername})`);
    }

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(dupConditions.length > 1 ? or(...dupConditions) : dupConditions[0])
      .limit(1);

    if (existing.length > 0) {
      return res.status(409).json({ error: 'An account with this phone number, email, or username already exists.' });
    }

    // Validate optional referral or Master 1 (direct or combined) invite code
    const rawInviteCode = data.inviteCode?.trim();
    const resolvedInvite = await resolveInvitationCode(rawInviteCode);
    if (!resolvedInvite.valid) {
      return res.status(400).json({ error: resolvedInvite.reason || 'Invalid or inactive invitation code.' });
    }
    const referredById: number | null = resolvedInvite.referredById;
    const attributedMaster = resolvedInvite.attributedMaster ?? null;

    const fullPhone = null;
    const providers = await getVerificationProviderStatus();
    const providerConfigured = providers.emailConfigured;
    const policy = await getRegistrationPolicy();
    const otpChannel = 'email';
    const otpDestination = normalizedEmail;

    if (!providerConfigured) {
      return res.status(503).json({
        error: 'Gmail verification service is currently unavailable. Please try again later.',
      });
    }
    if (!data.verificationToken) {
      return res.status(400).json({
        error: 'Please verify the 6-digit code sent to your Gmail before registering.',
      });
    }

    const [otpRecord] = await db
      .select({ id: otpVerifications.id })
      .from(otpVerifications)
      .where(
        and(
          eq(otpVerifications.channel, otpChannel),
          eq(otpVerifications.destination, otpDestination),
          eq(otpVerifications.purpose, 'register'),
          eq(otpVerifications.verificationTokenHash, hashToken(data.verificationToken)),
          isNotNull(otpVerifications.verifiedAt),
          isNull(otpVerifications.usedAt),
          gt(otpVerifications.expiresAt, new Date())
        )
      )
      .orderBy(desc(otpVerifications.createdAt))
      .limit(1);

    if (!otpRecord) {
      return res.status(400).json({
        error: 'Verification session expired or invalid. Please request and verify a new 6-digit code.',
      });
    }
    const verifiedOtpId = otpRecord.id;

    const otpVerified = verifiedOtpId !== null;
    const eligible = Boolean(data.ageConfirmed === true && data.acceptedTerms === true);
    const requiresManualApproval = policy.mode === 'manual_admin_approval';
    const nextStatus = requiresManualApproval
      ? 'pending_approval'
      : otpVerified && eligible
      ? 'active'
      : 'pending_verification';

    const displayName =
      data.displayName ||
      normalizedUsername ||
      normalizedEmail.split('@')[0];

    const created = await db.transaction(async (tx) => {
      const isMaster1Attribution = Boolean(attributedMaster && isMaster1InviteCode(attributedMaster.inviteCode));
      const assignedInviteCode = isMaster1Attribution
        ? await allocateMaster1CustomerCodeTx(tx)
        : generateInviteCode();

      const [newUser] = await tx
        .insert(users)
        .values({
          uid: `local_${crypto.randomUUID()}`,
          username: normalizedUsername ?? null,
          countryCode: normalizedCountryCode,
          phone: fullPhone,
          email: normalizedEmail ?? null,
          displayName,
          passwordHash: hashPassword(data.password),
          role: 'player',
          status: nextStatus,
          isVerified: otpVerified,
          verificationCode: null,
          verificationChannel: otpVerified ? otpChannel : null,
          verifiedAt: otpVerified ? new Date() : null,
          ageConfirmed: true,
          jurisdictionCode: data.jurisdictionCode.toUpperCase(),
          inviteCode: assignedInviteCode,
          referredById,
        })
        .returning();

      if (verifiedOtpId !== null) {
        await tx
          .update(otpVerifications)
          .set({ usedAt: new Date() })
          .where(eq(otpVerifications.id, verifiedOtpId));
      }

      await tx
        .insert(wallets)
        .values({
          userId: newUser.id,
          currency: process.env.WINGO_CURRENCY || 'USD',
          availableBalance: '0.00',
          reservedBalance: '0.00',
        })
        .onConflictDoNothing();

      if (attributedMaster) {
        const combinedCode = isMaster1InviteCode(attributedMaster.inviteCode)
          ? `${attributedMaster.inviteCode}-${newUser.inviteCode}`
          : newUser.inviteCode;

        await tx.insert(masterCustomers).values({
          masterId: attributedMaster.id,
          playerId: newUser.id,
          inviteCodeUsed: resolvedInvite.inviteCodeUsed || attributedMaster.inviteCode,
          originalMasterCode: attributedMaster.inviteCode,
          immediateInviterId: referredById,
          immediateInviterCode: resolvedInvite.immediateInviterCode || attributedMaster.inviteCode,
          customerReferralCode: newUser.inviteCode,
          combinedInviteCode: combinedCode,
          referralLevel: resolvedInvite.referralLevel || 1,
          referralSource: resolvedInvite.referralSource || 'master1_direct',
          attributionStatus: 'active',
        });

        await tx.insert(masterAuditLogs).values({
          masterId: attributedMaster.id,
          action: 'customer.attributed',
          detailsJson: {
            playerId: newUser.id,
            playerUsername: newUser.username || newUser.email || `player_${newUser.id}`,
            inviteCodeUsed: resolvedInvite.inviteCodeUsed || attributedMaster.inviteCode,
            originalMasterCode: attributedMaster.inviteCode,
            immediateInviterId: referredById,
            immediateInviterCode: resolvedInvite.immediateInviterCode || attributedMaster.inviteCode,
            customerReferralCode: newUser.inviteCode,
            combinedInviteCode: combinedCode,
            referralLevel: resolvedInvite.referralLevel || 1,
            registrationMethod: data.method,
          },
          ipAddress: req.ip ?? null,
        });
      }

      return newUser;
    });

    await ensureWallet(created.id);

    await recordAuditLog({
      actorUserId: created.id,
      actorEmail: created.email || created.phone || created.username,
      action: 'player.register',
      entityType: 'user',
      entityId: String(created.id),
      details: {
        method: data.method,
        referredById,
        attributedMasterId: attributedMaster?.id ?? null,
        jurisdiction: created.jurisdictionCode,
        otpVerified,
        approvalMode: policy.mode,
      },
      ipAddress: req.ip,
    });

    if (created.status === 'active') {
      const wallet = await ensureWallet(created.id);
      return res.status(201).json({
        message: 'Registration Successful! Your account is ready. You can now log in.',
        requiresVerification: false,
        requiresApproval: false,
        accountActive: true,
        approvalMode: policy.mode,
        verificationProviderConfigured: providerConfigured,
        identifier: normalizedEmail,
        user: sanitizeUserProfile(created),
        wallet,
      });
    }

    return res.status(201).json({
      message: 'Registration Successful! Your account is waiting for administrator approval.',
      requiresVerification: false,
      requiresApproval: true,
      approvalMode: policy.mode,
      verificationProviderConfigured: providerConfigured,
      identifier: normalizedEmail || fullPhone,
      user: sanitizeUserProfile(created),
    });
  } catch (error) {
    console.error('Registration error:', error);
    return res.status(500).json({ error: 'Unable to complete registration right now.' });
  }
});

authRouter.post('/verify', authLimiter, async (req, res) => {
  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Valid identifier and 6-digit verification code are required.' });
  }

  const { identifier, code } = parsed.data;
  const cleanId = identifier.trim();

  try {
    const [user] = await db
      .select()
      .from(users)
      .where(or(eq(users.email, cleanId.toLowerCase()), eq(users.phone, cleanId)))
      .limit(1);

    if (!user) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    if (user.isVerified) {
      return res.status(400).json({ error: 'Account is already verified. Please sign in.' });
    }
    if (!user.verificationCode || user.verificationCode !== hashToken(code)) {
      return res.status(400).json({ error: 'Invalid verification code.' });
    }

    const [updated] = await db
      .update(users)
      .set({
        isVerified: true,
        status: 'active',
        verificationCode: null,
        lastLoginAt: new Date(),
      })
      .where(eq(users.id, user.id))
      .returning();

    const wallet = await ensureWallet(updated.id);
    const session = await createSessionForUser(updated.id, req, false);

    await recordAuditLog({
      actorUserId: updated.id,
      actorEmail: updated.email || updated.phone,
      action: 'player.verify',
      entityType: 'user',
      entityId: String(updated.id),
      ipAddress: req.ip,
    });

    return res.json({
      message: 'Account verified successfully.',
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeUserProfile(updated),
      wallet,
    });
  } catch (error) {
    console.error('Verify error:', error);
    return res.status(500).json({ error: 'Verification failed.' });
  }
});

authRouter.post('/login', authLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please provide valid login credentials.' });
  }

  const data = parsed.data;
  const legacyPhoneLookup =
    data.method === 'phone'
      ? `${data.countryCode}${(data.phone || '').replace(/[^\d]/g, '')}`
      : undefined;
  let e164Lookup: string | undefined;
  if (data.method === 'phone' && data.phone) {
    const countryHint =
      data.phoneCountry && /^[A-Za-z]{2}$/.test(data.phoneCountry)
        ? (data.phoneCountry.toUpperCase() as CountryCode)
        : undefined;
    const parsedPhone = data.phone.trim().startsWith('+')
      ? parsePhoneNumberFromString(data.phone.trim())
      : countryHint
      ? parsePhoneNumberFromString(data.phone.trim(), countryHint)
      : parsePhoneNumberFromString(`${data.countryCode}${(data.phone || '').replace(/[^\d]/g, '')}`);
    if (parsedPhone?.isValid()) {
      e164Lookup = parsedPhone.format('E.164');
    }
  }

  const lookup =
    data.method === 'email'
      ? data.email?.toLowerCase().trim()
      : e164Lookup || legacyPhoneLookup;

  if (!lookup) {
    return res.status(400).json({ error: 'Phone number or email is required.' });
  }

  try {
    const [user] = await db
      .select()
      .from(users)
      .where(
        data.method === 'email'
          ? eq(users.email, lookup)
          : e164Lookup && legacyPhoneLookup && e164Lookup !== legacyPhoneLookup
          ? or(eq(users.phone, e164Lookup), eq(users.phone, legacyPhoneLookup))
          : eq(users.phone, lookup)
      )
      .limit(1);

    if (!user || !verifyPassword(data.password, user.passwordHash)) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    if (user.status === 'suspended') {
      return res.status(403).json({ error: 'Your account has been suspended. Please contact WinGo Customer Service.' });
    }
    if (user.status === 'rejected') {
      return res.status(403).json({ error: 'Your registration was not approved. Please contact WinGo Customer Service.' });
    }
    if (user.status === 'pending_approval') {
      return res.status(403).json({
        error: 'Waiting for Administrator Approval',
        requiresApproval: true,
        requiresVerification: false,
        status: user.status,
        identifier: lookup,
      });
    }
    if (user.status !== 'active' && !user.isVerified) {
      const providers = await getVerificationProviderStatus();
      const providerConfigured = data.method === 'email' ? providers.emailConfigured : providers.smsConfigured;
      const policy = await getRegistrationPolicy();
      if (policy.mode === 'manual_admin_approval' || !providerConfigured) {
        return res.status(403).json({
          error: 'Waiting for Administrator Approval',
          requiresApproval: true,
          requiresVerification: false,
          status: user.status,
          identifier: lookup,
        });
      }
      return res.status(403).json({
        error: 'Account verification required before signing in.',
        requiresVerification: true,
        requiresApproval: false,
        verificationProviderConfigured: true,
        identifier: lookup,
      });
    }

    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    const wallet = await ensureWallet(user.id);
    const session = await createSessionForUser(user.id, req, data.rememberMe);

    await recordAuditLog({
      actorUserId: user.id,
      actorEmail: user.email || user.phone || user.username,
      action: 'player.login',
      entityType: 'user',
      entityId: String(user.id),
      details: { method: data.method },
      ipAddress: req.ip,
    });

    return res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeUserProfile(user),
      wallet,
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

// Dedicated Owner-Only Big Admin Panel Login ("Afa" + Password)
authRouter.post('/admin-login', authLimiter, async (req, res) => {
  const parsed = adminLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Username and password are required.' });
  }

  const identifier = parsed.data.identifier.trim();
  const attemptKey = getAdminAttemptKey(req, identifier);
  const existingLock = adminFailedAttempts.get(attemptKey);
  if (existingLock && existingLock.lockedUntil > Date.now()) {
    const retrySec = Math.ceil((existingLock.lockedUntil - Date.now()) / 1000);
    return res.status(429).json({
      error: `Too many failed administrator login attempts. Try again in ${Math.ceil(retrySec / 60)} minute(s).`,
    });
  }

  try {
    // Strictly reject any username other than owner "Afa"
    if (identifier.toLowerCase() !== OWNER_ADMIN_USERNAME.toLowerCase()) {
      recordAdminFailure(attemptKey);
      await recordAuditLog({
        actorEmail: identifier,
        action: 'admin.login_blocked_unauthorized',
        entityType: 'user',
        entityId: identifier,
        details: { reason: 'Non-owner administrator login attempt blocked' },
        ipAddress: req.ip,
      });
      return res.status(403).json({
        error: 'Access denied. Only the authorized platform owner "Afa" may sign in to the Big Admin Panel.',
      });
    }

    const [adminUser] = await db
      .select()
      .from(users)
      .where(eq(users.username, OWNER_ADMIN_USERNAME))
      .limit(1);

    if (!adminUser || !isAuthorizedOwnerAdmin(adminUser)) {
      return res.status(403).json({ error: 'Authorized owner account is not active.' });
    }

    if (!verifyPassword(parsed.data.password, adminUser.passwordHash)) {
      const failState = recordAdminFailure(attemptKey);
      await recordAuditLog({
        actorUserId: adminUser.id,
        actorEmail: adminUser.username,
        action: failState.locked ? 'admin.login_locked_out' : 'admin.login_failed',
        entityType: 'user',
        entityId: String(adminUser.id),
        details: { locked: failState.locked },
        ipAddress: req.ip,
      });
      if (failState.locked) {
        return res.status(429).json({
          error: 'Too many failed administrator login attempts. Account login temporarily locked for 15 minutes.',
        });
      }
      return res.status(401).json({ error: 'Invalid administrator credentials.' });
    }

    adminFailedAttempts.delete(attemptKey);

    // Session fixation protection: revoke any prior cookie token presented in this request
    const oldCookieToken = extractCookieToken(req.headers.cookie, ADMIN_SESSION_COOKIE);
    if (oldCookieToken && /^[0-9a-f]{64}$/i.test(oldCookieToken)) {
      await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(oldCookieToken)));
    }

    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, adminUser.id));
    const wallet = await ensureWallet(adminUser.id);
    const session = await createSessionForUser(adminUser.id, req, parsed.data.rememberMe);
    setAdminSessionCookie(res, session.token, session.expiresAt, req);

    await recordAuditLog({
      actorUserId: adminUser.id,
      actorEmail: adminUser.username || adminUser.email,
      action: 'admin.login',
      entityType: 'user',
      entityId: String(adminUser.id),
      details: { role: adminUser.role },
      ipAddress: req.ip,
    });

    return res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeUserProfile(adminUser),
      wallet,
    });
  } catch (error) {
    console.error('Admin login error:', error);
    return res.status(500).json({ error: 'Administrator sign-in failed.' });
  }
});

authRouter.post('/forgot-password', recoveryLimiter, async (req, res) => {
  const parsed = forgotSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Provide your registered phone number or email.' });
  }

  const providers = await getVerificationProviderStatus();
  const cleanId = parsed.data.identifier.trim();
  const isEmail = cleanId.includes('@');
  const providerAvailable = isEmail ? providers.emailConfigured : providers.smsConfigured;

  if (!providerAvailable) {
    return res.status(503).json({
      error: isEmail
        ? 'Email recovery provider (SMTP) is not configured. Please contact WinGo Customer Service or an administrator.'
        : 'SMS recovery provider is not configured. Please contact WinGo Customer Service or an administrator.',
      recoveryProviderConfigured: false,
    });
  }

  try {
    const [user] = await db
      .select()
      .from(users)
      .where(or(eq(users.email, cleanId.toLowerCase()), eq(users.phone, cleanId)))
      .limit(1);

    if (user) {
      const code = generateVerificationCode();
      await db
        .update(users)
        .set({ verificationCode: hashToken(code) })
        .where(eq(users.id, user.id));
      if (isEmail && user.email) {
        await sendEmailOtp(user.email, code);
      }
    }

    return res.json({
      message: 'If an account matches this identifier, a 6-digit recovery code has been dispatched.',
      recoveryProviderConfigured: true,
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    return res.status(500).json({ error: 'Password recovery request failed.' });
  }
});

authRouter.post('/reset-password', recoveryLimiter, async (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Valid identifier, 6-digit code, and new password (min 8 chars) are required.' });
  }

  const { identifier, code, newPassword } = parsed.data;
  if (!/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
    return res.status(400).json({ error: 'New password must include both letters and numbers.' });
  }

  try {
    const cleanId = identifier.trim();
    const [user] = await db
      .select()
      .from(users)
      .where(or(eq(users.email, cleanId.toLowerCase()), eq(users.phone, cleanId)))
      .limit(1);

    if (!user || !user.verificationCode || user.verificationCode !== hashToken(code)) {
      return res.status(400).json({ error: 'Invalid or expired recovery code.' });
    }

    await db
      .update(users)
      .set({ passwordHash: hashPassword(newPassword), verificationCode: null })
      .where(eq(users.id, user.id));

    await db.delete(sessions).where(eq(sessions.userId, user.id));

    await recordAuditLog({
      actorUserId: user.id,
      actorEmail: user.email || user.phone || user.username,
      action: 'player.password_reset',
      entityType: 'user',
      entityId: String(user.id),
      ipAddress: req.ip,
    });

    return res.json({ message: 'Password updated successfully. Please sign in with your new password.' });
  } catch (error) {
    console.error('Reset password error:', error);
    return res.status(500).json({ error: 'Unable to reset password.' });
  }
});

// Secure password change for both players and administrators
authRouter.post('/change-password', requireAuth, authLimiter, async (req: AuthenticatedRequest, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password change request.' });
  }

  const { currentPassword, newPassword, confirmPassword } = parsed.data;
  if (confirmPassword !== undefined && newPassword !== confirmPassword) {
    return res.status(400).json({ error: 'New password and confirmation do not match.' });
  }

  const isAdmin = ADMIN_ROLES.has(req.authUser!.role);
  if (isAdmin && newPassword.length < 10) {
    return res.status(400).json({ error: 'Administrator password must be at least 10 characters long.' });
  }
  if (!/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
    return res.status(400).json({ error: 'New password must include both letters and numbers.' });
  }

  try {
    const [freshUser] = await db
      .select()
      .from(users)
      .where(eq(users.id, req.authUser!.id))
      .limit(1);

    if (!freshUser || !verifyPassword(currentPassword, freshUser.passwordHash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    await db
      .update(users)
      .set({ passwordHash: hashPassword(newPassword) })
      .where(eq(users.id, freshUser.id));

    // Revoke other sessions while preserving the current active session if bearer session token is used
    const authHeader = req.headers.authorization;
    let currentTokenHash: string | null = null;
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (/^[0-9a-f]{64}$/i.test(token)) {
        currentTokenHash = hashToken(token);
      }
    }

    if (currentTokenHash) {
      await db
        .delete(sessions)
        .where(and(eq(sessions.userId, freshUser.id), ne(sessions.tokenHash, currentTokenHash)));
    } else {
      await db.delete(sessions).where(eq(sessions.userId, freshUser.id));
    }

    await recordAuditLog({
      actorUserId: freshUser.id,
      actorEmail: freshUser.username || freshUser.email || freshUser.phone,
      action: isAdmin ? 'admin.password_changed' : 'player.password_changed',
      entityType: 'user',
      entityId: String(freshUser.id),
      ipAddress: req.ip,
    });

    return res.json({ message: 'Password changed successfully. All other sessions have been signed out.' });
  } catch (error) {
    console.error('Change password error:', error);
    return res.status(500).json({ error: 'Unable to update password.' });
  }
});

authRouter.post('/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : null;
    const cookieToken = extractCookieToken(req.headers.cookie, ADMIN_SESSION_COOKIE);
    for (const tok of [bearerToken, cookieToken]) {
      if (tok && /^[0-9a-f]{64}$/i.test(tok)) {
        await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(tok)));
      }
    }
    clearAdminSessionCookie(res, req);
    return res.json({ message: 'Signed out successfully.' });
  } catch (error) {
    console.error('Logout error:', error);
    return res.status(500).json({ error: 'Failed to sign out.' });
  }
});

authRouter.get('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const wallet = await ensureWallet(req.authUser!.id);
    return res.json({
      user: sanitizeUserProfile(req.authUser!),
      wallet,
    });
  } catch (error) {
    console.error('Fetch me error:', error);
    return res.status(500).json({ error: 'Unable to load account profile.' });
  }
});

authRouter.get('/sessions', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const items = await db
      .select({
        id: sessions.id,
        ipAddress: sessions.ipAddress,
        userAgent: sessions.userAgent,
        expiresAt: sessions.expiresAt,
        createdAt: sessions.createdAt,
      })
      .from(sessions)
      .where(eq(sessions.userId, req.authUser!.id))
      .orderBy(desc(sessions.createdAt))
      .limit(20);
    return res.json({ items });
  } catch (error) {
    console.error('Fetch sessions error:', error);
    return res.status(500).json({ error: 'Unable to load active sessions.' });
  }
});

authRouter.delete('/sessions/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: 'Invalid session ID.' });
  }
  try {
    await db
      .delete(sessions)
      .where(and(eq(sessions.id, id), eq(sessions.userId, req.authUser!.id)));
    return res.json({ message: 'Session revoked.' });
  } catch (error) {
    console.error('Revoke session error:', error);
    return res.status(500).json({ error: 'Unable to revoke session.' });
  }
});

const ALLOWED_PREF_LANGUAGES = [
  'en', 'zh-CN', 'km', 'zh-TW', 'th', 'vi', 'lo', 'id', 'ms', 'hi', 'bn', 'my',
  'ja', 'ko', 'fr', 'es', 'pt', 'de', 'it', 'ru', 'ar', 'tr', 'fil', 'ur', 'ne',
] as const;

const updateProfileHandler = async (req: AuthenticatedRequest, res: any) => {
  const schema = z.object({
    language: z.enum(ALLOWED_PREF_LANGUAGES).optional(),
    displayName: z.string().trim().min(2).max(50).optional(),
    countryCode: z.string().trim().min(1).max(6).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid profile payload.' });
  }

  try {
    const updates: Partial<typeof users.$inferInsert> = {};
    if (parsed.data.language) updates.language = parsed.data.language;
    if (parsed.data.displayName) updates.displayName = parsed.data.displayName;
    if (parsed.data.countryCode) updates.countryCode = parsed.data.countryCode;

    if (Object.keys(updates).length === 0) {
      return res.json({ user: sanitizeUserProfile(req.authUser!) });
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, req.authUser!.id))
      .returning();

    return res.json({ user: sanitizeUserProfile(updated) });
  } catch (error) {
    console.error('Preferences update error:', error);
    return res.status(500).json({ error: 'Failed to update profile.' });
  }
};

authRouter.patch('/preferences', requireAuth, updateProfileHandler);
authRouter.patch('/profile', requireAuth, updateProfileHandler);

// One-time secure first-run Super Administrator ("Afa") initialization status & claim
// Strictly locked once Super Admin Afa has been configured via CLI (`npm run setup:admin`) or one-time claim.
authRouter.get('/admin-bootstrap-status', async (_req, res) => {
  try {
    const existingSuperAdmins = await db
      .select({ id: users.id, username: users.username, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.role, 'super_admin'));

    const configured = existingSuperAdmins.some((a) => Boolean(a.passwordHash));
    return res.json({
      requiresClaim: !configured,
      superAdminUsername: 'Afa',
      hasEnvPasscode: Boolean(process.env.WINGO_ADMIN_BOOTSTRAP_PASSCODE?.trim()),
    });
  } catch (error) {
    console.error('Admin bootstrap status error:', error);
    return res.status(500).json({ error: 'Failed to check admin setup status.' });
  }
});

authRouter.post('/admin-bootstrap', authLimiter, async (req, res) => {
  const schema = z.object({
    username: z.literal('Afa', { message: 'Initial Super Administrator username must be "Afa".' }),
    email: z.string().trim().email().optional().or(z.literal('')),
    password: z.string().min(10, 'Admin password must be at least 10 characters').max(128),
    confirmPassword: z.string().min(10).max(128).optional(),
    passcode: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Super Admin setup request.' });
  }

  if (parsed.data.confirmPassword !== undefined && parsed.data.password !== parsed.data.confirmPassword) {
    return res.status(400).json({ error: 'Passwords do not match.' });
  }
  if (!/[A-Za-z]/.test(parsed.data.password) || !/[0-9]/.test(parsed.data.password)) {
    return res.status(400).json({ error: 'Administrator password must include both letters and numbers.' });
  }

  try {
    const existingSuperAdmins = await db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(or(eq(users.role, 'super_admin'), eq(users.username, OWNER_ADMIN_USERNAME)));

    if (existingSuperAdmins.length > 0) {
      return res.status(403).json({
        error: 'Super Administrator "Afa" is already configured. Public administrator registration is disabled.',
      });
    }

    const envPasscode = process.env.WINGO_ADMIN_BOOTSTRAP_PASSCODE?.trim();
    if (envPasscode && parsed.data.passcode !== envPasscode) {
      return res.status(403).json({ error: 'Invalid administrator setup passcode.' });
    }

    const normalizedEmail = parsed.data.email?.trim() ? parsed.data.email.trim().toLowerCase() : null;

    const [created] = await db
      .insert(users)
      .values({
        uid: `admin_${crypto.randomUUID()}`,
        username: 'Afa',
        email: normalizedEmail,
        displayName: 'Afa (Super Admin)',
        passwordHash: hashPassword(parsed.data.password),
        role: 'super_admin',
        status: 'active',
        isVerified: true,
        ageConfirmed: true,
        jurisdictionCode: 'GLOBAL',
        inviteCode: generateInviteCode(),
      })
      .returning();

    const wallet = await ensureWallet(created.id);
    const session = await createSessionForUser(created.id, req, false);

    await recordAuditLog({
      actorUserId: created.id,
      actorEmail: created.username || created.email,
      action: 'admin.initial_setup',
      entityType: 'user',
      entityId: String(created.id),
      details: { username: 'Afa' },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeUserProfile(created),
      wallet,
    });
  } catch (error) {
    console.error('Admin bootstrap error:', error);
    return res.status(500).json({ error: 'Failed to initialize Super Administrator account.' });
  }
});
