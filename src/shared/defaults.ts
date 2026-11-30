import { CELL_COUNT, COLS, ROWS, type ShowDocument } from './types';

export function createDocument(): ShowDocument {
  const bars = Array.from({ length: CELL_COUNT }, (_, i) => {
    const x = i % COLS, y = Math.floor(i / COLS);
    return Number((x + y * 2) % 9 < 3 && y > 1 && y < ROWS - 2);
  });
  return {
    version: 2, title: '黄铜序曲',
    scenes: [
      { id: 'opening', name: '开场 · 斜向涟漪', cells: bars, hold: 1.2 },
      { id: 'signal', name: '信号 · 矩形回声', cells: Array.from({ length: CELL_COUNT }, (_, i) => {
        const x = i % COLS, y = Math.floor(i / COLS);
        return Number(x > 4 && x < 27 && y > 1 && y < 10 && (x < 7 || x > 24 || y < 4 || y > 7));
      }), hold: 1.4 },
      { id: 'close', name: '谢幕 · 全屏脉冲', cells: Array(CELL_COUNT).fill(1), hold: 1.0 },
    ],
    rules: { order: 'radial', capacity: 18, duration: 180, stagger: 12 },
    sound: { enabled: true, volume: 0.32, tone: 0.55, spread: 0.8 },
    safety: {
      enabled: true,
      profiles: [
        { id: 'cam-main', label: '主机位 · 逐行', fps: 60, exposure: 6, readout: 12, direction: 'rows' },
        { id: 'cam-side', label: '侧机位 · 逐行倒扫', fps: 24, exposure: 8, readout: 18, direction: 'rows-reverse' },
      ],
      primaryId: 'cam-main',
      anchors: [
        { id: 'beat-1', label: '第一拍 · 开场定格', sceneId: 'opening', time: 1.6, locked: true },
        { id: 'beat-2', label: '副歌 · 信号定格', sceneId: 'signal', time: 4.2, locked: true },
        { id: 'beat-3', label: '终止和弦 · 谢幕', sceneId: 'close', time: 9.4, locked: true },
      ],
      leadRange: 0.8,
      minSafeFrames: 1,
    },
  };
}
