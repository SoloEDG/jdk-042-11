import type { PerformancePlan, ShowDocument } from '../../../shared/types';
import { geometryOf } from './camera';

/* Why this decomposition is exact.
 *
 * During a scene's hold every disc is at rest, so any photograph taken wholly inside the hold reads
 * that scene exactly; only scanlines exposed while the flips were still moving can spoil it. A
 * scene's flips occupy a fixed span [start, start + span], so the set of safe frames depends on its
 * own start and on where its hold ends — never on what the neighbouring scenes do. The chain
 * constraint is only "the next scene starts after this one settles + gap". Hence the search is a
 * shortest path over start times, and a negative result on the grid is a proof, not a heuristic. */

export const GRID = 0.005;
const FRAME_EPS = 1e-6;
export const MIN_GAP = 0.2;

export interface SceneAnchor { id: string; label: string; time: number }

export interface SceneFeasibility {
  sceneId: string;
  name: string;
  span: number;
  /* schematic start for this scene, before any shifting */
  base: number;
  /* candidate starts on the grid, ascending */
  starts: number[];
  safeFrames: (start: number, end: number) => number;
  /* smallest hold end that gives `minSafe` clean frames on every camera */
  minHoldEnd: (start: number, minSafe: number) => number;
  anchors: SceneAnchor[];
  /* per-beat reason (null = readable) for a given start and hold end */
  anchorFaults: (start: number, end: number) => Array<string | null>;
  /* earliest hold end that lets every locked beat's own frame close inside the hold */
  anchorHold: (start: number) => number;
  authoredHold: number;
  minSafe: number;
}

export function scenePlans(plan: PerformancePlan) {
  return plan.cues.map(cue => ({
    sceneId: cue.sceneId,
    span: Math.max(0, cue.settled - cue.start),
    base: cue.start,
    authoredHold: Math.max(MIN_GAP, cue.end - cue.settled),
    events: plan.events
      .filter(event => event.sceneId === cue.sceneId)
      .map(event => ({ ...event, start: event.start - cue.start, end: event.end - cue.start })),
  }));
}

/* Candidate starts must extend past the authored lead whenever an earlier scene's hold pushes the
 * chain later. The push from a scene is bounded by how much hold it needs beyond its own flips, so
 * we accumulate those bounds and widen each later scene's window accordingly — otherwise a feasible
 * schedule can look impossible simply because the search never tried the pushed start. */
export function buildFeasibility(document: ShowDocument, plan: PerformancePlan, leadRange: number): SceneFeasibility[] {
  const plans = scenePlans(plan);
  let accumulatedPush = 0;
  return plans.map(spo => {
    const scene = document.scenes.find(item => item.id === spo.sceneId);
    const sceneAnchors = document.safety.anchors
      .filter(anchor => anchor.sceneId === spo.sceneId && anchor.locked)
      .map(anchor => ({ id: anchor.id, label: anchor.label, time: anchor.time }));
    const starts: number[] = [];
    const reach = leadRange + accumulatedPush;
    for (let step = 0; step * GRID <= reach + 1e-9; step++) starts.push(round(spo.base + step * GRID));
    const neededHold = minHoldEnd(document, round(spo.base), spo.span, Math.max(1, document.safety.minSafeFrames || 1));
    accumulatedPush += Math.max(0, neededHold - (spo.base + spo.span));
    return {
      sceneId: spo.sceneId,
      name: scene?.name ?? spo.sceneId,
      span: spo.span,
      base: spo.base,
      starts,
      minSafe: Math.max(1, document.safety.minSafeFrames || 1),
      anchors: document.safety.anchors
        .filter(anchor => anchor.sceneId === spo.sceneId && anchor.locked)
        .map(anchor => ({ id: anchor.id, label: anchor.label, time: anchor.time })),
      safeFrames: (start, end) => countSafe(document, start, end, spo.span),
      minHoldEnd: (start, minSafe) => minHoldEnd(document, start, spo.span, minSafe),
      anchorFaults: (start, end) => anchorsStatus(document, start, end, spo.span, sceneAnchors),
      anchorHold: start => anchorHoldEnd(document, start, spo.span, sceneAnchors),
      authoredHold: spo.authoredHold,
    };
  });
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/* Exact smallest hold end that gives `minSafe` clean frames on every camera. Computed in closed form
 * rather than by scanning the grid, so the DP cannot land a hair below a frame boundary. */
export function minHoldEnd(document: ShowDocument, start: number, span: number, minSafe: number): number {
  let end = start + span + GRID;
  for (const profile of document.safety.profiles) {
    const geometry = geometryOf(profile);
    const fps = Math.max(1, profile.fps);
    const first = Math.ceil((start + span + geometry.exposure / 2) * fps - FRAME_EPS);
    const last = first + Math.max(1, minSafe) - 1;
    end = Math.max(end, last / fps + geometry.span + geometry.exposure / 2 + GRID);
  }
  return end;
}

/* Photographs that lie wholly inside [start + span, end], under every configured camera. A frame is
 * clean for the scene when its first scanline opens after the flips settle and its last scanline
 * closes before the hold ends; cameras with different rates therefore get different counts. */
export function countSafe(document: ShowDocument, start: number, end: number, span: number): number {
  if (!document.safety.profiles.length) return 0;
  let worst = Infinity;
  for (const profile of document.safety.profiles) {
    const geometry = geometryOf(profile);
    const fps = Math.max(1, profile.fps);
    /* every scanline must be exposed while the scene is settled: the first line opens after
     * settled + exposure/2, the last line closes before the hold ends */
    const first = Math.ceil((start + span + geometry.exposure / 2) * fps - FRAME_EPS);
    const last = Math.floor((end - geometry.span - geometry.exposure / 2) * fps + FRAME_EPS);
    /* and the frame has to be *matched*, which needs a beat-free settled window: nothing else */
    worst = Math.min(worst, Math.max(0, last - first + 1));
  }
  return worst;
}

/* Can each locked beat be read at the frame that owns it, with this start and this hold end?
 * Returns a human reason when it cannot, so the failure report can quote it. */
export function anchorsFault(document: ShowDocument, start: number, end: number, span: number, beats: SceneAnchor[]): string | null {
  if (!document.safety.profiles.length) return '没有配置相机';
  for (const problem of anchorsStatus(document, start, end, span, beats)) if (problem) return problem;
  return null;
}

/* Earliest hold end such that, for each camera, the frame that owns each beat can be read inside the
 * hold. Infinity when a beat cannot be read for this start at all. */
export function anchorHoldEnd(document: ShowDocument, start: number, span: number, beats: SceneAnchor[]): number {
  if (!beats.length) return start + span;
  let end = start + span;
  for (const beat of beats) {
    for (const profile of document.safety.profiles) {
      const geometry = geometryOf(profile);
      const fps = Math.max(1, profile.fps);
      const k = Math.floor(beat.time * fps);
      end = Math.max(end, k / fps + geometry.span + geometry.exposure / 2 + GRID);
    }
  }
  return end;
}

/* One entry per beat: null when readable, otherwise why not. */
export function anchorsStatus(document: ShowDocument, start: number, end: number, span: number, beats: SceneAnchor[]): Array<string | null> {
  return beats.map(beat => {
    for (const profile of document.safety.profiles) {
      const geometry = geometryOf(profile);
      const fps = Math.max(1, profile.fps);
      const k = Math.floor(beat.time * fps);
      const frameStart = k / fps;
      const frameEnd = frameStart + geometry.span;
      /* The frame displayed at the beat is the one whose period contains it (k = floor(t·fps)); its
       * exposure happened just before the beat, which is physically fine. What matters is that this
       * whole exposure sits inside the settled hold of the scene. */
      if (frameStart + geometry.exposure / 2 < start + span - 1e-9) return `${profile.label} 的第 ${k} 帧在场景稳定前就开始扫描`;
      if (frameEnd + geometry.exposure / 2 > end + 1e-9) return `${profile.label} 的第 ${k} 帧要到 ${(frameEnd + geometry.exposure / 2).toFixed(2)}s 才读完，超过驻留 ${end.toFixed(2)}s`;
    }
    return null;
  });
}

