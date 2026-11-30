import { useEffect, useMemo, useState } from 'react';
import type { CameraProfile, FrameState, PerformancePlan, Scene } from '../../../shared/types';
import { PhotoBoard } from './PhotoBoard';
import { AudienceBoard } from './AudienceBoard';
import { frameAt } from '../lib/draw';

interface Props {
  profiles: CameraProfile[];
  profileId: string;
  plan: PerformancePlan;
  scenes: Scene[];
  time: number;
  playing: boolean;
  frame: FrameState | null;
  onProfile: (id: string) => void;
  onSeek: (time: number) => void;
}

/* Side-by-side: the audience's mechanism on one side, what the camera actually captures on the
 * other. The camera side is recomputed from the same clock, so pausing on a bad frame keeps it. */
export function CameraPreview({ profiles, profileId, plan, scenes, time, playing, frame, onProfile, onSeek }: Props) {
  const [markBroken, setMarkBroken] = useState(true);
  const [showNow, setShowNow] = useState(false);
  const profile = profiles.find(item => item.id === profileId) ?? profiles[0] ?? null;
  const live = useMemo(() => profile ? frameAt(profile, plan, scenes, time) : null, [profile, plan, scenes, time]);
  useEffect(() => {
    if (!playing && frame && profile && frame.index !== live?.index) setShowNow(true);
    else if (playing) setShowNow(false);
  }, [playing, frame, profile, live]);
  /* a report-picked frame from a different camera is rendered under that camera's own readout */
  const shown = showNow && frame ? frame : live;
  return <section className="camera-preview">
    <header>
      <h3>肉眼演出 / 相机成片</h3>
      <div className="camera-preview-controls">
        <label>机位
          <select value={profile?.id ?? ''} onChange={event => { onProfile(event.target.value); setShowNow(false); }} disabled={playing}>
            {profiles.map(item => <option key={item.id} value={item.id}>{item.label} · {item.fps}fps / {item.exposure}ms / {item.readout}ms 读出</option>)}
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={markBroken} aria-label="标出半翻笔画" onChange={event => setMarkBroken(event.target.checked)}/>标出半翻笔画</label>
        {showNow && <span className="hint">正显示报告里选中的帧；播放即回到实时</span>}
      </div>
    </header>
    <div className="preview-pair">
      <div className="preview-side">
        <span className="preview-tag">肉眼 / 观众</span>
        <AudienceBoard plan={plan} time={time}/>
      </div>
      <div className="preview-side camera">
        <span className="preview-tag">相机 / {profile?.label ?? '—'}</span>
        <PhotoBoard frame={shown} profile={profile} time={time} markBroken={markBroken} caption={`${profile?.label ?? '相机'} 在 ${time.toFixed(3)}s 拍到的画面`}/>
      </div>
    </div>
    <div className="preview-scrub">
      <input aria-label="检视时间" type="range" min={0} max={Math.max(0.1, plan.duration)} step={0.001} value={time} onChange={event => onSeek(+event.target.value)}/>
      <span className="mono">{time.toFixed(3)}s</span>
      {shown && <span className={`mono ${shown.safe ? 'ok' : 'bad'}`}>{shown.safe ? 'READABLE' : shown.torn ? `CUT ${shown.broken.length}` : 'NO MATCH'}</span>}
    </div>
  </section>;
}
