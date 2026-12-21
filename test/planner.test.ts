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
    venues: [{ id: 1, opensAt: '06:00', closesAt: '23:00' }],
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
  it('checks today and tomorrow every run, days 3 to 7 only when never read', () => {
    const due = planChecks(input());
    expect(due.map((d) => d.date)).toEqual([
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
    ]);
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

  it('checks only inside opening hours or the 30 minutes before', () => {
    const v = [{ id: 1, opensAt: '06:00', closesAt: '23:00' }];
    expect(planChecks(input({ venues: v, now: at('2026-12-22T05:29') }))).toHaveLength(0);
    expect(planChecks(input({ venues: v, now: at('2026-12-22T05:30') }))).toHaveLength(7);
    expect(planChecks(input({ venues: v, now: at('2026-12-22T22:59') }))).toHaveLength(7);
    expect(planChecks(input({ venues: v, now: at('2026-12-22T23:00') }))).toHaveLength(0);
  });

  it('handles venues open past midnight and all day', () => {
    const late = [{ id: 1, opensAt: '04:00', closesAt: '02:00' }];
    expect(planChecks(input({ venues: late, now: at('2026-12-22T01:30') }))).toHaveLength(7);
    expect(planChecks(input({ venues: late, now: at('2026-12-22T02:30') }))).toHaveLength(0);
    expect(planChecks(input({ venues: late, now: at('2026-12-22T03:30') }))).toHaveLength(7);
    const allDay = [{ id: 1, opensAt: '00:00', closesAt: '24:00' }];
    expect(planChecks(input({ venues: allDay, now: at('2026-12-22T03:00') }))).toHaveLength(7);
  });

  it('waits out a venue backoff', () => {
    const health = new Map([[1, { nextCheckAfter: at('2026-12-22T19:10') }]]);
    expect(planChecks(input({ health }))).toHaveLength(0);
    expect(planChecks(input({ health, now: at('2026-12-22T19:10') }))).toHaveLength(7);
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
