import { playDates } from '../time';

export type PlannerSettings = {
  check_interval_min: number;
  days_ahead: number;
  near_days: number;
  far_interval_min: number;
};

export type PlanInput = {
  now: Date;
  settings: PlannerSettings;
  venues: { id: number }[];
  health: Map<number, { nextCheckAfter: Date | null }>;
  /** Last successful read per `${venueId}|${date}`. */
  lastSuccess: Map<string, Date>;
};

export type DueCheck = { venueId: number; date: string };

// Each date adds CPU to its venue's check, and the free plan allows 10 ms. Two per run still covers
// the 5 later days within the hour.
const MAX_FAR_PER_RUN = 2;

/** Which venue and date pairs are due this run, most overdue first (TRD: Scheduling). */
export function planChecks({ now, settings, venues, health, lastSuccess }: PlanInput): DueCheck[] {
  // Around the clock, closed hours included: people book online at night, and the page must not
  // fall back to "can't tell" every evening.
  const dates = playDates(now, settings.days_ahead);
  const due: (DueCheck & { age: number; far: boolean })[] = [];
  for (const v of venues) {
    const next = health.get(v.id)?.nextCheckAfter;
    if (next && now < next) continue;
    dates.forEach((date, i) => {
      const last = lastSuccess.get(`${v.id}|${date}`);
      const age = last ? (now.getTime() - last.getTime()) / 60_000 : Infinity;
      const far = i >= settings.near_days;
      if (!far || age >= settings.far_interval_min) due.push({ venueId: v.id, date, age, far });
    });
  }
  const farTaken = new Map<number, number>();
  // Stable sort: equal ages keep venue then date order.
  return due
    .sort((a, b) => (a.age === b.age ? 0 : b.age > a.age ? 1 : -1)) // not b - a: Infinity - Infinity is NaN
    .filter(({ venueId, far }) => {
      if (!far) return true;
      const n = (farTaken.get(venueId) ?? 0) + 1;
      farTaken.set(venueId, n);
      return n <= MAX_FAR_PER_RUN;
    })
    .map(({ venueId, date }) => ({ venueId, date }));
}

const SKIP_RUNS = [1, 2, 4, 4];

/** After `failures` in a row, skip 1, 2, 4 then 4 runs (TRD: Backoff). */
export function backoffUntil(now: Date, failures: number, intervalMin: number): Date {
  const skip = SKIP_RUNS[Math.min(failures, SKIP_RUNS.length) - 1] ?? 1;
  // A minute early, so a cron firing a few seconds late still lands on the intended run.
  return new Date(now.getTime() + ((skip + 1) * intervalMin - 1) * 60_000);
}
