import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import {
  computeRoundTiming,
  createClockAnchor,
  type ServerClockAnchor,
} from '../../lib/syncClock';
import { at, type AdminLang } from './adminI18n';

type WinGoMode = '30s' | '1m' | '3m' | '5m';

const MODES: { id: WinGoMode; label: string }[] = [
  { id: '30s', label: 'WinGo 30 Seconds' },
  { id: '1m', label: 'WinGo 1 Minute' },
  { id: '3m', label: 'WinGo 3 Minutes' },
  { id: '5m', label: 'WinGo 5 Minutes' },
];

const MODE_LABELS: Record<WinGoMode, string> = {
  '30s': 'WinGo 30 Seconds',
  '1m': 'WinGo 1 Minute',
  '3m': 'WinGo 3 Minutes',
  '5m': 'WinGo 5 Minutes',
};

function classifyDisplay(num: number | null) {
  if (num === null || num === undefined) return { colors: '-', size: '-', parity: '-' };
  const colors =
    num === 0
      ? 'Red + Violet'
      : num === 5
        ? 'Green + Violet'
        : num % 2 === 1
          ? 'Green'
          : 'Red';
  const size = num >= 5 ? 'Big' : 'Small';
  const parity = num % 2 === 1 ? 'Odd' : 'Even';
  return { colors, size, parity };
}

function numberDotClass(num: number | null) {
  if (num === null || num === undefined) return 'bg-slate-200 text-slate-600';
  if (num === 0 || num === 5) return 'bg-violet-600 text-white';
  return num % 2 === 1 ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white';
}

export function AdminResultManagementPanel({
  adminLang,
  currentUserRole,
  onNotify,
}: {
  adminLang: AdminLang;
  currentUserRole: string;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const canMutate = currentUserRole === 'super_admin' || currentUserRole === 'admin';

  // Active game for Section 1 & Section 2
  const [gameMode, setGameMode] = useState<WinGoMode>('1m');
  const [gameData, setGameData] = useState<any>(null);
  const [clockAnchor, setClockAnchor] = useState<ServerClockAnchor | null>(null);
  const [perfTickMs, setPerfTickMs] = useState(() => performance.now());

  // Section 1: Set Up New Result Number (1-9) for Demo/Test + upcoming period
  const [selectedNumber, setSelectedNumber] = useState<number>(1);
  const [selectedDemoPeriodId, setSelectedDemoPeriodId] = useState<string>('');
  const [savingDemo, setSavingDemo] = useState(false);
  const [demoItems, setDemoItems] = useState<any[]>([]);

  // Section 3: Official Results History (independent 4 game tabs, search, pagination)
  const [historyMode, setHistoryMode] = useState<WinGoMode>('1m');
  const [historySearch, setHistorySearch] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyData, setHistoryData] = useState<any>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Clean modals for Production Round Verification / Publication & Details
  const [viewRoundModal, setViewRoundModal] = useState<any>(null);
  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [verifyNum, setVerifyNum] = useState<number>(0);
  const [verifySource, setVerifySource] = useState('official_external_draw');
  const [verifyEvidence, setVerifyEvidence] = useState('');
  const [verifyReason, setVerifyReason] = useState('');
  const [verifying, setVerifying] = useState(false);

  const loadGameSection = useCallback(async () => {
    const t0 = performance.now();
    try {
      const [ov, demoRes] = await Promise.all([
        apiFetch<any>(`/api/admin/result-management/overview?mode=${gameMode}&page=1&pageSize=10`, {
          cache: 'no-store',
        }),
        apiFetch<{ items: any[] }>(`/api/admin/result-management/demo-results?mode=${gameMode}`, {
          cache: 'no-store',
        }).catch(() => ({ items: [] })),
      ]);
      const t1 = performance.now();
      if (typeof ov?.serverTimeMs === 'number') {
        setClockAnchor(createClockAnchor(ov.serverTimeMs, t0, t1));
        setPerfTickMs(t1);
      }
      setGameData(ov);
      setDemoItems(demoRes.items || []);
    } catch (err: any) {
      onNotify(err?.message || 'Unable to load game round data.', true);
    }
  }, [gameMode, onNotify]);

  const loadHistorySection = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const qs = new URLSearchParams({
        mode: historyMode,
        page: String(historyPage),
        pageSize: '15',
      });
      if (historySearch.trim()) qs.set('search', historySearch.trim());
      const res = await apiFetch<any>(`/api/admin/result-management/overview?${qs.toString()}`, {
        cache: 'no-store',
      });
      setHistoryData(res?.history || { items: [], pagination: { page: 1, totalPages: 1, total: 0 } });
    } catch (err: any) {
      onNotify(err?.message || 'Unable to load Official Results History.', true);
    } finally {
      setLoadingHistory(false);
    }
  }, [historyMode, historyPage, historySearch, onNotify]);

  useEffect(() => {
    loadGameSection();
    const iv = setInterval(() => loadGameSection().catch(() => {}), 5000);
    return () => clearInterval(iv);
  }, [loadGameSection]);

  useEffect(() => {
    loadHistorySection();
  }, [loadHistorySection]);

  useEffect(() => {
    const id = setInterval(() => setPerfTickMs(performance.now()), 250);
    return () => clearInterval(id);
  }, []);

  const cur = gameData?.currentRound;
  const upcoming = gameData?.upcomingRounds || [];
  const activeDemoPeriod =
    upcoming.find((u: any) => u.periodId === selectedDemoPeriodId) || upcoming[0] || null;

  const timing = computeRoundTiming({
    anchor: clockAnchor,
    bettingClosesAtIso: cur?.bettingClosesAt || cur?.closesAt,
    resultAtIso: cur?.resultAt || cur?.endsAt,
    roundStatus: cur?.roundStatus || cur?.status,
    modePaused: gameData?.modePaused,
    perfNowMs: perfTickMs,
  });

  const handleSaveDemoResult = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate || !activeDemoPeriod) return;
    setSavingDemo(true);
    try {
      await apiFetch('/api/admin/result-management/demo-results', {
        method: 'POST',
        body: JSON.stringify({
          mode: gameMode,
          periodId: activeDemoPeriod.periodId,
          testNumber: selectedNumber,
        }),
      });
      onNotify(
        `Saved test result #${selectedNumber} for ${MODE_LABELS[gameMode]} period #${activeDemoPeriod.periodId}.`
      );
      await loadGameSection();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to save test result.', true);
    } finally {
      setSavingDemo(false);
    }
  };

  const handleDeleteDemo = async (id: number) => {
    try {
      await apiFetch(`/api/admin/result-management/demo-results/${id}`, { method: 'DELETE' });
      onNotify('Demo test setup removed.');
      await loadGameSection();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to remove demo test setup.', true);
    }
  };

  const handleVerifyProductionRound = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cur?.id) return;
    setVerifying(true);
    try {
      await apiFetch(`/api/admin/result-management/rounds/${cur.id}/verify`, {
        method: 'POST',
        body: JSON.stringify({
          winningNumber: verifyNum,
          officialSource: verifySource.trim(),
          evidence: verifyEvidence.trim(),
          reason: verifyReason.trim(),
        }),
      });
      onNotify(`Verified official result #${verifyNum} for period #${cur.periodId}.`);
      setVerifyModalOpen(false);
      await Promise.all([loadGameSection(), loadHistorySection()]);
    } catch (err: any) {
      onNotify(err?.message || 'Unable to verify official result.', true);
    } finally {
      setVerifying(false);
    }
  };

  const handlePublishProductionRound = async () => {
    if (!cur?.id) return;
    setVerifying(true);
    try {
      await apiFetch(`/api/admin/result-management/rounds/${cur.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          resultSource: cur.resultStatus === 'verified' ? 'official_verified' : 'csprng_auto',
        }),
      });
      onNotify(`Published official result for period #${cur.periodId}.`);
      await Promise.all([loadGameSection(), loadHistorySection()]);
    } catch (err: any) {
      onNotify(err?.message || 'Unable to publish official result.', true);
    } finally {
      setVerifying(false);
    }
  };

  const handleOpenViewRound = async (roundId: number) => {
    try {
      const res = await apiFetch<any>(`/api/admin/result-management/rounds/${roundId}`);
      setViewRoundModal(res);
    } catch (err: any) {
      onNotify(err?.message || 'Unable to load round details.', true);
    }
  };

  const previewMeta = classifyDisplay(selectedNumber);
  const historyItems = historyData?.items || [];
  const pagination = historyData?.pagination;

  return (
    <div className="space-y-6">
      {/* ================================================================= */}
      {/* SECTION 1: SET UP NEW RESULT NUMBER (1–9)                         */}
      {/* ================================================================= */}
      <section className="bg-[#121826] rounded-2xl border border-purple-500/40 p-5 sm:p-6 shadow-md text-white space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-purple-500/25 pb-4">
          <div>
            <h2 className="text-base sm:text-lg font-display font-extrabold text-white tracking-tight">
              Set Up New Result Number
            </h2>
            <p className="text-xs text-purple-200/80 mt-0.5">
              Select 1–9 for isolated Demo/Test setup ({MODE_LABELS[gameMode]}). Live production rounds remain protected by cryptographic draw &amp; official verification.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="px-3 py-1 rounded-full bg-purple-500/20 border border-purple-400/40 text-purple-100 font-semibold">
              {MODE_LABELS[gameMode]}
            </span>
          </div>
        </div>

        {/* 9 Large Number Cards (1–9) — Always clickable */}
        <div className="grid grid-cols-3 sm:grid-cols-9 gap-2.5">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => {
            const meta = classifyDisplay(n);
            const isSelected = selectedNumber === n;
            return (
              <button
                key={n}
                type="button"
                onClick={() => setSelectedNumber(n)}
                className={`rounded-2xl p-3 border transition flex flex-col items-center justify-center gap-1.5 cursor-pointer ${
                  isSelected
                    ? 'bg-purple-600/35 border-purple-400 ring-2 ring-purple-400/60 shadow-lg scale-[1.02]'
                    : 'bg-slate-900/80 border-purple-500/30 hover:border-purple-400 hover:bg-purple-950/40'
                }`}
              >
                <span
                  className={`w-11 h-11 rounded-full flex items-center justify-center text-lg font-extrabold font-mono-num shadow-sm ${numberDotClass(
                    n
                  )}`}
                >
                  {n}
                </span>
                <span className="text-[11px] font-bold text-purple-100">{meta.colors}</span>
                <span className="text-[10px] text-slate-400">
                  {meta.size} · {meta.parity}
                </span>
              </button>
            );
          })}
        </div>

        {/* Result Preview + Upcoming Period Selector + Save Control */}
        <form
          onSubmit={handleSaveDemoResult}
          className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-end pt-2 border-t border-purple-500/25"
        >
          <div className="lg:col-span-4 bg-slate-900/90 rounded-xl p-3 border border-purple-500/30 flex items-center gap-3">
            <span
              className={`w-10 h-10 rounded-full flex items-center justify-center text-base font-extrabold font-mono-num shrink-0 ${numberDotClass(
                selectedNumber
              )}`}
            >
              {selectedNumber}
            </span>
            <div className="text-xs min-w-0">
              <div className="text-purple-200 font-semibold">Selected Preview</div>
              <div className="font-bold text-white truncate">
                {previewMeta.colors} · {previewMeta.size} · {previewMeta.parity}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <label className="block text-[11px] font-semibold text-purple-200 mb-1">
              Upcoming Period ID ({MODE_LABELS[gameMode]})
            </label>
            <select
              value={activeDemoPeriod?.periodId || ''}
              onChange={(e) => setSelectedDemoPeriodId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-slate-900 border border-purple-500/40 text-xs font-mono-num font-bold text-white focus:outline-none focus:border-purple-400"
            >
              {upcoming.map((u: any) => (
                <option key={u.periodId} value={u.periodId}>
                  #{u.periodId} ({new Date(u.endsAt || u.resultAt).toLocaleTimeString()})
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-3 flex gap-2">
            {canMutate && (
              <button
                type="submit"
                disabled={savingDemo || !activeDemoPeriod}
                className="flex-1 h-10 px-4 rounded-xl bg-gradient-to-r from-[#D92D20] to-[#F97316] hover:opacity-95 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {savingDemo ? 'Saving...' : 'Save Test Result'}
              </button>
            )}
          </div>
        </form>

        {demoItems.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1 text-xs">
            {demoItems.slice(0, 5).map((d: any) => (
              <div
                key={d.id}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/90 border border-purple-500/30"
              >
                <span className="font-mono-num font-bold text-purple-200">#{d.periodId}</span>
                <span
                  className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] font-bold ${numberDotClass(
                    d.testNumber
                  )}`}
                >
                  {d.testNumber}
                </span>
                <span className="text-[10px] uppercase text-slate-300">{d.status}</span>
                {canMutate && d.status === 'scheduled' && (
                  <button
                    type="button"
                    onClick={() => handleDeleteDemo(d.id)}
                    className="text-rose-400 hover:text-rose-300 cursor-pointer"
                    title="Remove"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* SECTION 2: SELECT WINGO GAME                                      */}
      {/* ================================================================= */}
      <section className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-display font-bold text-slate-900">Select WinGo Game</h2>
          <button
            type="button"
            onClick={() => loadGameSection()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {at(adminLang, 'refresh')}
          </button>
        </div>

        {/* Four Clear Game Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setGameMode(m.id);
                setHistoryMode(m.id);
                setHistoryPage(1);
                setSelectedDemoPeriodId('');
              }}
              className={`px-4 py-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                gameMode === m.id
                  ? 'bg-gradient-to-r from-[#D92D20] to-[#F97316] text-white border-transparent shadow-sm'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* Selected Game Round & Schedule Summary */}
        {cur && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs pt-1">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
              <div className="text-slate-500">Current Period ID</div>
              <div className="font-mono-num font-bold text-slate-900 mt-1">{cur.periodId}</div>
            </div>
            <div className="p-3 rounded-xl bg-orange-50/70 border border-orange-200/70">
              <div className="text-[#D92D20]">Next Period ID</div>
              <div className="font-mono-num font-bold text-slate-900 mt-1">
                {cur.nextPeriodId || upcoming[0]?.periodId || '—'}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200/70">
              <div className="text-rose-700 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" /> Countdown
              </div>
              <div className="text-base font-mono-num font-extrabold text-[#D92D20] mt-0.5">
                {String(timing.remainingSeconds).padStart(2, '0')}s
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
              <div className="text-slate-500">Betting Status</div>
              <div className="font-bold text-slate-900 mt-1">
                {timing.bettingOpen ? 'Betting Open' : 'Betting Closed'} ({timing.cutoffRemainingSeconds}s)
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
              <div className="text-slate-500">Scheduled Result Time</div>
              <div className="font-mono-num font-semibold text-slate-800 mt-1">
                {new Date(cur.endsAt).toLocaleTimeString()}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 flex flex-col justify-between gap-1.5">
              <div className="text-slate-500">Production Control</div>
              {canMutate ? (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={timing.bettingOpen || cur.resultStatus === 'verified'}
                    onClick={() => setVerifyModalOpen(true)}
                    className="flex-1 py-1 px-2 rounded-lg bg-slate-900 text-white text-[11px] font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Verify
                  </button>
                  <button
                    type="button"
                    disabled={timing.bettingOpen || timing.remainingSeconds > 0 || verifying}
                    onClick={handlePublishProductionRound}
                    className="flex-1 py-1 px-2 rounded-lg bg-[#D92D20] text-white text-[11px] font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Publish
                  </button>
                </div>
              ) : (
                <span className="font-semibold text-slate-700 capitalize">{cur.resultStatus || 'Scheduled'}</span>
              )}
            </div>
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* SECTION 3: OFFICIAL RESULTS HISTORY (FOUR SEPARATE GAME TABS)     */}
      {/* ================================================================= */}
      <section className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-5 border-b border-slate-100 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-display font-bold text-slate-900">Official Results History</h2>
            <div className="relative text-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => {
                  setHistorySearch(e.target.value);
                  setHistoryPage(1);
                }}
                placeholder="Search Period ID..."
                className="h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-slate-50 w-56 focus:outline-none focus:border-[#D92D20]"
              />
            </div>
          </div>

          {/* Four Separate History Tabs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setHistoryMode(m.id);
                  setHistoryPage(1);
                }}
                className={`px-3 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  historyMode === m.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="py-3 px-4">Period ID</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Time</th>
                <th className="py-3 px-4">Winning Number</th>
                <th className="py-3 px-4">Color</th>
                <th className="py-3 px-4">Big / Small</th>
                <th className="py-3 px-4">Odd / Even</th>
                <th className="py-3 px-4">Verification</th>
                <th className="py-3 px-4">Publication</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loadingHistory && historyItems.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-400">
                    ...
                  </td>
                </tr>
              ) : historyItems.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-400">
                    No published results found.
                  </td>
                </tr>
              ) : (
                historyItems.map((r: any) => {
                  const disp = classifyDisplay(r.winningNumber);
                  const ts = new Date(r.publishedAt || r.settledAt || r.endsAt);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono-num font-bold text-slate-900">{r.periodId}</td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{ts.toLocaleDateString()}</td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{ts.toLocaleTimeString()}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`w-6 h-6 rounded-full inline-flex items-center justify-center font-bold font-mono-num ${numberDotClass(
                            r.winningNumber
                          )}`}
                        >
                          {r.winningNumber}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-700 whitespace-nowrap">{disp.colors}</td>
                      <td className="py-3 px-4 font-semibold text-slate-700">{disp.size}</td>
                      <td className="py-3 px-4 font-semibold text-slate-700">{disp.parity}</td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold uppercase text-[10px]">
                          {r.verifiedAt ? 'Verified' : r.resultSource || 'CSPRNG'}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold uppercase text-[10px]">
                          {r.publicationStatus || 'Published'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenViewRound(r.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {pagination && (
          <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <span>
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} rounds)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => setHistoryPage(pagination.page - 1)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => setHistoryPage(pagination.page + 1)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Production Official Result Verification Modal */}
      {verifyModalOpen && cur && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleVerifyProductionRound}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#D92D20]" />
                <span>Verify Official Result · #{cur.periodId}</span>
              </div>
              <button type="button" onClick={() => setVerifyModalOpen(false)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setVerifyNum(n)}
                  className={`w-8 h-8 rounded-lg font-bold font-mono-num border cursor-pointer ${
                    verifyNum === n ? 'bg-[#D92D20] text-white border-[#D92D20]' : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
            <input
              type="text"
              required
              minLength={4}
              value={verifySource}
              onChange={(e) => setVerifySource(e.target.value)}
              placeholder="Official source"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-slate-50"
            />
            <input
              type="text"
              required
              minLength={8}
              value={verifyEvidence}
              onChange={(e) => setVerifyEvidence(e.target.value)}
              placeholder="Verification evidence (min 8 chars)"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-slate-50"
            />
            <input
              type="text"
              required
              minLength={5}
              value={verifyReason}
              onChange={(e) => setVerifyReason(e.target.value)}
              placeholder="Verification reason (min 5 chars)"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-slate-50"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setVerifyModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200">
                Cancel
              </button>
              <button
                type="submit"
                disabled={verifying}
                className="px-4 py-2 rounded-lg bg-[#D92D20] text-white font-bold inline-flex items-center gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {verifying ? 'Saving...' : 'Verify Result'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* View Round Details Modal */}
      {viewRoundModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Round #{viewRoundModal.round?.periodId} ({MODE_LABELS[(viewRoundModal.round?.mode as WinGoMode) || '1m']})
              </h3>
              <button type="button" onClick={() => setViewRoundModal(null)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-50">
                <div className="text-slate-400">Winning Number</div>
                <div className="font-bold text-slate-900">{viewRoundModal.round?.winningNumber ?? 'Pending'}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50">
                <div className="text-slate-400">Result Source</div>
                <div className="font-mono text-slate-900">{viewRoundModal.round?.resultSource || '-'}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50">
                <div className="text-slate-400">Status</div>
                <div className="font-bold text-slate-900 uppercase">{viewRoundModal.round?.status}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50">
                <div className="text-slate-400">Total Bets</div>
                <div className="font-mono font-bold text-slate-900">{viewRoundModal.betStats?.betCount ?? 0}</div>
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 font-mono text-[11px] break-all">
              SHA-256 Commitment: {viewRoundModal.round?.serverSeedHash}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
