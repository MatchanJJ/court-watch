import type { CourtDay } from '../readers/types';
import { addDays } from '../readers/time';
import { manila } from '../time';

// What the page shows per cell. 'unknown' is "can't tell": never styled or counted as open.
export type CellStatus = 'open' | 'booked' | 'closed' | 'unknown';
export type Cell = { hour: number; status: CellStatus; priceCentavos?: number };
export type VenueState =
  { kind: 'fresh'; minutesAgo: number } | { kind: 'stale'; minutesAgo: number } | { kind: 'never' };
export type VenueDay = {
  id: number;
  name: string;
  bookingUrl: string;
  state: VenueState;
  courts: { key: string; name: string; cells: Cell[] }[];
  openInWindow: number;
};
export type Day = { date: string; hours: number[]; venues: VenueDay[] };

export type VenueIn = { id: number; name: string; bookingUrl: string };
export type SnapshotIn = { venueId: number; fetchedAt: Date; courts: CourtDay[] };

/** Hour of the play date for a local 'YYYY-MM-DDTHH:MM'; after midnight counts on past 24. */
function hourOn(date: string, start: string): number | null {
  const h = Number(start.slice(11, 13));
  if (start.startsWith(date)) return h;
  if (start.startsWith(addDays(date, 1))) return h + 24;
  return null;
}

/** The grid for one date (TRD: stale rule; Design Brief: grid rules). Hours are columns, 24+ is after midnight. */
export function buildDay(input: {
  date: string;
  now: Date;
  staleAfterMin: number;
  venues: VenueIn[];
  snapshots: SnapshotIn[];
  window?: { from?: number; to?: number };
}): Day {
  const { date, now, staleAfterMin, venues, snapshots, window = {} } = input;
  const local = manila(now);
  // Hours that are over today can't be played: show them closed, never open.
  const pastBefore =
    local.date === date ? Math.floor(local.minutes / 60) : local.date > date ? 99 : -1;

  const parsed = venues.map((v) => {
    const s = snapshots.find((x) => x.venueId === v.id);
    const minutesAgo = s ? Math.floor((now.getTime() - s.fetchedAt.getTime()) / 60_000) : 0;
    const state: VenueState = !s
      ? { kind: 'never' }
      : minutesAgo < staleAfterMin
        ? { kind: 'fresh', minutesAgo }
        : { kind: 'stale', minutesAgo };
    const courts = (s?.courts ?? []).map((c) => {
      const byHour = new Map<number, { status: CellStatus; priceCentavos?: number }>();
      for (const slot of c.slots) {
        const h = hourOn(date, slot.start);
        // shortcut: hourly cells only; every Panabo venue books by the hour. Split cells for a 30-min venue.
        if (h != null) byHour.set(h, { status: slot.status, priceCentavos: slot.priceCentavos });
      }
      return { key: c.courtKey, name: c.courtName, byHour };
    });
    return { v, state, courts };
  });

  const all = new Set<number>();
  for (const p of parsed) for (const c of p.courts) for (const h of c.byHour.keys()) all.add(h);
  const hours = [...all]
    .filter(
      (h) => (window.from == null || h >= window.from) && (window.to == null || h < window.to),
    )
    .sort((a, b) => a - b);

  const out: VenueDay[] = parsed.map(({ v, state, courts }) => {
    const rows = courts.map((c) => ({
      key: c.key,
      name: c.name,
      cells: hours.map((hour): Cell => {
        const slot = c.byHour.get(hour);
        if (!slot) return { hour, status: 'closed' };
        if (hour < pastBefore) return { hour, status: 'closed' };
        const status: CellStatus = state.kind === 'fresh' ? slot.status : 'unknown';
        return {
          hour,
          status,
          ...(slot.priceCentavos != null && { priceCentavos: slot.priceCentavos }),
        };
      }),
    }));
    const openInWindow = rows.reduce(
      (n, r) => n + r.cells.filter((c) => c.status === 'open').length,
      0,
    );
    return { id: v.id, name: v.name, bookingUrl: v.bookingUrl, state, courts: rows, openInWindow };
  });
  // Most open first so the useful venues rise; stable, so ties keep their saved order.
  out.sort((a, b) => b.openInWindow - a.openInWindow);
  return { date, hours, venues: out };
}

export type Match = {
  venueId: number;
  venueName: string;
  start: number;
  courts: string[];
  priceCentavos?: number;
};

/** Hours a search needs free in a row: the whole range when both ends are set, else one. */
export const searchHours = (q: { from?: number; to?: number }) =>
  q.from != null && q.to != null ? q.to - q.from : 1;

/**
 * Find a slot: per venue, the courts free for the whole range `from`–`to`. With only one end set,
 * the earliest open hour starting at or after `from`, or ending by `to`.
 */
export function findSlots(day: Day, q: { from?: number; to?: number }): Match[] {
  const hours = searchHours(q);
  const out: Match[] = [];
  for (const v of day.venues) {
    if (v.state.kind !== 'fresh') continue;
    const runFrom = (cells: Cell[], start: number) =>
      Array.from({ length: hours }, (_, i) => cells.find((c) => c.hour === start + i)).every(
        (c) => c?.status === 'open',
      );
    const starts = day.hours.filter(
      (h) => (q.from == null || h >= q.from) && (q.to == null || h + hours <= q.to),
    );
    for (const start of starts) {
      const free = v.courts.filter((c) => runFrom(c.cells, start));
      if (free.length === 0) continue;
      const price = free[0]!.cells.find((c) => c.hour === start)?.priceCentavos;
      out.push({
        venueId: v.id,
        venueName: v.name,
        start,
        courts: free.map((c) => c.name),
        ...(price != null && { priceCentavos: price }),
      });
      break;
    }
  }
  return out.sort(
    (a, b) =>
      a.start - b.start ||
      b.courts.length - a.courts.length ||
      a.venueName.localeCompare(b.venueName),
  );
}
