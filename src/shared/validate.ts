import { CELL_COUNT, type CameraProfile, type ShowDocument } from './types';

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
/* Times are seconds and only seconds. Strings such as "180ms" or "1.2s" are rejected outright: a
 * unit mix-up silently rescales a show, so the import must fail loudly. */
function seconds(value: unknown, what: string, min: number, max: number): number {
  if (typeof value === 'string') throw new Error(`${what}必须是秒数（当前是字符串「${value}」）。请去掉 ms / s 等单位后重新导入。`);
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${what}必须是有限的秒数。`);
  if (value < min || value > max) throw new Error(`${what}超出 ${min}–${max} 秒的范围。`);
  return value;
}
function millis(value: unknown, what: string, min: number, max: number): number {
  if (typeof value === 'string') throw new Error(`${what}必须是毫秒数值（当前是字符串「${value}」）。`);
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${what}必须是有限的毫秒数。`);
  if (value < min || value > max) throw new Error(`${what}超出 ${min}–${max} 毫秒的范围。`);
  return value;
}
function profile(raw: unknown, index: number): CameraProfile {
  if (!raw || typeof raw !== 'object') throw new Error(`第 ${index + 1} 台相机的配置无效。`);
  const data = raw as CameraProfile;
  if (typeof data.id !== 'string' || !data.id) throw new Error(`第 ${index + 1} 台相机缺少标识。`);
  if (typeof data.label !== 'string' || data.label.length > 40) throw new Error(`第 ${index + 1} 台相机名称无效。`);
  if (!inRange(data.fps, 1, 480)) throw new Error(`第 ${index + 1} 台相机的帧率需在 1–480 fps。`);
  if (!['rows', 'rows-reverse', 'columns', 'columns-reverse'].includes(data.direction)) throw new Error(`第 ${index + 1} 台相机的扫描方向无效。`);
  return {
    id: data.id, label: data.label, fps: data.fps, direction: data.direction,
    exposure: millis(data.exposure, `第 ${index + 1} 台相机的单行曝光`, 0.1, 80),
    readout: millis(data.readout, `第 ${index + 1} 台相机的整帧读出`, 0, 120),
  };
}
export function validateDocument(value: unknown): ShowDocument {
  if (!value || typeof value !== 'object') throw new Error('请选择有效的演出文件。');
  const raw = value as { version?: unknown };
  if (raw.version !== 1 && raw.version !== 2) throw new Error('这份演出文件的版本暂不支持。');
  const data = value as ShowDocument;
  if (typeof data.title !== 'string' || data.title.length > 80) throw new Error('演出名称无效。');
  if (!Array.isArray(data.scenes) || !data.scenes.length || data.scenes.length > 12) throw new Error('演出需要 1–12 个场景。');
  const ids = new Set<string>();
  for (const scene of data.scenes) {
    if (!scene || typeof scene.id !== 'string' || !scene.id || ids.has(scene.id)) throw new Error('场景标识重复或缺失。');
    ids.add(scene.id);
    if (typeof scene.name !== 'string' || scene.name.length > 80) throw new Error('场景名称无效。');
    seconds(scene.hold, `场景「${scene.name}」的驻留时间`, 0.2, 5);
    if (!Array.isArray(scene.cells) || scene.cells.length !== CELL_COUNT || !scene.cells.every(v => v === 0 || v === 1)) throw new Error('点阵数据需要完整的 32 × 12 个二值圆片。');
  }
  const r = data.rules;
  if (!r || !['rows', 'columns', 'radial', 'scatter'].includes(r.order) || !inRange(r.capacity, 1, 48) || !Number.isInteger(r.capacity) || !inRange(r.stagger, 0, 40)) throw new Error('翻转规则超出支持范围。');
  millis(r.duration, '单片翻转时长', 80, 400);
  const s = data.sound;
  if (!s || typeof s.enabled !== 'boolean' || !inRange(s.volume, 0, 1) || !inRange(s.tone, 0, 1) || !inRange(s.spread, 0, 1)) throw new Error('声场参数无效。');

  if (raw.version === 1 || !data.safety) {
    return normalize({ ...structuredClone(data), version: 2, safety: { enabled: false, profiles: [], primaryId: '', anchors: [], leadRange: 0.8, minSafeFrames: 1 } });
  }
  const safety = data.safety;
  if (typeof safety.enabled !== 'boolean') throw new Error('摄影安全台开关无效。');
  if (!Array.isArray(safety.profiles) || safety.profiles.length > 4) throw new Error('摄影机位最多 4 台。');
  const profiles = safety.profiles.map(profile);
  if (new Set(profiles.map(item => item.id)).size !== profiles.length) throw new Error('摄影机位标识重复。');
  if (safety.primaryId && !profiles.some(item => item.id === safety.primaryId)) throw new Error('主摄影机位不存在。');
  seconds(safety.leadRange, '前导范围', 0, 2);
  if (!inRange(safety.minSafeFrames, 1, 60) || !Number.isInteger(safety.minSafeFrames)) throw new Error('每场景安全帧数需为 1–60 的整数。');
  if (!Array.isArray(safety.anchors) || safety.anchors.length > 24) throw new Error('音乐锚点最多 24 个。');
  const anchorIds = new Set<string>();
  for (const anchor of safety.anchors) {
    if (!anchor || typeof anchor.id !== 'string' || !anchor.id || anchorIds.has(anchor.id)) throw new Error('音乐锚点标识重复或缺失。');
    anchorIds.add(anchor.id);
    if (!ids.has(anchor.sceneId)) throw new Error(`音乐锚点「${anchor.label ?? anchor.id}」指向不存在的场景。`);
    if (typeof anchor.label !== 'string' || anchor.label.length > 40) throw new Error('音乐锚点名称无效。');
    if (typeof anchor.locked !== 'boolean') throw new Error('音乐锚点的锁定状态无效。');
    seconds(anchor.time, `音乐锚点「${anchor.label}」的时间`, 0, 600);
  }
  if (data.safetyLog) {
    const log = data.safetyLog;
    if (!['pass', 'fail', 'incomplete'].includes(log.status)) throw new Error('安全报告状态无效。');
    if (!Array.isArray(log.profiles) || !Array.isArray(log.failures)) throw new Error('安全报告内容不完整。');
    if (!Array.isArray(log.starts) || log.starts.some(item => typeof item !== 'number' || !Number.isFinite(item))) throw new Error('安全报告中的排程起点无效。');
    if (!Array.isArray(log.holds) || log.holds.some(item => typeof item !== 'number' || !Number.isFinite(item) || item < 0.2 || item > 30)) throw new Error('安全报告中的驻留长度无效。');
    if (log.holds.length !== log.starts.length) throw new Error('安全报告的排程起点与驻留长度数量不一致。');
  }
  return normalize(structuredClone(data));
}
function normalize(document: ShowDocument): ShowDocument {
  return structuredClone(document);
}
