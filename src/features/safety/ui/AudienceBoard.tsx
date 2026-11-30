import { useEffect, useRef } from 'react';
import type { PerformancePlan } from '../../../shared/types';
import { drawBoard } from '../../patterns';
import { BOARD_HEIGHT, BOARD_WIDTH, audienceDiscs } from '../lib/draw';

/* The mechanism as the room sees it at exactly the same clock as the photograph beside it. */
export function AudienceBoard({ plan, time }: { plan: PerformancePlan; time: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (ctx) drawBoard(ctx, audienceDiscs(plan, time), BOARD_WIDTH, BOARD_HEIGHT);
  }, [plan, time]);
  return <canvas ref={canvas} width={BOARD_WIDTH} height={BOARD_HEIGHT} className="audience-board" aria-label={`观众在 ${time.toFixed(3)} 秒看到的机械动作`}/>;
}
