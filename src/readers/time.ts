/** 'YYYY-MM-DD' plus whole days. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Local 'YYYY-MM-DDTHH:MM' for a minute offset from the play date's midnight (may pass 24:00). */
export function localAt(date: string, minutes: number): string {
  const day = Math.floor(minutes / 1440);
  const m = minutes - day * 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  // Most slots fall on the play date itself; skipping the Date round trip halves DulaCo's CPU per date.
  return `${day === 0 ? date : addDays(date, day)}T${hh}:${mm}`;
}

/** 0 = Sunday, for a 'YYYY-MM-DD' date. */
export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export const pesosToCentavos = (p: number) => Math.round(p * 100);
