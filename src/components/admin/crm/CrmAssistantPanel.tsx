import React, { useState } from 'react';
import { Bot, ChevronRight, Send, ShieldAlert, Sparkles } from 'lucide-react';
import { apiFetch } from '../../../lib/api';
import type { AdminLang } from '../adminI18n';
import { crmT } from './crmI18n';

const QUICK_PROMPTS = [
  { key: 'unresolved_tickets_today', label: 'Unresolved tickets today' },
  { key: 'pending_withdrawals', label: 'Pending withdrawals' },
  { key: 'accounts_needing_verification', label: 'Accounts needing verification' },
  { key: 'unresolved_payment_inquiries', label: 'Unresolved payment inquiries' },
  { key: 'period_deposit_withdrawal_totals', label: 'Period deposit & withdrawal totals' },
  { key: 'reconciliation_issues', label: 'Ledger reconciliation check' },
  { key: 'overdue_tasks', label: 'Overdue support tasks' },
] as const;

export function CrmAssistantPanel({
  adminLang,
  customerId,
  alerts = [],
  onCollapse,
}: {
  adminLang: AdminLang;
  customerId?: number;
  alerts?: { severity: 'info' | 'warning' | 'danger'; message: string }[];
  onCollapse?: () => void;
}) {
  const s = crmT(adminLang);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ summary: string; rows: any[]; promptKey?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runPrompt = async (promptKey: string, text?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/admin/crm/assistant/query', {
        method: 'POST',
        body: JSON.stringify({
          promptKey,
          query: text,
          customerId,
        }),
      });
      setResult({ summary: res.summary, rows: res.rows || [], promptKey: res.promptKey });
    } catch (err: any) {
      setError(err?.message || 'Query failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden flex flex-col">
      <div
        className="px-4 py-3 text-white flex items-center justify-between gap-2"
        style={{ background: 'linear-gradient(120deg, #FF7826 0%, #F04420 55%, #D91C16 100%)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Bot className="w-4 h-4 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-bold truncate">{s.assistantTitle}</div>
            <div className="text-[10px] text-white/85 truncate">{s.assistantBadge}</div>
          </div>
        </div>
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            aria-label={s.collapsePanel}
            className="p-1 rounded-lg bg-white/15 hover:bg-white/25"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="p-3.5 space-y-3 text-xs">
        <div className="rounded-xl bg-amber-50/70 border border-amber-200 px-3 py-2 text-[11px] text-amber-900">
          {s.assistantNotice}
        </div>

        {alerts.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1">
              <ShieldAlert className="w-3.5 h-3.5 text-[#D92D20]" />
              <span>{s.alertsTitle}</span>
            </div>
            {alerts.map((a, idx) => (
              <div
                key={idx}
                className={`px-3 py-2 rounded-xl text-[11px] font-medium border ${
                  a.severity === 'danger'
                    ? 'bg-red-50 border-red-200 text-red-700'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
              >
                {a.message}
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((qp) => (
            <button
              key={qp.key}
              type="button"
              disabled={loading}
              onClick={() => runPrompt(qp.key)}
              className="px-2.5 py-1 rounded-lg bg-orange-50 hover:bg-orange-100 border border-orange-200/70 text-[11px] font-semibold text-[#B90808] text-left"
            >
              {qp.label}
            </button>
          ))}
          {customerId && (
            <button
              type="button"
              disabled={loading}
              onClick={() => runPrompt('customer_support_summary')}
              className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-semibold"
            >
              Customer #{customerId} Support Summary
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim()) runPrompt('free_text', query.trim());
          }}
          className="flex gap-1.5"
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={s.assistantPlaceholder}
            className="flex-1 h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:border-[#F04420]"
          />
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="h-9 px-3 rounded-lg bg-[#D92D20] text-white font-semibold inline-flex items-center gap-1 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>

        {error && <div className="text-[11px] text-red-600 font-medium">{error}</div>}

        {result && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-slate-900">
              <Sparkles className="w-3.5 h-3.5 text-[#F04420]" />
              <span>{result.summary}</span>
            </div>
            {result.rows.length > 0 && (
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-200 bg-white rounded-lg border border-slate-100">
                {result.rows.map((r, i) => (
                  <div key={i} className="px-2.5 py-1.5 text-[11px] font-mono-num text-slate-700 break-all">
                    {Object.entries(r)
                      .map(([k, v]) => `${k}: ${v ?? '—'}`)
                      .join(' · ')}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
