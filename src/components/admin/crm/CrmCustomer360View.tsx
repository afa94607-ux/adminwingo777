import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bot,
  CheckCircle2,
  Clock,
  FileText,
  Headphones,
  Plus,
  Shield,
  Tag,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, formatCurrency } from '../../../lib/api';
import type { AdminLang } from '../adminI18n';
import { crmT } from './crmI18n';
import { CrmAssistantPanel } from './CrmAssistantPanel';

type CenterTab = 'overview' | 'finance' | 'activity' | 'support' | 'notes' | 'verification' | 'charts';

export function CrmCustomer360View({
  adminLang,
  customerId,
  staffList,
  canWrite,
  onNotify,
  hideAssistantSidebar = false,
}: {
  adminLang: AdminLang;
  customerId: number | null;
  staffList: any[];
  canWrite: boolean;
  onNotify: (msg: string, isError?: boolean) => void;
  hideAssistantSidebar?: boolean;
}) {
  const s = crmT(adminLang);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [centerTab, setCenterTab] = useState<CenterTab>('overview');
  const [assistantOpen, setAssistantOpen] = useState(true);

  const [newTag, setNewTag] = useState('');
  const [assignStaffId, setAssignStaffId] = useState<string>('');
  const [noteCategory, setNoteCategory] = useState('general');
  const [noteContent, setNoteContent] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDue, setTaskDue] = useState('');

  const load = useCallback(async () => {
    if (!customerId) return;
    setLoading(true);
    try {
      const res = await apiFetch(`/api/admin/crm/customers/${customerId}/360`);
      setData(res);
      setAssignStaffId(res.profile?.assignedStaff?.id ? String(res.profile.assignedStaff.id) : '');
    } catch (err: any) {
      onNotify(err?.message || 'Unable to load Customer 360° profile', true);
    } finally {
      setLoading(false);
    }
  }, [customerId, onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  if (!customerId) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-10 text-center text-sm text-slate-500">
        {s.selectCustomerPrompt}
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-10 text-center text-sm text-slate-500">
        Loading Customer 360°...
      </div>
    );
  }

  if (!data?.profile) return null;

  const { profile, finance, notes = [], tasks = [], tickets = [], timeline = [], alerts = [] } = data;

  const handleAddTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTag.trim()) return;
    try {
      await apiFetch(`/api/admin/crm/customers/${customerId}/tags`, {
        method: 'POST',
        body: JSON.stringify({ tag: newTag.trim(), category: 'custom' }),
      });
      setNewTag('');
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Failed to add tag', true);
    }
  };

  const handleRemoveTag = async (tag: string) => {
    try {
      await apiFetch(`/api/admin/crm/customers/${customerId}/tags/${encodeURIComponent(tag)}`, {
        method: 'DELETE',
      });
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Failed to remove tag', true);
    }
  };

  const handleAssignStaff = async () => {
    try {
      await apiFetch(`/api/admin/crm/customers/${customerId}/assign`, {
        method: 'PUT',
        body: JSON.stringify({
          assignedStaffId: assignStaffId ? parseInt(assignStaffId, 10) : null,
        }),
      });
      onNotify('Customer staff assignment updated.');
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Failed to assign staff', true);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteContent.trim()) return;
    try {
      await apiFetch(`/api/admin/crm/customers/${customerId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ category: noteCategory, content: noteContent.trim() }),
      });
      setNoteContent('');
      onNotify('Customer note saved.');
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Failed to save note', true);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    try {
      await apiFetch('/api/admin/crm/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: taskTitle.trim(),
          userId: customerId,
          dueAt: taskDue || undefined,
          priority: 'normal',
        }),
      });
      setTaskTitle('');
      setTaskDue('');
      onNotify('Follow-up task created.');
      await load();
    } catch (err: any) {
      onNotify(err?.message || 'Failed to create task', true);
    }
  };

  const chartData = finance
    ? [
        { name: 'Completed Deposits', amount: parseFloat(finance.totalCompletedDeposits || '0') },
        { name: 'Real Withdrawals', amount: parseFloat(finance.totalCompletedWithdrawalsReal || '0') },
        { name: 'Sandbox Withdrawals', amount: parseFloat(finance.totalCompletedWithdrawalsSandbox || '0') },
        { name: 'Pending Withdrawals', amount: parseFloat(finance.pendingWithdrawals || '0') },
      ]
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-display font-bold text-slate-900">
          {s.customer360Title} — {profile.username} (#{profile.id})
        </h2>
        {!assistantOpen && (
          <button
            type="button"
            onClick={() => setAssistantOpen(true)}
            className="h-8 px-3 rounded-lg bg-[#D92D20] text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Bot className="w-3.5 h-3.5" />
            <span>{s.expandPanel}</span>
          </button>
        )}
      </div>

      {/* 3-Column Enterprise CRM Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT PANEL: Profile, Contact, Status, Assignment, Tags */}
        <div className="xl:col-span-3 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 space-y-3 text-xs">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
              <div className="w-11 h-11 rounded-xl bg-orange-50 text-[#D92D20] font-display font-extrabold flex items-center justify-center text-base">
                {String(profile.username || 'U').slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="font-bold text-sm text-slate-900 truncate">{profile.username}</div>
                <div className="text-[11px] text-slate-500 font-mono-num">
                  ID: #{profile.id} · {profile.countryCode || '—'}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Email (Masked)</span>
                <span className="font-mono-num font-semibold text-slate-800">{profile.emailMasked}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Phone (Masked)</span>
                <span className="font-mono-num font-semibold text-slate-800">{profile.phoneMasked}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Status</span>
                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold uppercase text-[10px]">
                  {profile.status}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Verification</span>
                <span
                  className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] ${
                    profile.isVerified ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {profile.isVerified ? 'Verified' : 'Unverified'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Registered</span>
                <span className="text-slate-700">{new Date(profile.createdAt).toLocaleDateString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Last Login</span>
                <span className="text-slate-700">
                  {profile.lastLoginAt ? new Date(profile.lastLoginAt).toLocaleString() : '—'}
                </span>
              </div>
            </div>

            {/* Assigned Staff */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="font-bold text-slate-700 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-[#D92D20]" />
                <span>{s.assignedStaff}</span>
              </div>
              <div className="flex gap-1.5">
                <select
                  value={assignStaffId}
                  onChange={(e) => setAssignStaffId(e.target.value)}
                  disabled={!canWrite}
                  className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                >
                  <option value="">{s.unassigned}</option>
                  {staffList.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.displayName || st.username} ({st.role})
                    </option>
                  ))}
                </select>
                {canWrite && (
                  <button
                    type="button"
                    onClick={handleAssignStaff}
                    className="h-8 px-2.5 rounded-lg bg-slate-900 text-white font-semibold shrink-0"
                  >
                    {s.assignStaffBtn}
                  </button>
                )}
              </div>
            </div>

            {/* Tags & Groups */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="font-bold text-slate-700 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-[#D92D20]" />
                <span>{s.tagsGroups}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(profile.tags || []).map((t: any) => (
                  <span
                    key={t.tag}
                    className="px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200 text-[#B90808] text-[10px] font-semibold inline-flex items-center gap-1"
                  >
                    <span>{t.tag}</span>
                    {canWrite && (
                      <button type="button" onClick={() => handleRemoveTag(t.tag)} aria-label="Remove tag">
                        <X className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
              {canWrite && (
                <form onSubmit={handleAddTag} className="flex gap-1.5">
                  <input
                    type="text"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    placeholder={s.addTagPlaceholder}
                    className="flex-1 h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                  />
                  <button type="submit" className="h-8 px-2.5 rounded-lg bg-[#D92D20] text-white font-semibold">
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>

        {/* CENTER PANEL: Multi-Tab Workspace */}
        <div className={`${assistantOpen ? 'xl:col-span-6' : 'xl:col-span-9'} bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden`}>
          <div className="px-3 pt-3 border-b border-slate-100 flex flex-wrap gap-1 text-xs">
            {(
              [
                ['overview', s.tabOverview, Shield],
                ['finance', s.tabFinance, Wallet],
                ['activity', s.tabActivity, Activity],
                ['support', s.tabSupport, Headphones],
                ['notes', s.tabNotes, FileText],
                ['verification', s.tabVerification, CheckCircle2],
                ['charts', s.tabCharts, Clock],
              ] as [CenterTab, string, any][]
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCenterTab(id)}
                className={`px-3 py-2 rounded-t-xl font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors ${
                  centerTab === id
                    ? 'border-[#D92D20] text-[#D92D20] bg-orange-50/40'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="p-4 space-y-4 text-xs">
            {centerTab === 'overview' && (
              <div className="space-y-4">
                {finance ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100">
                      <div className="text-slate-500">Completed Deposits</div>
                      <div className="font-mono-num font-bold text-emerald-700 text-sm mt-0.5">
                        {formatCurrency(finance.totalCompletedDeposits, 'USD', adminLang)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-100">
                      <div className="text-slate-500">Real Withdrawals</div>
                      <div className="font-mono-num font-bold text-[#D92D20] text-sm mt-0.5">
                        {formatCurrency(finance.totalCompletedWithdrawalsReal, 'USD', adminLang)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-100">
                      <div className="text-slate-500">Sandbox Withdrawals</div>
                      <div className="font-mono-num font-bold text-amber-800 text-sm mt-0.5">
                        {formatCurrency(finance.totalCompletedWithdrawalsSandbox, 'USD', adminLang)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-slate-500">Available Balance</div>
                      <div className="font-mono-num font-bold text-slate-900 text-sm mt-0.5">
                        {formatCurrency(finance.availableBalance, 'USD', adminLang)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-slate-500">Reserved Balance</div>
                      <div className="font-mono-num font-bold text-slate-900 text-sm mt-0.5">
                        {formatCurrency(finance.reservedBalance, 'USD', adminLang)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-slate-500">Transactions</div>
                      <div className="font-mono-num font-bold text-slate-900 text-sm mt-0.5">
                        {finance.transactionCount}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-600">
                    {s.financeRestricted}
                  </div>
                )}

                <div>
                  <div className="font-bold text-slate-800 mb-2">Recent Activity</div>
                  <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl max-h-64 overflow-y-auto">
                    {timeline.slice(0, 12).map((ev: any, idx: number) => (
                      <div key={idx} className="px-3 py-2 flex justify-between gap-2">
                        <div>
                          <span className="font-semibold text-slate-800">{ev.title}</span>
                          {ev.ref && <span className="text-slate-500"> · {ev.ref}</span>}
                        </div>
                        <span className="text-[11px] text-slate-400 whitespace-nowrap">
                          {new Date(ev.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {centerTab === 'finance' && (
              <div className="space-y-4">
                {!finance ? (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                    {s.financeRestricted}
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="p-3 rounded-xl border border-slate-200 space-y-1">
                        <div className="font-bold text-slate-700">Masked Bank Accounts ({finance.bankAccounts.length})</div>
                        {finance.bankAccounts.length === 0 ? (
                          <div className="text-slate-400">{s.noRecords}</div>
                        ) : (
                          finance.bankAccounts.map((b: any) => (
                            <div key={b.id} className="font-mono-num text-slate-700">
                              {b.bankName} ({b.countryCode} · {b.currency}) — {b.accountNumberMasked}
                            </div>
                          ))
                        )}
                      </div>
                      <div className="p-3 rounded-xl border border-slate-200 space-y-1">
                        <div className="font-bold text-slate-700">Masked USDT (TRC20) Wallets ({finance.usdtWallets.length})</div>
                        {finance.usdtWallets.length === 0 ? (
                          <div className="text-slate-400">{s.noRecords}</div>
                        ) : (
                          finance.usdtWallets.map((u: any) => (
                            <div key={u.id} className="font-mono-num text-slate-700">
                              {u.network}: {u.walletAddressMasked} ({u.verificationStatus})
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="font-bold text-slate-800 mb-1.5">Deposits ({finance.deposits.length})</div>
                      <div className="border border-slate-100 rounded-xl overflow-x-auto max-h-48">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-slate-500">
                            <tr>
                              <th className="py-2 px-3">Ref</th>
                              <th className="py-2 px-3">Method</th>
                              <th className="py-2 px-3 text-right">Amount</th>
                              <th className="py-2 px-3">Status</th>
                              <th className="py-2 px-3">Date</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {finance.deposits.map((d: any) => (
                              <tr key={d.id}>
                                <td className="py-2 px-3 font-mono-num font-bold">{d.orderRef}</td>
                                <td className="py-2 px-3">{d.channelLabel || d.channelCode}</td>
                                <td className="py-2 px-3 text-right font-mono-num">{d.amount}</td>
                                <td className="py-2 px-3 uppercase font-semibold">{d.status}</td>
                                <td className="py-2 px-3">{new Date(d.createdAt).toLocaleString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div>
                      <div className="font-bold text-slate-800 mb-1.5">Withdrawals ({finance.withdrawals.length})</div>
                      <div className="border border-slate-100 rounded-xl overflow-x-auto max-h-48">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-slate-500">
                            <tr>
                              <th className="py-2 px-3">Ref</th>
                              <th className="py-2 px-3">Method</th>
                              <th className="py-2 px-3">Destination</th>
                              <th className="py-2 px-3 text-right">Amount</th>
                              <th className="py-2 px-3">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {finance.withdrawals.map((w: any) => (
                              <tr key={w.id}>
                                <td className="py-2 px-3 font-mono-num font-bold">
                                  {w.orderRef} {w.isSandbox ? '(Sandbox)' : '(Real)'}
                                </td>
                                <td className="py-2 px-3">{w.method}</td>
                                <td className="py-2 px-3 font-mono-num">{w.destinationMasked || '****'}</td>
                                <td className="py-2 px-3 text-right font-mono-num">{w.amount}</td>
                                <td className="py-2 px-3 uppercase font-semibold">{w.status}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {centerTab === 'activity' && (
              <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl max-h-96 overflow-y-auto">
                {timeline.length === 0 ? (
                  <div className="p-6 text-center text-slate-400">{s.noRecords}</div>
                ) : (
                  timeline.map((ev: any, idx: number) => (
                    <div key={idx} className="px-3 py-2.5 flex justify-between gap-2">
                      <div>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold uppercase mr-2">
                          {ev.type}
                        </span>
                        <span className="font-semibold text-slate-800">{ev.title}</span>
                        {ev.ref && <span className="text-slate-500"> · {ev.ref}</span>}
                      </div>
                      <span className="text-[11px] text-slate-400 whitespace-nowrap">
                        {new Date(ev.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}

            {centerTab === 'support' && (
              <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
                {tickets.length === 0 ? (
                  <div className="p-6 text-center text-slate-400">{s.noRecords}</div>
                ) : (
                  tickets.map((t: any) => (
                    <div key={t.id} className="p-3 space-y-1">
                      <div className="flex justify-between">
                        <span className="font-mono-num font-bold text-slate-900">
                          {t.ticketRef} — {t.subject}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-orange-50 text-[#D92D20] text-[10px] font-bold uppercase">
                          {t.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Category: {t.category} · Priority: {t.priority} · {new Date(t.createdAt).toLocaleString()}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {centerTab === 'notes' && (
              <div className="space-y-3">
                {canWrite && (
                  <form onSubmit={handleAddNote} className="space-y-2 border border-slate-200 rounded-xl p-3 bg-slate-50">
                    <div className="flex items-center justify-between gap-2">
                      <select
                        value={noteCategory}
                        onChange={(e) => setNoteCategory(e.target.value)}
                        className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs"
                      >
                        <option value="general">General</option>
                        <option value="support">Support</option>
                        <option value="verification">Verification</option>
                        <option value="payment_inquiry">Payment Inquiry</option>
                        <option value="account_protection">Account Protection</option>
                      </select>
                      <button type="submit" className="h-8 px-4 rounded-lg bg-[#D92D20] text-white font-semibold">
                        {s.addNoteBtn}
                      </button>
                    </div>
                    <textarea
                      value={noteContent}
                      onChange={(e) => setNoteContent(e.target.value)}
                      placeholder={s.addNotePlaceholder}
                      rows={2}
                      className="w-full p-2.5 rounded-lg bg-white border border-slate-200 text-xs"
                    />
                  </form>
                )}

                <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
                  {notes.length === 0 ? (
                    <div className="p-6 text-center text-slate-400">{s.noRecords}</div>
                  ) : (
                    notes.map((n: any) => (
                      <div key={n.id} className="p-3 space-y-1">
                        <div className="flex justify-between text-[11px]">
                          <span className="font-bold text-slate-800">
                            {n.staffName} <span className="text-[#D92D20]">[{n.category}]</span>
                          </span>
                          <span className="text-slate-400">{new Date(n.createdAt).toLocaleString()}</span>
                        </div>
                        <p className="text-slate-700 whitespace-pre-wrap">{n.content}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {centerTab === 'verification' && (
              <div className="space-y-2 border border-slate-100 rounded-xl p-4">
                <div className="flex justify-between">
                  <span className="text-slate-500">Email Verification</span>
                  <span className="font-bold">{profile.isVerified ? 'Verified' : 'Pending'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Age Confirmation</span>
                  <span className="font-bold">{profile.ageConfirmed ? 'Confirmed' : 'Unconfirmed'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Ledger Reconciliation</span>
                  <span className="font-bold">
                    {finance?.reconciliation
                      ? finance.reconciliation.isReconciled
                        ? 'Reconciled (0 discrepancy)'
                        : `Discrepancy: ${finance.reconciliation.discrepancy}`
                      : 'Finance Role Required'}
                  </span>
                </div>
              </div>
            )}

            {centerTab === 'charts' && (
              <div className="h-64 w-full border border-slate-100 rounded-xl p-3">
                {finance ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="amount" fill="#F04420" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-slate-400">{s.financeRestricted}</div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT PANEL: Collapsible CRM Assistant + Follow-up Tasks */}
        {assistantOpen && (
          <div className="xl:col-span-3 space-y-4">
            {!hideAssistantSidebar && (
              <CrmAssistantPanel
                adminLang={adminLang}
                customerId={customerId}
                alerts={alerts}
                onCollapse={() => setAssistantOpen(false)}
              />
            )}

            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 space-y-3 text-xs">
              <div className="font-bold text-slate-800 flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-[#D92D20]" />
                <span>{s.tasksTitle} ({tasks.length})</span>
              </div>
              {canWrite && (
                <form onSubmit={handleCreateTask} className="space-y-2 border-b border-slate-100 pb-3">
                  <input
                    type="text"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder={s.newTaskTitle}
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                  />
                  <div className="flex gap-1.5">
                    <input
                      type="date"
                      value={taskDue}
                      onChange={(e) => setTaskDue(e.target.value)}
                      className="flex-1 h-8 px-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                    />
                    <button type="submit" className="h-8 px-3 rounded-lg bg-slate-900 text-white font-semibold">
                      {s.createTaskBtn}
                    </button>
                  </div>
                </form>
              )}
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {tasks.length === 0 ? (
                  <div className="text-slate-400 text-center py-3">{s.noRecords}</div>
                ) : (
                  tasks.map((t: any) => (
                    <div key={t.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                      <div className="font-semibold text-slate-900">{t.title}</div>
                      <div className="text-[10px] text-slate-500">
                        {t.taskRef} · {t.status} {t.dueAt ? `· Due ${new Date(t.dueAt).toLocaleDateString()}` : ''}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
