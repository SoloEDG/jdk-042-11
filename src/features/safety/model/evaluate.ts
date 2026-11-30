import { CELL_COUNT, type FrameState, type PerformancePlan, type ProfileReport, type SafetyEvaluation, type SafetyFailure, type ShowDocument } from '../../../shared/types';
import { frameIndexAt, photos } from './frames';

function sceneName(document: ShowDocument, id: string): string {
  return document.scenes.find(scene => scene.id === id)?.name ?? id;
}

export type EvalMode = 'fast' | 'full';

/* Check one candidate schedule against every configured camera.
 *
 * A photograph is *safe* when no disc is caught half-turned and its luminance matches a settled
 * pattern it can actually be reading. Transition frames are expected to be torn — they are listed
 * and marked, never quietly ignored — so the gate is: every scene has enough safe frames inside its
 * hold, every locked anchor lands on a frame that reads its scene, and no camera is dead.
 *
 * `fast` samples only frames that could possibly be safe (holds and anchors). It is what the solver
 * loops over. `full` samples every frame so the report can mark the broken ones. */
export function evaluate(document: ShowDocument, plan: PerformancePlan, mode: EvalMode = 'full'): SafetyEvaluation {
  const settings = document.safety;
  const anchors = settings.anchors;
  const reports: ProfileReport[] = [];
  const failures: SafetyFailure[] = [];

  for (const profile of settings.profiles) {
    const frames = photos(profile, plan, document.scenes, anchors.map(anchor => ({ id: anchor.id, time: anchor.time })), undefined, { holdsOnly: mode === 'fast' });
    const safeFrames: number[] = [], brokenFrames: number[] = [], closedFrames: number[] = [];
    for (const frame of frames) {
      if (frame.safe) safeFrames.push(frame.index);
      if (frame.torn) brokenFrames.push(frame.index);
      if (frame.closedEye) closedFrames.push(frame.index);
    }

    const anchorResults = anchors.map(anchor => {
      const cue = plan.cues.find(item => item.sceneId === anchor.sceneId);
      const index = frameIndexAt(profile, anchor.time);
      let frame = frames.find(item => item.index === index) ?? null;
      if (!frame) frame = photos(profile, plan, document.scenes, [], { from: anchor.time, to: anchor.time })[0] ?? null;
      let ok = false, reason = '';
      if (!anchor.locked) reason = '未锁定 · 仅作提示';
      else if (!cue) reason = '场景已不在编排中';
      else if (anchor.time < cue.start) reason = `早于场景起点 ${cue.start.toFixed(2)}s`;
      else if (anchor.time < cue.settled) reason = `落在翻动中（该场景 ${cue.settled.toFixed(2)}s 才稳定）`;
      else if (anchor.time > cue.end) reason = `晚于该场景驻留结束 ${cue.end.toFixed(2)}s`;
      else if (!frame) reason = '该帧没有被采样';
      else if (frame.matched !== anchor.sceneId) reason = `读到 ${frame.matched ? `「${sceneName(document, frame.matched)}」` : '半翻或混合画面'}`;
      else { ok = true; reason = '完整读到该场景'; }
      if (anchor.locked && !ok) failures.push({
        profileId: profile.id, sceneId: anchor.sceneId, anchorId: anchor.id, code: 'anchor',
        detail: `${profile.label} · 锚点「${anchor.label}」${anchor.time.toFixed(2)}s：${reason}`,
        blockedAt: cue ? cue.start : null,
      });
      return {
        anchorId: anchor.id, label: anchor.label, locked: anchor.locked, time: anchor.time,
        sceneId: anchor.sceneId, frame: frame ? frame.index : null, ok, reason,
      };
    });

    const sceneResults = plan.cues.map(cue => {
      const fps = Math.max(1, profile.fps);
      const owned = frames.filter(frame => frame.index >= Math.ceil(cue.settled * fps) - 1 && frame.index <= Math.floor(cue.end * fps));
      const usable = owned.filter(frame => frame.safe && frame.matched === cue.sceneId);
      const cleanAgainst: string[] = [], dirtyAgainst: string[] = [];
      const sameAs = (frame: FrameState, cells: number[]) => {
        for (let cell = 0; cell < CELL_COUNT; cell++) if (frame.faces[cell] !== cells[cell]) return false;
        return true;
      };
      for (const other of document.scenes) {
        if (other.id === cue.sceneId) continue;
        if (usable.some(frame => sameAs(frame, other.cells))) cleanAgainst.push(other.id);
        if (owned.some(frame => frame.torn && sameAs(frame, other.cells))) dirtyAgainst.push(other.id);
      }
      if (!usable.length) failures.push({
        profileId: profile.id, sceneId: cue.sceneId, code: 'scene',
        detail: `${profile.label} · 场景「${sceneName(document, cue.sceneId)}」在驻留段 ${cue.settled.toFixed(2)}–${cue.end.toFixed(2)}s 内没有一帧同时无半翻且与图案亮度匹配`,
        blockedAt: cue.start,
      });
      return {
        sceneId: cue.sceneId, from: cue.start, to: cue.end,
        frames: owned.map(frame => frame.index), safeFrames: usable.map(frame => frame.index),
        cleanAgainst, dirtyAgainst, ok: usable.length > 0,
      };
    });

    const required = Math.max(settings.minSafeFrames || 1, 1);
    for (const result of sceneResults) {
      if (result.ok && result.safeFrames.length < required) failures.push({
        profileId: profile.id, sceneId: result.sceneId, code: 'scene',
        detail: `${profile.label} · 场景「${sceneName(document, result.sceneId)}」只有 ${result.safeFrames.length} 个安全帧，低于要求的 ${required}`,
        blockedAt: result.from,
      });
    }
    const passed = failures.every(failure => failure.profileId !== profile.id);
    reports.push({ profile, frames, safeFrames, brokenFrames, closedFrames, anchors: anchorResults, scenes: sceneResults, passed, required });
  }

  const status: SafetyEvaluation['status'] = reports.length === 0 || reports.some(report => report.frames.length === 0)
    ? 'incomplete'
    : reports.every(report => report.passed) ? 'pass' : 'fail';
  return { reports, failures, status, signature: signatureOf(document), duration: plan.duration };
}

export function signatureOf(document: ShowDocument): string {
  const source = JSON.stringify({
    rules: document.rules,
    scenes: document.scenes.map(scene => [scene.id, scene.hold, scene.cells.join('')]),
    safety: {
      anchors: document.safety.anchors.map(anchor => [anchor.id, anchor.sceneId, anchor.time, anchor.locked]),
      profiles: document.safety.profiles.map(profile => [profile.id, profile.fps, profile.exposure, profile.readout, profile.direction]),
      minSafeFrames: document.safety.minSafeFrames,
    },
  });
  let hash = 5381;
  for (let i = 0; i < source.length; i++) hash = ((hash << 5) + hash + source.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}
