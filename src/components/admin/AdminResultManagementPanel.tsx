import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  FileSearch,
  Lock,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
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

  // Section 1: Simple Result Control (1-9, Current/Next Result, Save Result)
  const [selectedNumber, setSelectedNumber] = useState<number>(1);
  const [roundTarget, setRoundTarget] = useState<'current' | 'next'>('current');
  const [savingResult, setSavingResult] = useState(false);

  // Section 3: Official Results History (independent 4 game tabs, search, pagination, audit history)
  const [historyMode, setHistoryMode] = useState<WinGoMode>('1m');
  const [historyView, setHistoryView] = useState<'results' | 'audit'>('results');
  const [historySearch, setHistorySearch] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyData, setHistoryData] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Schedule & Pause controls
  const [cutoffInput, setCutoffInput] = useState('10');
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);
  const [committingNext, setCommittingNext] = useState(false);

  // Clean modal for Round Details & Audited Correction
  const [viewRoundModal, setViewRoundModal] = useState<any>(null);
  const [correctNumber, setCorrectNumber] = useState<string>('0');
  const [correctReason, setCorrectReason] = useState<string>('');
  const [correctEvidence, setCorrectEvidence] = useState<string>('');
  const [savingCorrection, setSavingCorrection] = useState(false);

  const loadGameSection = useCallback(async () => {
    const t0 = performance.now();
    try {
      const ov = await apiFetch<any>(`/api/admin/result-management/overview?mode=${gameMode}&page=1&pageSize=10`, {
        cache: 'no-store',
      });
      const t1 = performance.now();
      if (typeof ov?.serverTimeMs === 'number') {
        setClockAnchor(createClockAnchor(ov.serverTimeMs, t0, t1));
        setPerfTickMs(t1);
      }
      setGameData(ov);
      const c = ov?.ruleset?.config?.cutoffs?.[gameMode];
      if (typeof c === 'number') setCutoffInput(String(c));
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
      setAuditLogs(res?.auditLogs || []);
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
  const nextRound = upcoming[0] || null;
  const isTargetingCurrent = roundTarget === 'current';
  const activeTargetPeriodId = isTargetingCurrent
    ? cur?.periodId || ''
    : nextRound?.periodId || cur?.nextPeriodId || '';

  const timing = computeRoundTiming({
    anchor: clockAnchor,
    bettingClosesAtIso: cur?.bettingClosesAt || cur?.closesAt,
    resultAtIso: cur?.resultAt || cur?.endsAt,
    roundStatus: cur?.roundStatus || cur?.status,
    modePaused: gameData?.modePaused,
    perfNowMs: perfTickMs,
  });

  const nextTiming = computeRoundTiming({
    anchor: clockAnchor,
    bettingClosesAtIso: nextRound?.bettingClosesAt || nextRound?.closesAt,
    resultAtIso: nextRound?.resultAt || nextRound?.endsAt,
    roundStatus: nextRound?.roundStatus || nextRound?.status,
    modePaused: gameData?.modePaused,
    perfNowMs: perfTickMs,
  });

  const handleSaveResult = async () => {
    if (!canMutate) return;
    if (roundTarget === 'next') {
      if (!nextRound?.periodId) return;
      setSavingResult(true);
      try {
        await apiFetch('/api/admin/result-management/upcoming/commit', {
          method: 'POST',
          body: JSON.stringify({
            mode: gameMode,
            periodId: nextRound.periodId,
          }),
        });
        onNotify(
          `Prepared Next Result #${nextRound.periodId} (${MODE_LABELS[gameMode]}) with cryptographic commitment.`
        );
        await Promise.all([loadGameSection(), loadHistorySection()]);
      } catch (err: any) {
        onNotify(err?.message || 'Unable to prepare next result.', true);
      } finally {
        setSavingResult(false);
      }
      return;
    }

    if (!cur?.id) return;
    if (timing.bettingOpen) {
      onNotify(
        `Betting is still open for #${cur.periodId}. Preview updated; official result can only be published after betting closes.`,
        true
      );
      return;
    }
    if (cur.status === 'settled' || cur.publicationStatus === 'published') {
      onNotify(`Period #${cur.periodId} is already published.`, true);
      return;
    }

    setSavingResult(true);
    try {
      const res = await apiFetch<{ round: any }>(`/api/admin/result-management/rounds/${cur.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          resultSource: 'csprng_auto',
          reason: `Published independently verified CSPRNG result for ${MODE_LABELS[gameMode]} period ${cur.periodId}`,
        }),
      });
      const publishedNum = res?.round?.winningNumber;
      onNotify(
        `Published independently verified official result${
          typeof publishedNum === 'number' ? ` #${publishedNum}` : ''
        } for ${MODE_LABELS[gameMode]} period #${cur.periodId}.`
      );
      await Promise.all([loadGameSection(), loadHistorySection()]);
    } catch (err: any) {
      onNotify(err?.message || 'Unable to publish official result.', true);
    } finally {
      setSavingResult(false);
    }
  };

  const errorRounds = (gameData?.pendingReviewRounds || []).filter((r: any) => Boolean(r.processingError));

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate) return;
    setSavingSchedule(true);
    try {
      await apiFetch('/api/admin/result-management/schedule-config', {
        method: 'PUT',
        body: JSON.stringify({ mode: gameMode, bettingCutoffSeconds: Number(cutoffInput) }),
      });
      onNotify(`Saved ${MODE_LABELS[gameMode]} betting cutoff (${cutoffInput}s).`);
      await loadGameSection();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to save schedule rule.', true);
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleTogglePause = async () => {
    if (!canMutate) return;
    setTogglingPause(true);
    const nextPaused = !gameData?.modePaused;
    try {
      await apiFetch('/api/admin/result-management/pause', {
        method: 'POST',
        body: JSON.stringify({
          mode: gameMode,
          paused: nextPaused,
          reason: nextPaused ? 'Paused via Admin Result Management' : 'Resumed via Admin Result Management',
        }),
      });
      onNotify(`${MODE_LABELS[gameMode]} ${nextPaused ? 'paused' : 'resumed'}.`);
      await Promise.all([loadGameSection(), loadHistorySection()]);
    } catch (err: any) {
      onNotify(err?.message || 'Unable to update pause status.', true);
    } finally {
      setTogglingPause(false);
    }
  };

  const handlePreCommitNext = async () => {
    if (!canMutate || !nextRound?.periodId) return;
    setCommittingNext(true);
    try {
      await apiFetch('/api/admin/result-management/upcoming/commit', {
        method: 'POST',
        body: JSON.stringify({
          mode: gameMode,
          periodId: nextRound.periodId,
        }),
      });
      onNotify(`Pre-committed CSPRNG seed for ${MODE_LABELS[gameMode]} #${nextRound.periodId}.`);
      await Promise.all([loadGameSection(), loadHistorySection()]);
    } catch (err: any) {
      onNotify(err?.message || 'Unable to pre-commit upcoming round.', true);
    } finally {
      setCommittingNext(false);
    }
  };

  const handleOpenViewRound = async (roundId: number) => {
    try {
      const res = await apiFetch<any>(`/api/admin/result-management/rounds/${roundId}`);
      setViewRoundModal(res);
      setCorrectNumber(String(res?.round?.winningNumber ?? 0));
      setCorrectReason('');
      setCorrectEvidence('');
    } catch (err: any) {
      onNotify(err?.message || 'Unable to load round details.', true);
    }
  };

  const handleCorrectResult = async (e: React.FormEvent) => {
    e.preventDefault();
    const roundId = viewRoundModal?.round?.id;
    if (!canMutate || !roundId) return;
    if (correctReason.trim().length < 8) {
      onNotify('Correction reason must be at least 8 characters.', true);
      return;
    }
    if (correctEvidence.trim().length < 8) {
      onNotify('Verifiable evidence must be at least 8 characters.', true);
      return;
    }
    setSavingCorrection(true);
    try {
      await apiFetch(`/api/admin/result-management/rounds/${roundId}/correct`, {
        method: 'POST',
        body: JSON.stringify({
          newWinningNumber: Number(correctNumber),
          reason: correctReason.trim(),
          evidence: correctEvidence.trim(),
        }),
      });
      onNotify(`Audited correction applied for period #${viewRoundModal.round.periodId}.`);
      await Promise.all([
        handleOpenViewRound(roundId),
        loadGameSection(),
        loadHistorySection(),
      ]);
    } catch (err: any) {
      onNotify(err?.message || 'Unable to apply audited correction.', true);
    } finally {
      setSavingCorrection(false);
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
              SET UP RESULT NUMBER
            </h2>
            <p className="text-xs text-purple-200/80 mt-0.5">
              {MODE_LABELS[gameMode]} · Period #{cur?.periodId || '—'} ·{' '}
              {timing.bettingOpen
                ? 'Betting is open — official result submission is locked until betting closes.'
                : 'Betting is closed — submit independently verified official result & evidence.'}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="px-3 py-1 rounded-full bg-purple-500/20 border border-purple-400/40 text-purple-100 font-semibold">
              {MODE_LABELS[gameMode]}
            </span>
            <span className="px-3 py-1 rounded-full bg-slate-900 border border-purple-400/40 font-mono-num text-purple-100 font-bold">
              #{cur?.periodId || '—'}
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

        {/* Selected Preview + Current Result / Next Result Selector + Save Result */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-center pt-2 border-t border-purple-500/25">
          <div className="lg:col-span-5 bg-slate-900/90 rounded-xl p-3 border border-purple-500/30 flex items-center gap-3">
            <span
              className={`w-10 h-10 rounded-full flex items-center justify-center text-base font-extrabold font-mono-num shrink-0 ${numberDotClass(
                selectedNumber
              )}`}
            >
              {selectedNumber}
            </span>
            <div className="text-xs min-w-0">
              <div className="text-purple-200 font-semibold truncate">
                Preview · {MODE_LABELS[gameMode]} (#{activeTargetPeriodId || '—'})
              </div>
              <div className="font-bold text-white truncate">
                {previewMeta.colors} · {previewMeta.size} · {previewMeta.parity}
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setRoundTarget('current')}
              className={`h-11 px-3 rounded-xl border text-xs font-bold transition cursor-pointer flex flex-col items-start justify-center ${
                roundTarget === 'current'
                  ? 'bg-purple-600/40 border-purple-400 text-white'
                  : 'bg-slate-900 border-purple-500/30 text-purple-200 hover:border-purple-400'
              }`}
            >
              <span>Current Result</span>
              <span className="text-[10px] font-mono-num opacity-80">#{cur?.periodId || '—'}</span>
            </button>
            <button
              type="button"
              onClick={() => setRoundTarget('next')}
              className={`h-11 px-3 rounded-xl border text-xs font-bold transition cursor-pointer flex flex-col items-start justify-center ${
                roundTarget === 'next'
                  ? 'bg-purple-600/40 border-purple-400 text-white'
                  : 'bg-slate-900 border-purple-500/30 text-purple-200 hover:border-purple-400'
              }`}
            >
              <span>Next Result</span>
              <span className="text-[10px] font-mono-num opacity-80">
                #{nextRound?.periodId || cur?.nextPeriodId || '—'}
              </span>
            </button>
          </div>

          <div className="lg:col-span-3 flex items-center gap-2">
            <span className="px-2.5 py-2 rounded-xl bg-slate-900 border border-purple-400/40 font-mono-num text-[11px] font-bold text-purple-100 shrink-0">
              #{activeTargetPeriodId || '—'}
            </span>
            {canMutate && (
              <button
                type="button"
                disabled={savingResult}
                onClick={handleSaveResult}
                className="flex-1 h-11 px-4 rounded-xl bg-gradient-to-r from-[#D92D20] to-[#F97316] hover:opacity-95 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {savingResult ? 'Saving...' : 'SAVE RESULT'}
              </button>
            )}
          </div>
        </div>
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

        {/* Current Active Round + Next Upcoming Round Management */}
        {cur && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
            {/* 1. CURRENT ACTIVE ROUND */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-[#D92D20] text-[10px] font-extrabold tracking-wide uppercase">
                    Current Active Round
                  </span>
                  <span className="text-xs font-bold text-slate-800">{MODE_LABELS[gameMode]}</span>
                </div>
                <div className="flex items-center gap-1.5 text-sm font-mono-num font-extrabold text-[#D92D20]">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{String(timing.remainingSeconds).padStart(2, '0')}s</span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-white border border-slate-200/70">
                  <div className="text-[11px] text-slate-500">Current Period ID</div>
                  <div className="font-mono-num font-bold text-slate-900 mt-0.5">{cur.periodId}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-slate-200/70">
                  <div className="text-[11px] text-slate-500">Betting Status</div>
                  <div className={`font-bold mt-0.5 ${timing.bettingOpen ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {timing.bettingOpen ? 'Betting Open' : 'Betting Closed'} ({timing.cutoffRemainingSeconds}s)
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-slate-200/70">
                  <div className="text-[11px] text-slate-500">Scheduled Result Time</div>
                  <div className="font-mono-num font-semibold text-slate-800 mt-0.5">
                    {new Date(cur.endsAt).toLocaleTimeString()}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-slate-200/70">
                  <div className="text-[11px] text-slate-500">Published Result</div>
                  <div className="font-mono-num font-bold text-slate-900 mt-0.5">
                    {cur.winningNumber !== null && cur.winningNumber !== undefined
                      ? `#${cur.winningNumber} (${cur.publicationStatus || 'published'})`
                      : `Pending (${cur.publicationStatus || 'scheduled'})`}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-slate-200/70">
                  <div className="text-[11px] text-slate-500">Verification Status</div>
                  <div className="font-semibold text-emerald-700 mt-0.5 capitalize">
                    {cur.verificationStatus || 'committed'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-slate-200/70">
                  <div className="text-[11px] text-slate-500">Publication Status</div>
                  <div className="font-semibold text-slate-800 mt-0.5 capitalize">
                    {cur.publicationStatus || 'scheduled'}
                  </div>
                </div>
              </div>

              {/* Current Lifecycle Progress */}
              <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-1.5 bg-white px-3 py-2 rounded-xl border border-slate-200/70">
                <span className={timing.bettingOpen ? 'font-bold text-emerald-700' : 'text-slate-400'}>Betting Open</span>
                <span>→</span>
                <span className={!timing.bettingOpen && cur.status !== 'settled' ? 'font-bold text-amber-700' : 'text-slate-400'}>Betting Closed</span>
                <span>→</span>
                <span>Official Draw</span>
                <span>→</span>
                <span>Verification</span>
                <span>→</span>
                <span>Settlement</span>
                <span>→</span>
                <span className={cur.publicationStatus === 'published' ? 'font-bold text-emerald-700' : ''}>Publication</span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                  <Lock className="w-3.5 h-3.5 text-emerald-600" />
                  <span>
                    {timing.bettingOpen
                      ? 'Outcome locked while betting is open'
                      : 'Awaiting automatic CSPRNG draw & settlement'}
                  </span>
                </div>
                {cur.id && (
                  <button
                    type="button"
                    onClick={() => handleOpenViewRound(cur.id)}
                    className="h-8 px-3 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" /> Inspect Official Result
                  </button>
                )}
              </div>
            </div>

            {/* 2. NEXT UPCOMING ROUND */}
            <div className="rounded-2xl border border-orange-200/80 bg-orange-50/40 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-orange-200/70 pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-orange-100 text-orange-800 text-[10px] font-extrabold tracking-wide uppercase">
                    Next Upcoming Round
                  </span>
                  <span className="text-xs font-bold text-slate-800">{MODE_LABELS[gameMode]}</span>
                </div>
                <div className="flex items-center gap-1.5 text-sm font-mono-num font-extrabold text-orange-700">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{String(nextTiming.remainingSeconds).padStart(2, '0')}s</span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-white border border-orange-200/60">
                  <div className="text-[11px] text-slate-500">Next Period ID</div>
                  <div className="font-mono-num font-bold text-slate-900 mt-0.5">
                    {nextRound?.periodId || cur.nextPeriodId || '—'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-orange-200/60">
                  <div className="text-[11px] text-slate-500">Scheduled Result Time</div>
                  <div className="font-mono-num font-semibold text-slate-800 mt-0.5">
                    {nextRound?.endsAt ? new Date(nextRound.endsAt).toLocaleTimeString() : '—'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-orange-200/60">
                  <div className="text-[11px] text-slate-500">Countdown</div>
                  <div className="font-mono-num font-bold text-orange-700 mt-0.5">
                    {String(nextTiming.remainingSeconds).padStart(2, '0')}s
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-orange-200/60">
                  <div className="text-[11px] text-slate-500">Round Status</div>
                  <div className={`font-bold mt-0.5 capitalize ${gameData?.modePaused ? 'text-amber-700' : 'text-slate-900'}`}>
                    {gameData?.modePaused ? 'Paused' : nextRound?.roundStatus || 'scheduled'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-orange-200/60 sm:col-span-2">
                  <div className="text-[11px] text-slate-500">Official Result Processing Status</div>
                  <div className="font-semibold text-emerald-700 mt-0.5">
                    {nextRound?.verificationStatus === 'committed'
                      ? `Pre-Committed Seed (${String(nextRound.serverSeedHash || '').slice(0, 10)}…)`
                      : 'Auto-Commit Scheduled (CSPRNG)'}{' '}
                    · <span className="capitalize text-slate-600">{nextRound?.publicationStatus || 'scheduled'}</span>
                  </div>
                </div>
              </div>

              {/* Next Lifecycle Progress */}
              <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-1.5 bg-white px-3 py-2 rounded-xl border border-orange-200/60">
                <span className="font-bold text-orange-700">Scheduled</span>
                <span>→</span>
                <span>Betting Open</span>
                <span>→</span>
                <span>Betting Closed</span>
                <span>→</span>
                <span>Official Draw</span>
                <span>→</span>
                <span>Verification</span>
                <span>→</span>
                <span>Settlement</span>
                <span>→</span>
                <span>Publication</span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                {canMutate && nextRound?.periodId && (
                  nextRound.verificationStatus === 'committed' ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Seed Pre-Committed
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={committingNext}
                      onClick={handlePreCommitNext}
                      className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{committingNext ? 'Committing...' : 'Pre-Commit Seed'}</span>
                    </button>
                  )
                )}

                {canMutate && (
                  <button
                    type="button"
                    disabled={togglingPause}
                    onClick={handleTogglePause}
                    className={`h-8 px-3 rounded-lg font-semibold inline-flex items-center gap-1.5 border cursor-pointer disabled:opacity-50 ${
                      gameData?.modePaused
                        ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
                    }`}
                  >
                    {gameData?.modePaused ? <PlayCircle className="w-3.5 h-3.5" /> : <PauseCircle className="w-3.5 h-3.5" />}
                    <span>{gameData?.modePaused ? 'Resume Future Rounds' : 'Pause Future Rounds'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {errorRounds.length > 0 && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Pending automatic retry for {errorRounds.length} round(s): #{errorRounds[0].periodId} ({errorRounds[0].processingError})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleOpenViewRound(errorRounds[0].id)}
                className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold cursor-pointer"
              >
                Inspect Error
              </button>
              <button
                type="button"
                onClick={() => loadGameSection()}
                className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold cursor-pointer"
              >
                Retry Now
              </button>
            </div>
          </div>
        )}

        {/* Draw Schedule Control */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
          <form onSubmit={handleSaveSchedule} className="flex flex-wrap items-center gap-2">
            <Settings className="w-4 h-4 text-slate-500" />
            <span className="font-semibold text-slate-700">Betting Cutoff (s):</span>
            <input
              type="number"
              min={3}
              max={gameMode === '30s' ? 25 : 60}
              disabled={!canMutate}
              value={cutoffInput}
              onChange={(e) => setCutoffInput(e.target.value)}
              className="w-20 h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 font-mono-num font-bold text-slate-900"
            />
            {canMutate && (
              <button
                type="submit"
                disabled={savingSchedule}
                className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold disabled:opacity-50 cursor-pointer"
              >
                {savingSchedule ? 'Saving...' : 'Save Schedule'}
              </button>
            )}
          </form>
          <div className="text-[11px] text-slate-500">
            Applies to current &amp; upcoming {MODE_LABELS[gameMode]} rounds independently.
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* SECTION 3: OFFICIAL RESULTS HISTORY (FOUR SEPARATE GAME TABS)     */}
      {/* ================================================================= */}
      <section className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-5 border-b border-slate-100 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-display font-bold text-slate-900">Official Results History</h2>
              <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setHistoryView('results')}
                  className={`px-3 py-1 rounded-lg font-semibold cursor-pointer ${
                    historyView === 'results' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Results
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryView('audit')}
                  className={`px-3 py-1 rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    historyView === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  <FileSearch className="w-3 h-3" /> Audit History ({auditLogs.length})
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => {
                    setHistorySearch(e.target.value);
                    setHistoryPage(1);
                  }}
                  placeholder="Search Period ID..."
                  className="h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-slate-50 w-52 focus:outline-none focus:border-[#D92D20]"
                />
              </div>
              <button
                type="button"
                onClick={() => loadHistorySection()}
                className="h-9 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
                <span>{at(adminLang, 'refresh')}</span>
              </button>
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

        {historyView === 'audit' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="py-3 px-4">Time</th>
                  <th className="py-3 px-4">Period ID</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Number</th>
                  <th className="py-3 px-4">Source / Evidence</th>
                  <th className="py-3 px-4">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">
                      No audit records for {MODE_LABELS[historyMode]}.
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((l: any) => (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">
                        {new Date(l.createdAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 font-mono-num font-bold text-slate-900">{l.periodId}</td>
                      <td className="py-2.5 px-4 font-mono text-[#D92D20] font-semibold">{l.action}</td>
                      <td className="py-2.5 px-4 font-mono-num font-bold">{l.newNumber ?? '—'}</td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 max-w-[200px] truncate">
                        {l.resultSource || l.evidence || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 max-w-[220px] truncate">{l.reason || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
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
        )}

        {historyView === 'results' && pagination && (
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

      {/* View Round Details & Audited Result Correction Modal */}
      {viewRoundModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Round #{viewRoundModal.round?.periodId} ({MODE_LABELS[(viewRoundModal.round?.mode as WinGoMode) || '1m']})
              </h3>
              <button type="button" onClick={() => setViewRoundModal(null)} className="p-1 text-slate-500 cursor-pointer">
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
                <div className="text-slate-400">Total Bets / Wagered</div>
                <div className="font-mono font-bold text-slate-900">
                  {viewRoundModal.betStats?.betCount ?? 0} · ${viewRoundModal.round?.totalWagered || '0.00'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50">
                <div className="text-slate-400">Total Payout</div>
                <div className="font-mono font-bold text-emerald-700">${viewRoundModal.round?.totalPayout || '0.00'}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50">
                <div className="text-slate-400">Published At</div>
                <div className="text-slate-700">
                  {viewRoundModal.round?.publishedAt ? new Date(viewRoundModal.round.publishedAt).toLocaleString() : 'Pending'}
                </div>
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 font-mono text-[11px] break-all space-y-1">
              <div>SHA-256 Commitment: {viewRoundModal.round?.serverSeedHash}</div>
              {viewRoundModal.round?.serverSeedReveal && (
                <div>Server Seed Reveal: {viewRoundModal.round.serverSeedReveal}</div>
              )}
            </div>

            {canMutate && viewRoundModal.round?.status === 'settled' && (
              <form onSubmit={handleCorrectResult} className="border-t border-slate-100 pt-3 space-y-2.5">
                <div className="font-bold text-slate-800">Audited Result Correction</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Corrected Number (0–9)</label>
                    <select
                      value={correctNumber}
                      onChange={(e) => setCorrectNumber(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 font-mono-num font-bold text-slate-900"
                    >
                      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                        <option key={n} value={n}>
                          {n} ({classifyDisplay(n).colors} · {classifyDisplay(n).size})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Correction Reason (min 8)</label>
                    <input
                      type="text"
                      value={correctReason}
                      onChange={(e) => setCorrectReason(e.target.value)}
                      placeholder="Reason for correction"
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Evidence (min 8)</label>
                    <input
                      type="text"
                      value={correctEvidence}
                      onChange={(e) => setCorrectEvidence(e.target.value)}
                      placeholder="Audit evidence ref"
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-900"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={savingCorrection}
                  className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {savingCorrection ? 'Applying Correction...' : 'Apply Audited Correction'}
                </button>
              </form>
            )}

            {Array.isArray(viewRoundModal.auditLogs) && viewRoundModal.auditLogs.length > 0 && (
              <div className="border-t border-slate-100 pt-3 space-y-2">
                <div className="font-bold text-slate-800">Round Audit Trail</div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {viewRoundModal.auditLogs.map((log: any) => (
                    <div key={log.id} className="p-2 rounded-lg bg-slate-50 border border-slate-200/70 text-[11px]">
                      <div className="flex items-center justify-between font-semibold text-slate-800">
                        <span>{log.action}</span>
                        <span className="text-slate-500">{new Date(log.createdAt).toLocaleString()}</span>
                      </div>
                      <div className="text-slate-600 mt-0.5">
                        {log.previousNumber !== null && log.previousNumber !== undefined
                          ? `${log.previousNumber} → ${log.newNumber}`
                          : `Number: ${log.newNumber ?? '—'}`}{' '}
                        · By: {log.adminEmail || `Admin #${log.adminUserId || 'system'}`}
                      </div>
                      {log.reason && <div className="text-slate-500 mt-0.5">Reason: {log.reason}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
