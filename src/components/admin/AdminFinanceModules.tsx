import React, { useEffect, useState, useCallback } from 'react';
import {
  Search,
  Scale,
  PlusCircle,
  CheckCircle2,
  XCircle,
  RotateCcw,
  X,
} from 'lucide-react';
import { apiFetch, formatCurrency } from '../../lib/api';
import { at, type AdminLang } from './adminI18n';
import { CrmWorkspace } from './crm/CrmWorkspace';
import { crmT } from './crm/crmI18n';

function FinanceTabHeader({
  adminLang,
  tab,
  onChange,
}: {
  adminLang: AdminLang;
  tab: 'standard' | 'crm';
  onChange: (next: 'standard' | 'crm') => void;
}) {
  const s = crmT(adminLang);
  return (
    <div className="bg-white rounded-2xl p-2 border border-slate-200/80 shadow-xs inline-flex flex-wrap gap-1 text-xs">
      <button
        type="button"
        onClick={() => onChange('standard')}
        className={`px-3.5 py-2 rounded-xl font-semibold transition-colors ${
          tab === 'standard'
            ? 'bg-gradient-to-r from-[#D92D20] to-[#F97316] text-white shadow-xs'
            : 'text-slate-600 hover:bg-slate-100'
        }`}
      >
        {s.intStandardView}
      </button>
      <button
        type="button"
        onClick={() => onChange('crm')}
        className={`px-3.5 py-2 rounded-xl font-semibold transition-colors ${
          tab === 'crm'
            ? 'bg-gradient-to-r from-[#D92D20] to-[#F97316] text-white shadow-xs'
            : 'text-slate-600 hover:bg-slate-100'
        }`}
      >
        {s.intCrmFinancialReports}
      </button>
    </div>
  );
}

// =========================================================================
// MODULE 9: WALLET MANAGEMENT & AUDITABLE ADJUSTMENTS
// =========================================================================
export function AdminWalletsModule({
  adminLang,
  currentUserRole,
  onNotify,
}: {
  adminLang: AdminLang;
  currentUserRole: string;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [reconcile, setReconcile] = useState<any>(null);
  const [adjustTarget, setAdjustTarget] = useState<any>(null);
  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    const res = await apiFetch(`/api/admin/wallets${qs}`);
    setItems(res.items || []);
  }, [search]);

  useEffect(() => {
    load().catch((e) => onNotify(e?.message || 'Unable to load wallets', true));
  }, [load, onNotify]);

  const handleReconcile = async () => {
    try {
      const res = await apiFetch('/api/admin/finance/reconcile');
      setReconcile(res);
      onNotify(
        res.discrepancyCount === 0
          ? `Ledger reconciled cleanly across ${res.checkedWallets} wallets.`
          : `Found ${res.discrepancyCount} discrepancy(ies)!`,
        res.discrepancyCount > 0
      );
    } catch (err: any) {
      onNotify(err?.message || 'Reconciliation failed', true);
    }
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/wallets/${adjustTarget.userId}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          direction,
          amount: Number(amount),
          reason: reason.trim(),
          idempotencyKey: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        }),
      });
      onNotify('Audited wallet adjustment applied to PostgreSQL ledger.');
      setAdjustTarget(null);
      setAmount('');
      setReason('');
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Wallet adjustment failed', true);
    } finally {
      setSubmitting(false);
    }
  };

  const canAdjust = ['super_admin', 'finance'].includes(currentUserRole);
  const [finTab, setFinTab] = useState<'standard' | 'crm'>('standard');

  return (
    <div className="space-y-4">
      <FinanceTabHeader adminLang={adminLang} tab={finTab} onChange={setFinTab} />
      {finTab === 'crm' ? (
        <CrmWorkspace
          moduleId="crm_financial_reports"
          adminLang={adminLang}
          currentUserRole={currentUserRole}
          hideAssistantSidebar
          onNavigateModule={() => {}}
          onNotify={onNotify}
        />
      ) : (
        <>
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search player name, email, or phone..."
            className="w-full h-9 pl-8 pr-3 rounded-lg bg-slate-50 border border-slate-200"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={load}
            className="h-9 px-3.5 rounded-lg bg-[#D92D20] text-white font-semibold"
          >
            {at(adminLang, 'search')}
          </button>
          {canAdjust && (
            <button
              type="button"
              onClick={handleReconcile}
              className="h-9 px-3.5 rounded-lg bg-slate-900 text-white font-semibold inline-flex items-center gap-1.5"
            >
              <Scale className="w-3.5 h-3.5" /> {at(adminLang, 'reconcile_ledger')}
            </button>
          )}
        </div>
      </div>

      {reconcile && (
        <div
          className={`rounded-2xl p-4 border text-xs flex items-center justify-between ${
            reconcile.discrepancyCount === 0
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div>
            <strong>Ledger Reconciliation:</strong> Checked {reconcile.checkedWallets} wallet(s) —{' '}
            {reconcile.discrepancyCount} discrepancy(ies) detected.
          </div>
          <button type="button" onClick={() => setReconcile(null)} className="p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <th className="py-3 px-4 font-semibold">Player</th>
                <th className="py-3 px-3 font-semibold text-right">{at(adminLang, 'balance')}</th>
                <th className="py-3 px-3 font-semibold text-right">Deposited</th>
                <th className="py-3 px-3 font-semibold text-right">Withdrawn</th>
                <th className="py-3 px-3 font-semibold text-right">Wagered</th>
                <th className="py-3 px-3 font-semibold text-right">Won</th>
                <th className="py-3 px-4 font-semibold text-right">{at(adminLang, 'actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    {at(adminLang, 'no_players_yet')}
                  </td>
                </tr>
              ) : (
                items.map((w) => (
                  <tr key={w.userId} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{w.username || w.displayName}</div>
                      <div className="text-[11px] text-slate-400">{w.email || w.phone || `#${w.userId}`}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num font-extrabold text-slate-900">
                      {formatCurrency(w.availableBalance || 0, w.currency || 'USD', adminLang)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num text-emerald-700">
                      {formatCurrency(w.totalDeposited || 0, w.currency || 'USD', adminLang)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num text-amber-700">
                      {formatCurrency(w.totalWithdrawn || 0, w.currency || 'USD', adminLang)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num text-slate-600">
                      {formatCurrency(w.totalWagered || 0, w.currency || 'USD', adminLang)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num text-blue-700">
                      {formatCurrency(w.totalWon || 0, w.currency || 'USD', adminLang)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {canAdjust && (
                        <button
                          type="button"
                          onClick={() => setAdjustTarget(w)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#D92D20] hover:bg-[#B42318] text-white font-semibold inline-flex items-center gap-1"
                        >
                          <PlusCircle className="w-3.5 h-3.5" /> {at(adminLang, 'adjust_balance')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form onSubmit={handleAdjust} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                {at(adminLang, 'adjust_balance')} — {adjustTarget.username || adjustTarget.displayName}
              </h3>
              <button type="button" onClick={() => setAdjustTarget(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDirection('credit')}
                className={`h-10 rounded-xl font-bold border ${
                  direction === 'credit'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {at(adminLang, 'credit')}
              </button>
              <button
                type="button"
                onClick={() => setDirection('debit')}
                className={`h-10 rounded-xl font-bold border ${
                  direction === 'debit'
                    ? 'bg-red-600 text-white border-red-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {at(adminLang, 'debit')}
              </button>
            </div>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              placeholder={at(adminLang, 'amount')}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono-num"
            />
            <textarea
              required
              minLength={4}
              rows={2}
              placeholder={`${at(adminLang, 'reason')} (recorded in immutable audit log)`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
              >
                {at(adminLang, 'cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="h-9 px-4 rounded-lg bg-[#D92D20] text-white text-xs font-semibold disabled:opacity-50"
              >
                {at(adminLang, 'save')}
              </button>
            </div>
          </form>
        </div>
      )}
        </>
      )}
    </div>
  );
}

// =========================================================================
// MODULE 10: DEPOSIT MANAGEMENT
// =========================================================================
export function AdminDepositsModule({
  adminLang,
  currentUserRole,
  onNotify,
}: {
  adminLang: AdminLang;
  currentUserRole: string;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [items, setItems] = useState<any[]>([]);
  const [status, setStatus] = useState('all');
  const [rejectTarget, setRejectTarget] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [submittingReject, setSubmittingReject] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch(`/api/admin/finance/deposits?status=${status}`);
    setItems(res.items || []);
  }, [status]);

  useEffect(() => {
    load().catch((e) => onNotify(e?.message || 'Unable to load deposits', true));
  }, [load, onNotify]);

  const handleReview = async (id: number, action: 'approve' | 'refund') => {
    try {
      await apiFetch(`/api/admin/finance/deposits/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onNotify(`Deposit ${action} completed.`);
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Deposit review failed', true);
    }
  };

  const openRejectModal = (deposit: any) => {
    setRejectTarget(deposit);
    setRejectReason('');
    setRejectError(null);
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || submittingReject) return;
    const trimmed = rejectReason.trim();
    if (trimmed.length < 5) {
      setRejectError('Please enter a clear rejection reason (at least 5 characters).');
      return;
    }
    setSubmittingReject(true);
    setRejectError(null);
    try {
      await apiFetch(`/api/admin/finance/deposits/${rejectTarget.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action: 'reject', reason: trimmed }),
      });
      onNotify(`Deposit ${rejectTarget.orderRef} rejected with reason.`);
      setRejectTarget(null);
      setRejectReason('');
      await load();
    } catch (err: any) {
      setRejectError(err?.message || 'Unable to reject deposit.');
    } finally {
      setSubmittingReject(false);
    }
  };

  const canAct = ['super_admin', 'finance'].includes(currentUserRole);
  const [finTab, setFinTab] = useState<'standard' | 'crm'>('standard');

  return (
    <div className="space-y-4">
      <FinanceTabHeader adminLang={adminLang} tab={finTab} onChange={setFinTab} />
      {finTab === 'crm' ? (
        <CrmWorkspace
          moduleId="crm_financial_reports"
          adminLang={adminLang}
          currentUserRole={currentUserRole}
          hideAssistantSidebar
          onNavigateModule={() => {}}
          onNotify={onNotify}
        />
      ) : (
        <>
      <div className="flex flex-wrap gap-1.5 text-xs">
        {['all', 'pending', 'awaiting_verification', 'completed', 'rejected', 'refunded'].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatus(s)}
            className={`px-3.5 py-1.5 rounded-lg font-semibold capitalize ${
              status === s ? 'bg-[#D92D20] text-white' : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <th className="py-3 px-4 font-semibold">Order Ref</th>
                <th className="py-3 px-3 font-semibold">Player</th>
                <th className="py-3 px-3 font-semibold">Channel / UTR</th>
                <th className="py-3 px-3 font-semibold text-right">{at(adminLang, 'amount')}</th>
                <th className="py-3 px-3 font-semibold">{at(adminLang, 'status')}</th>
                <th className="py-3 px-4 font-semibold text-right">{at(adminLang, 'actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    {at(adminLang, 'no_records')}
                  </td>
                </tr>
              ) : (
                items.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono-num font-bold text-slate-900">{d.orderRef}</td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-800">{d.userName || `#${d.userId}`}</div>
                      <div className="text-[11px] text-slate-400">{d.userEmail || d.userPhone}</div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold">
                        {d.channelLabel} <span className="text-[10px] text-slate-400">v{d.channelVersion || 1} · {d.currency || 'USD'}</span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">UTR: {d.utrReference || 'Not submitted'}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num font-bold text-slate-900">
                      {formatCurrency(d.amount, d.currency || 'USD', adminLang)}
                      {parseFloat(d.bonusAmount) > 0 && (
                        <div className="text-[11px] text-emerald-600">+{d.bonusAmount} bonus</div>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-md font-semibold uppercase text-[11px] ${
                          d.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700'
                            : d.status === 'pending' || d.status === 'awaiting_verification'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-red-50 text-red-600'
                        }`}
                      >
                        {d.status}
                      </span>
                      {d.status === 'rejected' && (d.rejectionReason || d.reviewNote) && (
                        <div className="mt-1 text-[11px] text-red-700 max-w-[240px] break-words">
                          Reason: {d.rejectionReason || d.reviewNote}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right space-x-1">
                      {canAct && (d.status === 'pending' || d.status === 'awaiting_verification') && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleReview(d.id, 'approve')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> {at(adminLang, 'approve_credit')}
                          </button>
                          <button
                            type="button"
                            onClick={() => openRejectModal(d)}
                            className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 font-semibold inline-flex items-center gap-1"
                          >
                            <XCircle className="w-3.5 h-3.5" /> {at(adminLang, 'reject')}
                          </button>
                        </>
                      )}
                      {canAct && d.status === 'completed' && (
                        <button
                          type="button"
                          onClick={() => handleReview(d.id, 'refund')}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> {at(adminLang, 'refund')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !submittingReject && setRejectTarget(null)}
        >
          <form
            onSubmit={handleConfirmReject}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-3xl p-5 shadow-xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-display font-bold text-base text-slate-900">Reject Deposit Request</h3>
              <button
                type="button"
                disabled={submittingReject}
                onClick={() => setRejectTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Player Username</span>
                <span className="font-bold text-slate-900">
                  {rejectTarget.userUsername || rejectTarget.userName || `#${rejectTarget.userId}`}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Deposit Order Reference</span>
                <span className="font-mono-num font-bold text-slate-900">{rejectTarget.orderRef}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Deposit Amount</span>
                <span className="font-mono-num font-bold text-slate-900">
                  {formatCurrency(rejectTarget.amount, rejectTarget.currency || 'USD', adminLang)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Payment Channel</span>
                <span className="font-semibold text-slate-800">{rejectTarget.channelLabel}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">UTR / Transaction Reference</span>
                <span className="font-mono text-slate-700 truncate max-w-[200px]">
                  {rejectTarget.utrReference || 'Not submitted'}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block font-semibold text-slate-800">
                Reason for Rejection <span className="text-red-500">*</span>
              </label>
              <textarea
                rows={3}
                required
                value={rejectReason}
                onChange={(e) => {
                  setRejectReason(e.target.value);
                  if (rejectError) setRejectError(null);
                }}
                placeholder="Please explain why this deposit request is being rejected..."
                className="w-full p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#D92D20]"
              />
              {rejectError && (
                <div className="text-[11px] font-semibold text-red-600">{rejectError}</div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={submittingReject}
                onClick={() => setRejectTarget(null)}
                className="h-10 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingReject}
                className="h-10 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold disabled:opacity-50"
              >
                {submittingReject ? 'Rejecting...' : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        </div>
      )}
        </>
      )}
    </div>
  );
}

// =========================================================================
// MODULE 11: WITHDRAWAL MANAGEMENT
// =========================================================================
export function AdminWithdrawalsModule({
  adminLang,
  currentUserRole,
  onNotify,
}: {
  adminLang: AdminLang;
  currentUserRole: string;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [items, setItems] = useState<any[]>([]);
  const [status, setStatus] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [payoutModal, setPayoutModal] = useState<any>(null);
  const [payoutRef, setPayoutRef] = useState('');
  const [settlementEvidence, setSettlementEvidence] = useState('');
  const [rejectModal, setRejectModal] = useState<{ item: any; action: 'reject' | 'fail' } | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [detailsModal, setDetailsModal] = useState<any>(null);
  const [detailsSensitive, setDetailsSensitive] = useState<any>(null);
  const [detailsAudit, setDetailsAudit] = useState<any[]>([]);
  const [detailsLoading, setDetailsLoading] = useState(false);

  const load = useCallback(async () => {
    const params = new URLSearchParams({
      status,
      method: methodFilter,
    });
    if (search.trim()) params.set('search', search.trim());
    const res = await apiFetch(`/api/admin/finance/withdrawals?${params.toString()}`);
    setItems(res.items || []);
  }, [status, methodFilter, search]);

  useEffect(() => {
    load().catch((e) => onNotify(e?.message || 'Unable to load withdrawals', true));
  }, [load, onNotify]);

  const openDetails = async (item: any, includeSensitive = false) => {
    setDetailsLoading(true);
    try {
      const res = await apiFetch(
        `/api/admin/finance/withdrawals/${item.id}/details${includeSensitive ? '?includeSensitive=true' : ''}`
      );
      setDetailsModal(res.withdrawal || item);
      setDetailsSensitive(res.sensitiveDestination || null);
      setDetailsAudit(res.auditHistory || []);
    } catch (err: any) {
      onNotify(err?.message || 'Unable to load withdrawal details', true);
    } finally {
      setDetailsLoading(false);
    }
  };

  const handleReview = async (
    id: number,
    action: 'approve' | 'process' | 'complete' | 'reject' | 'fail',
    opts?: { payoutReference?: string; settlementEvidence?: string; rejectionReason?: string }
  ) => {
    try {
      await apiFetch(`/api/admin/finance/withdrawals/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          payoutReference: opts?.payoutReference,
          settlementEvidence: opts?.settlementEvidence,
          rejectionReason: opts?.rejectionReason,
        }),
      });
      onNotify(`Withdrawal ${action} updated.`);
      setPayoutModal(null);
      setPayoutRef('');
      setSettlementEvidence('');
      setRejectModal(null);
      setRejectReason('');
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Withdrawal review failed', true);
    }
  };

  const canAct = ['super_admin', 'finance'].includes(currentUserRole);
  const [finTab, setFinTab] = useState<'standard' | 'crm'>('standard');

  return (
    <div className="space-y-4">
      <FinanceTabHeader adminLang={adminLang} tab={finTab} onChange={setFinTab} />
      {finTab === 'crm' ? (
        <CrmWorkspace
          moduleId="crm_financial_reports"
          adminLang={adminLang}
          currentUserRole={currentUserRole}
          hideAssistantSidebar
          onNavigateModule={() => {}}
          onNotify={onNotify}
        />
      ) : (
        <>
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 text-xs">
          {['all', 'pending', 'approved', 'processing', 'completed', 'rejected', 'failed'].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatus(s)}
              className={`px-3 py-1.5 rounded-lg font-semibold capitalize ${
                status === s ? 'bg-[#D92D20] text-white' : 'bg-white border border-slate-200 text-slate-600'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {[
            { id: 'all', label: 'All Methods' },
            { id: 'usdt_trc20', label: 'USDT (TRC20)' },
            { id: 'bank_transfer', label: 'Bank Transfer' },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMethodFilter(m.id)}
              className={`px-3 py-1.5 rounded-lg font-semibold ${
                methodFilter === m.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600'
              }`}
            >
              {m.label}
            </button>
          ))}

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search username, ID, order ref..."
            className="h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs text-slate-800 w-56 focus:outline-none focus:border-[#D92D20]"
          />
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <th className="py-3 px-4 font-semibold">Order Ref</th>
                <th className="py-3 px-3 font-semibold">Player</th>
                <th className="py-3 px-3 font-semibold">Method</th>
                <th className="py-3 px-3 font-semibold">Destination</th>
                <th className="py-3 px-3 font-semibold text-right">Requested</th>
                <th className="py-3 px-3 font-semibold text-right">Fees</th>
                <th className="py-3 px-3 font-semibold text-right">Net</th>
                <th className="py-3 px-3 font-semibold">Date &amp; Time</th>
                <th className="py-3 px-3 font-semibold">{at(adminLang, 'status')}</th>
                <th className="py-3 px-4 font-semibold text-right">{at(adminLang, 'actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-400">
                    {at(adminLang, 'no_records')}
                  </td>
                </tr>
              ) : (
                items.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono-num font-bold text-slate-900">
                      <div className="flex items-center gap-1.5">
                        <span>{w.orderRef}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            w.isSandbox ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {w.isSandbox ? 'Sandbox' : 'Real'}
                        </span>
                      </div>
                      {w.payoutReference && (
                        <div className="text-[11px] font-normal text-emerald-700">Ref: {w.payoutReference}</div>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-800">
                        {w.username || w.userName || `User #${w.userId}`}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono-num">
                        ID: {w.userId} {w.userEmail ? `· ${w.userEmail}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <span className="px-2 py-0.5 rounded-md bg-orange-50 text-[#D92D20] font-semibold text-[11px] whitespace-nowrap">
                        {w.method === 'usdt_trc20' ? 'USDT (TRC20)' : 'Bank Transfer'}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-slate-600 max-w-[210px] truncate">
                      {w.destinationMasked || '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num font-bold text-slate-900">
                      {formatCurrency(w.amount, 'USD', adminLang)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num text-slate-500">
                      {formatCurrency(w.feeAmount || '0.00', 'USD', adminLang)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num font-semibold text-slate-900">
                      {formatCurrency(w.netAmount || w.amount, 'USD', adminLang)}
                    </td>
                    <td className="py-3 px-3 text-[11px] text-slate-500 whitespace-nowrap">
                      {new Date(w.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-md font-semibold uppercase text-[11px] ${
                          w.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700'
                            : w.status === 'processing'
                              ? 'bg-indigo-50 text-indigo-700'
                              : w.status === 'approved'
                                ? 'bg-blue-50 text-blue-700'
                                : w.status === 'pending'
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-red-50 text-red-600'
                        }`}
                      >
                        {w.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-1 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openDetails(w, false)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
                      >
                        Details
                      </button>
                      {canAct && w.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => handleReview(w.id, 'approve')}
                          className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-semibold"
                        >
                          Approve
                        </button>
                      )}
                      {canAct && ['pending', 'approved'].includes(w.status) && (
                        <button
                          type="button"
                          onClick={() => handleReview(w.id, 'process')}
                          className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-semibold"
                        >
                          Process
                        </button>
                      )}
                      {canAct && ['pending', 'approved', 'processing'].includes(w.status) && (
                        <>
                          <button
                            type="button"
                            onClick={() => setPayoutModal(w)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                          >
                            Complete
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectReason('');
                              setRejectModal({ item: w, action: 'reject' });
                            }}
                            className="px-2.5 py-1 rounded-lg bg-red-50 text-red-600 font-semibold"
                          >
                            {at(adminLang, 'reject')}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Withdrawal Details Modal */}
      {detailsModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setDetailsModal(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl max-h-[88vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Withdrawal Details — {detailsModal.orderRef}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Player: {detailsModal.username || detailsModal.userName || `#${detailsModal.userId}`} (ID: {detailsModal.userId})
                </p>
              </div>
              <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 text-[11px] font-bold uppercase">
                {detailsModal.isSandbox ? 'Sandbox' : 'Real'} · {detailsModal.status}
              </span>
            </div>

            {detailsModal.method === 'usdt_trc20' ? (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Cryptocurrency</span>
                  <span className="font-bold text-slate-900">{detailsModal.cryptocurrency || 'USDT'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Network</span>
                  <span className="font-bold text-slate-900">{detailsModal.network || 'TRON (TRC20)'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Destination Wallet Address</span>
                  <span className="font-mono font-semibold text-slate-900 break-all text-right">
                    {detailsSensitive?.walletAddress || detailsModal.walletAddressMasked || detailsModal.destinationMasked}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Requested Amount</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatCurrency(detailsModal.amount, 'USD', adminLang)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Verification Status</span>
                  <span className="font-semibold text-emerald-700 uppercase">
                    {detailsModal.verificationStatus || 'verified'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Country</span>
                  <span className="font-bold text-slate-900">{detailsModal.countryCode || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Bank Name</span>
                  <span className="font-bold text-slate-900">{detailsModal.bankName || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Account Holder</span>
                  <span className="font-bold text-slate-900">{detailsModal.recipientName || '—'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Account Number</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {detailsSensitive?.accountNumber || detailsModal.accountNumberMasked || '****'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Currency</span>
                  <span className="font-bold text-slate-900">
                    {detailsModal.bankCurrency || detailsModal.currency || 'USD'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Verification Status</span>
                  <span className="font-semibold text-emerald-700 uppercase">
                    {detailsModal.verificationStatus || 'verified'}
                  </span>
                </div>
              </div>
            )}

            {canAct && !detailsSensitive && (
              <button
                type="button"
                disabled={detailsLoading}
                onClick={() => openDetails(detailsModal, true)}
                className="w-full h-9 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100"
              >
                {detailsLoading ? 'Decrypting...' : 'Reveal Full Sensitive Destination (Audit Logged)'}
              </button>
            )}

            {detailsAudit.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Audit Trail
                </div>
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-xl text-[11px]">
                  {detailsAudit.map((a) => (
                    <div key={a.id} className="px-3 py-2 flex justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-800">{a.action}</span>
                        {a.actorEmail && <span className="text-slate-400"> · {a.actorEmail}</span>}
                      </div>
                      <span className="text-slate-400 whitespace-nowrap">
                        {new Date(a.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setDetailsModal(null)}
                className="h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Complete / Settlement Evidence Modal */}
      {payoutModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-bold text-slate-900">
              Complete Withdrawal — {payoutModal.orderRef}
            </h3>
            <p className="text-[11px] text-slate-500">
              {payoutModal.isSandbox
                ? 'Sandbox transaction: optional test payout reference.'
                : 'Real-money withdrawal: verified payout reference and independent settlement evidence are strictly required.'}
            </p>
            <input
              type="text"
              placeholder={payoutModal.isSandbox ? 'Sandbox Ref (optional)' : 'Verified Payout Reference / Tx Hash'}
              value={payoutRef}
              onChange={(e) => setPayoutRef(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs"
            />
            {!payoutModal.isSandbox && (
              <textarea
                placeholder="Verified Settlement Evidence (provider receipt / TXID)"
                value={settlementEvidence}
                onChange={(e) => setSettlementEvidence(e.target.value)}
                rows={3}
                className="w-full p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs"
              />
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayoutModal(null)}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
              >
                {at(adminLang, 'cancel')}
              </button>
              <button
                type="button"
                onClick={() =>
                  handleReview(payoutModal.id, 'complete', {
                    payoutReference: payoutRef.trim() || undefined,
                    settlementEvidence: settlementEvidence.trim() || undefined,
                  })
                }
                className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
              >
                Mark Completed
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject / Fail Modal (requires reason) */}
      {rejectModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-bold text-slate-900">
              {rejectModal.action === 'fail' ? 'Mark Withdrawal Failed' : 'Reject Withdrawal'} —{' '}
              {rejectModal.item.orderRef}
            </h3>
            <p className="text-[11px] text-slate-500">
              Reserved balance ({formatCurrency(rejectModal.item.amount, 'USD', adminLang)}) will be returned atomically to the player wallet.
            </p>
            <textarea
              placeholder="Enter required rejection reason (min 3 characters)"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              rows={3}
              className="w-full p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
              >
                {at(adminLang, 'cancel')}
              </button>
              <button
                type="button"
                disabled={rejectReason.trim().length < 3}
                onClick={() =>
                  handleReview(rejectModal.item.id, rejectModal.action, {
                    rejectionReason: rejectReason.trim(),
                  })
                }
                className="h-9 px-4 rounded-lg bg-red-600 text-white text-xs font-semibold disabled:opacity-50"
              >
                Confirm {rejectModal.action === 'fail' ? 'Failed' : 'Reject'}
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}

// =========================================================================
// MODULE 12: FINANCIAL TRANSACTIONS (IMMUTABLE LEDGER)
// =========================================================================
export function AdminLedgerModule({
  adminLang,
  currentUserRole = 'super_admin',
  initialSubTab = 'standard',
  onNotify,
}: {
  adminLang: AdminLang;
  currentUserRole?: string;
  initialSubTab?: 'standard' | 'crm';
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [finTab, setFinTab] = useState<'standard' | 'crm'>(initialSubTab);
  useEffect(() => {
    setFinTab(initialSubTab);
  }, [initialSubTab]);
  const [items, setItems] = useState<any[]>([]);
  const [type, setType] = useState('all');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ type });
    if (search.trim()) qs.set('search', search.trim());
    const res = await apiFetch(`/api/admin/finance/ledger?${qs.toString()}`);
    setItems(res.items || []);
  }, [type, search]);

  useEffect(() => {
    load().catch((e) => onNotify(e?.message || 'Unable to load ledger', true));
  }, [load, onNotify]);

  return (
    <div className="space-y-4">
      <FinanceTabHeader adminLang={adminLang} tab={finTab} onChange={setFinTab} />
      {finTab === 'crm' ? (
        <CrmWorkspace
          moduleId="crm_financial_reports"
          adminLang={adminLang}
          currentUserRole={currentUserRole}
          hideAssistantSidebar
          onNavigateModule={() => {}}
          onNotify={onNotify}
        />
      ) : (
        <>
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-wrap items-center gap-2.5 text-xs">
        <select
          value={type}
          onChange={(e) => setType(e.target.value)}
          className="h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
        >
          <option value="all">{at(adminLang, 'all')}</option>
          <option value="deposit">Deposit</option>
          <option value="withdrawal">Withdrawal</option>
          <option value="withdrawal_refund">Withdrawal Refund</option>
          <option value="wager">Wager</option>
          <option value="payout">Payout</option>
          <option value="gift_code">Gift Code</option>
          <option value="commission">Commission</option>
          <option value="admin_adjustment">Admin Adjustment</option>
        </select>
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tx Ref, Source ID, or Player..."
            className="w-full h-9 pl-8 pr-3 rounded-lg bg-slate-50 border border-slate-200"
          />
        </div>
        <button
          type="button"
          onClick={load}
          className="h-9 px-3.5 rounded-lg bg-[#D92D20] text-white font-semibold"
        >
          {at(adminLang, 'search')}
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <th className="py-3 px-4 font-semibold">Tx Ref</th>
                <th className="py-3 px-3 font-semibold">Player</th>
                <th className="py-3 px-3 font-semibold">Type</th>
                <th className="py-3 px-3 font-semibold text-right">{at(adminLang, 'amount')}</th>
                <th className="py-3 px-3 font-semibold text-right">Balance After</th>
                <th className="py-3 px-3 font-semibold">Note</th>
                <th className="py-3 px-4 font-semibold">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    {at(adminLang, 'no_records')}
                  </td>
                </tr>
              ) : (
                items.map((tx) => {
                  const amt = parseFloat(tx.amount);
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono-num font-bold text-slate-900">{tx.txRef}</td>
                      <td className="py-2.5 px-3 text-slate-700">{tx.userName || `#${tx.userId}`}</td>
                      <td className="py-2.5 px-3 capitalize text-slate-600">{String(tx.type).replace('_', ' ')}</td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono-num font-bold ${
                          amt >= 0 ? 'text-emerald-600' : 'text-red-600'
                        }`}
                      >
                        {amt >= 0 ? '+' : ''}
                        {formatCurrency(amt, 'USD', adminLang)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-slate-700">
                        {formatCurrency(tx.balanceAfter, 'USD', adminLang)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 max-w-[260px] truncate">{tx.note}</td>
                      <td className="py-2.5 px-4 font-mono-num text-slate-400">
                        {new Date(tx.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}
    </div>
  );
}
