import { describe, expect, it } from 'vitest';
import { backoffUntil, planChecks, type PlanInput } from '../src/checker/planner';
import { manila } from '../src/time';

const S = { check_interval_min: 15, days_ahead: 7, near_days: 2, far_interval_min: 60 };
// 2026-12-22 19:00 in Manila is 11:00 UTC.
const at = (local: string) => new Date(`${local}:00+08:00`);

function input(over: Partial<PlanInput> = {}): PlanInput {
  return {
    now: at('2026-12-22T19:00'),
    settings: S,
    venues: [{ id: 1 }],
    health: new Map(),
    lastSuccess: new Map(),
    ...over,
  };
}

describe('manila()', () => {
  it('gives the local date and minute of day', () => {
    expect(manila(new Date('2026-12-22T17:30:00Z'))).toEqual({ date: '2026-12-23', minutes: 90 });
  });
});

describe('planChecks', () => {
  it('checks today and tomorrow every run, plus at most two later days per venue', () => {
    const due = planChecks(input({ venues: [{ id: 1 }, { id: 2 }] }));
    const four = ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'];
    for (const id of [1, 2])
      expect(due.filter((d) => d.venueId === id).map((d) => d.date)).toEqual(four);
  });

  it('still reads every later day once an hour', () => {
    const lastSuccess = new Map<string, Date>();
    const reads = new Map<string, number>();
    // Runs 0-2 fill a new venue; the next 4 hours are the steady state.
    for (let run = 0; run < 19; run++) {
      const now = new Date(at('2026-12-22T08:00').getTime() + run * 15 * 60_000);
      for (const { date } of planChecks(input({ now, lastSuccess }))) {
        lastSuccess.set(`1|${date}`, now);
        if (run >= 3) reads.set(date, (reads.get(date) ?? 0) + 1);
      }
    }
    expect(Object.fromEntries(reads)).toEqual({
      '2026-12-22': 16,
      '2026-12-23': 16,
      '2026-12-24': 4,
      '2026-12-25': 4,
      '2026-12-26': 4,
      '2026-12-27': 4,
      '2026-12-28': 4,
    });
  });

  it('skips days 3 to 7 read in the last hour, and puts the most overdue first', () => {
    const lastSuccess = new Map([
      ['1|2026-12-22', at('2026-12-22T18:50')],
      ['1|2026-12-23', at('2026-12-22T18:00')],
      ['1|2026-12-24', at('2026-12-22T18:30')], // 30 min ago: not due
      ['1|2026-12-25', at('2026-12-22T17:30')], // 90 min ago: due
      ['1|2026-12-26', at('2026-12-22T18:01')], // 59 min ago: not due
      ['1|2026-12-27', at('2026-12-22T17:59')], // 61 min: due
      ['1|2026-12-28', at('2026-12-22T18:45')],
    ]);
    const due = planChecks(input({ lastSuccess }));
    expect(due.map((d) => d.date)).toEqual([
      '2026-12-25',
      '2026-12-27',
      '2026-12-23',
      '2026-12-22',
    ]);
  });

  it('checks around the clock, closed hours included', () => {
    for (const t of ['2026-12-22T03:00', '2026-12-22T23:30', '2026-12-22T05:29'])
      expect(planChecks(input({ now: at(t) }))).toHaveLength(4);
  });

  it('waits out a venue backoff', () => {
    const health = new Map([[1, { nextCheckAfter: at('2026-12-22T19:10') }]]);
    expect(planChecks(input({ health }))).toHaveLength(0);
    expect(planChecks(input({ health, now: at('2026-12-22T19:10') }))).toHaveLength(4);
  });
});

describe('backoffUntil', () => {
  it('skips 1, 2, 4 then 4 runs, so a failing venue is tried at most hourly', () => {
    const now = at('2026-12-22T19:00');
    const mins = [1, 2, 3, 4, 9].map(
      (f) => (backoffUntil(now, f, 15).getTime() - now.getTime()) / 60000,
    );
    // Next allowed run is (skips + 1) runs away; one minute early so cron jitter doesn't skip it.
    expect(mins).toEqual([29, 44, 74, 74, 74]);
  });
});
