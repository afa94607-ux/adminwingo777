export interface ServerClockAnchor {
  serverNowAtAnchorMs: number;
  perfAtAnchorMs: number;
  rttMs: number;
}

export function createClockAnchor(serverNowMs: number, reqStartPerfMs: number, reqEndPerfMs: number): ServerClockAnchor {
  const rttMs = Math.max(0, reqEndPerfMs - reqStartPerfMs);
  return {
    serverNowAtAnchorMs: serverNowMs + rttMs / 2,
    perfAtAnchorMs: reqEndPerfMs,
    rttMs,
  };
}

export function getEstimatedServerNowMs(anchor: ServerClockAnchor | null, perfNowMs: number = performance.now()): number {
  if (!anchor) return Date.now();
  return anchor.serverNowAtAnchorMs + Math.max(0, perfNowMs - anchor.perfAtAnchorMs);
}

export function computeRoundTiming(params: {
  anchor: ServerClockAnchor | null;
  bettingClosesAtIso?: string;
  resultAtIso?: string;
  roundStatus?: string;
  modePaused?: boolean;
  perfNowMs?: number;
}) {
  const estServerNowMs = getEstimatedServerNowMs(params.anchor, params.perfNowMs);
  const closesAtMs = params.bettingClosesAtIso ? Date.parse(params.bettingClosesAtIso) : 0;
  const resultAtMs = params.resultAtIso ? Date.parse(params.resultAtIso) : 0;

  const msUntilClose = closesAtMs > 0 ? Math.max(0, closesAtMs - estServerNowMs) : 0;
  const msUntilResult = resultAtMs > 0 ? Math.max(0, resultAtMs - estServerNowMs) : 0;

  const cutoffRemainingSeconds = Math.max(0, Math.ceil(msUntilClose / 1000));
  const remainingSeconds = Math.max(0, Math.ceil(msUntilResult / 1000));
  const bettingOpen = Boolean(
    !params.modePaused &&
      params.roundStatus === 'open' &&
      closesAtMs > 0 &&
      estServerNowMs < closesAtMs
  );

  return {
    estServerNowMs,
    msUntilClose,
    msUntilResult,
    cutoffRemainingSeconds,
    remainingSeconds,
    bettingOpen,
  };
}
