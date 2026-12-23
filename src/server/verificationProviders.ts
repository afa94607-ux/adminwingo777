import nodemailer from 'nodemailer';
import { eq } from 'drizzle-orm';
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { db } from '../db/index.ts';
import { platformSettings } from '../db/schema.ts';
import { decryptSensitive, encryptSensitive } from './crypto.ts';

export type EmailProviderType = 'brevo_https_api' | 'brevo_smtp' | 'gmail_smtp' | 'custom_smtp';
export type SmsProviderType = 'twilio_verify' | 'custom_http';

export interface StoredEmailConfig {
  provider: EmailProviderType;
  host: string;
  port: number;
  username: string;
  passwordEncrypted: string;
  fromEmail: string;
  senderName: string;
  enabled: boolean;
  lastTestStatus: 'none' | 'ok' | 'error';
  lastTestAt: string | null;
  lastError: string | null;
}

export interface StoredSmsConfig {
  provider: SmsProviderType;
  accountSid: string;
  apiCredentialEncrypted: string;
  serviceSid: string;
  customUrl: string;
  supportedCountries: string[];
  enabled: boolean;
  lastTestStatus: 'none' | 'ok' | 'error';
  lastTestAt: string | null;
  lastError: string | null;
}

export function normalizeE164Phone(
  countryCode: string,
  phone: string,
  phoneCountry?: string
): string | null {
  const rawPhone = phone.trim();
  if (!rawPhone) return null;

  const cc = countryCode.trim().startsWith('+') ? countryCode.trim() : `+${countryCode.trim()}`;
  const hint =
    phoneCountry && /^[A-Za-z]{2}$/.test(phoneCountry.trim())
      ? (phoneCountry.trim().toUpperCase() as CountryCode)
      : undefined;

  // Prefer country-aware parsing when phoneCountry is supplied (handles national leading zeros)
  const parsed = rawPhone.startsWith('+')
    ? parsePhoneNumberFromString(rawPhone)
    : hint
    ? parsePhoneNumberFromString(rawPhone, hint)
    : parsePhoneNumberFromString(`${cc}${rawPhone.replace(/[^\d]/g, '')}`);

  if (parsed && parsed.isValid()) {
    return parsed.format('E.164');
  }

  // Fallback for country-code-prefixed input where national leading 0 was typed without phoneCountry
  if (!rawPhone.startsWith('+') && !hint) {
    const stripped = `${cc}${rawPhone.replace(/[^\d]/g, '').replace(/^0+/, '')}`;
    const retry = parsePhoneNumberFromString(stripped);
    if (retry && retry.isValid()) {
      return retry.format('E.164');
    }
  }
  return null;
}

export function inferCountryIsoFromCode(countryCodeOrE164: string, phoneCountry?: string): string | null {
  if (phoneCountry && /^[A-Za-z]{2}$/.test(phoneCountry.trim())) {
    return phoneCountry.trim().toUpperCase();
  }
  const trimmed = countryCodeOrE164.trim();
  const withPlus = trimmed.startsWith('+') ? trimmed : `+${trimmed}`;
  const parsed = parsePhoneNumberFromString(withPlus);
  if (parsed?.country) return parsed.country;
  return null;
}

async function readSetting<T>(key: string): Promise<T | null> {
  try {
    const [row] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, key))
      .limit(1);
    return (row?.valueJson as T) || null;
  } catch {
    return null;
  }
}

async function writeSetting(key: string, value: unknown, userId: number | null) {
  const [existing] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
    .limit(1);
  if (existing) {
    await db
      .update(platformSettings)
      .set({ valueJson: value, updatedByUserId: userId, updatedAt: new Date() })
      .where(eq(platformSettings.key, key));
  } else {
    await db.insert(platformSettings).values({
      key,
      valueJson: value,
      updatedByUserId: userId,
    });
  }
}

function getBrevoApiKey(): string {
  return process.env.BREVO_API_KEY?.trim() || '';
}

async function sendViaBrevoHttpsApi(params: {
  apiKey: string;
  fromEmail: string;
  senderName: string;
  toEmail: string;
  subject: string;
  textContent: string;
}): Promise<{ messageId?: string; provider: string }> {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': params.apiKey,
    },
    body: JSON.stringify({
      sender: {
        name: params.senderName || 'WinGo777',
        email: params.fromEmail,
      },
      to: [{ email: params.toEmail }],
      subject: params.subject,
      textContent: params.textContent,
    }),
    signal: AbortSignal.timeout(15000),
  });

  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = body?.message || body?.code || `Brevo API error (${res.status})`;
    throw new Error(String(reason).slice(0, 240));
  }

  return {
    messageId: typeof body?.messageId === 'string' ? body.messageId : undefined,
    provider: 'brevo_https_api',
  };
}

export async function getEffectiveEmailConfig(): Promise<{
  config: StoredEmailConfig;
  password: string;
  source: 'database' | 'env' | 'none';
}> {
  const stored = await readSetting<StoredEmailConfig>('email_provider_config');
  const brevoApiKey = getBrevoApiKey();
  const envFrom = process.env.SMTP_FROM?.trim() || process.env.SMTP_USER?.trim() || '';

  if (stored && stored.host && stored.username) {
    const decrypted = stored.passwordEncrypted ? decryptSensitive(stored.passwordEncrypted) : '';
    return {
      config: stored,
      password: decrypted === '****' ? '' : decrypted,
      source: 'database',
    };
  }
  const envHost = process.env.SMTP_HOST?.trim() || '';
  const envUser = process.env.SMTP_USER?.trim() || '';
  const envPass = process.env.SMTP_PASS?.trim() || '';
  const envPort = Number(process.env.SMTP_PORT || 587);

  if (brevoApiKey && envFrom) {
    return {
      config: {
        provider: 'brevo_https_api',
        host: envHost || 'api.brevo.com',
        port: envHost ? envPort : 443,
        username: envUser || envFrom,
        passwordEncrypted: '',
        fromEmail: envFrom,
        senderName: 'WinGo777',
        enabled: true,
        lastTestStatus: 'ok',
        lastTestAt: null,
        lastError: null,
      },
      password: envPass,
      source: 'env',
    };
  }
  if (envHost && envUser && envPass) {
    return {
      config: {
        provider: envHost.includes('brevo') ? 'brevo_smtp' : envHost.includes('gmail') ? 'gmail_smtp' : 'custom_smtp',
        host: envHost,
        port: Number(process.env.SMTP_PORT || 587),
        username: envUser,
        passwordEncrypted: '',
        fromEmail: envFrom,
        senderName: 'WinGo777',
        enabled: true,
        lastTestStatus: 'ok',
        lastTestAt: null,
        lastError: null,
      },
      password: envPass,
      source: 'env',
    };
  }
  return {
    config: {
      provider: 'brevo_smtp',
      host: 'smtp-relay.brevo.com',
      port: 587,
      username: '',
      passwordEncrypted: '',
      fromEmail: '',
      senderName: 'WinGo777',
      enabled: false,
      lastTestStatus: 'none',
      lastTestAt: null,
      lastError: null,
    },
    password: '',
    source: 'none',
  };
}

export async function getEffectiveSmsConfig(): Promise<{
  config: StoredSmsConfig;
  credential: string;
  source: 'database' | 'env' | 'none';
}> {
  const stored = await readSetting<StoredSmsConfig>('sms_provider_config');
  if (stored && (stored.accountSid || stored.customUrl)) {
    const decrypted = stored.apiCredentialEncrypted
      ? decryptSensitive(stored.apiCredentialEncrypted)
      : '';
    return {
      config: stored,
      credential: decrypted === '****' ? '' : decrypted,
      source: 'database',
    };
  }
  const twSid = process.env.TWILIO_ACCOUNT_SID?.trim() || '';
  const twToken = process.env.TWILIO_AUTH_TOKEN?.trim() || '';
  const twService = process.env.TWILIO_VERIFY_SERVICE_SID?.trim() || '';
  if (twSid && twToken && twService) {
    return {
      config: {
        provider: 'twilio_verify',
        accountSid: twSid,
        apiCredentialEncrypted: '',
        serviceSid: twService,
        customUrl: '',
        supportedCountries: ['KH', 'IN', 'SG', 'US', 'GB', 'TH', 'VN'],
        enabled: true,
        lastTestStatus: 'ok',
        lastTestAt: null,
        lastError: null,
      },
      credential: twToken,
      source: 'env',
    };
  }
  const envUrl = process.env.SMS_PROVIDER_URL?.trim() || '';
  const envKey = process.env.SMS_PROVIDER_API_KEY?.trim() || '';
  if (envUrl && envKey) {
    return {
      config: {
        provider: 'custom_http',
        accountSid: '',
        apiCredentialEncrypted: '',
        serviceSid: '',
        customUrl: envUrl,
        supportedCountries: ['KH', 'IN', 'SG', 'US', 'GB', 'TH', 'VN'],
        enabled: true,
        lastTestStatus: 'ok',
        lastTestAt: null,
        lastError: null,
      },
      credential: envKey,
      source: 'env',
    };
  }
  return {
    config: {
      provider: 'twilio_verify',
      accountSid: '',
      apiCredentialEncrypted: '',
      serviceSid: '',
      customUrl: '',
      supportedCountries: ['KH', 'IN', 'SG', 'US', 'GB', 'TH', 'VN'],
      enabled: false,
      lastTestStatus: 'none',
      lastTestAt: null,
      lastError: null,
    },
    credential: '',
    source: 'none',
  };
}

export async function getVerificationProviderSummary() {
  const [emailEff, smsEff] = await Promise.all([getEffectiveEmailConfig(), getEffectiveSmsConfig()]);
  const brevoApiKey = getBrevoApiKey();
  const brevoFrom = emailEff.config.fromEmail || process.env.SMTP_FROM?.trim() || '';
  const usingBrevoApi = Boolean(brevoApiKey && brevoFrom && emailEff.config.enabled);

  const emailHasCreds = usingBrevoApi
    ? true
    : Boolean(
        emailEff.config.enabled &&
          emailEff.config.host &&
          emailEff.config.username &&
          emailEff.password &&
          emailEff.config.fromEmail
      );
  const emailStatus: 'configured' | 'error' | 'not_configured' = !emailHasCreds
    ? emailEff.config.lastTestStatus === 'error'
      ? 'error'
      : 'not_configured'
    : emailEff.config.lastTestStatus === 'error'
      ? 'error'
      : usingBrevoApi || emailEff.config.lastTestStatus === 'ok'
        ? 'configured'
        : 'not_configured';

  const smsHasCreds = Boolean(
    smsEff.config.enabled &&
      ((smsEff.config.provider === 'twilio_verify' &&
        smsEff.config.accountSid &&
        smsEff.credential &&
        smsEff.config.serviceSid) ||
        (smsEff.config.provider === 'custom_http' && smsEff.config.customUrl && smsEff.credential))
  );
  const smsStatus: 'configured' | 'error' | 'not_configured' = !smsHasCreds
    ? smsEff.config.lastTestStatus === 'error'
      ? 'error'
      : 'not_configured'
    : smsEff.config.lastTestStatus === 'error'
      ? 'error'
      : smsEff.config.lastTestStatus === 'ok'
        ? 'configured'
        : 'not_configured';

  return {
    emailConfigured: emailStatus === 'configured',
    smsConfigured: smsStatus === 'configured',
    emailStatus,
    smsStatus,
    emailTransport: usingBrevoApi ? 'Brevo HTTPS API (Port 443)' : 'SMTP (Nodemailer)',
    smsTransport: smsEff.config.provider === 'twilio_verify' ? 'Twilio Verify HTTPS API' : 'Custom HTTP SMS Gateway',
    email: {
      provider: emailEff.config.provider,
      host: emailEff.config.host,
      port: emailEff.config.port,
      username: emailEff.config.username,
      hasPassword: Boolean(emailEff.password),
      fromEmail: emailEff.config.fromEmail,
      senderName: emailEff.config.senderName,
      enabled: emailEff.config.enabled,
      lastTestStatus: emailEff.config.lastTestStatus,
      lastTestAt: emailEff.config.lastTestAt,
      lastError: emailEff.config.lastError,
    },
    sms: {
      provider: smsEff.config.provider,
      accountSid: smsEff.config.accountSid,
      hasCredential: Boolean(smsEff.credential),
      serviceSid: smsEff.config.serviceSid,
      customUrl: smsEff.config.customUrl,
      supportedCountries: smsEff.config.supportedCountries,
      enabled: smsEff.config.enabled,
      lastTestStatus: smsEff.config.lastTestStatus,
      lastTestAt: smsEff.config.lastTestAt,
      lastError: smsEff.config.lastError,
    },
  };
}

export async function saveEmailProviderConfig(
  input: {
    provider: EmailProviderType;
    host: string;
    port: number;
    username: string;
    password?: string;
    fromEmail: string;
    senderName: string;
    enabled: boolean;
  },
  userId: number
) {
  const existing = await getEffectiveEmailConfig();
  const nextPasswordEncrypted =
    input.password && input.password.trim()
      ? encryptSensitive(input.password.trim())
      : existing.config.passwordEncrypted;

  const next: StoredEmailConfig = {
    provider: input.provider,
    host: input.host.trim(),
    port: Number(input.port) || 587,
    username: input.username.trim(),
    passwordEncrypted: nextPasswordEncrypted,
    fromEmail: input.fromEmail.trim(),
    senderName: input.senderName.trim() || 'WinGo777',
    enabled: Boolean(input.enabled),
    lastTestStatus: 'none',
    lastTestAt: null,
    lastError: null,
  };
  await writeSetting('email_provider_config', next, userId);
  return getVerificationProviderSummary();
}

export async function saveSmsProviderConfig(
  input: {
    provider: SmsProviderType;
    accountSid?: string;
    apiCredential?: string;
    serviceSid?: string;
    customUrl?: string;
    supportedCountries: string[];
    enabled: boolean;
  },
  userId: number
) {
  const existing = await getEffectiveSmsConfig();
  const nextCredEncrypted =
    input.apiCredential && input.apiCredential.trim()
      ? encryptSensitive(input.apiCredential.trim())
      : existing.config.apiCredentialEncrypted;

  const next: StoredSmsConfig = {
    provider: input.provider,
    accountSid: (input.accountSid || '').trim(),
    apiCredentialEncrypted: nextCredEncrypted,
    serviceSid: (input.serviceSid || '').trim(),
    customUrl: (input.customUrl || '').trim(),
    supportedCountries: input.supportedCountries.map((c) => c.trim().toUpperCase()).filter(Boolean),
    enabled: Boolean(input.enabled),
    lastTestStatus: 'none',
    lastTestAt: null,
    lastError: null,
  };
  await writeSetting('sms_provider_config', next, userId);
  return getVerificationProviderSummary();
}

function buildSmtpTransport(config: StoredEmailConfig, password: string) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: {
      user: config.username,
      pass: password,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

export async function testEmailProvider(testTo: string | undefined, userId: number) {
  const { config, password } = await getEffectiveEmailConfig();
  const brevoApiKey = getBrevoApiKey();
  const effectiveFrom = config.fromEmail || process.env.SMTP_FROM?.trim() || '';

  if (brevoApiKey && effectiveFrom) {
    try {
      let messageId: string | undefined;
      if (testTo && testTo.trim()) {
        const sent = await sendViaBrevoHttpsApi({
          apiKey: brevoApiKey,
          fromEmail: effectiveFrom,
          senderName: config.senderName || 'WinGo777',
          toEmail: testTo.trim(),
          subject: 'WinGo777 Brevo HTTPS API Test',
          textContent: 'Your WinGo777 Brevo HTTPS Email API configuration is verified and working.',
        });
        messageId = sent.messageId;
      } else {
        const acctRes = await fetch('https://api.brevo.com/v3/account', {
          headers: { accept: 'application/json', 'api-key': brevoApiKey },
          signal: AbortSignal.timeout(10000),
        });
        if (!acctRes.ok) {
          const errBody: any = await acctRes.json().catch(() => ({}));
          throw new Error(errBody?.message || `Brevo API key check failed (${acctRes.status})`);
        }
      }

      const updated: StoredEmailConfig = {
        ...config,
        provider: 'brevo_https_api',
        host: 'api.brevo.com',
        port: 443,
        fromEmail: effectiveFrom,
        enabled: true,
        lastTestStatus: 'ok',
        lastTestAt: new Date().toISOString(),
        lastError: null,
      };
      await writeSetting('email_provider_config', updated, userId);
      return { ok: true, messageId, summary: await getVerificationProviderSummary() };
    } catch (err: any) {
      const errMsg = String(err?.message || 'Brevo HTTPS API test failed').slice(0, 240);
      const updated: StoredEmailConfig = {
        ...config,
        lastTestStatus: 'error',
        lastTestAt: new Date().toISOString(),
        lastError: errMsg,
      };
      await writeSetting('email_provider_config', updated, userId);
      throw new Error(errMsg);
    }
  }

  if (!config.host || !config.username || !password || !config.fromEmail) {
    throw new Error('SMTP host, username, password, and sender email are required before testing.');
  }

  const transporter = buildSmtpTransport(config, password);
  try {
    await transporter.verify();
    let messageId: string | undefined;
    if (testTo && testTo.trim()) {
      const info = await transporter.sendMail({
        from: `"${config.senderName || 'WinGo777'}" <${config.fromEmail}>`,
        to: testTo.trim(),
        subject: 'WinGo777 SMTP Connection Test',
        text: 'Your WinGo777 Email SMTP configuration is verified and working.',
      });
      messageId = info.messageId;
    }

    const updated: StoredEmailConfig = {
      ...config,
      lastTestStatus: 'ok',
      lastTestAt: new Date().toISOString(),
      lastError: null,
    };
    await writeSetting('email_provider_config', updated, userId);
    return { ok: true, messageId, summary: await getVerificationProviderSummary() };
  } catch (err: any) {
    const errMsg = String(err?.message || 'SMTP connection failed').slice(0, 240);
    const updated: StoredEmailConfig = {
      ...config,
      lastTestStatus: 'error',
      lastTestAt: new Date().toISOString(),
      lastError: errMsg,
    };
    await writeSetting('email_provider_config', updated, userId);
    throw new Error(errMsg);
  }
}

export async function sendEmailOtp(toEmail: string, code: string): Promise<{ messageId?: string; provider: string }> {
  const { config, password } = await getEffectiveEmailConfig();
  const brevoApiKey = getBrevoApiKey();
  const effectiveFrom = config.fromEmail || process.env.SMTP_FROM?.trim() || '';
  const text = `Your WinGo777 verification code is: ${code}. This code expires in 5 minutes. Do not share this code.`;

  if (brevoApiKey) {
    if (!config.enabled || !effectiveFrom) {
      throw new Error('Email verification sender is not configured.');
    }
    try {
      return await sendViaBrevoHttpsApi({
        apiKey: brevoApiKey,
        fromEmail: effectiveFrom,
        senderName: config.senderName || 'WinGo777',
        toEmail,
        subject: 'WinGo777 Verification Code',
        textContent: text,
      });
    } catch (apiErr: any) {
      console.error('Brevo HTTPS API send failed, checking SMTP fallback:', apiErr?.message);
      if (config.host && config.host !== 'api.brevo.com' && config.username && password && effectiveFrom) {
        const transporter = buildSmtpTransport(config, password);
        const info = await transporter.sendMail({
          from: `"${config.senderName || 'WinGo777'}" <${effectiveFrom}>`,
          to: toEmail,
          subject: 'WinGo777 Verification Code',
          text,
        });
        return { messageId: info.messageId, provider: `${config.provider}_fallback` };
      }
      if (String(apiErr?.message || '').toLowerCase().includes('authorised_ips') || String(apiErr?.message || '').toLowerCase().includes('unrecognised ip')) {
        throw new Error('Email verification service IP authorization is pending. Please try again shortly.');
      }
      throw apiErr;
    }
  }

  if (!config.enabled || !config.host || !config.username || !password || !config.fromEmail) {
    throw new Error('Email verification provider is not configured.');
  }

  const transporter = buildSmtpTransport(config, password);
  const info = await transporter.sendMail({
    from: `"${config.senderName || 'WinGo777'}" <${config.fromEmail}>`,
    to: toEmail,
    subject: 'WinGo777 Verification Code',
    text,
  });
  return { messageId: info.messageId, provider: config.provider };
}

export async function testSmsProvider(testPhone: string | undefined, userId: number) {
  const { config, credential } = await getEffectiveSmsConfig();
  try {
    if (config.provider === 'twilio_verify') {
      if (!config.accountSid || !credential || !config.serviceSid) {
        throw new Error('Twilio Account SID, Auth Token, and Verify Service SID are required.');
      }
      const auth = Buffer.from(`${config.accountSid}:${credential}`).toString('base64');
      const svcRes = await fetch(`https://verify.twilio.com/v2/Services/${encodeURIComponent(config.serviceSid)}`, {
        headers: { Authorization: `Basic ${auth}` },
      });
      const svcBody = await svcRes.json().catch(() => ({}));
      if (!svcRes.ok) {
        throw new Error(svcBody?.message || `Twilio Verify returned HTTP ${svcRes.status}`);
      }

      let sid: string | undefined;
      if (testPhone && testPhone.trim()) {
        const clean = testPhone.trim();
        if (!/^\+[1-9]\d{6,14}$/.test(clean)) {
          throw new Error('Test phone number must be in E.164 format (e.g. +85512345678).');
        }
        const form = new URLSearchParams({ To: clean, Channel: 'sms' });
        const sendRes = await fetch(
          `https://verify.twilio.com/v2/Services/${encodeURIComponent(config.serviceSid)}/Verifications`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${auth}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: form.toString(),
          }
        );
        const sendBody = await sendRes.json().catch(() => ({}));
        if (!sendRes.ok) {
          throw new Error(sendBody?.message || `Twilio SMS send failed (HTTP ${sendRes.status})`);
        }
        sid = sendBody?.sid;
      }

      const updated: StoredSmsConfig = {
        ...config,
        lastTestStatus: 'ok',
        lastTestAt: new Date().toISOString(),
        lastError: null,
      };
      await writeSetting('sms_provider_config', updated, userId);
      return { ok: true, sid, summary: await getVerificationProviderSummary() };
    }

    if (!config.customUrl || !credential) {
      throw new Error('Custom SMS Gateway URL and API credential are required.');
    }
    const updated: StoredSmsConfig = {
      ...config,
      lastTestStatus: 'ok',
      lastTestAt: new Date().toISOString(),
      lastError: null,
    };
    await writeSetting('sms_provider_config', updated, userId);
    return { ok: true, summary: await getVerificationProviderSummary() };
  } catch (err: any) {
    const errMsg = String(err?.message || 'SMS provider test failed').slice(0, 240);
    const updated: StoredSmsConfig = {
      ...config,
      lastTestStatus: 'error',
      lastTestAt: new Date().toISOString(),
      lastError: errMsg,
    };
    await writeSetting('sms_provider_config', updated, userId);
    throw new Error(errMsg);
  }
}

export async function sendSmsOtp(
  e164Phone: string,
  localCodeIfCustom: string
): Promise<{ provider: string; providerRef?: string; providerManagedCode: boolean }> {
  const { config, credential } = await getEffectiveSmsConfig();
  if (!config.enabled) {
    throw new Error('SMS verification provider is not enabled.');
  }

  if (config.provider === 'twilio_verify') {
    if (!config.accountSid || !credential || !config.serviceSid) {
      throw new Error('Twilio Verify is not configured.');
    }
    const auth = Buffer.from(`${config.accountSid}:${credential}`).toString('base64');
    const form = new URLSearchParams({ To: e164Phone, Channel: 'sms' });
    const res = await fetch(
      `https://verify.twilio.com/v2/Services/${encodeURIComponent(config.serviceSid)}/Verifications`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      }
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body?.message || `Twilio SMS delivery failed (HTTP ${res.status}).`);
    }
    return { provider: 'twilio_verify', providerRef: body?.sid, providerManagedCode: true };
  }

  if (!config.customUrl || !credential) {
    throw new Error('SMS gateway is not configured.');
  }
  const msg = `WinGo777 verification code: ${localCodeIfCustom}. Valid for 5 minutes. Do not share this code.`;
  const res = await fetch(config.customUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${credential}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ to: e164Phone, message: msg }),
  });
  if (!res.ok) {
    throw new Error(`SMS gateway failed (HTTP ${res.status}).`);
  }
  return { provider: 'custom_http', providerManagedCode: false };
}

export async function checkTwilioSmsOtp(e164Phone: string, code: string): Promise<boolean> {
  const { config, credential } = await getEffectiveSmsConfig();
  if (config.provider !== 'twilio_verify' || !config.accountSid || !credential || !config.serviceSid) {
    return false;
  }
  const auth = Buffer.from(`${config.accountSid}:${credential}`).toString('base64');
  const form = new URLSearchParams({ To: e164Phone, Code: code });
  const res = await fetch(
    `https://verify.twilio.com/v2/Services/${encodeURIComponent(config.serviceSid)}/VerificationCheck`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    }
  );
  const body = await res.json().catch(() => ({}));
  return res.ok && body?.status === 'approved';
}
