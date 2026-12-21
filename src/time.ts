import { addDays } from './readers/time';

const OFFSET_MIN = 8 * 60; // Asia/Manila is UTC+8 all year (no DST)

/** Local Manila date and minute of day for an instant. */
export function manila(now: Date): { date: string; minutes: number } {
  const local = new Date(now.getTime() + OFFSET_MIN * 60_000);
  return {
    date: local.toISOString().slice(0, 10),
    minutes: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}

/** Today and the next `days - 1` dates, Manila time. */
export function playDates(now: Date, days: number): string[] {
  const { date } = manila(now);
  return Array.from({ length: days }, (_, i) => addDays(date, i));
}

/** '06:00' or '24:00' to minutes after midnight. */
export const hhmm = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
