import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  Clock,
  PauseCircle,
  PlayCircle,
  CheckCircle2,
  Eye,
  FileSearch,
  Edit3,
  AlertTriangle,
  RefreshCw,
  Search,
  ChevronLeft,
  ChevronRight,
  X,
  Settings,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import {
  computeRoundTiming,
  createClockAnchor,
  getEstimatedServerNowMs,
  type ServerClockAnchor,
} from '../../lib/syncClock';
import { at, type AdminLang } from './adminI18n';

type WinGoMode = '30s' | '1m' | '3m' | '5m';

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

  const [mode, setMode] = useState<WinGoMode>('1m');
  const [subTab, setSubTab] = useState<'overview' | 'history' | 'audit'>('overview');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [clockAnchor, setClockAnchor] = useState<ServerClockAnchor | null>(null);
  const [perfTickMs, setPerfTickMs] = useState(() => performance.now());
  const reqSeqRef = React.useRef(0);
  const activeModeRef = React.useRef<WinGoMode>('1m');
  activeModeRef.current = mode;

  // Schedule cutoff editor
  const [cutoffInput, setCutoffInput] = useState('5');
  const [savingCutoff, setSavingCutoff] = useState(false);

  // Modals: View / Publish / Correct
  const [viewRoundModal, setViewRoundModal] = useState<any>(null);
  const [publishModalRound, setPublishModalRound] = useState<any>(null);
  const [publishForm, setPublishForm] = useState({
    resultSource: 'csprng_auto' as 'csprng_auto' | 'official_verified',
    winningNumber: 0,
    reason: '',
    evidence: '',
  });
  const [publishing, setPublishing] = useState(false);

  const [correctModalRound, setCorrectModalRound] = useState<any>(null);
  const [correctForm, setCorrectForm] = useState({
    newWinningNumber: 0,
    reason: '',
    evidence: '',
  });
  const [correcting, setCorrecting] = useState(false);

  // Next Result Management state
  const [opMode, setOpMode] = useState<'live' | 'demo'>('live');
  const [selectedUpcomingPeriodId, setSelectedUpcomingPeriodId] = useState<string>('');
  const [commitmentModalRound, setCommitmentModalRound] = useState<any>(null);
  const [preCommitting, setPreCommitting] = useState(false);
  const cutoffInputRef = React.useRef<HTMLInputElement | null>(null);

  // Live Official Result Entry & Verification form state
  const [selectedLivePeriodId, setSelectedLivePeriodId] = useState<string>('');
  const [periodLookupQuery, setPeriodLookupQuery] = useState<string>('');
  const [periodLookupMatches, setPeriodLookupMatches] = useState<any[]>([]);
  const [periodLookupBusy, setPeriodLookupBusy] = useState<boolean>(false);
  const [liveEntryNumber, setLiveEntryNumber] = useState<number>(0);
  const [liveOfficialSource, setLiveOfficialSource] = useState<string>('official_external_draw');
  const [liveEvidence, setLiveEvidence] = useState<string>('');
  const [liveReason, setLiveReason] = useState<string>('');
  const [submittingVerify, setSubmittingVerify] = useState<boolean>(false);
  const lastCutoffResyncPeriodRef = React.useRef<string>('');

  // Next Result Setup (Noncash DEMO Mode) state
  const [demoPeriodId, setDemoPeriodId] = useState<string>('');
  const [demoTestNumber, setDemoTestNumber] = useState<number>(1);
  const [savingDemo, setSavingDemo] = useState(false);
  const [demoItems, setDemoItems] = useState<any[]>([]);

  const loadOverview = useCallback(async () => {
    const targetMode = mode;
    const reqSeq = ++reqSeqRef.current;
    const t0 = performance.now();
    setLoading(true);
    try {
      const params = new URLSearchParams({
        mode: targetMode,
        page: String(page),
        pageSize: '15',
      });
      if (search.trim()) params.set('search', search.trim());
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      const res = await apiFetch<any>(`/api/admin/result-management/overview?${params.toString()}`, {
        cache: 'no-store',
      });
      const t1 = performance.now();
      if (reqSeq !== reqSeqRef.current || activeModeRef.current !== targetMode) {
        return;
      }
      if (typeof res?.serverTimeMs === 'number') {
        setClockAnchor(createClockAnchor(res.serverTimeMs, t0, t1));
        setPerfTickMs(t1);
      }
      setData(res);
      const c = res?.ruleset?.config?.cutoffs?.[targetMode];
      if (typeof c === 'number') setCutoffInput(String(c));

      // Load noncash DEMO results for active mode
      try {
        const demoRes = await apiFetch<{ items: any[] }>(
          `/api/admin/result-management/demo-results?mode=${targetMode}`,
          { cache: 'no-store' }
        );
        setDemoItems(demoRes.items || []);
      } catch {
        // ignore secondary demo fetch errors
      }
    } catch (err: any) {
      onNotify(err?.message || 'Unable to load Result Management data.', true);
    } finally {
      setLoading(false);
    }
  }, [mode, page, search, from, to, onNotify]);

  useEffect(() => {
    const id = setInterval(() => setPerfTickMs(performance.now()), 200);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') loadOverview().catch(() => {});
    };
    const onOnline = () => loadOverview().catch(() => {});
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [loadOverview]);

  useEffect(() => {
    loadOverview();
    const iv = setInterval(() => {
      if (subTab === 'overview') loadOverview().catch(() => {});
    }, 5000);
    return () => clearInterval(iv);
  }, [loadOverview, subTab]);

  const handleTogglePause = async () => {
    if (!canMutate) return;
    const nextPaused = !data?.modePaused;
    try {
      await apiFetch('/api/admin/result-management/pause', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          paused: nextPaused,
          reason: nextPaused ? 'Paused via Result Management' : 'Resumed via Result Management',
        }),
      });
      onNotify(`${MODE_LABELS[mode]} ${nextPaused ? 'paused' : 'resumed'}.`);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to update schedule state.', true);
    }
  };

  const handleSaveCutoff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate) return;
    setSavingCutoff(true);
    try {
      await apiFetch('/api/admin/result-management/schedule-config', {
        method: 'PUT',
        body: JSON.stringify({
          mode,
          bettingCutoffSeconds: Number(cutoffInput),
        }),
      });
      onNotify(`Updated betting cutoff for ${MODE_LABELS[mode]} to ${cutoffInput}s.`);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to update schedule configuration.', true);
    } finally {
      setSavingCutoff(false);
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

  const handlePublishSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!publishModalRound) return;
    setPublishing(true);
    try {
      await apiFetch(`/api/admin/result-management/rounds/${publishModalRound.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          resultSource: publishForm.resultSource,
          winningNumber:
            publishForm.resultSource === 'official_verified' ? Number(publishForm.winningNumber) : undefined,
          reason: publishForm.reason.trim() || undefined,
          evidence: publishForm.evidence.trim() || undefined,
        }),
      });
      onNotify(`Published verified result for round #${publishModalRound.periodId}.`);
      setPublishModalRound(null);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to publish result.', true);
    } finally {
      setPublishing(false);
    }
  };

  const handleCorrectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctModalRound) return;
    setCorrecting(true);
    try {
      await apiFetch(`/api/admin/result-management/rounds/${correctModalRound.id}/correct`, {
        method: 'POST',
        body: JSON.stringify({
          newWinningNumber: Number(correctForm.newWinningNumber),
          reason: correctForm.reason.trim(),
          evidence: correctForm.evidence.trim(),
        }),
      });
      onNotify(`Audited correction applied for round #${correctModalRound.periodId}.`);
      setCorrectModalRound(null);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to apply audited correction.', true);
    } finally {
      setCorrecting(false);
    }
  };

  const cur = data?.currentRound;
  const upcoming = data?.upcomingRounds || [];
  const selectedUpcoming =
    upcoming.find((u: any) => u.periodId === selectedUpcomingPeriodId) || upcoming[0] || null;
  const estServerNowMs = getEstimatedServerNowMs(clockAnchor, perfTickMs);
  const nextStartsInSec = selectedUpcoming
    ? Math.max(0, Math.ceil((Date.parse(selectedUpcoming.startAt || selectedUpcoming.startsAt) - estServerNowMs) / 1000))
    : 0;
  const nextResultInSec = selectedUpcoming
    ? Math.max(0, Math.ceil((Date.parse(selectedUpcoming.resultAt || selectedUpcoming.endsAt) - estServerNowMs) / 1000))
    : 0;

  const handlePreCommitUpcoming = async (targetRound: any) => {
    if (!canMutate || !targetRound) return;
    setPreCommitting(true);
    try {
      const res = await apiFetch<{ round: any }>('/api/admin/result-management/upcoming/commit', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          periodId: targetRound.periodId,
        }),
      });
      onNotify(`Pre-committed CSPRNG SHA-256 seed for #${targetRound.periodId}.`);
      setCommitmentModalRound((prev: any) =>
        prev
          ? {
              ...prev,
              id: res.round.id,
              serverSeedHash: res.round.serverSeedHash,
              verificationStatus: 'committed',
            }
          : null
      );
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to pre-commit upcoming round.', true);
    } finally {
      setPreCommitting(false);
    }
  };

  const handleSubmitLiveVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate || !targetLiveRound) return;
    setSubmittingVerify(true);
    try {
      await apiFetch(`/api/admin/result-management/rounds/${targetLiveRound.id}/verify`, {
        method: 'POST',
        body: JSON.stringify({
          winningNumber: Number(liveEntryNumber),
          officialSource: liveOfficialSource.trim(),
          reason: liveReason.trim(),
          evidence: liveEvidence.trim(),
        }),
      });
      onNotify(`Verified & locked official result #${liveEntryNumber} for round #${targetLiveRound.periodId}.`);
      setLiveEvidence('');
      setLiveReason('');
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to verify official result.', true);
    } finally {
      setSubmittingVerify(false);
    }
  };

  const handlePublishLiveDirect = async () => {
    if (!canMutate || !targetLiveRound) return;
    setPublishing(true);
    try {
      await apiFetch(`/api/admin/result-management/rounds/${targetLiveRound.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          resultSource:
            targetLiveRound.publicationStatus === 'verified' || targetLiveRound.resultStatus === 'verified'
              ? 'official_verified'
              : 'csprng_auto',
        }),
      });
      onNotify(`Published verified result for round #${targetLiveRound.periodId}.`);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to publish result.', true);
    } finally {
      setPublishing(false);
    }
  };

  const selectedDemoRound =
    upcoming.find((u: any) => u.periodId === demoPeriodId) || upcoming[0] || null;
  const demoPreview = classifyDisplay(demoTestNumber);

  const handleSaveDemoResult = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate || !selectedDemoRound) return;
    setSavingDemo(true);
    try {
      await apiFetch('/api/admin/result-management/demo-results', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          periodId: selectedDemoRound.periodId,
          testNumber: Number(demoTestNumber),
        }),
      });
      onNotify(`Saved DEMO test result #${demoTestNumber} for ${MODE_LABELS[mode]} round #${selectedDemoRound.periodId}.`);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to save demo configuration.', true);
    } finally {
      setSavingDemo(false);
    }
  };

  const handleCancelDemoResult = async (id: number) => {
    if (!canMutate) return;
    try {
      await apiFetch(`/api/admin/result-management/demo-results/${id}`, {
        method: 'DELETE',
      });
      onNotify('Cancelled unpublished DEMO test configuration.');
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'Unable to cancel demo configuration.', true);
    }
  };
  const liveTiming = computeRoundTiming({
    anchor: clockAnchor,
    bettingClosesAtIso: cur?.bettingClosesAt || cur?.closesAt,
    resultAtIso: cur?.resultAt || cur?.endsAt,
    roundStatus: cur?.roundStatus || cur?.status,
    modePaused: data?.modePaused,
    perfNowMs: perfTickMs,
  });
  const liveRemainingSec = cur ? liveTiming.remainingSeconds : 0;
  const liveCutoffSec = cur ? liveTiming.cutoffRemainingSeconds : 0;
  const liveBettingOpen = cur ? liveTiming.bettingOpen : false;

  useEffect(() => {
    if (cur && liveCutoffSec === 0 && lastCutoffResyncPeriodRef.current !== cur.periodId) {
      lastCutoffResyncPeriodRef.current = cur.periodId;
      loadOverview().catch(() => {});
    }
  }, [cur, liveCutoffSec, loadOverview]);

  useEffect(() => {
    if (cur && liveRemainingSec === 0) {
      const timer = setTimeout(() => {
        loadOverview().catch(() => {});
      }, 450);
      return () => clearTimeout(timer);
    }
  }, [cur, liveRemainingSec, loadOverview]);
  const handlePeriodLookup = async () => {
    const q = periodLookupQuery.trim();
    if (!q) {
      setPeriodLookupMatches([]);
      return;
    }
    setPeriodLookupBusy(true);
    try {
      const res = await apiFetch<{ matches: any[] }>(
        `/api/admin/result-management/rounds/lookup?mode=${mode}&periodId=${encodeURIComponent(q)}`,
        { cache: 'no-store' }
      );
      const list = res.matches || [];
      setPeriodLookupMatches(list);
      if (list.length > 0) {
        setSelectedLivePeriodId(list[0].periodId);
      } else {
        onNotify(`No round found matching Period ID "${q}" in ${MODE_LABELS[mode]}.`, true);
      }
    } catch (err: any) {
      onNotify(err?.message || 'Unable to search Period ID.', true);
    } finally {
      setPeriodLookupBusy(false);
    }
  };

  const upcomingList = data?.upcomingRounds || [];
  const pendingReview = data?.pendingReviewRounds || [];
  const historyItems = data?.history?.items || [];
  const liveCandidateRounds = React.useMemo(() => {
    const map = new Map<string, any>();
    for (const r of [
      ...(cur ? [cur] : []),
      ...pendingReview,
      ...upcomingList,
      ...historyItems.slice(0, 10),
      ...periodLookupMatches,
    ]) {
      if (r?.periodId && !map.has(r.periodId)) {
        map.set(r.periodId, r);
      }
    }
    return Array.from(map.values());
  }, [cur, pendingReview, upcomingList, historyItems, periodLookupMatches]);
  const targetLiveRound =
    liveCandidateRounds.find((r: any) => r.periodId === selectedLivePeriodId) || cur || null;
  const targetIsUpcoming = Boolean(targetLiveRound?.isUpcoming || targetLiveRound?.roundStatus === 'scheduled' || targetLiveRound?.status === 'scheduled');
  const targetIsSettled = targetLiveRound?.status === 'settled' || targetLiveRound?.publicationStatus === 'published';
  const targetTiming = computeRoundTiming({
    anchor: clockAnchor,
    bettingClosesAtIso: targetLiveRound?.bettingClosesAt || targetLiveRound?.closesAt,
    resultAtIso: targetLiveRound?.resultAt || targetLiveRound?.endsAt,
    roundStatus: targetLiveRound?.roundStatus || targetLiveRound?.status,
    modePaused: data?.modePaused,
    perfNowMs: perfTickMs,
  });
  const targetBettingOpen = targetLiveRound && !targetIsSettled && !targetIsUpcoming ? targetTiming.bettingOpen : false;
  const targetCutoffSec = targetLiveRound ? targetTiming.cutoffRemainingSeconds : 0;
  const targetRemainingSec = targetLiveRound ? targetTiming.remainingSeconds : 0;
  const targetIsVerified =
    targetLiveRound?.resultStatus === 'verified' || targetLiveRound?.publicationStatus === 'verified';
  const targetEntryLocked = targetBettingOpen || targetIsVerified || targetIsSettled || targetIsUpcoming;
  const liveFieldsValid =
    liveOfficialSource.trim().length >= 4 &&
    liveEvidence.trim().length >= 8 &&
    liveReason.trim().length >= 5;
  const displayLiveNumber =
    (targetIsVerified || targetIsSettled) && typeof targetLiveRound?.winningNumber === 'number'
      ? targetLiveRound.winningNumber
      : liveEntryNumber;
  const pagination = data?.history?.pagination;
  const auditLogs = data?.auditLogs || [];

  return (
    <div className="space-y-5">
      {/* Fairness & Lifecycle Header */}
      <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex flex-wrap items-start justify-between gap-3 text-xs text-emerald-950">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-bold text-sm">WinGo777 Result Management &amp; Fair Lifecycle</div>
            <div className="text-emerald-800">
              Scheduled → Betting Open → Betting Closed → Result Verified → Settled → Published. Results cannot be selected while betting is open or based on player bets.
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => loadOverview()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-emerald-200 text-emerald-800 font-semibold hover:bg-emerald-100/50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Mode Selector + Subtabs + Pause Toggle */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['30s', '1m', '3m', '5m'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setPage(1);
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                mode === m
                  ? 'bg-[#D92D20] text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {MODE_LABELS[m]}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(['overview', 'history', 'audit'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setSubTab(t)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize border transition cursor-pointer ${
                subTab === t
                  ? 'border-[#D92D20] bg-rose-50 text-[#D92D20]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t === 'overview' ? 'Current & Upcoming' : t === 'history' ? 'Result History' : 'Audit Log'}
            </button>
          ))}

          {canMutate && (
            <button
              type="button"
              onClick={handleTogglePause}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                data?.modePaused
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
              }`}
            >
              {data?.modePaused ? <PlayCircle className="w-4 h-4" /> : <PauseCircle className="w-4 h-4" />}
              {data?.modePaused ? 'Resume Future Rounds' : 'Pause Future Rounds'}
            </button>
          )}
        </div>
      </div>

      {subTab === 'overview' && (
        <>
          {/* Current Round Summary + Schedule Rules */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Current Active Round ({MODE_LABELS[mode]})</h3>
                {cur && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase border ${
                      liveBettingOpen
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}
                  >
                    {liveBettingOpen ? 'Betting Open' : 'Betting Closed'}
                  </span>
                )}
              </div>

              {cur && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                    <div className="text-slate-500">Game Type</div>
                    <div className="font-bold text-slate-900 mt-1">{MODE_LABELS[mode]}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                    <div className="text-slate-500">Round ID</div>
                    <div className="font-mono-num font-bold text-slate-900 mt-1">{cur.periodId}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200/70">
                    <div className="text-amber-700">Betting Closes In</div>
                    <div className="text-lg font-mono-num font-extrabold text-amber-700 mt-0.5">
                      {String(liveCutoffSec).padStart(2, '0')}s
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200/70">
                    <div className="text-rose-600">Result Countdown</div>
                    <div className="text-lg font-mono-num font-extrabold text-[#D92D20] mt-0.5">
                      {String(liveRemainingSec).padStart(2, '0')}s
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                    <div className="text-slate-500">Betting Closing Time</div>
                    <div className="font-mono-num font-semibold text-slate-800 mt-1">
                      {new Date(cur.closesAt).toLocaleTimeString()}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                    <div className="text-slate-500">Scheduled Result Time</div>
                    <div className="font-mono-num font-semibold text-slate-800 mt-1">
                      {new Date(cur.endsAt).toLocaleTimeString()}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                    <div className="text-slate-500">Verification Status</div>
                    <div className="mt-1">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                          cur.resultStatus === 'verified'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {cur.resultStatus === 'verified' ? 'Verified' : cur.resultStatus || 'Scheduled'}
                      </span>
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                    <div className="text-slate-500">Publication Status</div>
                    <div className="mt-1">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border bg-slate-100 text-slate-700 border-slate-200">
                        {cur.publicationStatus || cur.resultStatus || 'Scheduled'}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {cur && canMutate && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <div className="text-[11px] font-mono text-slate-500 truncate max-w-md">
                    SHA-256 Commitment: {cur.serverSeedHash}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenViewRound(cur.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View Round
                    </button>
                    <button
                      type="button"
                      disabled={liveBettingOpen}
                      onClick={() => {
                        setPublishModalRound(cur);
                        setPublishForm({ resultSource: 'csprng_auto', winningNumber: 0, reason: '', evidence: '' });
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#D92D20] text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Review &amp; Publish
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Future Draw Schedule Configuration */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-3">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-[#D92D20]" />
                <h3 className="text-sm font-bold text-slate-900">Draw Schedule Rules</h3>
              </div>
              <div className="text-xs text-slate-500 space-y-1">
                <div>
                  Active Ruleset: <strong>{data?.ruleset?.version || 'v1.0'}</strong> ·{' '}
                  <span className={data?.modePaused ? 'text-amber-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                    {data?.modePaused ? 'Paused' : 'Running'}
                  </span>
                </div>
                <div>
                  Duration:{' '}
                  <strong className="font-mono-num">
                    {mode === '30s' ? '30s' : mode === '1m' ? '60s' : mode === '3m' ? '180s' : '300s'}
                  </strong>{' '}
                  · Saved Cutoff:{' '}
                  <strong className="font-mono-num">
                    {data?.ruleset?.config?.cutoffs?.[mode] ?? cutoffInput}s
                  </strong>
                </div>
              </div>
              <form onSubmit={handleSaveCutoff} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Betting Cutoff Before Result (seconds)
                  </label>
                  <input
                    ref={cutoffInputRef}
                    type="number"
                    min={3}
                    max={mode === '30s' ? 25 : 60}
                    disabled={!canMutate}
                    value={cutoffInput}
                    onChange={(e) => setCutoffInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#D92D20]"
                  />
                </div>
                {canMutate && (
                  <button
                    type="submit"
                    disabled={savingCutoff}
                    className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                  >
                    {savingCutoff ? 'Saving...' : 'Save Schedule Rule'}
                  </button>
                )}
              </form>
            </div>
          </div>

          {/* OPERATING MODE SWITCHER: A. LIVE RESULT MANAGEMENT | B. DEMO RESULT SETUP */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setOpMode('live')}
                className={`px-4 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                  opMode === 'live'
                    ? 'bg-[#D92D20] text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {at(adminLang, 'op_mode_live')}
              </button>
              <button
                type="button"
                onClick={() => setOpMode('demo')}
                className={`px-4 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                  opMode === 'demo'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100'
                }`}
              >
                {at(adminLang, 'op_mode_demo')}
              </button>
            </div>
            <div className="text-xs text-slate-500 font-medium">
              {opMode === 'live' ? at(adminLang, 'op_mode_live_desc') : at(adminLang, 'demo_setup_badge')}
            </div>
          </div>

          {/* A. LIVE RESULT MANAGEMENT CARD */}
          {opMode === 'live' && targetLiveRound && (
            <div className="bg-white rounded-2xl border border-rose-200/80 shadow-xs p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-[#D92D20]" />
                    <h3 className="text-base font-extrabold text-slate-900">
                      {at(adminLang, 'live_entry_title')}
                    </h3>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase border ${
                        targetIsVerified
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : targetBettingOpen
                          ? 'bg-slate-100 text-slate-600 border-slate-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {targetIsVerified
                        ? at(adminLang, 'live_status_verified')
                        : targetBettingOpen
                        ? at(adminLang, 'live_status_open')
                        : at(adminLang, 'live_status_ready')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">{at(adminLang, 'live_entry_subtitle')}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={periodLookupQuery}
                      onChange={(e) => setPeriodLookupQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handlePeriodLookup();
                        }
                      }}
                      placeholder="Search Period ID (e.g. 20261209023045)"
                      className="h-9 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono-num w-52 focus:outline-none focus:border-[#D92D20]"
                    />
                    <button
                      type="button"
                      disabled={periodLookupBusy}
                      onClick={handlePeriodLookup}
                      className="h-9 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>{periodLookupBusy ? '...' : 'Find'}</span>
                    </button>
                  </div>
                  <select
                    value={targetLiveRound.periodId}
                    onChange={(e) => setSelectedLivePeriodId(e.target.value)}
                    className="h-9 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono-num font-bold text-slate-900"
                  >
                    {liveCandidateRounds.map((r: any) => (
                      <option key={r.periodId} value={r.periodId}>
                        #{r.periodId} ({r.periodId === cur?.periodId ? 'Current' : r.status === 'settled' ? 'Published' : r.isUpcoming || r.status === 'scheduled' ? 'Upcoming' : 'Closed/Pending'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500">{at(adminLang, 'nrm_game_type')}</div>
                  <div className="font-bold text-slate-900 mt-1">{MODE_LABELS[mode]}</div>
                </div>
                <div className="p-3 rounded-xl bg-rose-50/60 border border-rose-200/70">
                  <div className="text-rose-700">{at(adminLang, 'live_official_round')}</div>
                  <div className="font-mono-num font-extrabold text-slate-900 mt-1">
                    #{targetLiveRound.periodId}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500">Betting Status</div>
                  <div className="font-bold text-slate-800 mt-1">
                    {targetIsSettled ? 'Settled' : targetIsUpcoming ? 'Scheduled' : targetBettingOpen ? 'Betting Open' : 'Betting Closed'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500">Verification / Pub</div>
                  <div className="font-bold text-slate-800 mt-1 capitalize">
                    {targetIsSettled
                      ? `Published (#${targetLiveRound.winningNumber ?? '-'})`
                      : targetIsVerified
                        ? 'Verified'
                        : targetLiveRound.publicationStatus || targetLiveRound.resultStatus || 'Scheduled'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500">{at(adminLang, 'nrm_closing_time')}</div>
                  <div className="font-mono-num font-semibold text-slate-800 mt-1">
                    {new Date(targetLiveRound.bettingClosesAt || targetLiveRound.closesAt).toLocaleString()}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500">{at(adminLang, 'nrm_result_time')}</div>
                  <div className="font-mono-num font-semibold text-slate-800 mt-1">
                    {new Date(targetLiveRound.resultAt || targetLiveRound.endsAt).toLocaleString()}
                  </div>
                </div>
              </div>

              {canMutate && (
                <form onSubmit={handleSubmitLiveVerify} className="space-y-4">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                    <div className="lg:col-span-7 bg-[#121826] rounded-2xl p-4 border border-purple-500/40 shadow-sm space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-purple-200 uppercase tracking-wide">
                          Authorized Result Control · {at(adminLang, 'live_winning_num')}
                        </span>
                        <span className="font-mono-num text-[11px] text-purple-300">
                          #{targetLiveRound.periodId}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => {
                          const meta = classifyDisplay(n);
                          const selected = displayLiveNumber === n;
                          return (
                            <button
                              key={n}
                              type="button"
                              disabled={targetEntryLocked}
                              onClick={() => setLiveEntryNumber(n)}
                              title={`${n} · ${meta.colors} · ${meta.size} · ${meta.parity}`}
                              className={`p-2 rounded-xl border transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed flex flex-col items-center gap-1 ${
                                selected
                                  ? 'bg-purple-600/30 border-purple-400 ring-2 ring-purple-500/50 text-white shadow-md'
                                  : 'bg-slate-900/80 border-purple-500/30 text-slate-200 hover:border-purple-400 hover:bg-purple-950/40'
                              }`}
                            >
                              <span
                                className={`w-8 h-8 rounded-full inline-flex items-center justify-center text-sm font-extrabold font-mono-num shadow-xs ${numberDotClass(
                                  n
                                )}`}
                              >
                                {n}
                              </span>
                              <span className="text-[10px] font-bold text-purple-200 leading-tight">
                                {meta.colors}
                              </span>
                              <span className="text-[9px] font-medium text-slate-400 leading-tight">
                                {meta.size} · {meta.parity}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="lg:col-span-5 flex flex-col justify-between gap-3">
                      <div className="bg-[#121826] rounded-2xl p-4 border border-purple-500/40 text-white space-y-2.5">
                        <div className="text-[11px] font-bold uppercase tracking-wide text-purple-200">
                          {at(adminLang, 'demo_preview_label')} · {MODE_LABELS[mode]}
                        </div>
                        <div className="flex items-center gap-3">
                          <span
                            className={`w-11 h-11 rounded-full inline-flex items-center justify-center text-lg font-extrabold font-mono-num shadow-sm ${numberDotClass(
                              displayLiveNumber
                            )}`}
                          >
                            {displayLiveNumber}
                          </span>
                          <div className="space-y-0.5 text-xs">
                            <div className="font-bold text-white">
                              {classifyDisplay(displayLiveNumber).colors} · {classifyDisplay(displayLiveNumber).size} ·{' '}
                              {classifyDisplay(displayLiveNumber).parity}
                            </div>
                            <div className="font-mono-num text-[11px] text-purple-300">
                              Period #{targetLiveRound.periodId}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          {at(adminLang, 'live_source')}
                        </label>
                        <input
                          type="text"
                          required
                          minLength={4}
                          disabled={targetEntryLocked}
                          value={liveOfficialSource}
                          onChange={(e) => setLiveOfficialSource(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-900 disabled:opacity-50"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {at(adminLang, 'live_evidence')}
                      </label>
                      <input
                        type="text"
                        required
                        minLength={8}
                        disabled={targetEntryLocked}
                        value={liveEvidence}
                        onChange={(e) => setLiveEvidence(e.target.value)}
                        placeholder="e.g. Official Draw Sheet #2026-8841"
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {at(adminLang, 'live_reason')}
                      </label>
                      <input
                        type="text"
                        required
                        minLength={5}
                        disabled={targetEntryLocked}
                        value={liveReason}
                        onChange={(e) => setLiveReason(e.target.value)}
                        placeholder="e.g. Independently verified post-close official draw"
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs disabled:opacity-50"
                      />
                    </div>
                  </div>

                  {/* Clear Status & Disabled-State Explanation Banner */}
                  <div
                    className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border ${
                      targetBettingOpen
                        ? 'bg-slate-50 border-slate-200 text-slate-700'
                        : targetIsVerified
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : liveFieldsValid
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                    }`}
                  >
                    {targetIsSettled
                      ? `Round #${targetLiveRound.periodId} is already settled and published (Winning Number: ${targetLiveRound.winningNumber}). Duplicate publication is blocked.`
                      : targetIsUpcoming
                        ? `Round #${targetLiveRound.periodId} is scheduled for the future. Live official result entry unlocks only after betting closes.`
                        : targetBettingOpen
                          ? `${at(adminLang, 'live_hint_open')} ${targetCutoffSec}s`
                          : targetIsVerified
                            ? targetRemainingSec > 0
                              ? `${at(adminLang, 'live_hint_wait_publish')} ${targetRemainingSec}s`
                              : at(adminLang, 'live_hint_ready_publish')
                            : liveFieldsValid
                              ? at(adminLang, 'live_hint_ready_submit')
                              : at(adminLang, 'live_hint_fill')}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={targetEntryLocked || !liveFieldsValid || submittingVerify}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      {submittingVerify ? at(adminLang, 'live_submitting') : at(adminLang, 'live_submit_verify')}
                    </button>

                    <button
                      type="button"
                      disabled={targetBettingOpen || targetIsSettled || targetIsUpcoming || !targetIsVerified || targetRemainingSec > 0 || publishing}
                      onClick={handlePublishLiveDirect}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#D92D20] hover:bg-[#b82217] text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {publishing ? 'Publishing...' : at(adminLang, 'live_publish_btn')}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* A. LIVE RESULT MANAGEMENT CARD */}
          {opMode === 'live' && selectedUpcoming && (
            <div className="bg-white rounded-2xl border border-orange-200/90 shadow-xs p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <Clock className="w-5 h-5 text-[#F25C2A]" />
                    <h3 className="text-base font-extrabold text-slate-900">{at(adminLang, 'nrm_title')}</h3>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-orange-50 text-[#F25C2A] border border-orange-200">
                      {MODE_LABELS[mode]}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">{at(adminLang, 'nrm_subtitle')}</p>
                </div>

                {/* Select Upcoming Round Control */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    {at(adminLang, 'nrm_select_upcoming')}:
                  </label>
                  <select
                    value={selectedUpcoming.periodId}
                    onChange={(e) => setSelectedUpcomingPeriodId(e.target.value)}
                    className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono-num font-bold text-slate-900 focus:outline-none focus:border-[#F25C2A]"
                  >
                    {upcomingList.map((u: any) => (
                      <option key={u.periodId} value={u.periodId}>
                        #{u.periodId} ({new Date(u.startAt || u.startsAt).toLocaleTimeString()})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 9 Required Fields Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500 font-medium">{at(adminLang, 'nrm_game_type')}</div>
                  <div className="text-sm font-bold text-slate-900 mt-1">{MODE_LABELS[mode]}</div>
                </div>
                <div className="p-3.5 rounded-xl bg-orange-50/60 border border-orange-200/80">
                  <div className="text-[#F25C2A] font-medium">{at(adminLang, 'nrm_next_round_no')}</div>
                  <div className="text-sm font-mono-num font-extrabold text-slate-900 mt-1">
                    #{selectedUpcoming.periodId}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200/70">
                  <div className="text-rose-700 font-medium">{at(adminLang, 'nrm_countdown')}</div>
                  <div className="text-sm font-mono-num font-extrabold text-[#D92D20] mt-1">
                    {at(adminLang, 'nrm_starts_in')} {nextStartsInSec}s · {at(adminLang, 'nrm_result_in')} {nextResultInSec}s
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500 font-medium">{at(adminLang, 'nrm_start_time')}</div>
                  <div className="text-sm font-mono-num font-semibold text-slate-900 mt-1">
                    {new Date(selectedUpcoming.startAt || selectedUpcoming.startsAt).toLocaleString()}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500 font-medium">{at(adminLang, 'nrm_closing_time')}</div>
                  <div className="text-sm font-mono-num font-semibold text-slate-900 mt-1">
                    {new Date(selectedUpcoming.bettingClosesAt || selectedUpcoming.closesAt).toLocaleString()}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500 font-medium">{at(adminLang, 'nrm_result_time')}</div>
                  <div className="text-sm font-mono-num font-semibold text-slate-900 mt-1">
                    {new Date(selectedUpcoming.resultAt || selectedUpcoming.endsAt).toLocaleString()}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500 font-medium">{at(adminLang, 'nrm_round_status')}</div>
                  <div className="mt-1">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-slate-200/80 text-slate-800">
                      {data?.modePaused ? at(adminLang, 'nrm_paused') : at(adminLang, 'nrm_scheduled')}
                    </span>
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500 font-medium">{at(adminLang, 'nrm_verification_status')}</div>
                  <div className="mt-1">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase border ${
                        selectedUpcoming.verificationStatus === 'committed'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-700 border-amber-200'
                      }`}
                    >
                      {selectedUpcoming.verificationStatus === 'committed'
                        ? at(adminLang, 'nrm_committed')
                        : at(adminLang, 'nrm_pending_commit')}
                    </span>
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
                  <div className="text-slate-500 font-medium">{at(adminLang, 'nrm_publication_status')}</div>
                  <div className="mt-1">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                      {at(adminLang, 'nrm_scheduled')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Upcoming Round Action Controls */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    if (selectedUpcoming.id) {
                      handleOpenViewRound(selectedUpcoming.id);
                    } else {
                      setCommitmentModalRound(selectedUpcoming);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  {at(adminLang, 'nrm_view_details')}
                </button>

                <button
                  type="button"
                  onClick={() => setCommitmentModalRound(selectedUpcoming)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-bold text-emerald-800 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {at(adminLang, 'nrm_view_commitment')}
                </button>

                {canMutate && (
                  <button
                    type="button"
                    disabled={preCommitting || selectedUpcoming.verificationStatus === 'committed'}
                    onClick={() => handlePreCommitUpcoming(selectedUpcoming)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    {selectedUpcoming.verificationStatus === 'committed'
                      ? at(adminLang, 'nrm_committed')
                      : preCommitting
                        ? '...'
                        : 'Pre-Commit Seed'}
                  </button>
                )}

                {canMutate && (
                  <button
                    type="button"
                    onClick={() => {
                      cutoffInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      cutoffInputRef.current?.focus();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    {at(adminLang, 'nrm_configure_schedule')}
                  </button>
                )}

                {canMutate && (
                  <button
                    type="button"
                    disabled={!cur || liveBettingOpen}
                    onClick={() => {
                      if (cur) {
                        setPublishModalRound(cur);
                        setPublishForm({ resultSource: 'csprng_auto', winningNumber: 0, reason: '', evidence: '' });
                      }
                    }}
                    title={liveBettingOpen ? 'Available after betting closes' : ''}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#D92D20] text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {at(adminLang, 'nrm_publish_verified')}
                  </button>
                )}

                {canMutate && (
                  <button
                    type="button"
                    onClick={handleTogglePause}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-bold text-amber-800 cursor-pointer"
                  >
                    {data?.modePaused ? <PlayCircle className="w-3.5 h-3.5" /> : <PauseCircle className="w-3.5 h-3.5" />}
                    {data?.modePaused ? at(adminLang, 'nrm_resume_future') : at(adminLang, 'nrm_pause_future')}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setSubTab('audit')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <FileSearch className="w-3.5 h-3.5" />
                  {at(adminLang, 'nrm_view_audit')}
                </button>
              </div>
            </div>
          )}

          {/* B. DEMO RESULT SETUP (NONCASH DEMO MODE ONLY) */}
          {opMode === 'demo' && selectedDemoRound && (
            <div className="bg-white rounded-2xl border-2 border-dashed border-amber-300 shadow-xs p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-extrabold text-slate-900">
                      {at(adminLang, 'demo_setup_title')}
                    </h3>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase bg-amber-100 text-amber-900 border border-amber-300">
                      {at(adminLang, 'demo_setup_badge')}
                    </span>
                  </div>
                  <p className="text-xs text-amber-800 mt-1">{at(adminLang, 'demo_setup_notice')}</p>
                </div>
              </div>

              {canMutate && (
                <form onSubmit={handleSaveDemoResult} className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
                  <div className="lg:col-span-4">
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {at(adminLang, 'demo_select_round')} ({MODE_LABELS[mode]})
                    </label>
                    <select
                      value={selectedDemoRound.periodId}
                      onChange={(e) => setDemoPeriodId(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono-num font-bold text-slate-900 focus:outline-none focus:border-amber-500"
                    >
                      {upcomingList.map((u: any) => (
                        <option key={u.periodId} value={u.periodId}>
                          #{u.periodId} ({new Date(u.resultAt || u.endsAt).toLocaleTimeString()})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="lg:col-span-4">
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {at(adminLang, 'demo_test_number')}
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setDemoTestNumber(n)}
                          className={`w-9 h-9 rounded-xl text-xs font-extrabold font-mono-num border transition cursor-pointer ${
                            demoTestNumber === n
                              ? 'bg-[#D92D20] text-white border-[#D92D20] shadow-xs'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="lg:col-span-2">
                    <div className="text-xs font-semibold text-slate-700 mb-1.5">
                      {at(adminLang, 'demo_preview_label')}
                    </div>
                    <div className="h-11 px-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-2 text-xs">
                      <span
                        className={`w-6 h-6 rounded-full inline-flex items-center justify-center font-extrabold font-mono-num ${numberDotClass(
                          demoTestNumber
                        )}`}
                      >
                        {demoTestNumber}
                      </span>
                      <span className="font-bold text-slate-800 truncate">
                        {demoPreview.colors} · {demoPreview.size} · {demoPreview.parity}
                      </span>
                    </div>
                  </div>

                  <div className="lg:col-span-2">
                    <button
                      type="submit"
                      disabled={savingDemo}
                      className="w-full h-11 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs disabled:opacity-60 cursor-pointer"
                    >
                      {savingDemo ? at(adminLang, 'demo_saving') : at(adminLang, 'demo_save_btn')}
                    </button>
                  </div>
                </form>
              )}

              {/* Configured & Completed Demo Rounds Table */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-800">{at(adminLang, 'demo_configured_list')}</div>
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                        <th className="py-2.5 px-3">Mode</th>
                        <th className="py-2.5 px-3">Round Number</th>
                        <th className="py-2.5 px-3">Result Time</th>
                        <th className="py-2.5 px-3">DEMO Result</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {demoItems.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-slate-400">
                            {at(adminLang, 'demo_empty')}
                          </td>
                        </tr>
                      )}
                      {demoItems.map((d) => {
                        const remSec =
                          d.status === 'scheduled'
                            ? Math.max(0, Math.ceil((Date.parse(d.endsAt) - estServerNowMs) / 1000))
                            : 0;
                        const disp = classifyDisplay(d.testNumber);
                        return (
                          <tr key={d.id}>
                            <td className="py-2.5 px-3 font-semibold">{MODE_LABELS[d.mode as WinGoMode]}</td>
                            <td className="py-2.5 px-3 font-mono-num font-bold">
                              #{d.periodId}{' '}
                              <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-extrabold">
                                DEMO
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">
                              {new Date(d.endsAt).toLocaleString()}
                              {d.status === 'scheduled' && (
                                <span className="ml-2 font-mono-num font-bold text-[#D92D20]">
                                  ({remSec}s)
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="inline-flex items-center gap-2">
                                <span
                                  className={`w-6 h-6 rounded-full inline-flex items-center justify-center font-extrabold font-mono-num ${numberDotClass(
                                    d.testNumber
                                  )}`}
                                >
                                  {d.testNumber}
                                </span>
                                <span className="font-semibold text-slate-700">
                                  {disp.colors} · {disp.size} · {disp.parity}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                  d.status === 'completed'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : d.status === 'scheduled'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-slate-100 text-slate-500 border-slate-200'
                                }`}
                              >
                                {d.status === 'completed'
                                  ? at(adminLang, 'demo_status_completed')
                                  : d.status === 'scheduled'
                                  ? at(adminLang, 'demo_status_scheduled')
                                  : at(adminLang, 'demo_status_cancelled')}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {canMutate && d.status === 'scheduled' && (
                                <button
                                  type="button"
                                  onClick={() => handleCancelDemoResult(d.id)}
                                  className="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
                                >
                                  {at(adminLang, 'demo_cancel_btn')}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Pending Review / Processing Error Rounds */}
          {pendingReview.length > 0 && (
            <div className="bg-white rounded-2xl border border-amber-200 p-5 space-y-3">
              <div className="flex items-center gap-2 text-amber-800">
                <AlertTriangle className="w-4 h-4" />
                <h3 className="text-sm font-bold">Rounds Pending Verification / Processing</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-amber-50/70 text-amber-900 border-b border-amber-200">
                      <th className="py-2.5 px-3">Round Number</th>
                      <th className="py-2.5 px-3">Start</th>
                      <th className="py-2.5 px-3">Closing</th>
                      <th className="py-2.5 px-3">Scheduled Result</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Error</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100">
                    {pendingReview.map((r: any) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-3 font-mono-num font-bold">{r.periodId}</td>
                        <td className="py-2.5 px-3">{new Date(r.startsAt).toLocaleTimeString()}</td>
                        <td className="py-2.5 px-3">{new Date(r.closesAt).toLocaleTimeString()}</td>
                        <td className="py-2.5 px-3">{new Date(r.endsAt).toLocaleTimeString()}</td>
                        <td className="py-2.5 px-3 uppercase font-bold">{r.status}</td>
                        <td className="py-2.5 px-3 text-rose-600">{r.processingError || '-'}</td>
                        <td className="py-2.5 px-3 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => handleOpenViewRound(r.id)}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                          >
                            View
                          </button>
                          {canMutate && r.status !== 'open' && (
                            <button
                              type="button"
                              onClick={() => {
                                setPublishModalRound(r);
                                setPublishForm({ resultSource: 'csprng_auto', winningNumber: 0, reason: '', evidence: '' });
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#D92D20] text-white font-bold cursor-pointer"
                            >
                              Publish Verified
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Upcoming Scheduled Rounds */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Upcoming Scheduled Rounds ({MODE_LABELS[mode]})</h3>
              <span className="text-xs text-slate-500">Next 6 intervals</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                    <th className="py-2.5 px-4">Game Type</th>
                    <th className="py-2.5 px-4">Round Number</th>
                    <th className="py-2.5 px-4">Start Time</th>
                    <th className="py-2.5 px-4">Betting Closing</th>
                    <th className="py-2.5 px-4">Scheduled Result</th>
                    <th className="py-2.5 px-4">Lifecycle Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {upcomingList.map((u: any) => (
                    <tr key={u.periodId}>
                      <td className="py-2.5 px-4 font-semibold">{MODE_LABELS[mode]}</td>
                      <td className="py-2.5 px-4 font-mono-num font-bold text-slate-900">{u.periodId}</td>
                      <td className="py-2.5 px-4 text-slate-600">{new Date(u.startsAt).toLocaleTimeString()}</td>
                      <td className="py-2.5 px-4 text-slate-600">{new Date(u.closesAt).toLocaleTimeString()}</td>
                      <td className="py-2.5 px-4 text-slate-600">{new Date(u.endsAt).toLocaleTimeString()}</td>
                      <td className="py-2.5 px-4">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold uppercase text-[10px]">
                          {data?.modePaused ? 'Paused' : 'Scheduled'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {(subTab === 'history' || subTab === 'overview') && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-slate-900">Official Results History ({MODE_LABELS[mode]})</h3>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search round number..."
                  className="h-8 pl-8 pr-3 rounded-lg border border-slate-200 bg-slate-50"
                />
              </div>
              <input
                type="date"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setPage(1);
                }}
                className="h-8 px-2 rounded-lg border border-slate-200"
              />
              <span>–</span>
              <input
                type="date"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setPage(1);
                }}
                className="h-8 px-2 rounded-lg border border-slate-200"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="py-3 px-4">Round ID</th>
                  <th className="py-3 px-4">Game Type</th>
                  <th className="py-3 px-4">Date &amp; Time</th>
                  <th className="py-3 px-4">Winning Number</th>
                  <th className="py-3 px-4">Color</th>
                  <th className="py-3 px-4">Big / Small</th>
                  <th className="py-3 px-4">Odd / Even</th>
                  <th className="py-3 px-4">Result Source</th>
                  <th className="py-3 px-4">Verification</th>
                  <th className="py-3 px-4">Published At</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {historyItems.map((r: any) => {
                  const disp = classifyDisplay(r.winningNumber);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono-num font-bold text-slate-900">{r.periodId}</td>
                      <td className="py-3 px-4 font-semibold text-slate-700 whitespace-nowrap">
                        {MODE_LABELS[(r.mode as WinGoMode) || mode] || r.mode}
                      </td>
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                        {new Date(r.endsAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`w-6 h-6 rounded-full inline-flex items-center justify-center font-bold font-mono-num ${numberDotClass(
                            r.winningNumber
                          )}`}
                        >
                          {r.winningNumber}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-700 whitespace-nowrap">
                        {disp.colors}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-700">
                        {disp.size}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-700">
                        {disp.parity}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600">{r.resultSource}</td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold uppercase text-[10px]">
                          {r.verifiedAt ? 'Verified' : r.publicationStatus}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                        {new Date(r.publishedAt || r.settledAt || r.endsAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right space-x-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenViewRound(r.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          View
                        </button>
                        {canMutate && (
                          <button
                            type="button"
                            onClick={() => {
                              setCorrectModalRound(r);
                              setCorrectForm({
                                newWinningNumber: r.winningNumber ?? 0,
                                reason: '',
                                evidence: '',
                              });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                            Correct
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {historyItems.length === 0 && (
                  <tr>
                    <td colSpan={11} className="py-8 text-center text-slate-400">
                      No published results found.
                    </td>
                  </tr>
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
                  onClick={() => setPage(pagination.page - 1)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => setPage(pagination.page + 1)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'audit' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center gap-2">
            <FileSearch className="w-4 h-4 text-[#D92D20]" />
            <h3 className="text-sm font-bold text-slate-900">Result Management Audit Log ({MODE_LABELS[mode]})</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4">Round</th>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Outcome Change</th>
                  <th className="py-2.5 px-4">Admin</th>
                  <th className="py-2.5 px-4">Reason &amp; Evidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((l: any) => (
                  <tr key={l.id}>
                    <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">
                      {new Date(l.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num font-bold">{l.periodId}</td>
                    <td className="py-2.5 px-4 font-mono text-[#D92D20]">{l.action}</td>
                    <td className="py-2.5 px-4 font-mono-num">
                      {l.previousNumber !== null ? `#${l.previousNumber} → ` : ''}
                      {l.newNumber !== null ? `#${l.newNumber}` : '-'}
                    </td>
                    <td className="py-2.5 px-4">{l.adminEmail || '-'}</td>
                    <td className="py-2.5 px-4 text-slate-600">
                      <div>{l.reason || '-'}</div>
                      {l.evidence && <div className="text-[11px] text-slate-400">Evidence: {l.evidence}</div>}
                    </td>
                  </tr>
                ))}
                {auditLogs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">
                      No audit records recorded for {MODE_LABELS[mode]} yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* View Round Details Modal */}
      {viewRoundModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Round Details #{viewRoundModal.round.periodId}
              </h3>
              <button
                type="button"
                onClick={() => setViewRoundModal(null)}
                className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-500">Game Type:</span>{' '}
                <strong>{MODE_LABELS[viewRoundModal.round.mode as WinGoMode]}</strong>
              </div>
              <div>
                <span className="text-slate-500">Status:</span>{' '}
                <strong className="uppercase">{viewRoundModal.round.status}</strong>
              </div>
              <div>
                <span className="text-slate-500">Publication:</span>{' '}
                <strong className="uppercase">{viewRoundModal.round.publicationStatus}</strong>
              </div>
              <div>
                <span className="text-slate-500">Official Source:</span>{' '}
                <strong className="font-mono">{viewRoundModal.round.resultSource}</strong>
              </div>
              <div>
                <span className="text-slate-500">Winning Number:</span>{' '}
                <strong>{viewRoundModal.round.winningNumber ?? '-'}</strong>
              </div>
              <div>
                <span className="text-slate-500">Total Bets / Payout:</span>{' '}
                <strong>
                  {viewRoundModal.betStats?.betCount || 0} bets / ${viewRoundModal.betStats?.totalPayout || '0.00'}
                </strong>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Review & Publish Verified Result Modal */}
      {publishModalRound && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Publish Verified Result #{publishModalRound.periodId}
              </h3>
              <button
                type="button"
                onClick={() => setPublishModalRound(null)}
                className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handlePublishSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Official Result Source</label>
                <select
                  value={publishForm.resultSource}
                  onChange={(e) =>
                    setPublishForm({ ...publishForm, resultSource: e.target.value as any })
                  }
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                >
                  <option value="csprng_auto">Pre-Committed CSPRNG Draw (Auto Verify)</option>
                  <option value="official_verified">Independent Official Draw (Verified Entry)</option>
                </select>
              </div>
              {publishForm.resultSource === 'official_verified' && (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Winning Number (0–9)</label>
                    <input
                      type="number"
                      min={0}
                      max={9}
                      required
                      value={publishForm.winningNumber}
                      onChange={(e) =>
                        setPublishForm({ ...publishForm, winningNumber: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Verification Reason</label>
                    <input
                      type="text"
                      required
                      minLength={5}
                      value={publishForm.reason}
                      onChange={(e) => setPublishForm({ ...publishForm, reason: e.target.value })}
                      placeholder="e.g. Official draw published after round close"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Verifiable Evidence</label>
                    <input
                      type="text"
                      required
                      minLength={8}
                      value={publishForm.evidence}
                      onChange={(e) => setPublishForm({ ...publishForm, evidence: e.target.value })}
                      placeholder="Official draw log / reference ID (min 8 chars)"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                    />
                    <p className="mt-1.5 text-[11px] font-semibold text-slate-600">
                      Preview: #{publishForm.winningNumber} ({classifyDisplay(publishForm.winningNumber).colors} · {classifyDisplay(publishForm.winningNumber).size} · {classifyDisplay(publishForm.winningNumber).parity})
                    </p>
                  </div>
                </>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPublishModalRound(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={publishing}
                  className="px-4 py-2 rounded-xl bg-[#D92D20] text-white font-bold disabled:opacity-60 cursor-pointer"
                >
                  {publishing ? 'Publishing...' : 'Publish & Settle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fairness Commitment Modal (Upcoming Round) */}
      {commitmentModalRound && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {at(adminLang, 'nrm_view_commitment')} — #{commitmentModalRound.periodId}
              </h3>
              <button
                type="button"
                onClick={() => setCommitmentModalRound(null)}
                className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 text-xs text-slate-600">
              <div>
                <strong>{at(adminLang, 'nrm_game_type')}:</strong> {MODE_LABELS[mode]}
              </div>
              <div>
                <strong>{at(adminLang, 'nrm_start_time')}:</strong>{' '}
                {new Date(commitmentModalRound.startAt || commitmentModalRound.startsAt).toLocaleString()}
              </div>
              <div>
                <strong>{at(adminLang, 'nrm_verification_status')}:</strong>{' '}
                {commitmentModalRound.serverSeedHash ? at(adminLang, 'nrm_committed') : at(adminLang, 'nrm_pending_commit')}
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] break-all">
                {commitmentModalRound.serverSeedHash || 'Not pre-committed yet. Pre-commit a CSPRNG SHA-256 seed before betting opens.'}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCommitmentModalRound(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
              {canMutate && !commitmentModalRound.serverSeedHash && (
                <button
                  type="button"
                  disabled={preCommitting}
                  onClick={() => handlePreCommitUpcoming(commitmentModalRound)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                >
                  {preCommitting ? 'Committing...' : at(adminLang, 'nrm_precommit_btn')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Audited Correction Modal */}
      {correctModalRound && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Audited Correction #{correctModalRound.periodId}
              </h3>
              <button
                type="button"
                onClick={() => setCorrectModalRound(null)}
                className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
              Original result (#{correctModalRound.winningNumber}) is preserved in the immutable audit log. Any affected bets and wallet payouts will be reconciled atomically.
            </p>
            <form onSubmit={handleCorrectSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Corrected Winning Number (0–9)</label>
                <input
                  type="number"
                  min={0}
                  max={9}
                  required
                  value={correctForm.newWinningNumber}
                  onChange={(e) =>
                    setCorrectForm({ ...correctForm, newWinningNumber: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Correction Reason (min 8 chars)</label>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={correctForm.reason}
                  onChange={(e) => setCorrectForm({ ...correctForm, reason: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Supporting Evidence (min 8 chars)</label>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={correctForm.evidence}
                  onChange={(e) => setCorrectForm({ ...correctForm, evidence: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCorrectModalRound(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={correcting}
                  className="px-4 py-2 rounded-xl bg-amber-600 text-white font-bold disabled:opacity-60 cursor-pointer"
                >
                  {correcting ? 'Reconciling...' : 'Apply Audited Correction'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
