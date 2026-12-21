import { describe, expect, it } from 'vitest';
import { buildDay, type SnapshotIn, type VenueIn } from '../src/grid/model';
import type { CourtDay, SlotStatus } from '../src/readers/types';

const at = (local: string) => new Date(`${local}:00+08:00`);
const venue = (id: number, name: string): VenueIn => ({
  id,
  name,
  bookingUrl: `https://${id}.test`,
});

/** A court with hourly slots from `first`, statuses given as a string: o=open b=booked c=closed. */
function court(
  name: string,
  date: string,
  first: number,
  pattern: string,
  price = 30000,
): CourtDay {
  const map: Record<string, SlotStatus> = { o: 'open', b: 'booked', c: 'closed' };
  const t = (h: number) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCHours(h);
    return d.toISOString().slice(0, 16);
  };
  return {
    courtKey: name,
    courtName: name,
    slots: [...pattern].map((p, i) => ({
      start: t(first + i),
      end: t(first + i + 1),
      status: map[p]!,
      priceCentavos: price,
    })),
  };
}
const snap = (venueId: number, fetchedAt: Date, courts: CourtDay[]): SnapshotIn => ({
  venueId,
  fetchedAt,
  courts,
});

const D = '2026-12-22';

describe('buildDay', () => {
  it('shows a fresh read as is, and marks the venue checked N minutes ago', () => {
    const day = buildDay({
      date: D,
      now: at('2026-12-22T16:00'),
      staleAfterMin: 45,
      venues: [venue(1, 'A')],
      snapshots: [snap(1, at('2026-12-22T15:54'), [court('C1', D, 17, 'obo')])],
    });
    expect(day.hours).toEqual([17, 18, 19]);
    const v = day.venues[0]!;
    expect(v.state).toEqual({ kind: 'fresh', minutesAgo: 6 });
    expect(v.courts[0]!.cells.map((c) => c.status)).toEqual(['open', 'booked', 'open']);
  });

  it("turns a read older than 45 minutes into can't tell, never open", () => {
    const day = buildDay({
      date: D,
      now: at('2026-12-22T16:00'),
      staleAfterMin: 45,
      venues: [venue(1, 'A')],
      snapshots: [snap(1, at('2026-12-22T15:14'), [court('C1', D, 17, 'obo')])],
    });
    expect(day.venues[0]!.state.kind).toBe('stale');
    expect(day.venues[0]!.courts[0]!.cells.map((c) => c.status)).toEqual([
      'unknown',
      'unknown',
      'unknown',
    ]);
  });

  it("keeps a venue with no read at all, as can't tell", () => {
    const day = buildDay({
      date: D,
      now: at('2026-12-22T16:00'),
      staleAfterMin: 45,
      venues: [venue(1, 'A'), venue(2, 'Never')],
      snapshots: [snap(1, at('2026-12-22T15:59'), [court('C1', D, 17, 'oo')])],
    });
    const never = day.venues.find((v) => v.name === 'Never')!;
    expect(never.state).toEqual({ kind: 'never' });
    expect(never.courts).toEqual([]);
  });

  it('shows hours already over today as closed, not open', () => {
    const day = buildDay({
      date: D,
      now: at('2026-12-22T18:10'),
      staleAfterMin: 45,
      venues: [venue(1, 'A')],
      snapshots: [snap(1, at('2026-12-22T18:00'), [court('C1', D, 16, 'ooo')])],
    });
    // 16:00 and 17:00 are over; 18:00 started 10 min ago and can still be played.
    expect(day.venues[0]!.courts[0]!.cells.map((c) => c.status)).toEqual([
      'closed',
      'closed',
      'open',
    ]);
  });

  it('places after-midnight slots after 23:00 and blanks hours a court has no slot for', () => {
    const day = buildDay({
      date: D,
      now: at('2026-12-22T12:00'),
      staleAfterMin: 45,
      venues: [venue(1, 'Late'), venue(2, 'Early')],
      snapshots: [
        snap(1, at('2026-12-22T12:00'), [court('C1', D, 23, 'oo')]), // 23:00 and 00:00 (next date)
        snap(2, at('2026-12-22T12:00'), [court('C1', D, 22, 'o')]),
      ],
    });
    expect(day.hours).toEqual([22, 23, 24]);
    const early = day.venues.find((v) => v.name === 'Early')!;
    expect(early.courts[0]!.cells.map((c) => c.status)).toEqual(['open', 'closed', 'closed']);
  });

  it('sorts venues by most open slots in the visible window', () => {
    const day = buildDay({
      date: D,
      now: at('2026-12-22T12:00'),
      staleAfterMin: 45,
      window: { from: 18, to: 20 },
      venues: [venue(1, 'Few'), venue(2, 'Many')],
      snapshots: [
        snap(1, at('2026-12-22T12:00'), [court('C1', D, 17, 'oboo')]), // window 18-20: b,o = 1
        snap(2, at('2026-12-22T12:00'), [court('C1', D, 17, 'boob')]), // window: o,o = 2
      ],
    });
    expect(day.hours).toEqual([18, 19]);
    expect(day.venues.map((v) => v.name)).toEqual(['Many', 'Few']);
  });
});
