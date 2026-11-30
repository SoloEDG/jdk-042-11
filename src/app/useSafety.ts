import { useCallback, useMemo, useState } from 'react';
import type { PerformancePlan, ShowDocument, SolveResult } from '../shared/types';
import { evaluate, signatureOf, solve } from '../features/safety';

export interface SafetyState {
  evaluation: ReturnType<typeof evaluate>;
  result: SolveResult | null;
  solving: boolean;
  stale: boolean;
  approved: boolean;
  resultStale: boolean;
  runSolve: () => void;
  approve: () => void;
  clearResult: () => void;
}

/* Owns the safety run for the current show.
 *
 * - the report is always recomputed from the live document and the *effective* schedule, so editing
 *   a camera or a scene re-evaluates immediately;
 * - the solver always starts from the compiled baseline, never from a previously approved schedule,
 *   so solving twice cannot creep the show later and later;
 * - a result is only approvable while the document still has the signature it was solved against. */
export function useSafety(show: ShowDocument, effectivePlan: PerformancePlan, basePlan: PerformancePlan, onApprove: (starts: number[], result: SolveResult) => void): SafetyState {
  const [result, setResult] = useState<SolveResult | null>(null);
  const [solvedFor, setSolvedFor] = useState<string | null>(null);
  const [solving, setSolving] = useState(false);
  const signature = useMemo(() => signatureOf(show), [show]);

  const evaluation = useMemo(() => {
    const source: ShowDocument = show.safety.enabled ? show : { ...show, safety: { ...show.safety, profiles: [], anchors: [] } };
    return evaluate(source, effectivePlan);
  }, [show, effectivePlan]);

  const approved = Boolean(show.safetyLog && show.safetyLog.signature === signature && show.safetyLog.status === 'pass');
  const stale = !approved;
  const resultStale = result !== null && solvedFor !== signature;

  const runSolve = useCallback(() => {
    if (!show.safety.enabled || solving) return;
    if (!show.safety.profiles.length) return;
    setSolving(true);
    setResult(null);
    const snapshot = structuredClone(show);
    const solvedSignature = signatureOf(snapshot);
    const startPlan = basePlan;
    window.setTimeout(() => {
      try {
        const solved = solve(snapshot, startPlan);
        setResult(solved);
        setSolvedFor(solvedSignature);
      } finally {
        setSolving(false);
      }
    }, 30);
  }, [show, basePlan, solving]);

  const approve = useCallback(() => {
    if (!result || result.status !== 'pass' || resultStale) return;
    onApprove(result.starts, result);
  }, [result, resultStale, onApprove]);

  return {
    evaluation,
    result,
    solving,
    stale,
    approved,
    resultStale,
    runSolve,
    approve,
    clearResult: () => setResult(null),
  };
}
