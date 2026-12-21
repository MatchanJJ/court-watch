import * as z from 'zod/mini';
import { getJson, memo, parse } from './http';
import { localAt, pesosToCentavos, weekday } from './time';
import { ReaderFailure, type Reader, type SlotStatus } from './types';

// docs/recon.md: Supreme Court — dulaco. Availability is the venue schedule minus bookings,
// open play and maintenance blocks.
// DulaCo venues live on their own domains, so a link can't be recognised by its address alone.
// A new DulaCo venue means adding its host here.
const HOSTS = ['reserve-supremecourt.com'];
const SPORT = 'pickleball';
const FREE = new Set(['CANCELLED', 'CANCELED', 'EXPIRED', 'REJECTED', 'REFUNDED']);

const Hour = z.int().check(z.minimum(0), z.maximum(48));
const Venue = z.object({
  courts: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      sport_slug: z.nullable(z.string()),
      sport_slugs: z.optional(z.nullable(z.array(z.string()))),
      is_active: z.boolean(),
    }),
  ),
  schedules: z.array(
    z.object({
      day_of_week: z.int().check(z.minimum(0), z.maximum(6)),
      open_hour: Hour,
      close_hour: Hour,
      off_peak_rate: z.nullable(z.number()),
      peak_rate: z.nullable(z.number()),
      peak_hours: z.nullable(z.array(Hour)),
      is_active: z.boolean(),
      sport_slug: z.nullable(z.string()),
      court_id: z.nullable(z.string()),
      closed_gaps: z.unknown(),
    }),
  ),
  holidayOverrides: z.array(z.unknown()),
  // ~700 blocks across all dates: only their date is checked here; fetchDay checks the date's own.
  maintenanceBlocks: z.array(z.looseObject({ block_date: z.string() })),
});
const Blocks = z.array(
  z.object({ court_id: z.string(), block_date: z.string(), start_hour: Hour, end_hour: Hour }),
);
const Bookings = z.object({
  bookings: z.array(
    z.object({
      courtId: z.string(),
      bookingDate: z.string(),
      startTime: Hour,
      endTime: Hour,
      status: z.string(),
    }),
  ),
  tournamentBlocks: z.array(z.unknown()),
});
const OpenPlays = z.object({
  openPlays: z.array(
    z.object({ date: z.string(), startHour: Hour, endHour: Hour, courtIds: z.array(z.string()) }),
  ),
});

const mentions = (x: unknown, date: string) => JSON.stringify(x).includes(date);
const covers = (h: number, s: number, e: number) => h >= s && h < (e <= s ? e + 24 : e);

export const dulaco: Reader = {
  id: 'dulaco',
  kind: 'feed',
  matches: (url) => HOSTS.includes(url.hostname.replace(/^www\./, '')),
  configFromUrl: (url) => ({ origin: url.origin }),

  async fetchDay(v, date, ctx) {
    const origin = v.readerConfig.origin!;
    // ~200 KB and the same for every date: load it once per run.
    const venue = await memo(ctx, `dulaco:venue:${origin}`, () =>
      getJson(ctx, `${origin}/api/venue`, Venue, 'dulaco venue'),
    );
    const { bookings, tournamentBlocks } = await getJson(
      ctx,
      `${origin}/api/bookings?date=${date}&includeNextDayTail=1&includeTournamentBlocks=1`,
      Bookings,
      'dulaco bookings',
    );
    const { openPlays } = await getJson(
      ctx,
      `${origin}/api/open-plays?startDate=${date}&endDate=${date}&summary=scheduler&light=1`,
      OpenPlays,
      'dulaco open plays',
    );

    // Not modelled yet: rather than guess, fail loudly so the venue shows "can't tell".
    if (venue.holidayOverrides.some((o) => mentions(o, date)))
      throw new ReaderFailure('changed', `dulaco: holiday override on ${date}`);
    if (tournamentBlocks.some((t) => mentions(t, date)))
      throw new ReaderFailure('changed', `dulaco: tournament block on ${date}`);

    const dow = weekday(date);
    const courts = venue.courts.filter(
      (c) => c.is_active && (c.sport_slug === SPORT || c.sport_slugs?.includes(SPORT)),
    );
    const rows = venue.schedules.filter(
      (s) => s.is_active && s.sport_slug === SPORT && s.day_of_week === dow,
    );
    // Narrow to this date once: the venue feed holds ~700 maintenance blocks across all dates, and
    // scanning them per court and hour was most of this reader's CPU time (Workers Free: 10 ms).
    const blocks = parse(
      Blocks,
      venue.maintenanceBlocks.filter((m) => m.block_date === date),
      'dulaco maintenance blocks',
    );
    const taken = bookings.filter(
      (b) => b.bookingDate === date && !FREE.has(b.status.toUpperCase()),
    );
    const plays = openPlays.filter((p) => p.date === date);
    return courts.map((c) => {
      const sched = rows.find((s) => s.court_id === c.id) ?? rows.find((s) => s.court_id === null);
      const slots = [];
      if (sched) {
        if (
          Array.isArray(sched.closed_gaps)
            ? sched.closed_gaps.length > 0
            : sched.closed_gaps != null
        )
          throw new ReaderFailure('changed', 'dulaco: closed_gaps not modelled');
        const close =
          sched.close_hour <= sched.open_hour ? sched.close_hour + 24 : sched.close_hour;
        for (let h = sched.open_hour; h < close; h++) {
          const closed = blocks.some(
            (m) => m.court_id === c.id && covers(h, m.start_hour, m.end_hour),
          );
          const booked =
            taken.some((b) => b.courtId === c.id && covers(h, b.startTime, b.endTime)) ||
            plays.some((p) => p.courtIds.includes(c.id) && covers(h, p.startHour, p.endHour));
          const status: SlotStatus = closed ? 'closed' : booked ? 'booked' : 'open';
          const rate = sched.peak_hours?.includes(h % 24) ? sched.peak_rate : sched.off_peak_rate;
          slots.push({
            start: localAt(date, h * 60),
            end: localAt(date, (h + 1) * 60),
            status,
            ...(rate != null && { priceCentavos: pesosToCentavos(rate) }),
          });
        }
      }
      return { courtKey: c.id, courtName: c.name, slots };
    });
  },
};
