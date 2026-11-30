import type { CameraProfile, FrameState, PerformancePlan, ProfileReport, Scene } from '../../../shared/types';
import { photos } from '../model/frames';

export interface CaptureRecord {
  profileId: string;
  frames: Array<{ index: number; at: number; safe: boolean; matched: string | null; broken: number }>;
}

export interface Verification {
  camera: string;
  lines: string[];
  ok: boolean;
}

/* Cross-checks a camera-simulation recording against the safety report: every frame the report marked
 * safe must exist in the recording and must not be torn there, and re-sampling the camera must agree
 * with the reported safe set. Any disagreement is surfaced, not smoothed over. */
export function verifyCapture(camera: CameraProfile, record: CaptureRecord, report: ProfileReport | undefined, plan: PerformancePlan, scenes: Scene[]): Verification {
  const sampled: FrameState[] = photos(camera, plan, scenes, []);
  const safeInReport = new Set<number>(report?.safeFrames ?? sampled.filter(frame => frame.safe).map(frame => frame.index));
  const recorded = new Map(record.frames.map(frame => [frame.index, frame]));
  const missing = [...safeInReport].filter(index => !recorded.has(index)).sort((a, b) => a - b);
  const tornButSafe = record.frames.filter(frame => safeInReport.has(frame.index) && (frame.broken > 0 || !frame.safe));
  const resampledSafe = new Set(sampled.filter(frame => frame.safe).map(frame => frame.index));
  const disagreement = [...safeInReport].filter(index => !resampledSafe.has(index));
  const lines = [
    `${camera.label}：录制记录 ${recorded.size} 个不同帧，安全报告标记 ${safeInReport.size} 个安全帧，独立重采样 ${sampled.length} 帧。`,
    missing.length ? `✕ ${missing.length} 个安全帧没有出现在录制里：${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''}` : '✓ 每个标出的安全帧都在录制中出现。',
    tornButSafe.length ? `✕ ${tornButSafe.length} 个标为安全的帧在录制中仍含半翻。` : '✓ 录制中不存在“标为安全却含半翻”的帧。',
    disagreement.length ? `✕ 重采样与报告不一致：${disagreement.slice(0, 8).join(', ')}` : '✓ 独立重采样与安全报告一致。',
  ];
  if (record.profileId !== camera.id) lines.push(`✕ 录制使用的是另一台机位（${record.profileId}）。`);
  const ok = !missing.length && !tornButSafe.length && !disagreement.length && record.profileId === camera.id;
  return { camera: camera.label, lines, ok };
}
