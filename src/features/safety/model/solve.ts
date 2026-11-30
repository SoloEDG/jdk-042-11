import type { ConflictWindow, FlipEvent, FrameState, PerformancePlan, SafetyConflict, SafetyEvaluation, ShowDocument, SolveResult, UniformAttempt } from '../../../shared/types';
import { schedule } from './apply';
import { evaluate } from './evaluate';
import { photos } from './frames';
import { GRID, MIN_GAP, buildFeasibility, type SceneFeasibility } from './feasibility';

/* The solver is an exact shortest path, not a heuristic.
 *
 * During a scene's hold every disc is at rest, so any photograph lying wholly inside the hold reads
 * that scene exactly; a scanline exposed while the flips were moving is what spoils a frame. A
 * scene's flips occupy a fixed span, so how many clean frames its hold offers depends only on its
 * own start and the end of that hold — not on the neighbours. The only coupling is the chain:
 * scene i+1 cannot start before scene i settles. That makes the whole problem a shortest path over
 * (scene, start) candidates, whose cost is the extra time each hold needs.
 *
 * So when the DP finds no path, that is a proof over the grid, not "we did not search hard enough".
 * The uniform-shift shortcut is measured separately: it moves every scene together and therefore
 * cannot resolve cameras whose clean frames sit on opposite sides of a scene, so we never present
 * it as the fix. */

const BUDGET_MS = 3000;

export interface SolveOptions { budgetMs?: number }

export function solve(document: ShowDocument, plan: PerformancePlan, options: SolveOptions = {}): SolveResult {
  const started = performance.now();
  const budget = options.budgetMs ?? BUDGET_MS;
  const deadline = started + budget;
  const revision = (document.safetyLog?.revision ?? 0) + 1;
  const lead = Math.max(0, Math.min(document.safety.leadRange, 2));
  const scenes = buildFeasibility(document, plan, lead);
  const baselineRequests = scenes.map(item => item.base);
  const baselinePlan = schedule(plan, baselineRequests);
  const baseline = evaluate(document, baselinePlan);

  /* ---------- uniform shift, verified rather than assumed ---------- */
  const uniform: UniformAttempt[] = [];
  let uniformOk = false;
  if (document.safety.profiles.length) {
    for (let step = 0; step * GRID <= lead + 1e-9; step += 2) {
      if (performance.now() > deadline) break;
      const request = baselineRequests.map(value => value + step * GRID);
      const candidate = schedule(plan, request);
      const result = evaluate(document, candidate, 'fast');
      uniform.push({ shift: Math.round(step * GRID * 1000) / 1000, failures: result.failures.map(item => item.detail), pass: result.status === 'pass' });
      if (result.status === 'pass') { uniformOk = true; break; }
    }
  }

  const dp = chainSearch(scenes, deadline);
  const elapsedMs = Math.round(performance.now() - started);

  if (!dp.completed) {
    return {
      plan: baselinePlan,
      starts: baselinePlan.cues.map(cue => cue.start),
      holds: baselinePlan.cues.map(cue => cue.end - cue.start),
      evaluation: baseline,
      baseline,
      status: 'incomplete',
      note: `尚未求完：${elapsedMs} ms 内没有走完前导网格（${scenes.length} 个场景 × 每场景 ${scenes[0]?.starts.length ?? 0} 个起点）。这是阶段性结果，不能当作定论。`,
      revision, elapsedMs, completed: false, uniformOk, conflicts: [],
    };
  }
  if (dp.chosen) {
    /* The DP works in closed form; the frame sampler is the ground truth. Verify and, if a hold
     * lands a hair short of a frame boundary, pad that scene's hold by one frame period and retry.
     * Only a plan the sampler agrees with is ever reported as passing. */
    let chosenPlan = applyPath(plan, dp.chosen);
    let evaluation = evaluate(document, chosenPlan);
    for (let attempt = 0; attempt < 3 && evaluation.status !== 'pass'; attempt++) {
      const pad = 1 / Math.min(...document.safety.profiles.map(profile => Math.max(1, profile.fps))) + 2 * GRID;
      const holds = dp.chosen.holdLengths.map((length, index) => {
        const failing = evaluation.failures.some(failure => failure.sceneId === plan.cues[index].sceneId);
        return failing ? length + pad : length;
      });
      chosenPlan = schedule(plan, dp.chosen.starts, holds);
      evaluation = evaluate(document, chosenPlan);
    }
    if (evaluation.status === 'pass') {
      return {
        plan: chosenPlan,
        starts: chosenPlan.cues.map(cue => cue.start),
        holds: chosenPlan.cues.map(cue => cue.end - cue.start),
        evaluation,
        baseline,
        status: 'pass',
        note: `排程可行：${document.safety.profiles.length} 台相机在每个场景的驻留段都能读到完整画面；总时长 ${chosenPlan.duration.toFixed(2)} s（基准 ${baselinePlan.duration.toFixed(2)} s）。${uniformOk ? '整体平移本身也够用。' : '这是逐场景不同前导量的结果，整体平移做不到。'}`,
        revision, elapsedMs, completed: true, uniformOk, conflicts: [],
      };
    }
    return {
      plan: chosenPlan,
      starts: chosenPlan.cues.map(cue => cue.start),
      holds: chosenPlan.cues.map(cue => cue.end - cue.start),
      evaluation,
      baseline,
      status: 'incomplete',
      note: '排程搜索找到了一条路径，但逐帧复核没有通过（模型不一致）。当前结果不能当作定论，请把这份文件留给开发排查。',
      revision, elapsedMs, completed: true, uniformOk, conflicts: [],
    };
  }

  const best = bestEffort(document, plan, scenes, baselineRequests);
  return {
    plan: best.plan,
    starts: best.plan.cues.map(cue => cue.start),
    holds: best.plan.cues.map(cue => cue.end - cue.start),
    evaluation: best.evaluation,
    baseline,
    status: 'fail',
    note: `已求完：前导网格上的每个起点组合都查过了，没有任何排程能让 ${document.safety.profiles.length} 台相机同时读到完整画面。下面列出相争的曝光窗和动作见证；“整体后移”这条捷径${uniformOk ? '本身可行，却救不回冲突场景' : '也一并失败'}，所以不是统一平移能解决的。`,
    revision, elapsedMs, completed: true, uniformOk,
    conflicts: buildConflicts(document, baseline, best.plan, best.evaluation, uniform, uniformOk, scenes, dp.diagnosis),
  };
}

interface Path { starts: number[]; holdLengths: number[]; cost: number }

interface Diagnosis {
  sceneId: string;
  name: string;
  candidates: number;
  /* candidates that can never work at all */
  noFrames: number;
  anchorBlocked: string[];
  /* when no chain path exists, which scenes were unreachable and why */
  unreachable: boolean;
}

/* Shortest path over scenes.
 *
 * Because a hold's required length depends only on its own start, the chain constraint is simply
 * "this scene cannot begin before the previous hold ends". So for each scene we keep, for every
 * admissible start, the earliest hold end it can have; the scene is reachable from any previous
 * start whose end is at most this start. We carry the previous arg-min end, which dominates every
 * other previous state, and reconstruct the path from stored back-pointers. */

interface Hold { start: number; end: number; from: number }

function chainSearch(scenes: SceneFeasibility[], deadline: number): { chosen: Path | null; completed: boolean; diagnosis: Diagnosis[] } {
  const diagnosis: Diagnosis[] = scenes.map(feas => ({
    sceneId: feas.sceneId, name: feas.name, candidates: feas.starts.length,
    noFrames: 0, anchorBlocked: [], unreachable: false,
  }));
  if (!scenes.length) return { chosen: null, completed: true, diagnosis };
  const holds: Hold[][] = scenes.map(() => []);
  let completed = true;

  /* One grid cell of margin on every hold: the DP works on the same 5 ms grid the frames are
   * compared against, and a boundary-exact hold would make the answer depend on floating-point
   * luck rather than on the physics. */
  const requiredEnd = (feas: SceneFeasibility, start: number): { end: number; reason: string | null } => {
    /* closed-form frame requirement, then the anchor requirement; neither is a scan */
    const framesEnd = feas.minHoldEnd(start, feas.minSafe);
    if (!Number.isFinite(framesEnd) || framesEnd > start + feas.span + 8) return { end: Infinity, reason: null };
    const end = Math.max(framesEnd, feas.anchorHold(start));
    if (!Number.isFinite(end)) return { end: Infinity, reason: '锚点帧无法在有限驻留内读完' };
    if (feas.safeFrames(start, end) < feas.minSafe) return { end: Infinity, reason: null };
    const fault = feas.anchorFaults(start, end).find(item => item !== null) ?? null;
    if (fault) return { end: Infinity, reason: fault };
    return { end, reason: null };
  };

  for (let index = 0; index < scenes.length; index++) {
    const feas = scenes[index];
    const previous = index > 0 ? holds[index - 1] : null;
    const prevMinEnd = previous ? Math.min(...previous.map(hold => hold.end)) : -Infinity;
    const prevArgMin = previous ? previous.reduce((bestHold, hold) => hold.end < bestHold.end ? hold : bestHold, previous[0]) : null;
    for (let s = 0; s < feas.starts.length; s++) {
      if (performance.now() > deadline) { completed = false; break; }
      const start = feas.starts[s];
      if (index > 0 && start + 1e-9 < prevMinEnd) continue;
      const requirement = requiredEnd(feas, start);
      if (!Number.isFinite(requirement.end)) {
        if (requirement.reason) diagnosis[index].anchorBlocked.push(requirement.reason);
        else diagnosis[index].noFrames++;
        continue;
      }
      holds[index].push({ start, end: requirement.end, from: prevArgMin ? prevArgMin.start : -1 });
    }
    if (!completed) break;
    if (!holds[index].length && previous && previous.length) diagnosis[index].unreachable = true;
  }
  if (!completed) return { chosen: null, completed: false, diagnosis };

  const last = scenes.length - 1;
  if (!holds[last].length) return { chosen: null, completed: true, diagnosis };
  /* the run has to end after the authored hold of the final scene too, so the audience sees it rest */
  let best = holds[last][0];
  for (const hold of holds[last]) if (hold.end < best.end) best = hold;
  const starts: number[] = [], holdEnds: number[] = [];
  let cursor: Hold | undefined = best;
  for (let index = last; index >= 0; index--) {
    if (!cursor) break;
    starts[index] = cursor.start;
    holdEnds[index] = cursor.end;
    if (index === 0) break;
    const candidates = holds[index - 1];
    cursor = candidates.find(hold => hold.start === cursor!.from) ?? candidates[0];
  }
  if (starts.length !== scenes.length || starts.some(value => typeof value !== 'number')) {
    return { chosen: null, completed: true, diagnosis };
  }
  /* A middle scene's hold may run until the next scene begins, but only *after* the DP's required
   * end — the DP end is the contract that made the scene readable. The final scene must also rest
   * for its authored hold. */
  /* Store holds as *lengths*. Absolute ends would silently shrink whenever a later scene's start
   * gets nudged forward by the chain, which is exactly the case that was dropping safe frames. */
  /* A hold is accepted only if it really delivers the frames; otherwise fall back to the closed-form
   * requirement for that scene so the returned path never under-delivers. */
  const holdLengths = holdEnds.map((end, index) => {
    const feas = scenes[index];
    const start = starts[index];
    const required = Math.max(feas.minHoldEnd(start, feas.minSafe), feas.anchorHold(start));
    const wanted = Math.max(end, required) + 2 * GRID;
    return Math.max(
      wanted - start,
      feas.span + Math.max(MIN_GAP, feas.authoredHold),
    );
  });
  return { chosen: { starts, holdLengths, cost: best.end }, completed: true, diagnosis };
}

/* Turn a DP path into a real plan: starts are absolute, holds are lengths measured from the start
 * that the scheduler actually realises. */
function applyPath(plan: PerformancePlan, path: Path): PerformancePlan {
  return schedule(plan, path.starts, path.holdLengths);
}

/* Best effort for the failure report only: the earliest start whose own hold can hold enough frames.
 * Never used to declare success. */
function bestEffort(document: ShowDocument, plan: PerformancePlan, scenes: SceneFeasibility[], requests: number[]): { plan: PerformancePlan; evaluation: SafetyEvaluation } {
  const starts = [...requests];
  let cursor = 0;
  for (const feas of scenes) {
    let chosen = feas.starts[0];
    for (const start of feas.starts) {
      if (feas.safeFrames(start, start + feas.span + Math.max(0.2, feas.authoredHold)) >= feas.minSafe) { chosen = start; break; }
    }
    cursor = Math.max(chosen, cursor);
    starts[scenes.indexOf(feas)] = cursor;
    cursor += feas.span + MIN_GAP;
  }
  const candidate = schedule(plan, starts);
  return { plan: candidate, evaluation: evaluate(document, candidate) };
}

function mergeFailures(best: SafetyEvaluation, baseline: SafetyEvaluation): SafetyEvaluation['failures'] {
  const merged = new Map<string, SafetyEvaluation['failures'][number]>();
  for (const failure of [...best.failures, ...baseline.failures]) {
    const key = `${failure.profileId}|${failure.sceneId}|${failure.code}`;
    if (!merged.has(key)) merged.set(key, failure);
  }
  return [...merged.values()];
}

function witnessFor(plan: PerformancePlan, frame: FrameState, sceneId: string): FlipEvent | null {
  return plan.events.find(event => event.sceneId === sceneId && event.end >= frame.start && event.start <= frame.end) ?? null;
}

function buildConflicts(document: ShowDocument, baseline: SafetyEvaluation, bestPlan: PerformancePlan, best: SafetyEvaluation, uniform: UniformAttempt[], uniformOk: boolean, scenes: SceneFeasibility[], diagnosis: Diagnosis[]): SafetyConflict[] {
  const conflictScenes = new Set<string>();
  for (const failure of mergeFailures(best, baseline)) conflictScenes.add(failure.sceneId);
  const conflicts: SafetyConflict[] = [];
  for (const sceneId of conflictScenes) {
    const scene = document.scenes.find(item => item.id === sceneId);
    const cue = bestPlan.cues.find(item => item.sceneId === sceneId);
    if (!scene || !cue) continue;
    const windows: ConflictWindow[] = [];
    for (const profile of document.safety.profiles) {
      const report = best.reports.find(item => item.profile.id === profile.id);
      for (const anchor of report?.anchors.filter(entry => !entry.ok && entry.locked && entry.sceneId === sceneId) ?? []) {
        windows.push({
          profileId: profile.id, profileLabel: profile.label,
          frame: anchor.frame ?? Math.floor(anchor.time * profile.fps),
          start: anchor.time, end: anchor.time,
          broken: 0, matched: null,
          reason: `锚点未拍到：${anchor.reason}`,
          witness: bestPlan.events.find(event => event.sceneId === sceneId && event.end >= anchor.time) ?? null,
        });
      }
      const nearby = photos(profile, bestPlan, document.scenes, [], { from: cue.start - 0.2, to: cue.end + 0.2 });
      for (const frame of nearby.filter(item => item.torn).slice(0, 2)) {
        windows.push({
          profileId: profile.id, profileLabel: profile.label,
          frame: frame.index, start: frame.start, end: frame.end,
          broken: frame.broken.length, matched: frame.matched,
          reason: `${frame.broken.length} 枚圆片被单行曝光切开`,
          witness: witnessFor(bestPlan, frame, sceneId),
        });
      }
    }
    const feas = scenes.find(item => item.sceneId === sceneId);
    const diag = diagnosis.find(item => item.sceneId === sceneId);
    let detail = '该场景没有任何合法起点。';
    if (diag && feas) {
      const reasons: string[] = [];
      if (diag.noFrames) reasons.push(`${diag.noFrames} 个起点在最长 4s 的驻留里也凑不够 ${feas.minSafe} 个安全帧（相机帧率太低，或单行曝光太长）`);
      if (diag.anchorBlocked.length) reasons.push(`${diag.anchorBlocked.length} 个起点被锁定的音乐锚点挡住（例如：${diag.anchorBlocked[0]}）`);
      if (diag.unreachable) reasons.push('其余起点都被前一场景的机械落下时间挤开');
      detail = `在 ${diag.candidates} 个候选起点中，${reasons.length ? reasons.join('；') : '全部不满足要求'}。`;
    }
    conflicts.push({
      sceneId,
      anchorId: feas?.anchors[0]?.id ?? null,
      title: `场景「${scene.name}」`,
      detail,
      windows,
      uniform: uniform.filter(attempt => !attempt.pass).slice(0, 6),
      uniformOk,
      nonUniformNeeded: !uniformOk,
    });
  }
  return conflicts;
}
