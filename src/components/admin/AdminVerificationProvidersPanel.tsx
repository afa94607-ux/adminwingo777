import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Mail, MessageSquare, Send, PlugZap } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { at, type AdminLang } from './adminI18n';

export function AdminVerificationProvidersPanel({
  adminLang,
  providers,
  onProvidersUpdated,
  onNotify,
}: {
  adminLang: AdminLang;
  providers: any;
  onProvidersUpdated: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [emailForm, setEmailForm] = useState({
    provider: 'brevo_smtp' as 'brevo_smtp' | 'gmail_smtp' | 'custom_smtp',
    host: 'smtp-relay.brevo.com',
    port: 587,
    username: '',
    password: '',
    fromEmail: '',
    senderName: 'WinGo777',
    enabled: false,
  });
  const [testEmailTo, setTestEmailTo] = useState('');

  const [smsForm, setSmsForm] = useState({
    provider: 'twilio_verify' as 'twilio_verify' | 'custom_http',
    accountSid: '',
    apiCredential: '',
    serviceSid: '',
    customUrl: '',
    supportedCountriesText: 'KH,IN,SG,US,GB,TH,VN',
    enabled: false,
  });
  const [testSmsPhone, setTestSmsPhone] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (providers?.email) {
      setEmailForm((prev) => ({
        ...prev,
        provider: providers.email.provider || 'brevo_smtp',
        host: providers.email.host || 'smtp-relay.brevo.com',
        port: Number(providers.email.port || 587),
        username: providers.email.username || '',
        fromEmail: providers.email.fromEmail || '',
        senderName: providers.email.senderName || 'WinGo777',
        enabled: Boolean(providers.email.enabled),
      }));
    }
    if (providers?.sms) {
      setSmsForm((prev) => ({
        ...prev,
        provider: providers.sms.provider || 'twilio_verify',
        accountSid: providers.sms.accountSid || '',
        serviceSid: providers.sms.serviceSid || '',
        customUrl: providers.sms.customUrl || '',
        supportedCountriesText: Array.isArray(providers.sms.supportedCountries)
          ? providers.sms.supportedCountries.join(',')
          : 'KH,IN,SG,US,GB,TH,VN',
        enabled: Boolean(providers.sms.enabled),
      }));
    }
  }, [providers]);

  const handleSaveEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save_email');
    try {
      await apiFetch('/api/admin/system/verification/email', {
        method: 'PUT',
        body: JSON.stringify({
          ...emailForm,
          port: Number(emailForm.port),
          password: emailForm.password || undefined,
        }),
      });
      setEmailForm((p) => ({ ...p, password: '' }));
      onNotify('Email SMTP configuration saved. Run Test Connection to verify.');
      await onProvidersUpdated();
    } catch (err: any) {
      onNotify(err?.message || 'Failed to save Email SMTP config', true);
    } finally {
      setBusy(null);
    }
  };

  const handleTestEmail = async (sendRealEmail: boolean) => {
    setBusy('test_email');
    try {
      await apiFetch('/api/admin/system/verification/email/test', {
        method: 'POST',
        body: JSON.stringify({ testTo: sendRealEmail ? testEmailTo.trim() : undefined }),
      });
      onNotify(sendRealEmail ? `Test email sent to ${testEmailTo.trim()}.` : 'SMTP connection verified.');
      await onProvidersUpdated();
    } catch (err: any) {
      onNotify(err?.message || 'Email SMTP test failed', true);
      await onProvidersUpdated();
    } finally {
      setBusy(null);
    }
  };

  const handleSaveSms = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save_sms');
    try {
      await apiFetch('/api/admin/system/verification/sms', {
        method: 'PUT',
        body: JSON.stringify({
          provider: smsForm.provider,
          accountSid: smsForm.accountSid,
          apiCredential: smsForm.apiCredential || undefined,
          serviceSid: smsForm.serviceSid,
          customUrl: smsForm.customUrl,
          supportedCountries: smsForm.supportedCountriesText
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean),
          enabled: smsForm.enabled,
        }),
      });
      setSmsForm((p) => ({ ...p, apiCredential: '' }));
      onNotify('SMS Gateway configuration saved. Run Test Connection to verify.');
      await onProvidersUpdated();
    } catch (err: any) {
      onNotify(err?.message || 'Failed to save SMS Gateway config', true);
    } finally {
      setBusy(null);
    }
  };

  const handleTestSms = async (sendRealSms: boolean) => {
    setBusy('test_sms');
    try {
      await apiFetch('/api/admin/system/verification/sms/test', {
        method: 'POST',
        body: JSON.stringify({ testPhone: sendRealSms ? testSmsPhone.trim() : undefined }),
      });
      onNotify(sendRealSms ? `Test SMS sent to ${testSmsPhone.trim()}.` : 'SMS provider connection verified.');
      await onProvidersUpdated();
    } catch (err: any) {
      onNotify(err?.message || 'SMS provider test failed', true);
      await onProvidersUpdated();
    } finally {
      setBusy(null);
    }
  };

  const renderBadge = (status: string | undefined) => {
    if (status === 'configured') {
      return (
        <span className="px-2.5 py-1 rounded-full font-bold inline-flex items-center gap-1 bg-emerald-100 text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5" /> {at(adminLang, 'configured')}
        </span>
      );
    }
    if (status === 'error') {
      return (
        <span className="px-2.5 py-1 rounded-full font-bold inline-flex items-center gap-1 bg-red-100 text-red-700">
          <XCircle className="w-3.5 h-3.5" /> Error
        </span>
      );
    }
    return (
      <span className="px-2.5 py-1 rounded-full font-bold inline-flex items-center gap-1 bg-amber-100 text-amber-800">
        <AlertTriangle className="w-3.5 h-3.5" /> {at(adminLang, 'not_configured')}
      </span>
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Email SMTP Configuration */}
      <form onSubmit={handleSaveEmail} className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#D92D20]" />
            <div>
              <div className="font-bold text-slate-900">{at(adminLang, 'email_provider')}</div>
              <div className="text-[11px] text-slate-500">Transport: {providers?.emailTransport || 'SMTP (Nodemailer)'}</div>
            </div>
          </div>
          {renderBadge(providers?.emailStatus)}
        </div>

        {providers?.email?.lastError && (
          <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px]">
            Last error: {providers.email.lastError}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <select
            value={emailForm.provider}
            onChange={(e) => {
              const p = e.target.value as 'brevo_smtp' | 'gmail_smtp' | 'custom_smtp';
              setEmailForm({
                ...emailForm,
                provider: p,
                host: p === 'brevo_smtp' ? 'smtp-relay.brevo.com' : p === 'gmail_smtp' ? 'smtp.gmail.com' : emailForm.host,
                port: 587,
              });
            }}
            className="h-9 px-2.5 rounded-lg bg-white border border-slate-200"
          >
            <option value="brevo_smtp">Brevo SMTP</option>
            <option value="gmail_smtp">Gmail SMTP</option>
            <option value="custom_smtp">Custom SMTP</option>
          </select>
          <input
            type="number"
            value={emailForm.port}
            onChange={(e) => setEmailForm({ ...emailForm, port: Number(e.target.value) })}
            placeholder="Port (587)"
            className="h-9 px-2.5 rounded-lg bg-white border border-slate-200 font-mono-num"
          />
          <input
            type="text"
            required
            value={emailForm.host}
            onChange={(e) => setEmailForm({ ...emailForm, host: e.target.value })}
            placeholder="SMTP Host"
            className="col-span-2 h-9 px-2.5 rounded-lg bg-white border border-slate-200"
          />
          <input
            type="text"
            required
            value={emailForm.username}
            onChange={(e) => setEmailForm({ ...emailForm, username: e.target.value })}
            placeholder="SMTP Username"
            className="h-9 px-2.5 rounded-lg bg-white border border-slate-200"
          />
          <input
            type="password"
            value={emailForm.password}
            onChange={(e) => setEmailForm({ ...emailForm, password: e.target.value })}
            placeholder={providers?.email?.hasPassword ? '•••••••• (unchanged)' : 'SMTP Password / Key'}
            className="h-9 px-2.5 rounded-lg bg-white border border-slate-200"
          />
          <input
            type="email"
            required
            value={emailForm.fromEmail}
            onChange={(e) => setEmailForm({ ...emailForm, fromEmail: e.target.value })}
            placeholder="Sender Email"
            className="h-9 px-2.5 rounded-lg bg-white border border-slate-200"
          />
          <input
            type="text"
            required
            value={emailForm.senderName}
            onChange={(e) => setEmailForm({ ...emailForm, senderName: e.target.value })}
            placeholder="Sender Name (WinGo777)"
            className="h-9 px-2.5 rounded-lg bg-white border border-slate-200"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={emailForm.enabled}
              onChange={(e) => setEmailForm({ ...emailForm, enabled: e.target.checked })}
            />
            <span>Enable Email OTP</span>
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="submit"
              disabled={busy !== null}
              className="h-8 px-3 rounded-lg bg-[#D92D20] text-white font-semibold"
            >
              Save Configuration
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => handleTestEmail(false)}
              className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 font-semibold inline-flex items-center gap-1"
            >
              <PlugZap className="w-3.5 h-3.5" /> Test Connection
            </button>
          </div>
        </div>

        <div className="flex gap-1.5 pt-1 border-t border-slate-200">
          <input
            type="email"
            value={testEmailTo}
            onChange={(e) => setTestEmailTo(e.target.value)}
            placeholder="Test recipient email (e.g. you@gmail.com)"
            className="flex-1 h-8 px-2.5 rounded-lg bg-white border border-slate-200"
          />
          <button
            type="button"
            disabled={busy !== null || !testEmailTo.trim()}
            onClick={() => handleTestEmail(true)}
            className="h-8 px-3 rounded-lg bg-slate-900 text-white font-semibold inline-flex items-center gap-1 disabled:opacity-50"
          >
            <Send className="w-3 h-3" /> Send Test Email
          </button>
        </div>
      </form>

      {/* SMS Gateway Configuration */}
      <form onSubmit={handleSaveSms} className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-[#D92D20]" />
            <div>
              <div className="font-bold text-slate-900">{at(adminLang, 'sms_provider')}</div>
              <div className="text-[11px] text-slate-500">Transport: {providers?.smsTransport || 'Twilio Verify HTTPS API'}</div>
            </div>
          </div>
          {renderBadge(providers?.smsStatus)}
        </div>

        {providers?.sms?.lastError && (
          <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px]">
            Last error: {providers.sms.lastError}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <select
            value={smsForm.provider}
            onChange={(e) => setSmsForm({ ...smsForm, provider: e.target.value as 'twilio_verify' | 'custom_http' })}
            className="col-span-2 h-9 px-2.5 rounded-lg bg-white border border-slate-200"
          >
            <option value="twilio_verify">Twilio Verify (Recommended — E.164 incl. +855)</option>
            <option value="custom_http">Custom HTTP SMS Gateway</option>
          </select>

          {smsForm.provider === 'twilio_verify' ? (
            <>
              <input
                type="text"
                required
                value={smsForm.accountSid}
                onChange={(e) => setSmsForm({ ...smsForm, accountSid: e.target.value })}
                placeholder="Twilio Account SID (AC...)"
                className="h-9 px-2.5 rounded-lg bg-white border border-slate-200 font-mono-num"
              />
              <input
                type="password"
                value={smsForm.apiCredential}
                onChange={(e) => setSmsForm({ ...smsForm, apiCredential: e.target.value })}
                placeholder={providers?.sms?.hasCredential ? '•••••••• (unchanged)' : 'Twilio Auth Token'}
                className="h-9 px-2.5 rounded-lg bg-white border border-slate-200"
              />
              <input
                type="text"
                required
                value={smsForm.serviceSid}
                onChange={(e) => setSmsForm({ ...smsForm, serviceSid: e.target.value })}
                placeholder="Verify Service SID (VA...)"
                className="col-span-2 h-9 px-2.5 rounded-lg bg-white border border-slate-200 font-mono-num"
              />
            </>
          ) : (
            <>
              <input
                type="url"
                required
                value={smsForm.customUrl}
                onChange={(e) => setSmsForm({ ...smsForm, customUrl: e.target.value })}
                placeholder="HTTPS SMS Gateway URL"
                className="h-9 px-2.5 rounded-lg bg-white border border-slate-200"
              />
              <input
                type="password"
                value={smsForm.apiCredential}
                onChange={(e) => setSmsForm({ ...smsForm, apiCredential: e.target.value })}
                placeholder={providers?.sms?.hasCredential ? '•••••••• (unchanged)' : 'API Key'}
                className="h-9 px-2.5 rounded-lg bg-white border border-slate-200"
              />
            </>
          )}

          <input
            type="text"
            value={smsForm.supportedCountriesText}
            onChange={(e) => setSmsForm({ ...smsForm, supportedCountriesText: e.target.value })}
            placeholder="Supported countries (e.g. KH,IN,SG,US,GB)"
            className="col-span-2 h-9 px-2.5 rounded-lg bg-white border border-slate-200 font-mono-num"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={smsForm.enabled}
              onChange={(e) => setSmsForm({ ...smsForm, enabled: e.target.checked })}
            />
            <span>Enable SMS OTP</span>
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="submit"
              disabled={busy !== null}
              className="h-8 px-3 rounded-lg bg-[#D92D20] text-white font-semibold"
            >
              Save Configuration
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => handleTestSms(false)}
              className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 font-semibold inline-flex items-center gap-1"
            >
              <PlugZap className="w-3.5 h-3.5" /> Test Connection
            </button>
          </div>
        </div>

        <div className="flex gap-1.5 pt-1 border-t border-slate-200">
          <input
            type="tel"
            value={testSmsPhone}
            onChange={(e) => setTestSmsPhone(e.target.value)}
            placeholder="Test E.164 phone (e.g. +85512345678)"
            className="flex-1 h-8 px-2.5 rounded-lg bg-white border border-slate-200 font-mono-num"
          />
          <button
            type="button"
            disabled={busy !== null || !testSmsPhone.trim()}
            onClick={() => handleTestSms(true)}
            className="h-8 px-3 rounded-lg bg-slate-900 text-white font-semibold inline-flex items-center gap-1 disabled:opacity-50"
          >
            <Send className="w-3 h-3" /> Send Test SMS
          </button>
        </div>
      </form>
    </div>
  );
}
