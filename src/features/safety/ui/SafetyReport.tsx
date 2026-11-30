import type { SafetyEvaluation, SafetyFailure, SafetyLog, SolveResult } from '../../../shared/types';

interface Props {
  evaluation: SafetyEvaluation | null;
  result: SolveResult | null;
  log: SafetyLog | null;
  onPickFrame: (profileId: string, frame: number) => void;
}

function Status({ value }: { value: 'pass' | 'fail' | 'incomplete' }) {
  const label = value === 'pass' ? '通过' : value === 'incomplete' ? '尚未求完' : '无解';
  return <span className={`safety-status ${value}`}>{label}</span>;
}

function FailureRow({ failure }: { failure: SafetyFailure }) {
  return <li className="failure-row">
    <span className="mono">{failure.code === 'anchor' ? '锚点' : failure.code === 'scene' ? '场景' : '排程'}</span>
    <p>{failure.detail}</p>
  </li>;
}

export function SafetyReportView({ evaluation, result, log, onPickFrame }: Props) {
  if (!evaluation) {
    return <section className="safety-report empty"><h3>摄影安全报告</h3><p className="hint">打开安全台后，报告会给出每台相机逐帧的可读性、半翻笔画与锚点命中情况。</p></section>;
  }
  const stale = log && log.signature !== evaluation.signature;
  return <section className="safety-report">
    <header>
      <h3>摄影安全报告</h3>
      <Status value={evaluation.status}/>
      {log ? <span className="report-meta mono">上次保存 r{log.revision} · {new Date(log.at).toLocaleString()}</span> : null}
    </header>
    {stale && <p className="report-stale">当前参数与已保存的报告不一致：演出文件里保存的是另一份摄影配置 / 排程。请重新求解并写入。</p>}
    {log && !stale && <p className="report-saved">已保存的安全报告与当前演出一致{log.status === 'pass' ? `，排程起点：${log.starts.map(value => value.toFixed(2)).join(' / ')}s` : '。'}</p>}
    {result?.status === 'incomplete' && <p className="report-stale">{result.note}</p>}
    {result?.status === 'fail' && <p className="report-stale">已求完，但没有统一排程同时满足全部相机。见下方相争曝光窗。</p>}
    <div className="report-profiles">
      {evaluation.reports.map(report => <article key={report.profile.id} className={`report-profile ${report.passed ? 'ok' : 'bad'}`}>
        <h4>{report.profile.label}<span className="mono">{report.profile.fps}fps · {report.profile.exposure}ms 曝光 · {report.profile.readout}ms 读出</span></h4>
        <dl>
          <div><dt>安全帧</dt><dd className="mono">{report.safeFrames.length}</dd></div>
          <div><dt>半翻帧</dt><dd className="mono">{report.brokenFrames.length}</dd></div>
          <div><dt>采样帧</dt><dd className="mono">{report.frames.length}</dd></div>
        </dl>
        <ul className="anchor-list">{report.anchors.map(anchor => <li key={anchor.anchorId} className={anchor.ok ? 'ok' : anchor.locked ? 'bad' : 'muted'}>
          <span>{anchor.label}</span>
          <span className="mono">{anchor.time.toFixed(2)}s</span>
          <span>{anchor.ok ? '✓ 拍到' : anchor.locked ? `✕ ${anchor.reason}` : '· 提示'}</span>
          {anchor.frame !== null && <button className="link" onClick={() => onPickFrame(report.profile.id, anchor.frame!)}>看这一帧</button>}
        </li>)}</ul>
        <ul className="scene-list">{report.scenes.map(scene => <li key={scene.sceneId} className={scene.ok ? 'ok' : 'bad'}>
          <span className="mono">{scene.sceneId}</span>
          <span>安全帧 {scene.safeFrames.length} / 采样 {scene.frames.length}</span>
        </li>)}</ul>
      </article>)}
    </div>
    {evaluation.failures.length > 0 && <ul className="failure-list">{evaluation.failures.map((failure, index) => <FailureRow key={index} failure={failure}/>)}</ul>}
    {result?.conflicts.length ? <div className="conflicts">
      <h4>相争的曝光窗与动作见证</h4>
      {result.conflicts.map(conflict => <article key={conflict.sceneId} className="conflict">
        <header><b>{conflict.title}</b><span className="hint">{conflict.detail}</span></header>
        <ul className="conflict-windows">{conflict.windows.map((window, index) => <li key={index}>
          <span className="mono">{window.profileLabel} #{window.frame}</span>
          <span className="mono">{window.start.toFixed(3)}–{window.end.toFixed(3)}s</span>
          <span>{window.reason}</span>
          {window.witness && <span className="witness mono">见证：圆片 {window.witness.cell}，{window.witness.from}→{window.witness.to}，{window.witness.start.toFixed(3)}–{window.witness.end.toFixed(3)}s</span>}
          <button className="link" onClick={() => onPickFrame(window.profileId, Math.max(0, window.frame))}>看这一帧</button>
        </li>)}</ul>
        <p className="uniform-note">“整体后移”取样：{conflict.uniform.length ? conflict.uniform.map(item => `${item.shift.toFixed(2)}s ${item.pass ? '✓' : '✕'}`).join(' · ') : '无可行的整体平移'}{conflict.uniformOk ? '（整体平移本身可行，但救不回这个场景）' : ''}</p>
      </article>)}
    </div> : null}
  </section>;
}
