import test from 'node:test';
import assert from 'node:assert/strict';
import { getEffectiveEmailConfig } from '../src/server/verificationProviders.ts';
import { pool } from '../src/db/index.ts';

test.after(async () => {
  await pool.end().catch(() => {});
});

test('getEffectiveEmailConfig preserves SMTP fallback host, username, and password when BREVO_API_KEY is set', async () => {
  const prev = {
    BREVO_API_KEY: process.env.BREVO_API_KEY,
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    SMTP_FROM: process.env.SMTP_FROM,
  };

  try {
    process.env.BREVO_API_KEY = 'xkeysib-test-key';
    process.env.SMTP_HOST = 'smtp-relay.brevo.com';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_USER = 'smtp-user@smtp-brevo.com';
    process.env.SMTP_PASS = 'smtp-secret-pass';
    process.env.SMTP_FROM = 'sender@gmail.com';

    const eff = await getEffectiveEmailConfig();
    assert.equal(eff.config.provider, 'brevo_https_api');
    assert.equal(eff.config.host, 'smtp-relay.brevo.com');
    assert.equal(eff.config.port, 587);
    assert.equal(eff.config.username, 'smtp-user@smtp-brevo.com');
    assert.equal(eff.config.fromEmail, 'sender@gmail.com');
    assert.equal(eff.password, 'smtp-secret-pass');
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
