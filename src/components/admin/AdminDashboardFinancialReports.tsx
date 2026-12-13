import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpDown,
  ArrowUpRight,
  Calendar,
  Download,
  Eye,
  FileSpreadsheet,
  RefreshCw,
  Search,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCurrency } from '../../lib/api';
import type { AdminLang } from './adminI18n';
import { dr } from './dashboardReportI18n';

export type DatePreset =
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'last30'
  | 'thisMonth'
  | 'lastMonth'
  | 'all'
  | 'custom';

export type ReportScope = 'all' | 'sandbox' | 'real';
type ChartGranularity = 'daily' | 'weekly' | 'monthly';
type CustomerSortKey =
  | 'id'
  | 'totalDeposits'
  | 'totalWithdrawals'
  | 'availableBalance'
  | 'netCashFlow'
  | 'lastTxAt';

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getPresetRange(preset: DatePreset, customStart: string, customEnd: string): { from: Date | null; to: Date | null } {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

  if (preset === 'today') return { from: startOfDay(now), to: endOfDay(now) };
  if (preset === 'yesterday') {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    return { from: startOfDay(y), to: endOfDay(y) };
  }
  if (preset === 'last7') {
    const s = new Date(now);
    s.setDate(s.getDate() - 6);
    return { from: startOfDay(s), to: endOfDay(now) };
  }
  if (preset === 'last30') {
    const s = new Date(now);
    s.setDate(s.getDate() - 29);
    return { from: startOfDay(s), to: endOfDay(now) };
  }
  if (preset === 'thisMonth') {
    return { from: new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0), to: endOfDay(now) };
  }
  if (preset === 'lastMonth') {
    const s = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const e = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    return { from: s, to: e };
  }
  if (preset === 'custom') {
    const from = customStart ? startOfDay(new Date(`${customStart}T00:00:00`)) : null;
    const to = customEnd ? endOfDay(new Date(`${customEnd}T00:00:00`)) : null;
    return { from, to };
  }
  return { from: null, to: null };
}

function inRange(dateStr: string | null | undefined, from: Date | null, to: Date | null): boolean {
  if (!from && !to) return true;
  if (!dateStr) return false;
  const t = new Date(dateStr).getTime();
  if (Number.isNaN(t)) return false;
  if (from && t < from.getTime()) return false;
  if (to && t > to.getTime()) return false;
  return true;
}

function getBucketKey(dateStr: string, g: ChartGranularity): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  if (g === 'monthly') {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  if (g === 'weekly') {
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(d.getFullYear(), d.getMonth(), diff);
    return toYmd(monday);
  }
  return toYmd(d);
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const bom = '\uFEFF';
  const lines = [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))];
  const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadExcelXml(filename: string, sheetName: string, headers: string[], rows: unknown[][]) {
  const esc = (v: unknown) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const rowXml = (cells: unknown[]) =>
    `<Row>${cells
      .map((c) => {
        const isNum = typeof c === 'number' && Number.isFinite(c);
        return `<Cell><Data ss:Type="${isNum ? 'Number' : 'String'}">${esc(c)}</Data></Cell>`;
      })
      .join('')}</Row>`;
  const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Worksheet ss:Name="${esc(sheetName)}">
    <Table>
      ${rowXml(headers)}
      ${rows.map(rowXml).join('\n      ')}
    </Table>
  </Worksheet>
</Workbook>`;
  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AdminDashboardFinancialReports({
  adminLang,
  dashboardData,
  players,
  deposits,
  withdrawals,
  loading,
  error,
  lastUpdated,
  onRefresh,
}: {
  adminLang: AdminLang;
  dashboardData: any;
  players: any[];
  deposits: any[];
  withdrawals: any[];
  loading: boolean;
  error: string | null;
  lastUpdated: Date | null;
  onRefresh: () => void;
}) {
  const s = dr(adminLang);
  const tzName = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);

  // Filters & controls
  const [preset, setPreset] = useState<DatePreset>('last30');
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return toYmd(d);
  });
  const [customEnd, setCustomEnd] = useState(() => toYmd(new Date()));
  const [scope, setScope] = useState<ReportScope>('all');
  const [granularity, setGranularity] = useState<ChartGranularity>('daily');

  // Customer summary state
  const [customerSearch, setCustomerSearch] = useState('');
  const [sortKey, setSortKey] = useState<CustomerSortKey>('totalDeposits');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [customerPage, setCustomerPage] = useState(1);
  const [selectedCustomer, setSelectedCustomer] = useState<any>(null);

  // Deposit & withdrawal table filters
  const [depStatusFilter, setDepStatusFilter] = useState('all');
  const [wdStatusFilter, setWdStatusFilter] = useState('all');
  const [wdMethodFilter, setWdMethodFilter] = useState('all');

  const { from, to } = useMemo(
    () => getPresetRange(preset, customStart, customEnd),
    [preset, customStart, customEnd]
  );

  // Date-scoped & scope-separated authoritative records
  const scopedDeposits = useMemo(() => {
    if (scope === 'sandbox') {
      // deposit_requests has no isSandbox column; do not attribute non-sandbox deposits to Sandbox Only totals
      return [];
    }
    return deposits.filter((d) => inRange(d.createdAt, from, to));
  }, [deposits, from, to, scope]);

  const scopedWithdrawals = useMemo(() => {
    return withdrawals.filter((w) => {
      if (!inRange(w.createdAt, from, to)) return false;
      if (scope === 'sandbox') return Boolean(w.isSandbox);
      if (scope === 'real') return !w.isSandbox;
      return true;
    });
  }, [withdrawals, from, to, scope]);

  // Authoritative financial KPIs
  const kpis = useMemo(() => {
    const completedDepositsList = scopedDeposits.filter((d) => d.status === 'completed');
    const pendingDepositsList = scopedDeposits.filter((d) =>
      ['pending', 'awaiting_verification', 'approved'].includes(d.status)
    );
    const completedWdList = scopedWithdrawals.filter((w) => w.status === 'completed');
    const pendingWdList = scopedWithdrawals.filter((w) =>
      ['pending', 'approved', 'processing'].includes(w.status)
    );

    const sumAmt = (arr: any[]) => arr.reduce((acc, r) => acc + (parseFloat(r.amount || '0') || 0), 0);

    const completedDeposits = sumAmt(completedDepositsList);
    const pendingDeposits = sumAmt(pendingDepositsList);
    const completedWithdrawals = sumAmt(completedWdList);
    const pendingWithdrawals = sumAmt(pendingWdList);

    const completedWdReal = sumAmt(completedWdList.filter((w) => !w.isSandbox));
    const completedWdSandbox = sumAmt(completedWdList.filter((w) => Boolean(w.isSandbox)));
    const pendingWdReal = sumAmt(pendingWdList.filter((w) => !w.isSandbox));
    const pendingWdSandbox = sumAmt(pendingWdList.filter((w) => Boolean(w.isSandbox)));

    return {
      totalCustomers: dashboardData?.kpis?.totalPlayers ?? players.length,
      activePlayers:
        dashboardData?.kpis?.activePlayers ?? players.filter((p) => p.status === 'active').length,
      completedDeposits,
      completedWithdrawals,
      completedWdReal,
      completedWdSandbox,
      pendingDeposits,
      pendingWithdrawals,
      pendingWdReal,
      pendingWdSandbox,
      depositCount: scopedDeposits.length,
      withdrawalCount: scopedWithdrawals.length,
      netCashFlow: completedDeposits - completedWithdrawals,
    };
  }, [scopedDeposits, scopedWithdrawals, dashboardData, players]);

  // Charts dataset (Daily / Weekly / Monthly)
  const chartData = useMemo(() => {
    const buckets = new Map<
      string,
      {
        period: string;
        completedDeposits: number;
        completedWithdrawals: number;
        depositCount: number;
        withdrawalCount: number;
        netCashFlow: number;
      }
    >();

    const ensure = (key: string) => {
      if (!buckets.has(key)) {
        buckets.set(key, {
          period: key,
          completedDeposits: 0,
          completedWithdrawals: 0,
          depositCount: 0,
          withdrawalCount: 0,
          netCashFlow: 0,
        });
      }
      return buckets.get(key)!;
    };

    for (const d of scopedDeposits) {
      const b = ensure(getBucketKey(d.createdAt, granularity));
      b.depositCount += 1;
      if (d.status === 'completed') {
        b.completedDeposits += parseFloat(d.amount || '0') || 0;
      }
    }

    for (const w of scopedWithdrawals) {
      const b = ensure(getBucketKey(w.createdAt, granularity));
      b.withdrawalCount += 1;
      if (w.status === 'completed') {
        b.completedWithdrawals += parseFloat(w.amount || '0') || 0;
      }
    }

    return Array.from(buckets.values())
      .sort((a, b) => a.period.localeCompare(b.period))
      .map((item) => ({
        ...item,
        completedDeposits: Number(item.completedDeposits.toFixed(2)),
        completedWithdrawals: Number(item.completedWithdrawals.toFixed(2)),
        netCashFlow: Number((item.completedDeposits - item.completedWithdrawals).toFixed(2)),
      }));
  }, [scopedDeposits, scopedWithdrawals, granularity]);

  // Per-customer financial summary across all authorized customers
  const customerRows = useMemo(() => {
    const depByUser = new Map<number, any[]>();
    const wdByUser = new Map<number, any[]>();

    for (const d of scopedDeposits) {
      if (!depByUser.has(d.userId)) depByUser.set(d.userId, []);
      depByUser.get(d.userId)!.push(d);
    }
    for (const w of scopedWithdrawals) {
      if (!wdByUser.has(w.userId)) wdByUser.set(w.userId, []);
      wdByUser.get(w.userId)!.push(w);
    }

    const q = customerSearch.trim().toLowerCase();
    const list = players
      .map((p) => {
        const uDeps = depByUser.get(p.id) || [];
        const uWds = wdByUser.get(p.id) || [];

        const totalDeposits = uDeps
          .filter((d) => d.status === 'completed')
          .reduce((a, d) => a + (parseFloat(d.amount || '0') || 0), 0);
        const pendingDeposits = uDeps
          .filter((d) => ['pending', 'awaiting_verification', 'approved'].includes(d.status))
          .reduce((a, d) => a + (parseFloat(d.amount || '0') || 0), 0);

        const totalWithdrawals = uWds
          .filter((w) => w.status === 'completed')
          .reduce((a, w) => a + (parseFloat(w.amount || '0') || 0), 0);
        const pendingWithdrawals = uWds
          .filter((w) => ['pending', 'approved', 'processing'].includes(w.status))
          .reduce((a, w) => a + (parseFloat(w.amount || '0') || 0), 0);

        const allDates = [
          ...uDeps.map((d) => new Date(d.createdAt).getTime()),
          ...uWds.map((w) => new Date(w.createdAt).getTime()),
        ].filter((t) => !Number.isNaN(t));

        const lastTxAt = allDates.length ? Math.max(...allDates) : 0;
        const availableBalance = parseFloat(p.wallet?.availableBalance || '0') || 0;

        return {
          id: p.id,
          username: p.username || p.displayName || `user_${p.id}`,
          displayName: p.displayName,
          email: p.email,
          totalDeposits,
          totalWithdrawals,
          pendingDeposits,
          pendingWithdrawals,
          depositCount: uDeps.length,
          withdrawalCount: uWds.length,
          availableBalance,
          netCashFlow: totalDeposits - totalWithdrawals,
          lastTxAt,
          deposits: uDeps,
          withdrawals: uWds,
        };
      })
      .filter((r) => {
        if (!q) return true;
        return (
          String(r.id).includes(q) ||
          String(r.username).toLowerCase().includes(q) ||
          String(r.displayName || '').toLowerCase().includes(q)
        );
      });

    list.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      return sortDir === 'asc' ? Number(av) - Number(bv) : Number(bv) - Number(av);
    });

    return list;
  }, [players, scopedDeposits, scopedWithdrawals, customerSearch, sortKey, sortDir]);

  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(customerRows.length / pageSize));
  const pagedCustomers = customerRows.slice((customerPage - 1) * pageSize, customerPage * pageSize);

  const toggleSort = (key: CustomerSortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('desc');
    }
    setCustomerPage(1);
  };

  // Filtered Deposit Report rows
  const filteredDepositRows = useMemo(() => {
    return scopedDeposits.filter((d) => {
      if (depStatusFilter === 'all') return true;
      if (depStatusFilter === 'failed') return ['failed', 'expired', 'refunded'].includes(d.status);
      if (depStatusFilter === 'pending') return ['pending', 'awaiting_verification'].includes(d.status);
      return d.status === depStatusFilter;
    });
  }, [scopedDeposits, depStatusFilter]);

  // Filtered Withdrawal Report rows
  const filteredWithdrawalRows = useMemo(() => {
    return scopedWithdrawals.filter((w) => {
      if (wdStatusFilter !== 'all' && w.status !== wdStatusFilter) return false;
      if (wdMethodFilter !== 'all' && w.method !== wdMethodFilter) return false;
      return true;
    });
  }, [scopedWithdrawals, wdStatusFilter, wdMethodFilter]);

  const periodLabel = useMemo(() => {
    if (!from && !to) return s.presetAll;
    const f = from ? from.toLocaleDateString() : '—';
    const t = to ? to.toLocaleDateString() : '—';
    return `${f} – ${t}`;
  }, [from, to, s.presetAll]);

  // Export handlers
  const handleExportCustomers = (format: 'csv' | 'xls') => {
    const headers = [
      'Player ID',
      'Username',
      'Total Completed Deposits',
      'Total Completed Withdrawals',
      'Pending Deposits',
      'Pending Withdrawals',
      'Deposit Count',
      'Withdrawal Count',
      'Available Balance',
      'Net Cash Flow',
      'Last Transaction Date',
    ];
    const rows = customerRows.map((r) => [
      r.id,
      r.username,
      r.totalDeposits.toFixed(2),
      r.totalWithdrawals.toFixed(2),
      r.pendingDeposits.toFixed(2),
      r.pendingWithdrawals.toFixed(2),
      r.depositCount,
      r.withdrawalCount,
      r.availableBalance.toFixed(2),
      r.netCashFlow.toFixed(2),
      r.lastTxAt ? new Date(r.lastTxAt).toISOString() : '',
    ]);
    if (format === 'csv') downloadCsv(`wingo-customer-summary-${preset}.csv`, headers, rows);
    else downloadExcelXml(`wingo-customer-summary-${preset}.xls`, 'Customer Summary', headers, rows);
  };

  const handleExportDeposits = (format: 'csv' | 'xls') => {
    const headers = [
      'Deposit Ref',
      'Player ID',
      'Username',
      'Payment Method',
      'Amount',
      'Currency',
      'Transaction Ref',
      'Request Date',
      'Completion Date',
      'Status',
    ];
    const rows = filteredDepositRows.map((d) => [
      d.orderRef,
      d.userId,
      d.userName || d.userEmail || `User #${d.userId}`,
      d.channelLabel || d.channelCode,
      d.amount,
      d.currency || 'USD',
      d.utrReference || '',
      d.createdAt ? new Date(d.createdAt).toISOString() : '',
      d.completedAt ? new Date(d.completedAt).toISOString() : '',
      d.status,
    ]);
    if (format === 'csv') downloadCsv(`wingo-deposit-report-${preset}.csv`, headers, rows);
    else downloadExcelXml(`wingo-deposit-report-${preset}.xls`, 'Deposit Report', headers, rows);
  };

  const handleExportWithdrawals = (format: 'csv' | 'xls') => {
    const headers = [
      'Withdrawal Ref',
      'Player ID',
      'Username',
      'Mode',
      'Method',
      'Requested Amount',
      'Fees',
      'Net Amount',
      'Masked Destination',
      'Request Date',
      'Completion Date',
      'Status',
    ];
    const rows = filteredWithdrawalRows.map((w) => [
      w.orderRef,
      w.userId,
      w.username || w.userName || `User #${w.userId}`,
      w.isSandbox ? 'Sandbox' : 'Real',
      w.method === 'usdt_trc20' ? 'USDT (TRC20)' : 'Bank Transfer',
      w.amount,
      w.feeAmount || '0.00',
      w.netAmount || w.amount,
      w.destinationMasked || w.accountNumberMasked || w.walletAddressMasked || '****',
      w.createdAt ? new Date(w.createdAt).toISOString() : '',
      w.completedAt ? new Date(w.completedAt).toISOString() : '',
      w.status,
    ]);
    if (format === 'csv') downloadCsv(`wingo-withdrawal-report-${preset}.csv`, headers, rows);
    else downloadExcelXml(`wingo-withdrawal-report-${preset}.xls`, 'Withdrawal Report', headers, rows);
  };

  const hasSandboxWithdrawals = scopedWithdrawals.some((w) => Boolean(w.isSandbox));

  return (
    <div className="space-y-5">
      {/* Header & Date Filter Bar */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-bold text-slate-900">{s.sectionTitle}</h2>
            <p className="text-xs text-slate-500 mt-0.5">{s.sectionSubtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 font-medium flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#D92D20]" />
              <span>
                {s.reportingPeriod}: <strong>{periodLabel}</strong> ({tzName})
              </span>
            </span>

            {lastUpdated && (
              <span className="text-[11px] text-slate-400">
                {s.lastUpdated}: {lastUpdated.toLocaleTimeString()}
              </span>
            )}

            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="h-8 px-3 rounded-lg bg-[#D92D20] hover:bg-[#b82318] text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{s.refresh}</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error || s.loadError}</span>
          </div>
        )}
        {preset === 'custom' && customStart && customEnd && customStart > customEnd && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-800 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>Invalid date range: start date must be on or before end date.</span>
          </div>
        )}

        {/* Date Preset Pills + Custom Range + Sandbox/Real Scope */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-1 border-t border-slate-100">
          <div className="flex flex-wrap gap-1.5 text-xs">
            {(
              [
                ['today', s.presetToday],
                ['yesterday', s.presetYesterday],
                ['last7', s.preset7d],
                ['last30', s.preset30d],
                ['thisMonth', s.presetThisMonth],
                ['lastMonth', s.presetLastMonth],
                ['all', s.presetAll],
                ['custom', s.presetCustom],
              ] as [DatePreset, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setPreset(id);
                  setCustomerPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                  preset === id
                    ? 'bg-[#D92D20] text-white'
                    : 'bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {preset === 'custom' && (
              <>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  aria-label={s.startDate}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                />
                <span className="text-slate-400">–</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  aria-label={s.endDate}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                />
              </>
            )}

            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {(
                [
                  ['all', s.scopeAll],
                  ['sandbox', s.scopeSandbox],
                  ['real', s.scopeReal],
                ] as [ReportScope, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setScope(id);
                    setCustomerPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-md font-semibold text-[11px] ${
                    scope === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 9 Financial Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>{s.kpiTotalCustomers}</span>
            <Users className="w-4 h-4 text-[#E63E22]" />
          </div>
          <div className="mt-2 text-xl font-display font-extrabold text-slate-900 font-mono-num">
            {kpis.totalCustomers}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            {s.kpiActivePlayers}: <strong className="text-slate-700">{kpis.activePlayers}</strong>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>{s.kpiCompletedDeposits}</span>
            <ArrowDownLeft className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-xl font-display font-extrabold text-emerald-700 font-mono-num">
            {formatCurrency(kpis.completedDeposits, 'USD', adminLang)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            {s.kpiDepositCount}: <strong className="text-slate-700">{kpis.depositCount}</strong>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>{s.kpiCompletedWithdrawals}</span>
            <ArrowUpRight className="w-4 h-4 text-[#E63E22]" />
          </div>
          <div className="mt-2 text-xl font-display font-extrabold text-[#D92D20] font-mono-num">
            {formatCurrency(kpis.completedWithdrawals, 'USD', adminLang)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400 flex justify-between gap-2">
            <span>
              {s.realBreakdown}: {formatCurrency(kpis.completedWdReal, 'USD', adminLang)}
            </span>
            <span>
              {s.sandboxBreakdown}: {formatCurrency(kpis.completedWdSandbox, 'USD', adminLang)}
            </span>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>{s.kpiPendingDeposits} / {s.kpiPendingWithdrawals}</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-sm font-bold text-amber-700 font-mono-num">
              +{formatCurrency(kpis.pendingDeposits, 'USD', adminLang)}
            </span>
            <span className="text-sm font-bold text-violet-700 font-mono-num">
              -{formatCurrency(kpis.pendingWithdrawals, 'USD', adminLang)}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            {s.kpiWithdrawalCount}: <strong className="text-slate-700">{kpis.withdrawalCount}</strong> (
            {s.sandboxBreakdown}: {formatCurrency(kpis.pendingWdSandbox, 'USD', adminLang)})
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>{s.kpiNetCashFlow}</span>
            <TrendingUp className="w-4 h-4 text-blue-600" />
          </div>
          <div
            className={`mt-2 text-xl font-display font-extrabold font-mono-num ${
              kpis.netCashFlow >= 0 ? 'text-emerald-700' : 'text-red-600'
            }`}
          >
            {formatCurrency(kpis.netCashFlow, 'USD', adminLang)}
          </div>
          <div className="mt-1 text-[10px] text-slate-400 leading-tight">{s.netCashFlowNote}</div>
        </div>
      </div>

      {/* Financial Charts */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-display font-bold text-slate-900">{s.chartsTitle}</h3>
            {hasSandboxWithdrawals && (
              <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                {s.sandboxChartBadge}
              </span>
            )}
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
            {(
              [
                ['daily', s.granularityDaily],
                ['weekly', s.granularityWeekly],
                ['monthly', s.granularityMonthly],
              ] as [ChartGranularity, string][]
            ).map(([g, label]) => (
              <button
                key={g}
                type="button"
                onClick={() => setGranularity(g)}
                className={`px-3 py-1 rounded-md font-semibold ${
                  granularity === g ? 'bg-[#D92D20] text-white' : 'text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {chartData.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">{s.noRecords}</div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <div className="border border-slate-100 rounded-xl p-3">
              <div className="text-xs font-semibold text-slate-600 mb-2">{s.chartVolumeTitle}</div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="completedDeposits" name={s.depositsLabel} fill="#10B981" radius={[4, 4, 0, 0]} />
                    <Bar
                      dataKey="completedWithdrawals"
                      name={s.withdrawalsLabel}
                      fill="#EF4444"
                      radius={[4, 4, 0, 0]}
                    />
                    <Line
                      type="monotone"
                      dataKey="netCashFlow"
                      name={s.netCashFlowLabel}
                      stroke="#2563EB"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="border border-slate-100 rounded-xl p-3">
              <div className="text-xs font-semibold text-slate-600 mb-2">{s.chartCountTitle}</div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="depositCount" name={s.kpiDepositCount} fill="#10B981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="withdrawalCount" name={s.kpiWithdrawalCount} fill="#F97316" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Customer Financial Summary Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-sm font-display font-bold text-slate-900">{s.customerSummaryTitle}</h3>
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
                placeholder={s.searchCustomerPlaceholder}
                className="h-8 pl-8 pr-3 rounded-lg bg-slate-50 border border-slate-200 text-xs w-56"
              />
            </div>
            <button
              type="button"
              onClick={() => handleExportCustomers('csv')}
              className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{s.exportCsv}</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportCustomers('xls')}
              className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              <span>{s.exportExcel}</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <th className="py-2.5 px-3 font-semibold">
                  <button type="button" onClick={() => toggleSort('id')} className="inline-flex items-center gap-1">
                    {s.colPlayerId} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-semibold">{s.colUsername}</th>
                <th className="py-2.5 px-3 font-semibold text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('totalDeposits')}
                    className="inline-flex items-center gap-1"
                  >
                    {s.colTotalDeposits} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-semibold text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('totalWithdrawals')}
                    className="inline-flex items-center gap-1"
                  >
                    {s.colTotalWithdrawals} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-semibold text-right">{s.colPendingDeposits}</th>
                <th className="py-2.5 px-3 font-semibold text-right">{s.colPendingWithdrawals}</th>
                <th className="py-2.5 px-3 font-semibold text-right">{s.colDepositCount}</th>
                <th className="py-2.5 px-3 font-semibold text-right">{s.colWithdrawalCount}</th>
                <th className="py-2.5 px-3 font-semibold text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('availableBalance')}
                    className="inline-flex items-center gap-1"
                  >
                    {s.colAvailableBalance} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-semibold text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('netCashFlow')}
                    className="inline-flex items-center gap-1"
                  >
                    {s.colNetCashFlow} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-semibold">
                  <button type="button" onClick={() => toggleSort('lastTxAt')} className="inline-flex items-center gap-1">
                    {s.colLastTxDate} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-semibold text-right">{s.colActions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pagedCustomers.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-8 text-center text-slate-400">
                    {s.noRecords}
                  </td>
                </tr>
              ) : (
                pagedCustomers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono-num font-semibold text-slate-700">#{c.id}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{c.username}</td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-emerald-700 font-semibold">
                      {formatCurrency(c.totalDeposits, 'USD', adminLang)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-[#D92D20] font-semibold">
                      {formatCurrency(c.totalWithdrawals, 'USD', adminLang)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-amber-700">
                      {formatCurrency(c.pendingDeposits, 'USD', adminLang)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-violet-700">
                      {formatCurrency(c.pendingWithdrawals, 'USD', adminLang)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num">{c.depositCount}</td>
                    <td className="py-2.5 px-3 text-right font-mono-num">{c.withdrawalCount}</td>
                    <td className="py-2.5 px-3 text-right font-mono-num font-bold text-slate-900">
                      {formatCurrency(c.availableBalance, 'USD', adminLang)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono-num font-bold ${
                        c.netCashFlow >= 0 ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {formatCurrency(c.netCashFlow, 'USD', adminLang)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                      {c.lastTxAt ? new Date(c.lastTxAt).toLocaleString() : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedCustomer(c)}
                        className="px-2.5 py-1 rounded-lg bg-orange-50 hover:bg-orange-100 text-[#D92D20] font-semibold inline-flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{s.viewDetails}</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>
            {s.showingPage} {customerPage} / {totalPages}
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={customerPage <= 1}
              onClick={() => setCustomerPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 rounded-lg border border-slate-200 disabled:opacity-40"
            >
              {s.prevPage}
            </button>
            <button
              type="button"
              disabled={customerPage >= totalPages}
              onClick={() => setCustomerPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1 rounded-lg border border-slate-200 disabled:opacity-40"
            >
              {s.nextPage}
            </button>
          </div>
        </div>
      </div>

      {/* Complete Deposit Report */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-display font-bold text-slate-900 mr-2">{s.depositReportTitle}</h3>
            {(
              [
                ['all', s.filterAll],
                ['pending', s.filterPending],
                ['approved', s.filterApproved],
                ['completed', s.filterCompleted],
                ['rejected', s.filterRejected],
                ['failed', s.filterFailed],
              ] as [string, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setDepStatusFilter(id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                  depStatusFilter === id ? 'bg-[#D92D20] text-white' : 'bg-slate-50 border border-slate-200 text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => handleExportDeposits('csv')}
              className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{s.exportCsv}</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportDeposits('xls')}
              className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              <span>{s.exportExcel}</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[380px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-slate-50 z-10">
              <tr className="text-slate-500 border-b border-slate-100">
                <th className="py-2.5 px-3 font-semibold">{s.colDepositRef}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colUsername}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colPaymentMethod}</th>
                <th className="py-2.5 px-3 font-semibold text-right">{s.colAmount}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colCurrency}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colTxRef}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colRequestDate}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colCompletionDate}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colStatus}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredDepositRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400">
                    {s.noRecords}
                  </td>
                </tr>
              ) : (
                filteredDepositRows.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono-num font-bold text-slate-900">{d.orderRef}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-800">
                      {d.userName || d.userEmail || `#${d.userId}`}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{d.channelLabel || d.channelCode}</td>
                    <td className="py-2.5 px-3 text-right font-mono-num font-bold text-emerald-700">
                      {formatCurrency(d.amount, d.currency || 'USD', adminLang)}
                    </td>
                    <td className="py-2.5 px-3 font-mono-num">{d.currency || 'USD'}</td>
                    <td className="py-2.5 px-3 font-mono-num text-slate-600">{d.utrReference || '—'}</td>
                    <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                      {d.createdAt ? new Date(d.createdAt).toLocaleString() : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                      {d.completedAt ? new Date(d.completedAt).toLocaleString() : '—'}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-md font-semibold uppercase text-[10px] ${
                          d.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700'
                            : ['rejected', 'expired', 'failed', 'refunded'].includes(d.status)
                              ? 'bg-red-50 text-red-600'
                              : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {d.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Complete Withdrawal Report */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-sm font-display font-bold text-slate-900 mr-2">{s.withdrawalReportTitle}</h3>
            {(
              [
                ['all', s.filterAll],
                ['pending', s.filterPending],
                ['approved', s.filterApproved],
                ['processing', s.filterProcessing],
                ['completed', s.filterCompleted],
                ['rejected', s.filterRejected],
                ['failed', s.filterFailed],
              ] as [string, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setWdStatusFilter(id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                  wdStatusFilter === id ? 'bg-[#D92D20] text-white' : 'bg-slate-50 border border-slate-200 text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
            <span className="mx-1 text-slate-300">|</span>
            {(
              [
                ['all', s.filterAll],
                ['usdt_trc20', s.methodUsdt],
                ['bank_transfer', s.methodBank],
              ] as [string, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setWdMethodFilter(id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                  wdMethodFilter === id ? 'bg-slate-900 text-white' : 'bg-slate-50 border border-slate-200 text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleExportWithdrawals('csv')}
              className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{s.exportCsv}</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportWithdrawals('xls')}
              className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              <span>{s.exportExcel}</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[380px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-slate-50 z-10">
              <tr className="text-slate-500 border-b border-slate-100">
                <th className="py-2.5 px-3 font-semibold">{s.colWithdrawalRef}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colUsername}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colMethod}</th>
                <th className="py-2.5 px-3 font-semibold text-right">{s.colRequestedAmount}</th>
                <th className="py-2.5 px-3 font-semibold text-right">{s.colFees}</th>
                <th className="py-2.5 px-3 font-semibold text-right">{s.colNetAmount}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colMaskedDest}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colRequestDate}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colCompletionDate}</th>
                <th className="py-2.5 px-3 font-semibold">{s.colStatus}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredWithdrawalRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-400">
                    {s.noRecords}
                  </td>
                </tr>
              ) : (
                filteredWithdrawalRows.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono-num font-bold text-slate-900">
                      <span>{w.orderRef}</span>
                      <span
                        className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          w.isSandbox ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {w.isSandbox ? s.sandboxBreakdown : s.realBreakdown}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-800">
                      {w.username || w.userName || `#${w.userId}`}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded bg-orange-50 text-[#D92D20] font-semibold text-[11px]">
                        {w.method === 'usdt_trc20' ? s.methodUsdt : s.methodBank}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num font-bold text-slate-900">
                      {formatCurrency(w.amount, 'USD', adminLang)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-slate-500">
                      {formatCurrency(w.feeAmount || '0.00', 'USD', adminLang)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num font-semibold text-slate-900">
                      {formatCurrency(w.netAmount || w.amount, 'USD', adminLang)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                      {w.destinationMasked || w.accountNumberMasked || w.walletAddressMasked || '****'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                      {w.createdAt ? new Date(w.createdAt).toLocaleString() : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                      {w.completedAt ? new Date(w.completedAt).toLocaleString() : '—'}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-md font-semibold uppercase text-[10px] ${
                          w.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700'
                            : w.status === 'approved'
                              ? 'bg-blue-50 text-blue-700'
                              : w.status === 'processing'
                                ? 'bg-indigo-50 text-indigo-700'
                                : w.status === 'pending'
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-red-50 text-red-600'
                        }`}
                      >
                        {w.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Individual Customer Financial Details Modal */}
      {selectedCustomer && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setSelectedCustomer(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-4xl w-full p-6 space-y-5 shadow-2xl max-h-[88vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-display font-bold text-slate-900">
                  {s.customerModalTitle} — {selectedCustomer.username} (#{selectedCustomer.id})
                </h3>
                <p className="text-xs text-slate-500">{selectedCustomer.email || ''}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                aria-label={s.closeBtn}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100">
                <div className="text-slate-500">{s.colTotalDeposits}</div>
                <div className="font-mono-num font-bold text-emerald-700 mt-1">
                  {formatCurrency(selectedCustomer.totalDeposits, 'USD', adminLang)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-100">
                <div className="text-slate-500">{s.colTotalWithdrawals}</div>
                <div className="font-mono-num font-bold text-[#D92D20] mt-1">
                  {formatCurrency(selectedCustomer.totalWithdrawals, 'USD', adminLang)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-100">
                <div className="text-slate-500">{s.colPendingDeposits}</div>
                <div className="font-mono-num font-bold text-amber-800 mt-1">
                  {formatCurrency(selectedCustomer.pendingDeposits, 'USD', adminLang)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-violet-50 border border-violet-100">
                <div className="text-slate-500">{s.colPendingWithdrawals}</div>
                <div className="font-mono-num font-bold text-violet-800 mt-1">
                  {formatCurrency(selectedCustomer.pendingWithdrawals, 'USD', adminLang)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">{s.colAvailableBalance}</div>
                <div className="font-mono-num font-bold text-slate-900 mt-1">
                  {formatCurrency(selectedCustomer.availableBalance, 'USD', adminLang)}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                {s.depositHistoryTitle} ({selectedCustomer.deposits.length})
              </h4>
              <div className="border border-slate-100 rounded-xl overflow-x-auto max-h-48">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="py-2 px-3">{s.colDepositRef}</th>
                      <th className="py-2 px-3">{s.colPaymentMethod}</th>
                      <th className="py-2 px-3 text-right">{s.colAmount}</th>
                      <th className="py-2 px-3">{s.colTxRef}</th>
                      <th className="py-2 px-3">{s.colRequestDate}</th>
                      <th className="py-2 px-3">{s.colStatus}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedCustomer.deposits.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-4 text-center text-slate-400">
                          {s.noRecords}
                        </td>
                      </tr>
                    ) : (
                      selectedCustomer.deposits.map((d: any) => (
                        <tr key={d.id}>
                          <td className="py-2 px-3 font-mono-num font-semibold">{d.orderRef}</td>
                          <td className="py-2 px-3">{d.channelLabel || d.channelCode}</td>
                          <td className="py-2 px-3 text-right font-mono-num">
                            {formatCurrency(d.amount, d.currency || 'USD', adminLang)}
                          </td>
                          <td className="py-2 px-3 font-mono-num">{d.utrReference || '—'}</td>
                          <td className="py-2 px-3">{new Date(d.createdAt).toLocaleString()}</td>
                          <td className="py-2 px-3 uppercase font-semibold">{d.status}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                {s.withdrawalHistoryTitle} ({selectedCustomer.withdrawals.length})
              </h4>
              <div className="border border-slate-100 rounded-xl overflow-x-auto max-h-48">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="py-2 px-3">{s.colWithdrawalRef}</th>
                      <th className="py-2 px-3">{s.colMethod}</th>
                      <th className="py-2 px-3 text-right">{s.colRequestedAmount}</th>
                      <th className="py-2 px-3">{s.colMaskedDest}</th>
                      <th className="py-2 px-3">{s.colRequestDate}</th>
                      <th className="py-2 px-3">{s.colStatus}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedCustomer.withdrawals.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-4 text-center text-slate-400">
                          {s.noRecords}
                        </td>
                      </tr>
                    ) : (
                      selectedCustomer.withdrawals.map((w: any) => (
                        <tr key={w.id}>
                          <td className="py-2 px-3 font-mono-num font-semibold">{w.orderRef}</td>
                          <td className="py-2 px-3">
                            {w.method === 'usdt_trc20' ? s.methodUsdt : s.methodBank}
                          </td>
                          <td className="py-2 px-3 text-right font-mono-num">
                            {formatCurrency(w.amount, 'USD', adminLang)}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px]">
                            {w.destinationMasked || w.accountNumberMasked || w.walletAddressMasked || '****'}
                          </td>
                          <td className="py-2 px-3">{new Date(w.createdAt).toLocaleString()}</td>
                          <td className="py-2 px-3 uppercase font-semibold">{w.status}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold"
              >
                {s.closeBtn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
