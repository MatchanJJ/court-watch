import type { CourtDay } from '../readers/types';
import { loadSettings } from '../settings';
import { playDates } from '../time';
import { buildDay, type Day } from './model';

/** Read saved data only: visitors never cause a request to a venue's site. */
export async function loadDay(
  db: D1Database,
  date: string,
  now: Date,
  window: { from?: number; to?: number } = {},
  cacheS = 0,
): Promise<Day> {
  const settings = await loadSettings(db);
  const [venues, snaps] = await Promise.all([
    db
      .prepare('select id, name, booking_url from venues where is_active = 1 order by id')
      .all<{ id: number; name: string; booking_url: string }>(),
    db
      .prepare('select venue_id, fetched_at, courts_json from snapshots where play_date = ?')
      .bind(date)
      .all<{ venue_id: number; fetched_at: string; courts_json: string }>(),
  ]);
  return buildDay({
    date,
    now,
    // A cached copy is shown for up to cacheS more seconds; it must not show open past the stale limit.
    staleAfterMin: settings.stale_after_min - cacheS / 60,
    window,
    venues: venues.results.map((v) => ({ id: v.id, name: v.name, bookingUrl: v.booking_url })),
    snapshots: snaps.results.map((s) => ({
      venueId: s.venue_id,
      fetchedAt: new Date(s.fetched_at),
      courts: JSON.parse(s.courts_json) as CourtDay[],
    })),
  });
}

/** The asked date if it is one of the 7 shown, otherwise today. */
export function pickDate(asked: string | undefined, now: Date, days = 7): string {
  const dates = playDates(now, days);
  return asked && dates.includes(asked) ? asked : dates[0]!;
}
