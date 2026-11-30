import { CELL_COUNT, COLS, ROWS, type CameraProfile, type FlipEvent } from '../../../shared/types';
import { discLuminance, faceLuminance } from './profiles';

export interface CameraGeometry {
  /* readout coordinate of each disc: 0 = first line exposed, 1 = last line exposed */
  chain: Float64Array;
  /* single-line exposure, seconds */
  exposure: number;
  /* seconds between two neighbouring scanlines */
  lineGap: number;
  /* full frame span: first line opens → last line closes, seconds */
  span: number;
}

export function linesOf(profile: CameraProfile): number {
  return profile.direction === 'rows' || profile.direction === 'rows-reverse' ? ROWS : COLS;
}

export function geometryOf(profile: CameraProfile): CameraGeometry {
  const chain = new Float64Array(CELL_COUNT);
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    const x = cell % COLS, y = Math.floor(cell / COLS);
    const row = (y + 0.5) / ROWS, col = (x + 0.5) / COLS;
    chain[cell] = profile.direction === 'rows' ? row
      : profile.direction === 'rows-reverse' ? 1 - row
      : profile.direction === 'columns' ? col : 1 - col;
  }
  const exposure = Math.max(0.05, profile.exposure) / 1000;
  const lineGap = Math.max(0, profile.readout) / 1000 / linesOf(profile);
  return { chain, exposure, lineGap, span: lineGap * (linesOf(profile) - 1) + exposure };
}

/* Smoothstep hinge, exactly what the audience preview and the recorder draw. */
export function discPhase(event: FlipEvent, t: number): number {
  if (t <= event.start) return 0;
  if (t >= event.end) return 1;
  const p = (t - event.start) / Math.max(1e-9, event.end - event.start);
  return p * p * (3 - 2 * p);
}

/* Instant at which disc `cell` is exposed inside the photograph whose readout opens at `start`. */
export function cellExposure(start: number, cell: number, geometry: CameraGeometry): number {
  return start + geometry.chain[cell] * geometry.lineGap + geometry.exposure / 2;
}

/* Mean luminance over one exposure window; a resting disc keeps its face value. */
export function exposureLuma(event: FlipEvent | null, settledFace: number, t0: number, window: number): number {
  if (!event) return faceLuminance(settledFace);
  const samples = [0.1, 0.3, 0.5, 0.7, 0.9];
  let sum = 0;
  for (const u of samples) {
    const at = t0 - window / 2 + window * u;
    sum += discLuminance(event.from, event.to, discPhase(event, at), at);
  }
  return sum / samples.length;
}

/* Did this exposure catch the disc with its hinge between the two faces? */
export function caughtMidTurn(event: FlipEvent, t0: number, window: number): boolean {
  const a = discPhase(event, t0 - window / 2), b = discPhase(event, t0 + window / 2);
  return b > 0.02 && a < 0.98 && b - a > 0.001;
}

/* Frame `k` starts its readout at k / fps and its last line closes at k / fps + span. */
export function frameStart(profile: CameraProfile, k: number): number {
  return k / Math.max(1, profile.fps);
}

export function framesInside(profile: CameraProfile, from: number, to: number, geometry: CameraGeometry): number[] {
  const fps = Math.max(1, profile.fps);
  const first = Math.max(0, Math.floor(from * fps));
  const last = Math.ceil((to - geometry.span) * fps);
  const out: number[] = [];
  for (let k = first; k <= last; k++) {
    const start = k / fps;
    if (start >= from - 1e-9 && start + geometry.span <= to + 1e-9) out.push(k);
  }
  return out;
}
