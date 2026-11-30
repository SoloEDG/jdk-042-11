import { COLS, ROWS, CELL_COUNT, type CameraProfile, type FrameState, type PerformancePlan, type Scene } from '../../../shared/types';
import { photo } from '../model/frames';
import { discPhase, geometryOf } from '../model/camera';

export const BOARD_WIDTH = 1120;
export const BOARD_HEIGHT = 488;
const PAD_X = 32, PAD_Y = 46;

/* Draw a photograph of the board: every disc takes its brightness from the exposure sample taken at
 * that disc's own scanline instant. Discs caught half-turned are squashed, and the ones that ruin
 * legibility are ringed so the operator can see exactly which stroke got cut. */
export function drawPhoto(ctx: CanvasRenderingContext2D, frame: FrameState, width: number, height: number, options: { markBroken?: boolean; dim?: boolean } = {}) {
  ctx.save();
  ctx.scale(width / BOARD_WIDTH, height / BOARD_HEIGHT);
  ctx.fillStyle = '#0b1519'; ctx.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
  const surface = ctx.createLinearGradient(0, 0, 0, BOARD_HEIGHT);
  surface.addColorStop(0, '#1d2b32'); surface.addColorStop(1, '#0e1a20');
  ctx.fillStyle = surface; ctx.fillRect(12, 12, BOARD_WIDTH - 24, BOARD_HEIGHT - 24);
  const brokenSet = options.markBroken ? new Set(frame.broken) : new Set<number>();
  for (let i = 0; i < CELL_COUNT; i++) {
    const x = PAD_X + (i % COLS) * 33 + 16.5;
    const y = PAD_Y + Math.floor(i / COLS) * 33 + 16.5;
    const luma = frame.luma[i] ?? 0;
    const phase = frame.phases[i] ?? 0;
    ctx.fillStyle = '#050c0f'; ctx.beginPath(); ctx.arc(x, y + 1.7, 15.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#42545c'; ctx.fillRect(x - 16, y - 1, 32, 2);
    const squash = Math.max(0.06, Math.abs(Math.cos(phase * Math.PI)));
    ctx.save(); ctx.translate(x, y); ctx.scale(1, squash);
    const tone = Math.round(255 * Math.min(1, luma));
    ctx.fillStyle = `rgb(${Math.round(tone * 0.98)},${Math.round(tone * 0.88)},${Math.round(tone * 0.62)})`;
    ctx.beginPath(); ctx.arc(0, 0, 14.3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = brokenSet.has(i) ? '#ffb257' : 'rgba(20,30,34,.55)';
    ctx.lineWidth = brokenSet.has(i) ? 2 : 0.65;
    ctx.stroke();
    ctx.restore();
  }
  if (options.dim) { ctx.fillStyle = 'rgba(4,10,13,.28)'; ctx.fillRect(12, 12, BOARD_WIDTH - 24, BOARD_HEIGHT - 24); }
  ctx.fillStyle = '#7d9299'; ctx.font = '10px monospace';
  ctx.fillText(`PHOTO / FRAME ${String(frame.index).padStart(4, '0')}`, 45, 453);
  ctx.textAlign = 'right';
  ctx.fillText(frame.matched ? 'READABLE' : frame.torn ? `${frame.broken.length} DISCS CUT` : 'NO MATCH', 1076, 453);
  ctx.restore();
}

/* Frame of `profile` that the video shows at music time t (its period contains t). */
export function frameAt(profile: CameraProfile, plan: PerformancePlan, scenes: Scene[], t: number): FrameState {
  const k = Math.floor(t * Math.max(1, profile.fps));
  return photo(profile, k, plan, scenes, geometryOf(profile), []);
}

/* Progress 0..1 of the readout at time t: which scanline is being exposed right now. */
export function scanProgress(profile: CameraProfile, t: number): number {
  const geometry = geometryOf(profile);
  const k = Math.floor(t * Math.max(1, profile.fps));
  const local = (t - k / Math.max(1, profile.fps)) / Math.max(1e-6, geometry.span);
  return Math.max(0, Math.min(1, local));
}

export function drawScan(ctx: CanvasRenderingContext2D, profile: CameraProfile, t: number, width: number, height: number) {
  const progress = scanProgress(profile, t);
  ctx.save();
  ctx.scale(width / BOARD_WIDTH, height / BOARD_HEIGHT);
  ctx.strokeStyle = 'rgba(255,214,120,.55)';
  ctx.lineWidth = 2;
  if (profile.direction === 'rows' || profile.direction === 'rows-reverse') {
    const y = PAD_Y + progress * (ROWS * 33);
    ctx.beginPath(); ctx.moveTo(PAD_X, y); ctx.lineTo(PAD_X + COLS * 33, y); ctx.stroke();
  } else {
    const x = PAD_X + progress * (COLS * 33);
    ctx.beginPath(); ctx.moveTo(x, PAD_Y); ctx.lineTo(x, PAD_Y + ROWS * 33); ctx.stroke();
  }
  ctx.restore();
}

/* Audience view of the same instant: every in-flight disc drawn with the smoothstep hinge. */
export function audienceDiscs(plan: PerformancePlan, t: number): Array<{ face: number; angle: number; moving: boolean }> {
  const discs = Array.from({ length: CELL_COUNT }, () => ({ face: 0, angle: 0, moving: false }));
  const sorted = [...plan.events].sort((a, b) => a.start - b.start);
  for (const event of sorted) {
    if (t < event.start) break;
    const phase = discPhase(event, t);
    discs[event.cell] = { face: phase < 0.5 ? event.from : event.to, angle: phase, moving: phase < 1 };
  }
  return discs;
}
