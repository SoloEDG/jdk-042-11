import { useEffect, useRef } from 'react';
import type { CameraProfile, FrameState } from '../../../shared/types';
import { BOARD_HEIGHT, BOARD_WIDTH, drawPhoto, drawScan } from '../lib/draw';

interface Props {
  frame: FrameState | null;
  profile: CameraProfile | null;
  time: number;
  markBroken: boolean;
  caption: string;
}

/* The camera's view of the very same instant the audience sees. */
export function PhotoBoard({ frame, profile, time, markBroken, caption }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    if (frame) drawPhoto(ctx, frame, BOARD_WIDTH, BOARD_HEIGHT, { markBroken });
    else { ctx.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT); }
    if (profile && frame) drawScan(ctx, profile, time, BOARD_WIDTH, BOARD_HEIGHT);
  }, [frame, profile, time, markBroken]);
  return <figure className="photo-board">
    <canvas ref={canvas} width={BOARD_WIDTH} height={BOARD_HEIGHT} aria-label={caption}/>
    <figcaption>
      <span className="photo-caption">{caption}</span>
      {frame && <span className={`photo-badge ${frame.safe ? 'ok' : frame.torn ? 'cut' : 'warn'}`}>
        {frame.safe ? '可读' : frame.torn ? `${frame.broken.length} 片被切断` : '无法还原'}
      </span>}
    </figcaption>
  </figure>;
}
