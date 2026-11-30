import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraProfile, PerformancePlan, Scene, ShowDocument } from '../../../shared/types';
import { recordPerformance, type CaptureManifest } from '../lib/encode';
import { downloadBlob, safeName } from '../lib/download';

export function useRecorder() {
  const [recording, setRecording] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const [manifest, setManifest] = useState<CaptureManifest | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    const hidden = () => { if (document.hidden) controller.current?.abort(); };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, []);
  const start = useCallback(async (show: ShowDocument, plan: PerformancePlan, camera?: CameraProfile, scenes?: Scene[]) => {
    if (controller.current) return;
    const abort = new AbortController(); controller.current = abort;
    setRecording(true); setProgress(0); setManifest(null);
    setMessage(camera ? `正在按真实时长录制「${camera.label}」的成片模拟，请保持页面可见。` : '正在按真实演出时长录制，请保持此页面可见。');
    try {
      const result = await recordPerformance(plan, structuredClone(show.sound), setProgress, abort.signal, camera && scenes ? { profile: camera, scenes } : undefined);
      const suffix = camera ? `-${safeName(camera.label)}-成片` : '';
      downloadBlob(result.blob, `${safeName(show.title)}${suffix}.webm`);
      setManifest(result.manifest);
      setMessage(camera ? `成片模拟已下载；共复核 ${result.manifest?.frames.length ?? 0} 帧。` : '演出视频已下载。');
    } catch (error) {
      setMessage(error instanceof DOMException && error.name === 'AbortError' ? '录制已取消。' : error instanceof Error ? error.message : '录制失败。');
    } finally { controller.current = null; setRecording(false); }
  }, []);
  return { recording, progress, message, manifest, start, cancel: () => controller.current?.abort() };
}
