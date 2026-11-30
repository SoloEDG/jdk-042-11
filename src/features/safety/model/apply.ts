import type { CueSpan, PerformancePlan } from '../../../shared/types';

export const MIN_GAP = 0.2;

function ceilMs(value: number): number {
  return Math.ceil(value * 1000 - 1e-6) / 1000;
}

/* A schedule is the start of every scene plus, optionally, the *length* of its hold.
 *
 * Holds are lengths rather than end times on purpose: if the chain pushes a scene later, an absolute
 * end would silently shorten the hold and drop the frames the safety run counted inside it. Lengths
 * survive that push. Without explicit holds a scene is held until the next one starts (the last one
 * keeps its authored hold). Flips keep their internal spacing and order; nothing is compressed. */
export function schedule(plan: PerformancePlan, starts: number[], holds?: number[]): PerformancePlan {
  const span = plan.cues.map(cue => Math.max(0, cue.settled - cue.start));
  const resolved: number[] = [];
  plan.cues.forEach((_cue, index) => {
    const mechanicalFloor = index === 0 ? 0 : resolved[index - 1] + span[index - 1] + MIN_GAP;
    /* A hold end is a contract: a later scene may not creep into it by a few floating-point
     * milliseconds, because frames sit on a millisecond grid and that is exactly where a safe
     * frame can be lost. Round starts and gates up to whole milliseconds. */
    const holdGate = index > 0 && holds ? Math.max(mechanicalFloor, Math.ceil((resolved[index - 1] + (holds[index - 1] ?? 0)) * 1000) / 1000) : mechanicalFloor;
    resolved.push(ceilMs(Math.max(starts[index] ?? 0, mechanicalFloor, holdGate, 0)));
  });

  const cues: CueSpan[] = plan.cues.map((cue, index) => {
    const start = resolved[index];
    const settled = start + span[index];
    const next = plan.cues[index + 1];
    const derived = next
      ? Math.max(settled + MIN_GAP, resolved[index + 1])
      : settled + Math.max(MIN_GAP, cue.end - cue.settled);
    const wanted = holds ? start + Math.max(MIN_GAP, holds[index] ?? 0) : derived;
    return { sceneId: cue.sceneId, start, settled, end: Math.max(settled + MIN_GAP, wanted), flips: cue.flips };
  });
  if (!holds) for (let i = 0; i + 1 < cues.length; i++) cues[i].end = Math.max(cues[i].settled + MIN_GAP, Math.min(cues[i].end, cues[i + 1].start));
  for (const cue of cues) { cue.end = ceilMs(cue.end); }

  const events: PerformancePlan['events'] = [];
  plan.cues.forEach((cue, index) => {
    const offset = resolved[index] - cue.start;
    for (const event of plan.events) {
      if (event.sceneId !== cue.sceneId) continue;
      events.push({ ...event, start: event.start + offset, end: event.end + offset });
    }
  });
  return { events, cues, duration: cues.at(-1)?.end ?? 0, peak: plan.peak };
}

/* Earliest mechanically legal start for each scene, given the authored holds. */
export function baselineStarts(plan: PerformancePlan): number[] {
  return plan.cues.map((_cue, index) => index === 0 ? 0 : plan.cues[index - 1].end);
}
