import * as z from 'zod/mini';
import { getText, memo, parse } from './http';
import { localAt, pesosToCentavos } from './time';
import { ReaderFailure, type Reader } from './types';

// docs/recon.md: HomeCourt PickleHouse — homecourt. No feed: the /booking page embeds every
// future booking in its Alpine component, so one page load serves all dates in a run.
const PAGE = 'https://www.homecourtpicklehouse.com/booking';
const HHMM = z.string().check(z.regex(/^\d{2}:\d{2}/));
const Courts = z.array(
  z.object({
    id: z.number(),
    name: z.string(),
    status: z.string(),
    operating_hours_start: HHMM,
    operating_hours_end: HHMM,
  }),
);
const Bookings = z.array(
  z.object({
    court_id: z.number(),
    booking_date: z.string(),
    start_time: HHMM,
    end_time: HHMM,
    booking_status: z.enum(['Confirmed', 'Pending Verification']),
  }),
);
const Pricing = z.object({
  open_hour: z.number(),
  rules: z.array(z.object({ start_hour: z.number(), end_hour: z.number(), rate: z.number() })),
});

type Page = {
  courts: z.infer<typeof Courts>;
  bookings: z.infer<typeof Bookings>;
  pricing: z.infer<typeof Pricing>;
};

const unescapeHtml = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** Content of a `JSON.parse('...')` call: a JS single-quoted string holding JSON. */
function jsJsonArg(html: string, name: string): unknown {
  const m = html.match(new RegExp(`${name}: JSON\\.parse\\('((?:[^'\\\\]|\\\\.)*)'\\)`));
  if (!m) throw new ReaderFailure('changed', `homecourt: ${name} not found`);
  try {
    // \' is valid JS but not JSON; everything else the site emits (\uXXXX, \\) is valid JSON.
    return JSON.parse(JSON.parse(`"${m[1]!.replace(/\\'/g, "'")}"`));
  } catch {
    throw new ReaderFailure('changed', `homecourt: ${name} unreadable`);
  }
}

function parsePage(html: string): Page {
  const x = html.match(/x-data="bookingForm\(([^"]*)\)"/);
  if (!x) throw new ReaderFailure('changed', 'homecourt: bookingForm not found');
  let courts: unknown;
  try {
    courts = JSON.parse(unescapeHtml(x[1]!));
  } catch {
    throw new ReaderFailure('changed', 'homecourt: courts unreadable');
  }
  return {
    courts: parse(Courts, courts, 'homecourt courts'),
    bookings: parse(Bookings, jsJsonArg(html, 'existingBookings'), 'homecourt bookings'),
    pricing: parse(Pricing, jsJsonArg(html, 'pricing'), 'homecourt pricing'),
  };
}

const hourOf = (hhmm: string) => Number(hhmm.slice(0, 2));

export const homecourt: Reader = {
  id: 'homecourt',
  kind: 'feed',
  matches: (url) =>
    url.hostname === 'www.homecourtpicklehouse.com' || url.hostname === 'homecourtpicklehouse.com',
  configFromUrl: () => ({}),

  async fetchDay(_venue, date, ctx) {
    const page = await memo(ctx, `homecourt:${PAGE}`, async () =>
      parsePage(await getText(ctx, PAGE)),
    );
    const { open_hour, rules } = page.pricing;
    // Site logic: hours before open_hour belong to the next calendar day (+24).
    const biz = (h: number) => (h < open_hour ? h + 24 : h);
    const rate = (h: number) => rules.find((r) => h >= r.start_hour && h < r.end_hour)?.rate;
    const today = page.bookings.filter((b) => b.booking_date === date);

    return page.courts.map((c) => {
      const first = hourOf(c.operating_hours_start);
      let last = hourOf(c.operating_hours_end);
      if (last < first) last += 24;
      const taken = today.filter((b) => b.court_id === c.id);
      const slots = [];
      // Site logic: slots run from the open hour through the close hour inclusive.
      for (let h = first; h <= last; h++) {
        const bh = biz(h % 24);
        const booked = taken.some((b) => {
          const bs = biz(hourOf(b.start_time));
          let be = biz(hourOf(b.end_time));
          // The site compares 'HH:MM' strings, so a booking ending at 00:00 would read as free there;
          // counting it to midnight errs toward booked.
          if (be <= bs) be += 24;
          return bh >= bs && bh < be;
        });
        const r = rate(bh);
        slots.push({
          start: localAt(date, h * 60),
          end: localAt(date, (h + 1) * 60),
          status:
            c.status !== 'active'
              ? ('closed' as const)
              : booked
                ? ('booked' as const)
                : ('open' as const),
          ...(r != null && { priceCentavos: pesosToCentavos(r) }),
        });
      }
      return { courtKey: String(c.id), courtName: c.name, slots };
    });
  },
};
