import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bot,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, formatCurrency } from '../../../lib/api';
import type { AdminLang } from '../adminI18n';
import { crmT } from './crmI18n';
import { CrmAssistantPanel } from './CrmAssistantPanel';
import { CrmCustomer360View } from './CrmCustomer360View';

export type CrmModuleId =
  | 'crm_dashboard'
  | 'crm_customers'
  | 'crm_new_customers'
  | 'crm_customer_360'
  | 'crm_activity'
  | 'crm_financial_reports'
  | 'crm_groups'
  | 'crm_support'
  | 'crm_tickets'
  | 'crm_assignments'
  | 'crm_tasks'
  | 'crm_notes'
  | 'crm_compliance'
  | 'crm_analytics'
  | 'crm_assistant'
  | 'crm_audit'
  | 'crm_settings';

interface CrmPrefs {
  chartType: 'bar' | 'line' | 'area';
  showKpis: boolean;
  showCharts: boolean;
  showTickets: boolean;
  showAssistant: boolean;
}

const DEFAULT_PREFS: CrmPrefs = {
  chartType: 'bar',
  showKpis: true,
  showCharts: true,
  showTickets: true,
  showAssistant: true,
};

const SYSTEM_GROUPS = [
  'newly_registered',
  'verified',
  'verification_pending',
  'active_account',
  'suspended_account',
  'support_required',
  'payment_inquiry',
  'account_protection_review',
  'self_excluded',
];

function exportCsv(filename: string, headers: string[], rows: unknown[][]) {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function exportExcel(filename: string, sheetName: string, headers: string[], rows: unknown[][]) {
  const esc = (v: unknown) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const rowXml = (cells: unknown[]) =>
    `<Row>${cells.map((c) => `<Cell><Data ss:Type="String">${esc(c)}</Data></Cell>`).join('')}</Row>`;
  const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="${esc(sheetName)}"><Table>${rowXml(headers)}${rows.map(rowXml).join('')}</Table></Worksheet></Workbook>`;
  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function CrmWorkspace({
  moduleId,
  adminLang,
  currentUserRole,
  onNavigateModule,
  onNotify,
  hideAssistantSidebar = false,
  initialCustomerId = null,
}: {
  moduleId: CrmModuleId;
  adminLang: AdminLang;
  currentUserRole: string;
  onNavigateModule: (id: CrmModuleId) => void;
  onNotify: (msg: string, isError?: boolean) => void;
  hideAssistantSidebar?: boolean;
  initialCustomerId?: number | null;
}) {
  const s = crmT(adminLang);
  const canWrite = currentUserRole !== 'read_only';
  const isSuperAdmin = currentUserRole === 'super_admin';

  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(initialCustomerId);

  useEffect(() => {
    if (initialCustomerId != null) {
      setSelectedCustomerId(initialCustomerId);
    }
  }, [initialCustomerId]);
  const [overview, setOverview] = useState<any>(null);
  const [customers, setCustomers] = useState<any[]>([]);
  const [customerTotal, setCustomerTotal] = useState(0);
  const [customerPage, setCustomerPage] = useState(1);
  const [customerSearch, setCustomerSearch] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [staffList, setStaffList] = useState<any[]>([]);
  const [tickets, setTickets] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [activity, setActivity] = useState<any[]>([]);
  const [compliance, setCompliance] = useState<any>(null);
  const [auditItems, setAuditItems] = useState<any[]>([]);
  const [crmSettingsMap, setCrmSettingsMap] = useState<Record<string, any>>({});
  const [prefs, setPrefs] = useState<CrmPrefs>(DEFAULT_PREFS);
  const [customizing, setCustomizing] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(false);

  // Task creation modal/inline state
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskUserId, setNewTaskUserId] = useState('');
  const [newTaskStaffId, setNewTaskStaffId] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState('normal');

  const logAndExport = async (
    reportType: string,
    format: 'csv' | 'excel',
    headers: string[],
    rows: unknown[][]
  ) => {
    try {
      await apiFetch('/api/admin/crm/exports/log', {
        method: 'POST',
        body: JSON.stringify({ reportType, format, rowCount: rows.length }),
      });
      if (format === 'csv') exportCsv(`wingo-crm-${reportType}.csv`, headers, rows);
      else exportExcel(`wingo-crm-${reportType}.xls`, reportType, headers, rows);
      onNotify(`Exported ${rows.length} ${reportType} record(s).`);
    } catch (err: any) {
      onNotify(err?.message || 'Export not permitted', true);
    }
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('from', dateFrom);
      if (dateTo) qs.set('to', dateTo);

      const custQs = new URLSearchParams({
        page: String(customerPage),
        pageSize: '12',
      });
      if (customerSearch.trim()) custQs.set('search', customerSearch.trim());
      if (moduleId === 'crm_new_customers') custQs.set('newOnly', 'true');
      if (tagFilter) custQs.set('tag', tagFilter);
      if (dateFrom) custQs.set('from', dateFrom);
      if (dateTo) custQs.set('to', dateTo);

      const [ovRes, stRes, cuRes, tkRes, tsRes] = await Promise.all([
        apiFetch(`/api/admin/crm/overview?${qs.toString()}`),
        apiFetch('/api/admin/crm/staff'),
        apiFetch(`/api/admin/crm/customers?${custQs.toString()}`),
        apiFetch('/api/admin/crm/tickets'),
        apiFetch('/api/admin/crm/tasks'),
      ]);

      setOverview(ovRes);
      setStaffList(stRes.items || []);
      setCustomers(cuRes.items || []);
      setCustomerTotal(cuRes.total || 0);
      setTickets(tkRes.items || []);
      setTasks(tsRes.items || []);
      if (!selectedCustomerId && cuRes.items?.length) {
        setSelectedCustomerId(cuRes.items[0].id);
      }

      if (moduleId === 'crm_dashboard') {
        const prefRes = await apiFetch('/api/admin/crm/preferences').catch(() => null);
        if (prefRes?.preferences) setPrefs({ ...DEFAULT_PREFS, ...prefRes.preferences });
      }
      if (moduleId === 'crm_activity') {
        const act = await apiFetch('/api/admin/crm/activity');
        setActivity(act.items || []);
      }
      if (moduleId === 'crm_compliance') {
        const cmp = await apiFetch('/api/admin/crm/risk-compliance');
        setCompliance(cmp);
      }
      if (moduleId === 'crm_audit') {
        const aud = await apiFetch('/api/admin/crm/audit-logs');
        setAuditItems(aud.items || []);
      }
      if (moduleId === 'crm_settings' && isSuperAdmin) {
        const stg = await apiFetch('/api/admin/crm/settings');
        setCrmSettingsMap(stg.settings || {});
      }
    } catch (err: any) {
      onNotify(err?.message || 'Unable to load CRM module', true);
    } finally {
      setLoading(false);
    }
  }, [moduleId, customerPage, customerSearch, tagFilter, dateFrom, dateTo, isSuperAdmin, onNotify, selectedCustomerId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openCustomer360 = (id: number) => {
    setSelectedCustomerId(id);
    onNavigateModule('crm_customer_360');
  };

  const savePreferences = async (next: CrmPrefs) => {
    setPrefs(next);
    try {
      await apiFetch('/api/admin/crm/preferences', {
        method: 'PUT',
        body: JSON.stringify({ preferences: next }),
      });
      onNotify('Dashboard layout saved.');
    } catch (err: any) {
      onNotify(err?.message || 'Unable to save layout', true);
    }
  };

  const handleUpdateTicket = async (id: number, updates: Record<string, unknown>) => {
    try {
      await apiFetch(`/api/admin/crm/tickets/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      });
      onNotify('Support ticket updated.');
      await loadData();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to update ticket', true);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    try {
      await apiFetch('/api/admin/crm/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: newTaskTitle.trim(),
          userId: newTaskUserId ? parseInt(newTaskUserId, 10) : null,
          assignedStaffId: newTaskStaffId ? parseInt(newTaskStaffId, 10) : null,
          priority: newTaskPriority,
          dueAt: newTaskDue || undefined,
        }),
      });
      setNewTaskTitle('');
      setNewTaskUserId('');
      setNewTaskDue('');
      onNotify('Task created.');
      await loadData();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to create task', true);
    }
  };

  const handleUpdateTask = async (id: number, status: string) => {
    try {
      await apiFetch(`/api/admin/crm/tasks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onNotify('Task status updated.');
      await loadData();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to update task', true);
    }
  };

  const k = overview?.kpis || {};
  const series = overview?.timeSeries || [];

  const renderDashboardCharts = () => {
    if (prefs.chartType === 'line') {
      return (
        <LineChart data={series}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
          <XAxis dataKey="date" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Line type="monotone" dataKey="completedDeposits" name="Completed Deposits" stroke="#10B981" strokeWidth={2} />
          <Line type="monotone" dataKey="completedWithdrawalsReal" name="Real Withdrawals" stroke="#EF4444" strokeWidth={2} />
          <Line type="monotone" dataKey="completedWithdrawalsSandbox" name="Sandbox Withdrawals" stroke="#F59E0B" strokeWidth={2} />
        </LineChart>
      );
    }
    if (prefs.chartType === 'area') {
      return (
        <AreaChart data={series}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
          <XAxis dataKey="date" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Area type="monotone" dataKey="completedDeposits" name="Completed Deposits" fill="#10B981" fillOpacity={0.25} stroke="#10B981" />
          <Area type="monotone" dataKey="completedWithdrawalsReal" name="Real Withdrawals" fill="#EF4444" fillOpacity={0.25} stroke="#EF4444" />
          <Area type="monotone" dataKey="completedWithdrawalsSandbox" name="Sandbox Withdrawals" fill="#F59E0B" fillOpacity={0.25} stroke="#F59E0B" />
        </AreaChart>
      );
    }
    return (
      <BarChart data={series}>
        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
        <YAxis tick={{ fontSize: 11 }} />
        <Tooltip />
        <Legend wrapperStyle={{ fontSize: 11 }} />
        <Bar dataKey="completedDeposits" name="Completed Deposits" fill="#10B981" radius={[4, 4, 0, 0]} />
        <Bar dataKey="completedWithdrawalsReal" name="Real Withdrawals" fill="#EF4444" radius={[4, 4, 0, 0]} />
        <Bar dataKey="completedWithdrawalsSandbox" name="Sandbox Withdrawals" fill="#F59E0B" radius={[4, 4, 0, 0]} />
      </BarChart>
    );
  };

  if (moduleId === 'crm_customer_360') {
    return (
      <CrmCustomer360View
        adminLang={adminLang}
        customerId={selectedCustomerId}
        staffList={staffList}
        canWrite={canWrite}
        onNotify={onNotify}
        hideAssistantSidebar={hideAssistantSidebar}
      />
    );
  }

  if (moduleId === 'crm_assistant') {
    return (
      <div className="max-w-3xl">
        <CrmAssistantPanel adminLang={adminLang} customerId={selectedCustomerId || undefined} />
      </div>
    );
  }

  return (
    <div className="space-y-5 text-xs">
      {!canWrite && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2 text-amber-900 font-semibold">
          {s.readOnlyNotice}
        </div>
      )}

      {/* Top Toolbar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-display font-bold text-slate-900">{s.titleDashboard}</h2>
          <p className="text-xs text-slate-500">{s.subtitleDashboard}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50"
          />
          <span className="text-slate-400">–</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50"
          />
          {moduleId === 'crm_dashboard' && (
            <button
              type="button"
              onClick={() => setCustomizing((v) => !v)}
              className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-semibold inline-flex items-center gap-1"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{s.customizeWorkspace}</span>
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={loadData}
            className="h-8 px-3 rounded-lg bg-[#D92D20] text-white font-semibold inline-flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{s.refresh}</span>
          </button>
        </div>
      </div>

      {/* Workspace Customizer */}
      {moduleId === 'crm_dashboard' && customizing && (
        <div className="bg-white rounded-2xl p-4 border border-orange-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-slate-800">{s.customizeWorkspace}</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => savePreferences(DEFAULT_PREFS)}
                className="h-8 px-3 rounded-lg border border-slate-200 inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> {s.resetLayout}
              </button>
              <button
                type="button"
                onClick={() => savePreferences(prefs)}
                className="h-8 px-3 rounded-lg bg-slate-900 text-white font-semibold inline-flex items-center gap-1"
              >
                <Save className="w-3.5 h-3.5" /> {s.savePreferences}
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={prefs.showKpis}
                onChange={(e) => setPrefs((p) => ({ ...p, showKpis: e.target.checked }))}
              />
              <span>KPI Cards</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={prefs.showCharts}
                onChange={(e) => setPrefs((p) => ({ ...p, showCharts: e.target.checked }))}
              />
              <span>Financial &amp; Registration Charts</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={prefs.showTickets}
                onChange={(e) => setPrefs((p) => ({ ...p, showTickets: e.target.checked }))}
              />
              <span>Recent Tickets</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={prefs.showAssistant}
                onChange={(e) => setPrefs((p) => ({ ...p, showAssistant: e.target.checked }))}
              />
              <span>{s.assistantTitle}</span>
            </label>
            <select
              value={prefs.chartType}
              onChange={(e) => setPrefs((p) => ({ ...p, chartType: e.target.value as any }))}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50"
            >
              <option value="bar">{s.chartBar}</option>
              <option value="line">{s.chartLine}</option>
              <option value="area">{s.chartArea}</option>
            </select>
          </div>
        </div>
      )}

      {/* CRM DASHBOARD */}
      {moduleId === 'crm_dashboard' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className={`${!hideAssistantSidebar && prefs.showAssistant ? 'xl:col-span-9' : 'xl:col-span-12'} space-y-5`}>
            {prefs.showKpis && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {[
                  [s.kpiTotalRegistered, k.totalCustomers ?? 0, 'text-slate-900'],
                  [s.kpiNewToday, k.newToday ?? 0, 'text-emerald-700'],
                  [s.kpiNewWeek, k.newThisWeek ?? 0, 'text-blue-700'],
                  [s.kpiNewMonth, k.newThisMonth ?? 0, 'text-indigo-700'],
                  [s.kpiActive, k.activeAccounts ?? 0, 'text-emerald-700'],
                  [s.kpiSuspended, k.suspendedAccounts ?? 0, 'text-red-600'],
                  [s.kpiVerified, k.verifiedAccounts ?? 0, 'text-emerald-700'],
                  [s.kpiUnverified, k.unverifiedAccounts ?? 0, 'text-amber-700'],
                  [
                    s.kpiCompletedDeposits,
                    k.totalCompletedDeposits !== null ? formatCurrency(k.totalCompletedDeposits, 'USD', adminLang) : 'Restricted',
                    'text-emerald-700',
                  ],
                  [
                    s.kpiCompletedWithdrawalsReal,
                    k.totalCompletedWithdrawalsReal !== null
                      ? formatCurrency(k.totalCompletedWithdrawalsReal, 'USD', adminLang)
                      : 'Restricted',
                    'text-[#D92D20]',
                  ],
                  [
                    s.kpiCompletedWithdrawalsSandbox,
                    k.totalCompletedWithdrawalsSandbox !== null
                      ? formatCurrency(k.totalCompletedWithdrawalsSandbox, 'USD', adminLang)
                      : 'Restricted',
                    'text-amber-700',
                  ],
                  [
                    s.kpiPendingWithdrawalsSandbox,
                    k.pendingWithdrawalsSandbox !== null
                      ? formatCurrency(k.pendingWithdrawalsSandbox, 'USD', adminLang)
                      : 'Restricted',
                    'text-violet-700',
                  ],
                  [s.kpiOpenTickets, k.openTickets ?? 0, 'text-[#D92D20]'],
                  [s.kpiResolvedTickets, k.resolvedTickets ?? 0, 'text-emerald-700'],
                  [s.kpiPendingTasks, k.pendingTasks ?? 0, 'text-amber-700'],
                  [s.kpiPendingReviews, k.pendingReviews ?? 0, 'text-blue-700'],
                ].map(([label, val, cls], i) => (
                  <div key={i} className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
                    <div className="text-[11px] font-semibold text-slate-500">{label}</div>
                    <div className={`mt-1.5 text-lg font-display font-extrabold font-mono-num ${cls}`}>{val}</div>
                  </div>
                ))}
              </div>
            )}

            {prefs.showCharts && (
              <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-slate-900 flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-[#D92D20]" />
                    <span>Deposits &amp; Withdrawals Overview (Sandbox &amp; Real Separated)</span>
                  </div>
                </div>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {renderDashboardCharts()}
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {prefs.showTickets && (
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div className="p-4 border-b border-slate-100 font-bold text-slate-900">
                  Recent Support Tickets ({tickets.length})
                </div>
                <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                  {tickets.slice(0, 8).map((t) => (
                    <div key={t.id} className="px-4 py-2.5 flex justify-between items-center gap-2">
                      <div>
                        <span className="font-mono-num font-bold">{t.ticketRef}</span> ·{' '}
                        <span className="font-semibold">{t.subject}</span> ({t.customerUsername})
                      </div>
                      <span className="px-2 py-0.5 rounded bg-orange-50 text-[#D92D20] text-[10px] font-bold uppercase">
                        {t.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {!hideAssistantSidebar && prefs.showAssistant && (
            <div className="xl:col-span-3">
              <CrmAssistantPanel
                adminLang={adminLang}
                customerId={selectedCustomerId || undefined}
                onCollapse={() => savePreferences({ ...prefs, showAssistant: false })}
              />
            </div>
          )}
        </div>
      )}

      {/* ALL CUSTOMERS / NEW CUSTOMERS / CUSTOMER GROUPS / STAFF ASSIGNMENT / FINANCIAL REPORTS */}
      {['crm_customers', 'crm_new_customers', 'crm_groups', 'crm_assignments', 'crm_financial_reports'].includes(
        moduleId
      ) && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => {
                    setCustomerSearch(e.target.value);
                    setCustomerPage(1);
                  }}
                  placeholder={s.searchCustomers}
                  className="h-8 pl-8 pr-3 rounded-lg bg-slate-50 border border-slate-200 w-64"
                />
              </div>
              {moduleId === 'crm_groups' && (
                <select
                  value={tagFilter}
                  onChange={(e) => {
                    setTagFilter(e.target.value);
                    setCustomerPage(1);
                  }}
                  className="h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200"
                >
                  <option value="">All Groups / Tags</option>
                  {SYSTEM_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  logAndExport(
                    'customers',
                    'csv',
                    ['ID', 'Username', 'Email', 'Status', 'Verified', 'Assigned Staff'],
                    customers.map((c) => [
                      c.id,
                      c.username,
                      c.emailMasked,
                      c.status,
                      c.isVerified,
                      c.assignedStaff?.name || 'Unassigned',
                    ])
                  )
                }
                className="h-8 px-3 rounded-lg border border-slate-200 inline-flex items-center gap-1 font-semibold"
              >
                <Download className="w-3.5 h-3.5" /> {s.exportCsv}
              </button>
              <button
                type="button"
                onClick={() =>
                  logAndExport(
                    'customers',
                    'excel',
                    ['ID', 'Username', 'Email', 'Status', 'Verified', 'Assigned Staff'],
                    customers.map((c) => [
                      c.id,
                      c.username,
                      c.emailMasked,
                      c.status,
                      c.isVerified,
                      c.assignedStaff?.name || 'Unassigned',
                    ])
                  )
                }
                className="h-8 px-3 rounded-lg border border-slate-200 inline-flex items-center gap-1 font-semibold"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> {s.exportExcel}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                  <th className="py-2.5 px-3">Customer ID</th>
                  <th className="py-2.5 px-3">Username</th>
                  <th className="py-2.5 px-3">Registered</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Verified</th>
                  <th className="py-2.5 px-3">Last Login</th>
                  <th className="py-2.5 px-3">Assigned Staff</th>
                  <th className="py-2.5 px-3 text-right">Deposits</th>
                  <th className="py-2.5 px-3 text-right">Withdrawals (Real/SBX)</th>
                  <th className="py-2.5 px-3 text-right">Available</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono-num font-bold">#{c.id}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900">
                      {c.username}
                      <div className="text-[10px] text-slate-400 font-mono-num">{c.emailMasked}</div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-500">{new Date(c.createdAt).toLocaleDateString()}</td>
                    <td className="py-2.5 px-3 uppercase font-semibold">{c.status}</td>
                    <td className="py-2.5 px-3">
                      {c.isVerified ? (
                        <span className="text-emerald-700 font-bold">Verified</span>
                      ) : (
                        <span className="text-amber-700 font-bold">Pending</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500">
                      {c.lastLoginAt ? new Date(c.lastLoginAt).toLocaleDateString() : '—'}
                    </td>
                    <td className="py-2.5 px-3">{c.assignedStaff?.name || s.unassigned}</td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-emerald-700">
                      {c.finance ? formatCurrency(c.finance.completedDeposits, 'USD', adminLang) : 'Restricted'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num">
                      {c.finance
                        ? `${formatCurrency(c.finance.completedWithdrawalsReal, 'USD', adminLang)} / ${formatCurrency(
                            c.finance.completedWithdrawalsSandbox,
                            'USD',
                            adminLang
                          )}`
                        : 'Restricted'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num font-bold">
                      {c.finance ? formatCurrency(c.finance.availableBalance, 'USD', adminLang) : 'Restricted'}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => openCustomer360(c.id)}
                        className="px-2.5 py-1 rounded-lg bg-orange-50 text-[#D92D20] font-semibold inline-flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" /> {s.viewProfile}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-3 border-t border-slate-100 flex justify-between items-center">
            <span>Total Customers: {customerTotal}</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={customerPage <= 1}
                onClick={() => setCustomerPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={customerPage * 12 >= customerTotal}
                onClick={() => setCustomerPage((p) => p + 1)}
                className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUPPORT & TICKETS */}
      {['crm_support', 'crm_tickets'].includes(moduleId) && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex justify-between items-center">
            <h3 className="font-bold text-slate-900">Support Tickets ({tickets.length})</h3>
            <button
              type="button"
              onClick={() =>
                logAndExport(
                  'tickets',
                  'csv',
                  ['Ticket Ref', 'Customer', 'Category', 'Subject', 'Priority', 'Status'],
                  tickets.map((t) => [t.ticketRef, t.customerUsername, t.category, t.subject, t.priority, t.status])
                )
              }
              className="h-8 px-3 rounded-lg border border-slate-200 font-semibold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" /> {s.exportCsv}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                  <th className="py-2.5 px-3">Ticket ID</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3">Subject</th>
                  <th className="py-2.5 px-3">Priority</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tickets.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2.5 px-3 font-mono-num font-bold">{t.ticketRef}</td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => openCustomer360(t.userId)}
                        className="text-[#D92D20] font-semibold hover:underline"
                      >
                        {t.customerUsername}
                      </button>
                    </td>
                    <td className="py-2.5 px-3">{t.category}</td>
                    <td className="py-2.5 px-3 font-semibold">{t.subject}</td>
                    <td className="py-2.5 px-3 uppercase">{t.priority}</td>
                    <td className="py-2.5 px-3">
                      {canWrite ? (
                        <select
                          value={t.status}
                          onChange={(e) => handleUpdateTicket(t.id, { status: e.target.value })}
                          className="h-7 px-2 rounded border border-slate-200 bg-slate-50"
                        >
                          {['open', 'assigned', 'in_progress', 'waiting_for_customer', 'resolved', 'closed'].map(
                            (st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            )
                          )}
                        </select>
                      ) : (
                        t.status
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => openCustomer360(t.userId)}
                        className="px-2.5 py-1 rounded bg-slate-100 font-semibold"
                      >
                        360°
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* FOLLOW-UP TASKS */}
      {moduleId === 'crm_tasks' && (
        <div className="space-y-4">
          {canWrite && (
            <form
              onSubmit={handleCreateTask}
              className="bg-white rounded-2xl p-4 border border-slate-200/80 grid grid-cols-1 sm:grid-cols-5 gap-2.5"
            >
              <input
                type="text"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder={s.newTaskTitle}
                className="sm:col-span-2 h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
              />
              <input
                type="number"
                value={newTaskUserId}
                onChange={(e) => setNewTaskUserId(e.target.value)}
                placeholder="Customer ID (optional)"
                className="h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
              />
              <input
                type="date"
                value={newTaskDue}
                onChange={(e) => setNewTaskDue(e.target.value)}
                className="h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
              />
              <div className="flex gap-2">
                <select
                  value={newTaskPriority}
                  onChange={(e) => setNewTaskPriority(e.target.value)}
                  className="flex-1 h-9 px-2 rounded-lg bg-slate-50 border border-slate-200"
                >
                  <option value="low">Low</option>
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
                <button type="submit" className="h-9 px-4 rounded-lg bg-[#D92D20] text-white font-semibold">
                  {s.createTaskBtn}
                </button>
              </div>
            </form>
          )}
          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                  <th className="py-2.5 px-3">Task Ref</th>
                  <th className="py-2.5 px-3">Title</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Priority</th>
                  <th className="py-2.5 px-3">Due</th>
                  <th className="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tasks.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2.5 px-3 font-mono-num font-bold">{t.taskRef}</td>
                    <td className="py-2.5 px-3 font-semibold">{t.title}</td>
                    <td className="py-2.5 px-3">{t.customerUsername || '—'}</td>
                    <td className="py-2.5 px-3 uppercase">{t.priority}</td>
                    <td className="py-2.5 px-3">
                      {t.dueAt ? new Date(t.dueAt).toLocaleDateString() : '—'}
                      {t.isOverdue && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-bold text-[10px]">
                          {s.overdueBadge}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {canWrite ? (
                        <select
                          value={t.status}
                          onChange={(e) => handleUpdateTask(t.id, e.target.value)}
                          className="h-7 px-2 rounded border border-slate-200 bg-slate-50"
                        >
                          {['open', 'in_progress', 'completed', 'cancelled'].map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      ) : (
                        t.status
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CUSTOMER ACTIVITY */}
      {moduleId === 'crm_activity' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 divide-y divide-slate-100">
          {activity.map((a) => (
            <div key={a.id} className="px-4 py-2.5 flex justify-between gap-2">
              <div>
                <span className="font-bold text-slate-900">{a.action}</span> ·{' '}
                <span className="text-slate-500">
                  {a.entityType}:{a.entityId}
                </span>{' '}
                ({a.actorEmail || 'system'})
              </div>
              <span className="text-slate-400">{new Date(a.createdAt).toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}

      {/* CUSTOMER NOTES */}
      {moduleId === 'crm_notes' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 text-slate-600">
          Open any customer in <strong>Customer 360°</strong> to view and add customer service notes.
        </div>
      )}

      {/* RISK & COMPLIANCE */}
      {moduleId === 'crm_compliance' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
          <div className="p-4 border-b border-slate-100 font-bold text-slate-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <span>Accounts Requiring Verification or Protection Review ({compliance?.accounts?.length || 0})</span>
          </div>
          <div className="divide-y divide-slate-100">
            {(compliance?.accounts || []).map((u: any) => (
              <div key={u.id} className="px-4 py-2.5 flex justify-between items-center">
                <div>
                  <span className="font-bold">{u.username || `#${u.id}`}</span> · Status: {u.status} · Verified:{' '}
                  {u.isVerified ? 'Yes' : 'No'}
                </div>
                <button
                  type="button"
                  onClick={() => openCustomer360(u.id)}
                  className="px-2.5 py-1 rounded bg-orange-50 text-[#D92D20] font-semibold"
                >
                  {s.viewProfile}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* CRM ANALYTICS (Line, Bar, Area, Donut Charts) */}
      {moduleId === 'crm_analytics' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <div className="bg-white rounded-2xl p-5 border border-slate-200/80">
            <div className="font-bold text-slate-900 mb-3">Customer Registrations Trend</div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="registrations" stroke="#F04420" fill="#FF7826" fillOpacity={0.25} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white rounded-2xl p-5 border border-slate-200/80">
            <div className="font-bold text-slate-900 mb-3">
              Account Verification Breakdown (Avg Ticket Resolution: {k.avgResolutionHours ?? 0}h)
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={[
                      { name: s.kpiVerified, value: k.verifiedAccounts || 0 },
                      { name: s.kpiUnverified, value: k.unverifiedAccounts || 0 },
                    ]}
                    dataKey="value"
                    innerRadius={55}
                    outerRadius={85}
                    label
                  >
                    <Cell fill="#10B981" />
                    <Cell fill="#F59E0B" />
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* CRM AUDIT LOGS */}
      {moduleId === 'crm_audit' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 divide-y divide-slate-100">
          {auditItems.map((a) => (
            <div key={a.id} className="px-4 py-2.5 flex justify-between gap-2">
              <div>
                <span className="font-bold">{a.action}</span> · {a.entityType}:{a.entityId} · {a.actorEmail}
              </div>
              <span className="text-slate-400">{new Date(a.createdAt).toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}

      {/* CRM SETTINGS */}
      {moduleId === 'crm_settings' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
          <div className="font-bold text-slate-900 flex items-center gap-2">
            <Settings className="w-4 h-4 text-[#D92D20]" />
            <span>CRM Configuration (Super Admin)</span>
          </div>
          {!isSuperAdmin ? (
            <div className="text-amber-700 font-semibold">Only Super Admin may modify CRM settings.</div>
          ) : (
            <div className="space-y-2">
              <div className="text-slate-600">
                Active Rule-Based Assistant Mode: <strong>Read-Only PostgreSQL Queries</strong> (no external AI data sharing).
              </div>
              <pre className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] overflow-x-auto">
                {JSON.stringify(crmSettingsMap, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
