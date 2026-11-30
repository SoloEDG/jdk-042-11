import { CELL_COUNT, type CameraProfile, type FlipEvent, type FrameState, type PerformancePlan, type Scene } from '../../../shared/types';
import { caughtMidTurn, cellExposure, discPhase, exposureLuma, geometryOf, type CameraGeometry } from './camera';
import { faceLuminance } from './profiles';

/* A photograph "shows" a pattern when no disc is caught mid-turn and every disc lies within 10% of
 * the luminance that settled pattern would have at the frame's own exposure. */
const TOLERANCE = 0.1;
/* frame boundaries are compared against a 5 ms search grid, so allow half a grid cell of slack */
const GEOMETRY_EPS = 0.0025;

export interface Range { from: number; to: number }

/* Pattern the mechanism is holding at instant t; the outgoing scene is held until the next starts. */
export function patternAt(plan: PerformancePlan, scenes: Scene[], t: number): Scene {
  let index = 0;
  for (let i = 0; i < plan.cues.length; i++) if (t >= plan.cues[i].start - 1e-9) index = i;
  return scenes[Math.min(index, scenes.length - 1)] ?? scenes[0];
}

export interface PhotoOptions {
  /* evaluate only the interval a scene is holding still — that is where a readable photo can live */
  holdsOnly?: boolean;
}

export function prepare(plan: PerformancePlan): Map<number, FlipEvent[]> {
  const byCell = new Map<number, FlipEvent[]>();
  for (const event of plan.events) {
    const list = byCell.get(event.cell);
    if (list) list.push(event); else byCell.set(event.cell, [event]);
  }
  return byCell;
}

export function photo(profile: CameraProfile, k: number, plan: PerformancePlan, scenes: Scene[], geometry: CameraGeometry, anchors: Array<{ id: string; time: number }>, byCell: Map<number, FlipEvent[]> = prepare(plan)): FrameState {
  const start = k / Math.max(1, profile.fps);
  const faces = new Uint8Array(CELL_COUNT);
  const phases = new Float32Array(CELL_COUNT);
  const luma = new Float32Array(CELL_COUNT);
  const broken: number[] = [];
  /* a frame is only a candidate for a scene when every one of its scanlines is exposed while the
   * scene is fully settled — this is what makes the safe-frame grid camera-specific */
  /* every scanline must be exposed while the scene is settled: the first line opens after the
   * flips settle and the last line finishes before the hold ends */
  const held = plan.cues.some(cue => cue.settled + geometry.exposure / 2 <= start + GEOMETRY_EPS
    && cue.end + GEOMETRY_EPS >= start + geometry.span + geometry.exposure / 2);
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    const at = cellExposure(start, cell, geometry);
    const settled = patternAt(plan, scenes, at).cells[cell];
    let active: FlipEvent | null = null;
    for (const event of byCell.get(cell) ?? []) {
      if (event.start - geometry.exposure <= at && event.end + geometry.exposure >= at) { active = event; break; }
    }
    phases[cell] = active ? discPhase(active, at) : (settled ? 1 : 0);
    faces[cell] = active ? active.to : settled;
    luma[cell] = exposureLuma(active, settled, at, geometry.exposure);
    if (active && caughtMidTurn(active, at, geometry.exposure)) broken.push(cell);
  }
  const end = start + geometry.span;
  const center = (start + end) / 2;
  const frame: FrameState = {
    index: k, start, end, center, faces, phases, luma, broken,
    matched: null, safe: false, closedEye: false, torn: broken.length > 0, anchorIds: [],
  };
  /* The photo can only read a pattern that was *settled* for the whole frame; a flips-in-progress
   * window never claims one. */
  if (held && !frame.broken.length) {
    let best: { id: string; start: number } | null = null;
    for (const cue of plan.cues) {
      const scene = scenes.find(item => item.id === cue.sceneId);
      if (!scene) continue;
      if (cue.settled + geometry.exposure / 2 > start + GEOMETRY_EPS || cue.end + GEOMETRY_EPS < end) continue;
      let diff = 0;
      for (let cell = 0; cell < CELL_COUNT && diff <= TOLERANCE; cell++) {
        diff = Math.max(diff, Math.abs(frame.luma[cell] - faceLuminance(scene.cells[cell])));
      }
      if (diff <= TOLERANCE && (!best || cue.start > best.start)) best = { id: scene.id, start: cue.start };
    }
    if (best) { frame.matched = best.id; frame.safe = true; }
  }
  frame.anchorIds = anchors.filter(anchor => anchor.time >= frame.start && anchor.time <= frame.end).map(anchor => anchor.id);
  let dark = 0;
  for (let cell = 0; cell < CELL_COUNT; cell++) if (frame.luma[cell] < 0.25) dark++;
  frame.closedEye = dark / CELL_COUNT > 0.92;
  return frame;
}

export function photos(profile: CameraProfile, plan: PerformancePlan, scenes: Scene[], anchors: Array<{ id: string; time: number }>, range?: Range, options: PhotoOptions = {}): FrameState[] {
  const geometry = geometryOf(profile);
  const fps = Math.max(1, profile.fps);
  const byCell = prepare(plan);
  const from = Math.max(0, range?.from ?? 0);
  const to = Math.min(plan.duration, range?.to ?? plan.duration);
  const frames: FrameState[] = [];
  if (options.holdsOnly) {
    const indexes = new Set<number>();
    for (const cue of plan.cues) {
      const first = Math.ceil((cue.settled + geometry.exposure / 2) * fps - 1e-9);
      const last = Math.floor((cue.end - geometry.span - geometry.exposure / 2) * fps + 1e-9);
      for (let k = first; k <= last; k++) indexes.add(k);
    }
    for (const anchor of anchors) {
      const frame = Math.floor(anchor.time * fps);
      indexes.add(frame); indexes.add(frame - 1); indexes.add(frame + 1);
    }
    for (const k of [...indexes].sort((a, b) => a - b)) {
      const start = k / fps;
      if (start < from - 1e-9 || start > to + 1e-9) continue;
      frames.push(photo(profile, k, plan, scenes, geometry, anchors, byCell));
    }
    return frames;
  }
  const first = Math.max(0, Math.floor(from * fps) - 1);
  const last = Math.ceil(to * fps) + 1;
  for (let k = first; k <= last; k++) {
    const start = k / fps;
    if (start > to) break;
    if (start + geometry.span < from) continue;
    frames.push(photo(profile, k, plan, scenes, geometry, anchors, byCell));
  }
  return frames;
}

/* A beat at time t is captured by the video frame whose period contains it. */
export function frameIndexAt(profile: CameraProfile, t: number): number {
  return Math.floor(t * Math.max(1, profile.fps));
}
