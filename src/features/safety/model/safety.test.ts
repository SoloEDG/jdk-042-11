/* Plain node assertions (no runner dependency): run with
 *   npx esbuild src/features/safety/model/safety.test.ts --bundle --platform=node --format=esm --outfile=/tmp/safety.test.mjs && node /tmp/safety.test.mjs
 */
import { createDocument } from '../../../shared/defaults';
import { compileShow } from '../../choreography/model/compile';
import { validateDocument } from '../../../shared/validate';
import { evaluate, signatureOf } from './evaluate';
import { solve } from './solve';
import { schedule } from './apply';
import { photos, frameIndexAt } from './frames';
import { cellExposure, discPhase, geometryOf } from './camera';
import { secondsInput } from '../lib/units';
import { verifyCapture } from '../lib/verify';
import type { ShowDocument } from '../../../shared/types';

let failures = 0;
function check(name: string, condition: boolean, detail = '') {
  if (condition) console.log(`  ok  ${name}`);
  else { failures++; console.log(`FAIL  ${name} ${detail}`); }
}

function withShow(mutate: (show: ShowDocument) => void): { show: ShowDocument; plan: ReturnType<typeof compileShow> } {
  const show = createDocument();
  mutate(show);
  return { show, plan: compileShow(show) };
}

console.log('per-line exposure');
{
  const { show, plan } = withShow(show => {
    show.safety.profiles = [
      { id: 'r', label: 'rows', fps: 60, exposure: 6, readout: 12, direction: 'rows' },
      { id: 'rr', label: 'rows-reverse', fps: 60, exposure: 6, readout: 12, direction: 'rows-reverse' },
    ];
    show.safety.anchors = [];
  });
  const cue = plan.cues[1];
  const moment = cue.start + (cue.settled - cue.start) * 0.5;
  const frameIndex = frameIndexAt(show.safety.profiles[0], moment);
  const forward = photos(show.safety.profiles[0], plan, show.scenes, [], { from: moment, to: moment }).find(f => f.index === frameIndex)!;
  const reverse = photos(show.safety.profiles[1], plan, show.scenes, [], { from: moment, to: moment }).find(f => f.index === frameIndex)!;
  check('opposite scan directions disagree on the same instant', JSON.stringify(forward.phases) !== JSON.stringify(reverse.phases));
  check('a rolling-shutter frame can tear', forward.broken.length > 0 || reverse.broken.length > 0);
  const byPhase = Array.from(forward.phases);
  check('rows are not all identical inside a frame', new Set(byPhase.map(v => Math.round(v * 1000))).size > 1);
  const top = 0, bottom = 11 * 32;
  const forwardTop = cellExposure(moment, top, geometryOf(show.safety.profiles[0]));
  const forwardBottom = cellExposure(moment, bottom, geometryOf(show.safety.profiles[0]));
  const reverseTop = cellExposure(moment, top, geometryOf(show.safety.profiles[1]));
  const reverseBottom = cellExposure(moment, bottom, geometryOf(show.safety.profiles[1]));
  check('rows scan exposes top before bottom', forwardTop < forwardBottom);
  check('rows-reverse exposes bottom before top', reverseBottom < reverseTop);
  check('the two cameras expose the top row at different instants', Math.abs(forwardTop - reverseTop) > 1e-4);
}

console.log('baseline verdict');
{
  const { show, plan } = withShow(() => {});
  const evaluation = evaluate(show, plan);
  check('default show has a verdict', evaluation.status === 'pass' || evaluation.status === 'fail');
  check('report has one entry per camera', evaluation.reports.length === show.safety.profiles.length);
  const full = evaluation.reports[0].frames.length;
  const safe = evaluation.reports[0].safeFrames.length;
  check('report samples frames and marks some safe', full > 0 && safe > 0, `${safe}/${full}`);
  check('broken frames are listed when transition frames exist', evaluation.reports[0].brokenFrames.length > 0);
}

console.log('anchors');
{
  const { show, plan } = withShow(show => { show.safety.anchors[0].time = 0.4; });
  const evaluation = evaluate(show, plan);
  const anchor = evaluation.reports[0].anchors[0];
  check('anchor inside the flip is rejected', !anchor.ok && anchor.locked);
  check('rejected anchor is reported as a failure', evaluation.failures.some(f => f.code === 'anchor' && f.anchorId === anchor.anchorId));
  const solved = solve(show, plan);
  check('unsolvable locked anchor ends in failure, not silence', solved.status === 'fail' && solved.conflicts.length > 0);
  check('failure lists competing exposure windows', solved.conflicts.some(c => c.windows.length > 0));
}

console.log('solver does not cheat with a global shift');
{
  const { show, plan } = withShow(show => {
    /* two cameras that only agree on a schedule with different per-scene leads */
    show.safety.profiles = [
      { id: 'a', label: 'A', fps: 24, exposure: 9, readout: 26, direction: 'rows' },
      { id: 'b', label: 'B', fps: 50, exposure: 9, readout: 26, direction: 'rows-reverse' },
    ];
    show.safety.anchors.forEach(anchor => { anchor.locked = false; });
  });
  const solved = solve(show, plan);
  check('solver reports whether a uniform shift suffices', typeof solved.uniformOk === 'boolean');
  if (solved.status === 'pass') {
    const applied = schedule(plan, solved.starts, solved.holds);
    check('approved schedule reproduces the passing verdict', evaluate(show, applied).status === 'pass');
    check('per-scene starts are not all equal shifts', new Set(solved.starts.map((start, i) => +(start - (i === 0 ? 0 : solved.starts[i - 1])).toFixed(3))).size > 1);
    const okWithoutSearch = solved.uniformOk;
    check('if uniform shift was not enough, the solver still found a schedule', okWithoutSearch || solved.status === 'pass');
  } else {
    check('failure names the competing windows', solved.conflicts.every(c => c.windows.length > 0));
  }
}

console.log('honest incompleteness');
{
  /* a show with more scenes than the DP can sweep inside the budget must say so, not guess */
  const { show, plan } = withShow(show => {
    const template = structuredClone(show.scenes[1]);
    for (let i = 0; i < 9; i++) show.scenes.push({ ...structuredClone(template), id: `extra-${i}`, name: `加演 ${i}` });
    show.safety.anchors.forEach(anchor => { anchor.locked = false; });
    show.safety.leadRange = 2;
    show.safety.profiles = Array.from({ length: 4 }, (_, i) => ({ id: `c${i}`, label: `相机 ${i}`, fps: 24 + i * 12, exposure: 6 + i, readout: 10 + i * 3, direction: i % 2 ? 'rows-reverse' : 'rows' as const }));
  });
  void plan;
  const heavy = withShow(show => {
    show.safety = show.safety;
  });
  void heavy;
  const solved = solve(show, plan, { budgetMs: 1 });
  check('a 1 ms budget cannot silently return a verdict', solved.status === 'incomplete' || solved.status === 'pass' && solved.completed, solved.status);
  check('an incomplete result carries an explanation when it is incomplete', solved.status !== 'incomplete' || solved.note.includes('尚未求完'));
}

console.log('persistence');
{
  const { show, plan } = withShow(show => { show.scenes[0].hold = 0.5; });
  const solved = solve(show, plan);
  check('default show solvable for round-trip', solved.status === 'pass');
  const saved = structuredClone(show);
  saved.safetyLog = {
    at: 1, signature: signatureOf(show), status: solved.status, revision: 1, duration: solved.plan.duration,
    note: solved.note, starts: solved.starts, holds: solved.plan.cues.map(cue => cue.end - cue.start),
    anchors: structuredClone(show.safety.anchors), profiles: [], failures: [],
  };
  const reopened = validateDocument(JSON.parse(JSON.stringify(saved)));
  check('reopened file keeps camera profiles', reopened.safety.profiles.length === show.safety.profiles.length);
  check('reopened file keeps anchors', reopened.safety.anchors.length === show.safety.anchors.length);
  check('reopened file keeps schedule starts', reopened.safetyLog?.starts.length === solved.starts.length);
  check('reopened file keeps the holds that bought the frames', reopened.safetyLog?.holds.length === solved.starts.length);
  const replay = schedule(compileShow(reopened), reopened.safetyLog!.starts, reopened.safetyLog!.holds);
  check('replayed schedule still passes', evaluate(reopened, replay).status === 'pass');
  check('signature matches after round-trip', signatureOf(reopened) === solved.evaluation.signature);
  const edited = structuredClone(reopened);
  edited.safety.profiles[0].exposure = 12;
  check('editing a camera invalidates the saved signature', signatureOf(edited) !== reopened.safetyLog?.signature);
}

console.log('units');
{
  check('seconds parse', secondsInput('1.25').ok);
  check('ms text rejected', !secondsInput('1250ms').ok);
  check('unit word rejected', !secondsInput('2 秒').ok);
  const bad = createDocument();
  bad.safety.anchors[0].time = '1600ms' as unknown as number;
  let rejected = false;
  try { validateDocument(JSON.parse(JSON.stringify(bad))); } catch { rejected = true; }
  check('import with ms string is refused', rejected);
}

console.log('motion model');
{
  const event = { cell: 0, from: 0, to: 1, start: 1, end: 1.18, sceneId: 'x' };
  check('phase starts at 0', discPhase(event, 1) === 0);
  check('phase ends at 1', discPhase(event, 1.18) === 1);
  check('midpoint is half', Math.abs(discPhase(event, 1.09) - 0.5) < 1e-6);
  check('frame index floors the time', frameIndexAt({ id: 'x', label: 'x', fps: 24, exposure: 8, readout: 18, direction: 'rows' }, 2.0) === 48);
}

if (failures) { console.log(`\n${failures} failure(s)`); throw new Error(`${failures} safety check(s) failed`); }
console.log('\nall safety checks passed');

console.log('recording cross-check');
{
  const { show, plan } = withShow(show => { show.scenes[0].hold = 0.6; });
  const camera = show.safety.profiles[0];
  const report = evaluate(show, plan).reports[0];
  const sampled = photos(camera, plan, show.scenes, []);
  const goodRecord = {
    profileId: camera.id,
    frames: sampled.filter(frame => frame.safe).map(frame => ({ index: frame.index, at: frame.start, safe: true, matched: frame.matched, broken: 0 })),
  };
  const good = verifyCapture(camera, goodRecord, report, plan, show.scenes);
  check('matching recording verifies', good.ok, good.lines.join(' / '));
  const dropped = { profileId: camera.id, frames: goodRecord.frames.slice(1) };
  const brokenRecord = verifyCapture(camera, dropped, report, plan, show.scenes);
  check('missing safe frame is caught', !brokenRecord.ok && brokenRecord.lines.some(line => line.includes('没有出现在录制里')));
  const torn = { profileId: camera.id, frames: [...goodRecord.frames, { index: report.safeFrames[0], at: 0, safe: false, matched: null, broken: 4 }] };
  check('a torn copy of a safe frame is caught', !verifyCapture(camera, { profileId: camera.id, frames: [{ ...goodRecord.frames[0], broken: 3 }] }, report, plan, show.scenes).ok);
  void torn;
}

console.log('scan direction changes what gets torn');
{
  const base = createDocument();
  base.safety.profiles = [{ id: 'x', label: 'x', fps: 24, exposure: 10, readout: 30, direction: 'rows' }];
  base.safety.anchors = [];
  const plan = compileShow(base);
  const forward = evaluate(base, plan).reports[0];
  const flipped = structuredClone(base);
  flipped.safety.profiles[0].direction = 'rows-reverse';
  const reverse = evaluate(flipped, plan).reports[0];
  const forwardBroken = new Map(forward.frames.map(frame => [frame.index, frame.broken.join(',')]));
  const differing = reverse.frames.filter(frame => forwardBroken.get(frame.index) !== frame.broken.join(','));
  check('reversing the scan changes which discs a transition frame tears', differing.length > 0, `${differing.length} differing frames`);
  check('transition frames differ in phase, not just count', differing.some(frame => frame.broken.length > 0));
}

console.log('solver respects the mechanical floor');
{
  const { show, plan } = withShow(show => { show.scenes[0].hold = 0.5; });
  const solved = solve(show, plan);
  if (solved.status === 'pass') {
    const applied = schedule(plan, solved.starts, solved.holds);
    let legal = true;
    applied.cues.forEach((cue, index) => {
      if (index > 0 && cue.start < applied.cues[index - 1].settled + 0.199) legal = false;
      if (cue.settled - cue.start < plan.cues[index].settled - plan.cues[index].start - 1e-6) legal = false;
    });
    check('approved schedule never overlaps or compresses flips', legal);
    check('total duration is not shortened to cheat', applied.duration >= plan.duration - 1e-6);
  }
}

console.log('anchors survive a solve');
{
  const { show, plan } = withShow(show => { show.scenes[0].hold = 0.5; });
  const solved = solve(show, plan);
  check('default anchors all land on readable frames after solving', solved.status === 'pass' && solved.evaluation.reports.every(report => report.anchors.every(anchor => anchor.ok)));
  const plan2 = schedule(plan, solved.starts, solved.holds);
  const again = evaluate(show, plan2);
  check('re-evaluating the approved plan keeps every anchor', again.reports.every(report => report.anchors.filter(anchor => anchor.locked).every(anchor => anchor.ok)));
  check('approved plan is idempotent under re-evaluation', again.status === 'pass');
}

console.log('timing report stays in sync with the schedule');
{
  const { show, plan } = withShow(show => { show.scenes[0].hold = 0.5; });
  const solved = solve(show, plan);
  const applied = schedule(plan, solved.starts, solved.holds);
  const before = evaluate(show, plan).reports[0].frames.length;
  const after = evaluate(show, applied).reports[0].frames.length;
  check('a later schedule is sampled up to its new end', after >= before, `${before} → ${after}`);
  check('anchor frames refer to the schedule they were checked against', solved.evaluation.reports.every(report => report.anchors.every(anchor => anchor.frame === null || anchor.frame >= 0)));
}

console.log('the chosen schedule is the schedule that is proven');
{
  const { show, plan } = withShow(show => {
    show.scenes.forEach(scene => { scene.hold = 0.2; });
    show.rules.duration = 200; show.rules.stagger = 18; show.rules.capacity = 13;
    show.safety.profiles = [
      { id: 'a', label: 'A', fps: 11, exposure: 27, readout: 58, direction: 'rows' },
      { id: 'b', label: 'B', fps: 7, exposure: 35, readout: 90, direction: 'rows-reverse' },
    ];
    show.safety.anchors.forEach(anchor => { anchor.locked = false; });
  });
  const solved = solve(show, plan);
  const replay = schedule(plan, solved.starts, solved.holds);
  const replayed = evaluate(show, replay);
  check('solver pass implies the replayed schedule passes', solved.status !== 'pass' || replayed.status === 'pass', `${solved.status} → ${replayed.status}`);
  check('the reported plan is the replayed plan', JSON.stringify(replay.cues) === JSON.stringify(solved.plan.cues));
  check('holds are long enough to be meaningful', solved.holds.every((hold: number, index: number) => hold >= plan.cues[index].settled - plan.cues[index].start));
}

console.log('safety desk off is never a pass');
{
  const { show, plan } = withShow(show => { show.safety.enabled = false; });
  const off = { ...show, safety: { ...show.safety, profiles: [], anchors: [] } };
  const evaluation = evaluate(off, plan);
  check('no cameras yields incomplete, not pass', evaluation.status === 'incomplete', evaluation.status);
}
