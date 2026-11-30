import { useMemo, useState } from 'react';
import type { CameraProfile, MusicAnchor, Scene, ShowDocument, SolveResult } from '../../../shared/types';
import { DIRECTIONS, PRESETS, makeProfile } from '../model/profiles';
import { secondsInput } from '../lib/units';

interface Props {
  document: ShowDocument;
  scenes: Scene[];
  result: SolveResult | null;
  solving: boolean;
  resultStale: boolean;
  disabled: boolean;
  onSettings: (safety: ShowDocument['safety']) => void;
  onSolve: () => void;
  onApprove: () => void;
}

/* Controls for the photography safety desk: cameras, anchors, and the mechanical ↔ photographic
 * budget that the solver is allowed to spend. */
export function SafetyPanel({ document, scenes, result, solving, resultStale, disabled, onSettings, onSolve, onApprove }: Props) {
  const safety = document.safety;
  const [anchorScene, setAnchorScene] = useState(scenes[0]?.id ?? '');
  const [anchorTime, setAnchorTime] = useState('1.0');
  const [error, setError] = useState('');
  const totals = useMemo(() => result?.evaluation.reports.map(report => ({ label: report.profile.label, safe: report.safeFrames.length, broken: report.brokenFrames.length })) ?? [], [result]);

  function patch(next: Partial<ShowDocument['safety']>) { onSettings({ ...safety, ...next }); }
  function updateProfile(id: string, next: Partial<CameraProfile>) {
    patch({ profiles: safety.profiles.map(item => item.id === id ? { ...item, ...next } : item) });
  }
  function addAnchor() {
    const parsed = secondsInput(anchorTime);
    if (!parsed.ok) { setError(parsed.error); return; }
    const sceneId = anchorScene || scenes[0].id;
    const anchor: MusicAnchor = { id: `beat-${Date.now().toString(36)}`, label: `锚点 ${safety.anchors.length + 1}`, sceneId, time: parsed.value, locked: true };
    setError(''); patch({ anchors: [...safety.anchors, anchor] });
  }

  return <section className="panel safety-panel">
    <div className="panel-title"><h2>摄影安全台</h2>
      <label className="toggle"><input aria-label="启用摄影安全台" type="checkbox" checked={safety.enabled} disabled={disabled} onChange={event => patch({ enabled: event.target.checked })}/><span/></label>
    </div>
    <fieldset disabled={disabled || !safety.enabled}>
      <div className="camera-block">
        <div className="block-head"><span>相机参数</span><button className="tiny" disabled={safety.profiles.length >= 4} onClick={() => patch({ profiles: [...safety.profiles, makeProfile(safety.profiles.length)] })}>＋ 机位</button></div>
        {safety.profiles.map(profile => <article key={profile.id} className="camera-card">
          <div className="camera-head">
            <input aria-label="机位名称" value={profile.label} maxLength={40} onChange={event => updateProfile(profile.id, { label: event.target.value })}/>
            <button className="tiny" aria-label={`删除${profile.label}`} disabled={safety.profiles.length <= 1} onClick={() => patch({ profiles: safety.profiles.filter(item => item.id !== profile.id), primaryId: safety.primaryId === profile.id ? (safety.profiles.find(item => item.id !== profile.id)?.id ?? '') : safety.primaryId })}>×</button>
          </div>
          <select aria-label={`${profile.label}预设`} value="" onChange={event => {
            const preset = PRESETS.find(item => item.label === event.target.value);
            if (preset) updateProfile(profile.id, preset.profile);
          }}>
            <option value="">套用预设…</option>
            {PRESETS.map(item => <option key={item.label} value={item.label}>{item.label}</option>)}
          </select>
          <div className="camera-grid">
            <label>帧率<output>{profile.fps} fps</output><input aria-label={`${profile.label}帧率`} type="number" min={1} max={480} step={1} value={profile.fps} onChange={event => updateProfile(profile.id, { fps: clamp(+event.target.value, 1, 480) })}/></label>
            <label>单行曝光<output>{profile.exposure} ms</output><input aria-label={`${profile.label}单行曝光`} type="number" min={0.1} max={80} step={0.1} value={profile.exposure} onChange={event => updateProfile(profile.id, { exposure: clamp(+event.target.value, 0.1, 80) })}/></label>
            <label>整帧读出<output>{profile.readout} ms</output><input aria-label={`${profile.label}整帧读出`} type="number" min={0} max={120} step={1} value={profile.readout} onChange={event => updateProfile(profile.id, { readout: clamp(+event.target.value, 0, 120) })}/></label>
          </div>
          <label>扫描方向<select aria-label={`${profile.label}扫描方向`} value={profile.direction} onChange={event => updateProfile(profile.id, { direction: event.target.value as CameraProfile['direction'] })}>{DIRECTIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        </article>)}
        <p className="hint">两组摄影参数同时生效；任一机位读不到完整画面，排程都不算通过。</p>
      </div>

      <div className="budget-block">
        <div className="block-head"><span>可挪动范围</span><span className="mono">{safety.leadRange.toFixed(2)} s</span></div>
        <label>单场景前导上限<input aria-label="单场景前导上限" type="range" min={0} max={2} step={0.05} value={safety.leadRange} onChange={event => patch({ leadRange: +event.target.value })}/></label>
        <label>每场景安全帧数<output>{safety.minSafeFrames}</output><input aria-label="每场景安全帧数" type="range" min={1} max={8} step={1} value={safety.minSafeFrames} onChange={event => patch({ minSafeFrames: +event.target.value })}/></label>
      </div>

      <div className="anchor-block">
        <div className="block-head"><span>音乐锚点</span><span className="mono">{safety.anchors.length} 个</span></div>
        <ul className="anchor-edit">{safety.anchors.map(anchor => {
          const scene = scenes.find(item => item.id === anchor.sceneId);
          return <li key={anchor.id}>
            <label className="check"><input type="checkbox" aria-label={`锁定${anchor.label}`} checked={anchor.locked} onChange={event => patch({ anchors: safety.anchors.map(item => item.id === anchor.id ? { ...item, locked: event.target.checked } : item) })}/>锁定</label>
            <span className="anchor-label">{anchor.label}<small> · {scene?.name ?? '缺场景'}</small></span>
            <input aria-label={`${anchor.label}时间`} className="mono" type="text" inputMode="decimal" value={anchor.time} onChange={event => {
              const parsed = secondsInput(event.target.value);
              if (!parsed.ok) return;
              patch({ anchors: safety.anchors.map(item => item.id === anchor.id ? { ...item, time: parsed.value } : item) });
            }}/><span className="unit">s</span>
            <button className="tiny" aria-label={`删除${anchor.label}`} onClick={() => patch({ anchors: safety.anchors.filter(item => item.id !== anchor.id) })}>×</button>
          </li>;
        })}</ul>
        <div className="anchor-add">
          <select aria-label="锚点所属场景" value={anchorScene} onChange={event => setAnchorScene(event.target.value)}>{scenes.map(scene => <option key={scene.id} value={scene.id}>{scene.name}</option>)}</select>
          <input aria-label="新锚点时间（秒）" type="text" inputMode="decimal" value={anchorTime} onChange={event => { setAnchorTime(event.target.value); setError(''); }}/>
          <span className="unit">s</span>
          <button className="tiny" onClick={addAnchor}>＋</button>
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
        <p className="hint">锚点只接受秒数。锁定后该时刻必须落在能完整读到对应场景的成片帧上。</p>
      </div>

      <div className="solve-block">
        <button className="wide primary-outline" disabled={solving || disabled || !safety.enabled || !safety.profiles.length} onClick={onSolve}>{solving ? '正在求解…' : '求解安全排程'}</button>
        {!safety.enabled && <p className="hint">安全台已关闭：报告不会把整场判为通过，也不会把排程写进演出。</p>}
        <button className="wide" disabled={!result || result.status !== 'pass' || disabled || resultStale} onClick={onApprove}>把这份排程写入演出</button>
        {resultStale && <p className="field-error" role="alert">参数在求解后改过了。这份结果已过期，请重新求解。</p>}
        {result && <p className={`solve-note ${result.status}`}>{result.note}</p>}
        {totals.length > 0 && <ul className="totals mono">{totals.map(item => <li key={item.label}>{item.label}：安全 {item.safe} · 半翻 {item.broken}</li>)}</ul>}
      </div>
    </fieldset>
  </section>;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}
