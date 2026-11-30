/* One unit, everywhere: seconds for music time. Anything with a unit suffix is rejected instead of
 * being silently coerced — a "180ms" run time imported as seconds would wreck a whole show. */
export function secondsInput(raw: string): { ok: true; value: number } | { ok: false; error: string } {
  const text = raw.trim();
  if (!text) return { ok: false, error: '请填入秒数。' };
  if (/[a-zA-Z一-龥]/.test(text)) return { ok: false, error: `只接受秒数，不接受单位（「${text}」）。` };
  const value = Number(text);
  if (!Number.isFinite(value)) return { ok: false, error: `「${text}」不是有效的秒数。` };
  if (value < 0 || value > 600) return { ok: false, error: '锚点时间需在 0–600 秒之间。' };
  return { ok: true, value };
}

export function timecode(seconds: number): string {
  const m = Math.floor(seconds / 60), s = seconds - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
}
