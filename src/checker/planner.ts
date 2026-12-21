import { hhmm, manila, playDates } from '../time';

export type PlannerSettings = {
  check_interval_min: number;
  days_ahead: number;
  near_days: number;
  far_interval_min: number;
};

export type PlanInput = {
  now: Date;
  settings: PlannerSettings;
  venues: { id: number; opensAt: string; closesAt: string }[];
  health: Map<number, { nextCheckAfter: Date | null }>;
  /** Last successful read per `${venueId}|${date}`. */
  lastSuccess: Map<string, Date>;
};

export type DueCheck = { venueId: number; date: string };

const PRE_OPEN_MIN = 30;

/** Inside opening hours or the 30 minutes before; closesAt earlier than opensAt runs past midnight. */
export function inCheckWindow(minutes: number, opensAt: string, closesAt: string): boolean {
  const open = hhmm(opensAt) - PRE_OPEN_MIN;
  let close = hhmm(closesAt);
  if (close <= hhmm(opensAt)) close += 1440;
  // Try today's window and the tail of yesterday's (for venues open past midnight).
  return [minutes, minutes + 1440].some((m) => m >= open && m < close);
}

/** Which venue and date pairs are due this run, most overdue first (TRD: Scheduling). */
export function planChecks({ now, settings, venues, health, lastSuccess }: PlanInput): DueCheck[] {
  const { minutes } = manila(now);
  const dates = playDates(now, settings.days_ahead);
  const due: (DueCheck & { age: number })[] = [];
  for (const v of venues) {
    if (!inCheckWindow(minutes, v.opensAt, v.closesAt)) continue;
    const next = health.get(v.id)?.nextCheckAfter;
    if (next && now < next) continue;
    dates.forEach((date, i) => {
      const last = lastSuccess.get(`${v.id}|${date}`);
      const age = last ? (now.getTime() - last.getTime()) / 60_000 : Infinity;
      if (i < settings.near_days || age >= settings.far_interval_min)
        due.push({ venueId: v.id, date, age });
    });
  }
  // Stable sort: equal ages keep venue then date order.
  return due
    .sort((a, b) => (a.age === b.age ? 0 : b.age > a.age ? 1 : -1)) // not b - a: Infinity - Infinity is NaN
    .map(({ venueId, date }) => ({ venueId, date }));
}

const SKIP_RUNS = [1, 2, 4, 4];

/** After `failures` in a row, skip 1, 2, 4 then 4 runs (TRD: Backoff). */
export function backoffUntil(now: Date, failures: number, intervalMin: number): Date {
  const skip = SKIP_RUNS[Math.min(failures, SKIP_RUNS.length) - 1] ?? 1;
  // A minute early, so a cron firing a few seconds late still lands on the intended run.
  return new Date(now.getTime() + ((skip + 1) * intervalMin - 1) * 60_000);
}
