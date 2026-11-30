import type { CaptureManifest } from '../lib/encode';
interface Props {
  duration: number;
  events: number;
  recording: boolean;
  progress: number;
  message: string;
  manifest: CaptureManifest | null;
  cameraLabel: string | null;
  onRecord: () => void;
  onCancel: () => void;
  onVerify: () => void;
}
export function RecordingPanel(p: Props) {
  const captured = p.manifest;
  return <section className="panel recording-panel"><div className="panel-title"><h2>演出录制</h2><span className="record-dot"/></div>
    <div className="record-spec mono"><span>1120 × 488</span><span>30 FPS / WEBM</span></div>
    <p className="hint">{p.cameraLabel ? `以「${p.cameraLabel}」的摄影参数渲染成片模拟：逐片按自身扫描行的曝光采样亮度，被切断的圆片会被标出。` : '录下每枚圆片的完整翻转与机械声。'}预计用时 {p.duration.toFixed(1)} 秒，共 {p.events} 次翻转。</p>
    {p.recording && <progress aria-label="录制进度" value={p.progress} max="1"/>}
    <button className={p.recording ? 'wide' : 'wide record-button'} onClick={p.recording ? p.onCancel : p.onRecord}>{p.recording ? `取消录制 · ${Math.round(p.progress * 100)}%` : p.cameraLabel ? '● 录制相机成片模拟' : '● 录制并下载演出'}</button>
    {captured && <div className="manifest" role="status">
      <p>已录 {captured.frames.length} 个不同帧 · 可读 {captured.frames.filter(item => item.safe).length} · 含半翻 {captured.frames.filter(item => item.broken > 0).length}</p>
      <button className="tiny" onClick={p.onVerify}>复核安全帧</button>
    </div>}
    {p.message && <p className="status" role="status">{p.message}</p>}
  </section>;
}
