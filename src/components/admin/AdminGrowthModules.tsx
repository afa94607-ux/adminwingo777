import React, { useEffect, useState, useCallback } from 'react';
import { Plus, Trash2, Search, X, ChevronLeft, ChevronRight, ArrowUpDown } from 'lucide-react';
import { apiFetch, formatCurrency } from '../../lib/api';
import { at, type AdminLang } from './adminI18n';

// =========================================================================
// MODULE 13: AGENT MANAGEMENT
// =========================================================================
export function AdminAgentsModule({
  adminLang,
  onNotify,
}: {
  adminLang: AdminLang;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [agents, setAgents] = useState<any[]>([]);

  const load = useCallback(async () => {
    const res = await apiFetch('/api/admin/agency/overview');
    setAgents(res.agents || []);
  }, []);

  useEffect(() => {
    load().catch((e) => onNotify(e?.message || 'Unable to load agents', true));
  }, [load, onNotify]);

  const toggleRole = async (id: number, currentRole: string) => {
    const nextRole = currentRole === 'agent' ? 'player' : 'agent';
    try {
      await apiFetch(`/api/admin/agents/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      onNotify(`User role updated to ${nextRole}.`);
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Role update failed', true);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
              <th className="py-3 px-4 font-semibold">Agent / User</th>
              <th className="py-3 px-3 font-semibold">{at(adminLang, 'referral_code')}</th>
              <th className="py-3 px-3 font-semibold">{at(adminLang, 'role')}</th>
              <th className="py-3 px-3 font-semibold text-right">Direct Referrals</th>
              <th className="py-3 px-3 font-semibold text-right">Total Commission</th>
              <th className="py-3 px-4 font-semibold text-right">{at(adminLang, 'actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {agents.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-slate-400">
                  {at(adminLang, 'no_records')}
                </td>
              </tr>
            ) : (
              agents.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4">
                    <div className="font-bold text-slate-900">{a.username || a.display_name}</div>
                    <div className="text-[11px] text-slate-400">{a.email || a.phone}</div>
                  </td>
                  <td className="py-3 px-3 font-mono-num font-semibold text-slate-700">{a.invite_code}</td>
                  <td className="py-3 px-3 uppercase font-semibold">{a.role}</td>
                  <td className="py-3 px-3 text-right font-mono-num">{a.direct_referrals}</td>
                  <td className="py-3 px-3 text-right font-mono-num font-bold text-emerald-700">
                    {formatCurrency(a.total_commission || 0, 'USD', adminLang)}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleRole(a.id, a.role)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold"
                    >
                      {a.role === 'agent' ? 'Set Player' : 'Promote Agent'}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// =========================================================================
// MODULE 14: REFERRAL MANAGEMENT
// =========================================================================
export function AdminReferralsModule({
  adminLang,
  onNotify,
}: {
  adminLang: AdminLang;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [items, setItems] = useState<any[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [loading, setLoading] = useState(false);

  // Debounce search while typing
  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = searchInput.trim();
      setAppliedSearch((prev) => {
        if (prev !== trimmed) setPage(1);
        return trimmed;
      });
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadReferrals = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        sortDir,
      });
      if (appliedSearch) qs.set('search', appliedSearch);
      const res = await apiFetch(`/api/admin/referrals?${qs.toString()}`);
      setItems(res.items || []);
      setTotal(res.total ?? (res.items || []).length);
      setTotalPages(res.totalPages ?? 1);
    } catch (e: any) {
      onNotify(e?.message || 'Unable to load referrals', true);
    } finally {
      setLoading(false);
    }
  }, [appliedSearch, page, pageSize, sortDir, onNotify]);

  useEffect(() => {
    loadReferrals();
  }, [loadReferrals]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchInput.trim();
    if (trimmed !== appliedSearch) {
      setPage(1);
      setAppliedSearch(trimmed);
    } else {
      loadReferrals();
    }
  };

  const handleClear = () => {
    setSearchInput('');
    setAppliedSearch('');
    setPage(1);
  };

  return (
    <div className="space-y-4">
      {/* Professional Search Bar */}
      <form
        onSubmit={handleSearchSubmit}
        className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 text-xs"
      >
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search username, email, referral code or referrer..."
            aria-label="Search username, email, referral code or referrer..."
            className="w-full h-9 pl-9 pr-8 rounded-xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-[#D92D20]"
          />
          {searchInput && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear search"
              className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="submit"
            disabled={loading}
            className="h-9 px-4 rounded-xl bg-[#D92D20] hover:bg-[#B42318] text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Search className="w-3.5 h-3.5" />
            <span>{at(adminLang, 'search')}</span>
          </button>
          {(searchInput || appliedSearch) && (
            <button
              type="button"
              onClick={handleClear}
              className="h-9 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold"
            >
              Clear
            </button>
          )}
        </div>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div>
            Showing <strong className="text-slate-900 font-mono-num">{total}</strong>{' '}
            {appliedSearch ? `matching referral(s) for "${appliedSearch}"` : 'total referral(s)'}
          </div>
          <button
            type="button"
            onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            <span>Joined: {sortDir === 'desc' ? 'Newest' : 'Oldest'}</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <th className="py-3 px-4 font-semibold">Referred Player</th>
                <th className="py-3 px-3 font-semibold">Contact</th>
                <th className="py-3 px-3 font-semibold">Referrer</th>
                <th className="py-3 px-3 font-semibold">Code Used</th>
                <th className="py-3 px-3 font-semibold">{at(adminLang, 'status')}</th>
                <th className="py-3 px-4 font-semibold">Joined</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    ...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500 font-medium">
                    No matching referrals found
                  </td>
                </tr>
              ) : (
                items.map((r) => (
                  <tr key={r.referred_user_id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-bold text-slate-900">{r.referred_name}</td>
                    <td className="py-3 px-3 text-slate-500">{r.referred_email || r.referred_phone || '—'}</td>
                    <td className="py-3 px-3 font-semibold text-slate-800">{r.referrer_name}</td>
                    <td className="py-3 px-3 font-mono-num text-slate-600">{r.referrer_code}</td>
                    <td className="py-3 px-3 capitalize">{r.referred_status}</td>
                    <td className="py-3 px-4 font-mono-num text-slate-400">
                      {new Date(r.joined_at).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div>
            Page <strong className="text-slate-900">{page}</strong> of{' '}
            <strong className="text-slate-900">{totalPages}</strong> ·{' '}
            <span className="font-mono-num">{total}</span> record(s)
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// =========================================================================
// MODULE 15: COMMISSION MANAGEMENT
// =========================================================================
export function AdminCommissionsModule({
  adminLang,
  onNotify,
}: {
  adminLang: AdminLang;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [items, setItems] = useState<any[]>([]);

  useEffect(() => {
    apiFetch('/api/admin/commissions')
      .then((res) => setItems(res.items || []))
      .catch((e) => onNotify(e?.message || 'Unable to load commissions', true));
  }, [onNotify]);

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
              <th className="py-3 px-4 font-semibold">Agent</th>
              <th className="py-3 px-3 font-semibold">Tier</th>
              <th className="py-3 px-3 font-semibold text-right">Bet Amount</th>
              <th className="py-3 px-3 font-semibold text-right">Rate</th>
              <th className="py-3 px-3 font-semibold text-right">Commission</th>
              <th className="py-3 px-4 font-semibold">{at(adminLang, 'status')}</th>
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
              items.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-bold text-slate-900">{c.agentName || `#${c.agentUserId}`}</td>
                  <td className="py-3 px-3 font-mono-num">Tier {c.tier}</td>
                  <td className="py-3 px-3 text-right font-mono-num">
                    {formatCurrency(c.betAmount, 'USD', adminLang)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num">
                    {(parseFloat(c.commissionRate) * 100).toFixed(2)}%
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num font-bold text-emerald-700">
                    {formatCurrency(c.commissionAmount, 'USD', adminLang)}
                  </td>
                  <td className="py-3 px-4 uppercase text-[11px] font-semibold text-slate-600">{c.status}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// =========================================================================
// MODULE 16: GIFT CODES
// =========================================================================
export function AdminGiftCodesModule({
  adminLang,
  onNotify,
}: {
  adminLang: AdminLang;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const [data, setData] = useState<{ giftCodes: any[]; redemptions: any[] }>({ giftCodes: [], redemptions: [] });
  const [form, setForm] = useState({
    code: '',
    title: '',
    rewardAmount: 10,
    maxRedemptions: 100,
    minDepositRequired: 0,
    expiresInDays: 30,
  });

  const load = useCallback(async () => {
    const res = await apiFetch('/api/admin/promotions');
    setData({ giftCodes: res.giftCodes || [], redemptions: res.redemptions || [] });
  }, []);

  useEffect(() => {
    load().catch((e) => onNotify(e?.message || 'Unable to load gift codes', true));
  }, [load, onNotify]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/promotions', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          rewardAmount: Number(form.rewardAmount),
          maxRedemptions: Number(form.maxRedemptions),
          minDepositRequired: Number(form.minDepositRequired),
          expiresInDays: Number(form.expiresInDays),
        }),
      });
      onNotify('Gift code created.');
      setForm({ code: '', title: '', rewardAmount: 10, maxRedemptions: 100, minDepositRequired: 0, expiresInDays: 30 });
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Failed to create gift code', true);
    }
  };

  const handleToggle = async (id: number, isActive: boolean) => {
    try {
      await apiFetch(`/api/admin/promotions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      });
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to toggle gift code', true);
    }
  };

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleCreate}
        className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs grid grid-cols-1 sm:grid-cols-6 gap-2.5 text-xs items-end"
      >
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Code *</label>
          <input
            type="text"
            required
            placeholder="WINGO2026"
            value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
            className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 font-mono-num"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-[11px] text-slate-500 mb-1">Title *</label>
          <input
            type="text"
            required
            placeholder="Welcome Bonus"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Reward</label>
          <input
            type="number"
            min="1"
            value={form.rewardAmount}
            onChange={(e) => setForm({ ...form, rewardAmount: Number(e.target.value) })}
            className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 font-mono-num"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Max Uses</label>
          <input
            type="number"
            min="1"
            value={form.maxRedemptions}
            onChange={(e) => setForm({ ...form, maxRedemptions: Number(e.target.value) })}
            className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 font-mono-num"
          />
        </div>
        <button
          type="submit"
          className="h-9 px-4 rounded-lg bg-[#D92D20] text-white font-semibold inline-flex items-center justify-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" /> {at(adminLang, 'create')}
        </button>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <th className="py-3 px-4 font-semibold">Code</th>
                <th className="py-3 px-3 font-semibold">Title</th>
                <th className="py-3 px-3 font-semibold text-right">Reward</th>
                <th className="py-3 px-3 font-semibold text-right">Used / Max</th>
                <th className="py-3 px-3 font-semibold">{at(adminLang, 'status')}</th>
                <th className="py-3 px-4 font-semibold text-right">{at(adminLang, 'actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.giftCodes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    {at(adminLang, 'no_records')}
                  </td>
                </tr>
              ) : (
                data.giftCodes.map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono-num font-bold text-slate-900">{g.code}</td>
                    <td className="py-3 px-3">{g.title}</td>
                    <td className="py-3 px-3 text-right font-mono-num font-bold text-emerald-700">
                      {formatCurrency(g.rewardAmount, 'USD', adminLang)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num">
                      {g.redeemedCount} / {g.maxRedemptions}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-md font-semibold text-[11px] ${
                          g.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {g.isActive ? at(adminLang, 'active') : at(adminLang, 'disabled')}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggle(g.id, !g.isActive)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold"
                      >
                        {g.isActive ? 'Pause' : 'Enable'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// =========================================================================
// MODULE 17: PROMOTIONS CAMPAIGNS
// =========================================================================
export function AdminPromotionsModule({
  adminLang,
  onNotify,
}: {
  adminLang: AdminLang;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const emptyForm = {
    title: '',
    description: '',
    bonusType: 'fixed_referral_reward' as
      | 'fixed_referral_reward'
      | 'deposit_match'
      | 'cashback'
      | 'referral_boost'
      | 'event',
    bonusPercent: 0,
    minQualifyingAmount: 10,
    fixedRewardAmount: 5,
    rewardRecipient: 'referrer' as 'referrer' | 'referred_friend' | 'both',
    firstDepositOnly: true,
    oneRewardPerReferredFriend: true,
    startDate: '',
    expirationDate: '',
    active: true,
  };

  const [items, setItems] = useState<any[]>([]);
  const [sandboxRewards, setSandboxRewards] = useState<any[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);

  // Sandbox simulator form
  const [simCampaignId, setSimCampaignId] = useState<string>('');
  const [simReferrer, setSimReferrer] = useState('test_referrer');
  const [simReferred, setSimReferred] = useState('test_friend_01');
  const [simDeposit, setSimDeposit] = useState(20);
  const [simFirstDeposit, setSimFirstDeposit] = useState(true);
  const [simulating, setSimulating] = useState(false);

  const load = useCallback(async () => {
    const [campRes, sbxRes] = await Promise.all([
      apiFetch('/api/admin/campaigns'),
      apiFetch('/api/admin/campaigns/sandbox-rewards'),
    ]);
    const list = campRes.items || [];
    setItems(list);
    setSandboxRewards(sbxRes.items || []);
    if (list.length > 0 && !simCampaignId) {
      setSimCampaignId(list[0].id);
    }
  }, [simCampaignId]);

  useEffect(() => {
    load().catch((e) => onNotify(e?.message || 'Unable to load promotions', true));
  }, [load, onNotify]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      ...form,
      bonusPercent: Number(form.bonusPercent),
      minQualifyingAmount: Number(form.minQualifyingAmount),
      fixedRewardAmount: Number(form.fixedRewardAmount),
      startDate: form.startDate || null,
      expirationDate: form.expirationDate || null,
      realMoneyEnabled: false,
    };
    try {
      if (editingId) {
        await apiFetch(`/api/admin/campaigns/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify('Promotion campaign updated.');
        setEditingId(null);
      } else {
        await apiFetch('/api/admin/campaigns', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('Promotion campaign created.');
      }
      setForm(emptyForm);
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Failed to save campaign', true);
    }
  };

  const handleEdit = (c: any) => {
    setEditingId(c.id);
    setForm({
      title: c.title || '',
      description: c.description || '',
      bonusType: c.bonusType || 'fixed_referral_reward',
      bonusPercent: Number(c.bonusPercent ?? 0),
      minQualifyingAmount: Number(c.minQualifyingAmount ?? 0),
      fixedRewardAmount: Number(c.fixedRewardAmount ?? 0),
      rewardRecipient: c.rewardRecipient || 'referrer',
      firstDepositOnly: c.firstDepositOnly !== false,
      oneRewardPerReferredFriend: c.oneRewardPerReferredFriend !== false,
      startDate: c.startDate || '',
      expirationDate: c.expirationDate || '',
      active: Boolean(c.active),
    });
  };

  const handleToggle = async (id: string, active: boolean) => {
    try {
      await apiFetch(`/api/admin/campaigns/${id}`, { method: 'PATCH', body: JSON.stringify({ active }) });
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Failed to update status', true);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiFetch(`/api/admin/campaigns/${id}`, { method: 'DELETE' });
      if (editingId === id) {
        setEditingId(null);
        setForm(emptyForm);
      }
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Failed to delete campaign', true);
    }
  };

  const handleSimulateReward = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = simCampaignId || items[0]?.id;
    if (!targetId) {
      onNotify('Create an active campaign first to run a Sandbox test.', true);
      return;
    }
    setSimulating(true);
    try {
      const res = await apiFetch<any>(`/api/admin/campaigns/${targetId}/sandbox-simulate`, {
        method: 'POST',
        body: JSON.stringify({
          referrerUsername: simReferrer.trim(),
          referredUsername: simReferred.trim(),
          depositAmount: Number(simDeposit),
          isFirstDeposit: simFirstDeposit,
        }),
      });
      onNotify(`Sandbox virtual credit $${Number(res.rewardAmount).toFixed(2)} recorded (non-withdrawable).`);
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Sandbox reward simulation rejected.', true);
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Sandbox Test Mode Notice */}
      <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 font-medium">
        {at(adminLang, 'promo_sandbox_banner')}
      </div>

      {/* Create / Edit Promotion Campaign Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs space-y-4 text-xs"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_campaign_title')} *
            </label>
            <input
              type="text"
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Refer a Friend $5 Bonus"
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_campaign_type')}
            </label>
            <select
              value={form.bonusType}
              onChange={(e) => setForm({ ...form, bonusType: e.target.value as any })}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            >
              <option value="fixed_referral_reward">{at(adminLang, 'promo_type_fixed_ref')}</option>
              <option value="deposit_match">{at(adminLang, 'promo_type_deposit_match')}</option>
              <option value="cashback">{at(adminLang, 'promo_type_cashback')}</option>
              <option value="referral_boost">{at(adminLang, 'promo_type_referral_boost')}</option>
              <option value="event">{at(adminLang, 'promo_type_event')}</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_status')}
            </label>
            <select
              value={form.active ? 'active' : 'inactive'}
              onChange={(e) => setForm({ ...form, active: e.target.value === 'active' })}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            >
              <option value="active">{at(adminLang, 'promo_status_active')}</option>
              <option value="inactive">{at(adminLang, 'promo_status_inactive')}</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_min_deposit')}
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              required
              value={form.minQualifyingAmount}
              onChange={(e) => setForm({ ...form, minQualifyingAmount: Number(e.target.value) })}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_fixed_reward')}
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              required
              value={form.fixedRewardAmount}
              onChange={(e) => setForm({ ...form, fixedRewardAmount: Number(e.target.value) })}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_recipient')}
            </label>
            <select
              value={form.rewardRecipient}
              onChange={(e) => setForm({ ...form, rewardRecipient: e.target.value as any })}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            >
              <option value="referrer">{at(adminLang, 'promo_rec_referrer')}</option>
              <option value="referred_friend">{at(adminLang, 'promo_rec_referred')}</option>
              <option value="both">{at(adminLang, 'promo_rec_both')}</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_bonus_percent')}
            </label>
            <input
              type="number"
              min="0"
              max="100"
              step="0.1"
              value={form.bonusPercent}
              onChange={(e) => setForm({ ...form, bonusPercent: Number(e.target.value) })}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_start_date')}
            </label>
            <input
              type="date"
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_expiration_date')}
            </label>
            <input
              type="date"
              value={form.expirationDate}
              onChange={(e) => setForm({ ...form, expirationDate: e.target.value })}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            />
          </div>

          <div className="sm:col-span-2 flex flex-wrap items-center gap-5 pt-4">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.firstDepositOnly}
                onChange={(e) => setForm({ ...form, firstDepositOnly: e.target.checked })}
                className="rounded border-slate-300 text-[#D92D20]"
              />
              {at(adminLang, 'promo_first_deposit_only')}
            </label>
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.oneRewardPerReferredFriend}
                onChange={(e) => setForm({ ...form, oneRewardPerReferredFriend: e.target.checked })}
                className="rounded border-slate-300 text-[#D92D20]"
              />
              {at(adminLang, 'promo_one_per_friend')}
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px]">
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_description')} *
            </label>
            <input
              type="text"
              required
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="e.g. Sandbox fixed referral reward when referred friend completes first deposit"
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            />
          </div>
          {editingId && (
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setForm(emptyForm);
              }}
              className="h-9 px-3.5 rounded-lg border border-slate-200 text-slate-700 font-semibold cursor-pointer"
            >
              {at(adminLang, 'promo_cancel_edit')}
            </button>
          )}
          <button
            type="submit"
            className="h-9 px-4 rounded-lg bg-[#D92D20] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />{' '}
            {editingId ? at(adminLang, 'promo_save_changes') : at(adminLang, 'create')}
          </button>
        </div>
      </form>

      {/* Configured Campaigns Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {items.length === 0 ? (
          <div className="md:col-span-2 bg-white rounded-2xl p-10 text-center text-xs text-slate-400 border border-slate-200/80">
            {at(adminLang, 'no_records')}
          </div>
        ) : (
          items.map((c) => (
            <div key={c.id} className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">{c.title}</span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                      SANDBOX
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">{c.description}</div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                    c.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {c.active ? at(adminLang, 'active') : at(adminLang, 'disabled')}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600 bg-slate-50 rounded-xl p-2.5">
                <div>
                  {at(adminLang, 'promo_min_deposit')}:{' '}
                  <strong className="font-mono-num">${Number(c.minQualifyingAmount ?? 0).toFixed(2)}</strong>
                </div>
                <div>
                  {at(adminLang, 'promo_fixed_reward')}:{' '}
                  <strong className="font-mono-num text-[#D92D20]">
                    ${Number(c.fixedRewardAmount ?? 0).toFixed(2)}
                  </strong>
                </div>
                <div>
                  {at(adminLang, 'promo_recipient')}: <strong>{c.rewardRecipient || 'referrer'}</strong>
                </div>
                <div>
                  {at(adminLang, 'promo_first_deposit_only')}:{' '}
                  <strong>{c.firstDepositOnly !== false ? 'Yes' : 'No'}</strong> ·{' '}
                  {at(adminLang, 'promo_one_per_friend')}:{' '}
                  <strong>{c.oneRewardPerReferredFriend !== false ? 'Yes' : 'No'}</strong>
                </div>
                {(c.startDate || c.expirationDate) && (
                  <div className="col-span-2 text-slate-500">
                    {c.startDate || '...'} → {c.expirationDate || '...'}
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                <span className="font-mono text-[11px] text-slate-500">
                  {c.bonusType} {c.bonusPercent > 0 ? `· ${c.bonusPercent}%` : ''}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleEdit(c)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold cursor-pointer"
                  >
                    {at(adminLang, 'promo_edit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggle(c.id, !c.active)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold cursor-pointer"
                  >
                    {c.active ? 'Disable' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(c.id)}
                    className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Sandbox Simulator & Auditable Reward History */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">{at(adminLang, 'promo_sim_title')}</h3>
          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold">
            {at(adminLang, 'promo_non_withdrawable')}
          </span>
        </div>

        <form onSubmit={handleSimulateReward} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div className="lg:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_campaign_title')}
            </label>
            <select
              value={simCampaignId || items[0]?.id || ''}
              onChange={(e) => setSimCampaignId(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            >
              {items.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} (${Number(c.fixedRewardAmount ?? 0).toFixed(2)})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_sim_referrer')}
            </label>
            <input
              type="text"
              required
              value={simReferrer}
              onChange={(e) => setSimReferrer(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_sim_referred')}
            </label>
            <input
              type="text"
              required
              value={simReferred}
              onChange={(e) => setSimReferred(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {at(adminLang, 'promo_sim_deposit')}
            </label>
            <input
              type="number"
              min="1"
              step="0.01"
              required
              value={simDeposit}
              onChange={(e) => setSimDeposit(Number(e.target.value))}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={simFirstDeposit}
                onChange={(e) => setSimFirstDeposit(e.target.checked)}
              />
              {at(adminLang, 'promo_sim_first_dep')}
            </label>
            <button
              type="submit"
              disabled={simulating || items.length === 0}
              className="h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold disabled:opacity-50 cursor-pointer"
            >
              {simulating ? '...' : at(adminLang, 'promo_sim_btn')}
            </button>
          </div>
        </form>

        <div className="space-y-2 pt-2">
          <div className="font-bold text-slate-800">{at(adminLang, 'promo_history_title')}</div>
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="py-2 px-3">Campaign</th>
                  <th className="py-2 px-3">Referrer</th>
                  <th className="py-2 px-3">Referred Friend</th>
                  <th className="py-2 px-3">Recipient</th>
                  <th className="py-2 px-3 text-right">Deposit</th>
                  <th className="py-2 px-3 text-right">Virtual Reward</th>
                  <th className="py-2 px-3">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sandboxRewards.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-slate-400">
                      {at(adminLang, 'no_records')}
                    </td>
                  </tr>
                )}
                {sandboxRewards.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 px-3 font-semibold text-slate-900">{r.campaignTitle}</td>
                    <td className="py-2 px-3">{r.referrerUsername}</td>
                    <td className="py-2 px-3">{r.referredUsername}</td>
                    <td className="py-2 px-3">
                      <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold">
                        {r.recipientUsername} ({r.recipientRole})
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right font-mono-num">${Number(r.depositAmount).toFixed(2)}</td>
                    <td className="py-2 px-3 text-right font-mono-num font-bold text-emerald-700">
                      +${Number(r.rewardAmount).toFixed(2)}{' '}
                      <span className="text-[10px] text-amber-700">(VIRTUAL)</span>
                    </td>
                    <td className="py-2 px-3 text-slate-500">{new Date(r.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
