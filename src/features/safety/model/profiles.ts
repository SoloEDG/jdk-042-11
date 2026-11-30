import type { CameraProfile } from '../../../shared/types';

export const PRESETS: Array<{ label: string; profile: Omit<CameraProfile, 'id' | 'label'> }> = [
  { label: '卷帘 24fps · 8ms 单行 · 18ms 读出', profile: { fps: 24, exposure: 8, readout: 18, direction: 'rows' } },
  { label: '卷帘 60fps · 6ms 单行 · 12ms 读出', profile: { fps: 60, exposure: 6, readout: 12, direction: 'rows' } },
  { label: '全局 120fps · 4ms 单行', profile: { fps: 120, exposure: 4, readout: 0, direction: 'rows' } },
];

export const DIRECTIONS: Array<{ value: CameraProfile['direction']; label: string }> = [
  { value: 'rows', label: '逐行 · 自上而下' },
  { value: 'rows-reverse', label: '逐行 · 自下而上' },
  { value: 'columns', label: '逐列 · 自左向右' },
  { value: 'columns-reverse', label: '逐列 · 自右向左' },
];

export function makeProfile(index: number): CameraProfile {
  return { id: `cam-${crypto.randomUUID().slice(0, 8)}`, label: `相机 ${index + 1}`, fps: 60, exposure: 6, readout: 12, direction: 'rows' };
}

export function faceLuminance(face: number): number {
  return face ? 0.9 : 0.1;
}

/* Luminance of a disc at hinge phase p (0 = settled on the from-face, 1 = on the to-face). Head-on
 * faces are bright or dark; edge-on the disc almost extinguishes, so a half-turned stroke is a grey
 * smear that no settled pattern can match. */
export function discLuminance(from: number, to: number, phase: number, time: number): number {
  if (phase <= 0.001) return faceLuminance(from);
  if (phase >= 0.999) return faceLuminance(to);
  const body = faceLuminance(from) + (faceLuminance(to) - faceLuminance(from)) * phase;
  const edge = Math.abs(Math.cos(Math.PI * phase));
  const glint = 0.985 + 0.015 * Math.sin(2 * Math.PI * time * 1.7);
  return Math.max(0.02, body * (0.22 + 0.78 * edge) * glint);
}
