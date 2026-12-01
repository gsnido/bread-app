/** Small formatting helpers shared by several screens. */

export const pctText = (p: number | null, digits = 1) => (p === null ? '–' : `${p.toFixed(digits)}%`);

/** Grams with at most one decimal: 50, 57.1 */
export const gramsText = (g: number) => `${Math.round(g * 10) / 10} g`;

export const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
export const dateTimeFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const timeFmt = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

/** 35 min, 1 h 05 min, 2 d 3 h */
export function durationText(ms: number): string {
  const totalMin = Math.max(0, Math.round(ms / 60000));
  if (totalMin < 1) return '0 min';
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  return `${m} min`;
}

/** Unix ms -> value for <input type="datetime-local"> (local time). */
export function toLocalInput(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** <input type="datetime-local"> value -> Unix ms, or undefined if empty/invalid. */
export function fromLocalInput(value: string): number | undefined {
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? undefined : t;
}
