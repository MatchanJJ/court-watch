import * as z from 'zod/mini';
import { manila } from '../time';
import { getJson, memo } from './http';
import { addDays, localAt, pesosToCentavos, weekday } from './time';
import { ReaderFailure, type Reader, type SlotStatus } from './types';

// docs/recon.md: ATP Arena — picklebuddy. No open/booked list: availability is the court's
// weekly schedule minus bookings, holds, open play, tournaments, slot blocks and blocked days.
const REST = 'https://piaekpyoekrcvyzhreqk.supabase.co/rest/v1';
// Public key served to every visitor in the site's own JS. If it rotates, reads fail as 'blocked'.
const KEY = 'sb_publishable_Hq6wJ2AGdLjDC-dwKoRKFQ_PIFjp0bN';
const HEADERS = { apikey: KEY, authorization: `Bearer ${KEY}` };
// Each query asks for a week at once and the reader splits it by date: 9 requests per check
// however many dates are due, instead of 8 per date.
const WEEK = 7;

const Hour = z.int().check(z.minimum(0), z.maximum(48));
const Company = z.array(z.object({ id: z.string() })).check(z.length(1));
const Courts = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    price_per_hour: z.nullable(z.number()),
    open_hour: Hour,
    close_hour: Hour,
    operating_days: z.nullable(z.array(z.number())),
    weekly_schedule: z.nullable(
      z.record(
        z.string(),
        z.object({
          open: Hour,
          close: Hour,
          shifts: z.optional(z.array(z.object({ open: Hour, close: Hour, price: z.number() }))),
        }),
      ),
    ),
  }),
);
const Bookings = z.array(
  z.object({
    court_id: z.string(),
    hours_booked: z.array(Hour),
    status: z.string(),
    booking_date: z.string(),
  }),
);
const Holds = z.array(z.object({ court_id: z.string(), hour: Hour, date: z.string() }));
const OpenPlay = z.array(
  z.object({
    court_id: z.nullable(z.string()),
    court_ids: z.nullable(z.array(z.string())),
    start_hour: Hour,
    end_hour: Hour,
    is_overnight: z.nullable(z.boolean()),
    session_date: z.string(),
  }),
);
const BlockedDays = z.array(z.object({ block_date: z.string() }));
const CustomHours = z.array(z.looseObject({ date: z.string() }));
const Tournaments = z.array(
  z.object({
    court_ids: z.nullable(z.array(z.string())),
    block_start: z.nullable(Hour),
    block_end: z.nullable(Hour),
    start_date: z.string(),
    end_date: z.string(),
  }),
);
const Settings = z.array(z.object({ key: z.string(), value: z.string() }));
const SlotBlocks = z.array(
  z.object({ from: z.string(), to: z.string(), courts: z.array(z.string()), s: Hour, e: Hour }),
);

export const picklebuddy: Reader = {
  id: 'picklebuddy',
  kind: 'feed',
  matches: (url) => url.hostname.endsWith('.playpicklebuddy.com'),
  configFromUrl: (url) => ({ slug: url.hostname.split('.')[0]! }),

  async fetchDay(venue, date, ctx) {
    const get = <T extends z.ZodMiniType>(path: string, schema: T) =>
      getJson(ctx, `${REST}/${path}`, schema, `picklebuddy ${path.split('?')[0]}`, HEADERS);
    const slug = venue.readerConfig.slug!;
    const [company] = await memo(ctx, `picklebuddy:company:${slug}`, () =>
      get(`companies?select=id&slug=eq.${encodeURIComponent(slug)}`, Company),
    );
    const co = `company_id=eq.${company!.id}`;
    // The week from today (Manila), which holds every date the planner asks for; any other date
    // gets its own week from that date.
    const today = manila(new Date()).date;
    const from = date >= today && date <= addDays(today, WEEK - 1) ? today : date;
    const to = addDays(from, WEEK - 1);
    const span = (col: string) => `${col}=gte.${from}&${col}=lte.${to}`;
    // One at a time: politeness rule is one request per venue at a time.
    const week = await memo(ctx, `picklebuddy:week:${slug}:${from}`, async () => ({
      courts: await get(`courts?select=*&${co}&is_active=eq.true&order=display_order.asc`, Courts),
      bookings: await get(
        `bookings?select=court_id,hours_booked,status,booking_date&${co}&${span('booking_date')}&status=neq.cancelled`,
        Bookings,
      ),
      holds: await get(
        `booking_holds?select=court_id,hour,date&${co}&${span('date')}&expires_at=gt.${new Date().toISOString()}`,
        Holds,
      ),
      openPlay: await get(
        `open_play_sessions?select=court_id,court_ids,start_hour,end_hour,is_overnight,status,session_date&${co}&${span('session_date')}&status=neq.cancelled`,
        OpenPlay,
      ),
      blocked: await get(
        `blocked_days?select=block_date,reason&${co}&${span('block_date')}`,
        BlockedDays,
      ),
      customHours: await get(`court_custom_hours?select=*&${co}&${span('date')}`, CustomHours),
      tournaments: await get(
        `tournaments?select=court_ids,block_booking,block_start,block_end,start_date,end_date,status&${co}&block_booking=eq.true&start_date=lte.${to}&end_date=gte.${from}`,
        Tournaments,
      ),
      settings: await get(
        `settings?select=key,value&${co}&key=in.(feature_slot_block,slot_blocks)`,
        Settings,
      ),
    }));
    if (week.customHours.some((x) => x.date === date))
      throw new ReaderFailure('changed', `picklebuddy: court_custom_hours on ${date} not modelled`);
    const { courts, settings } = week;
    const bookings = week.bookings.filter((b) => b.booking_date === date);
    const holds = week.holds.filter((x) => x.date === date);
    const openPlay = week.openPlay.filter((p) => p.session_date === date);
    const blocked = week.blocked.filter((b) => b.block_date === date);
    const tournaments = week.tournaments.filter((t) => t.start_date <= date && date <= t.end_date);

    const setting = (k: string) => settings.find((s) => s.key === k)?.value;
    let slotBlocks: z.infer<typeof SlotBlocks> = [];
    if (setting('feature_slot_block') === 'on') {
      try {
        slotBlocks = SlotBlocks.parse(JSON.parse(setting('slot_blocks') ?? '[]'));
      } catch {
        throw new ReaderFailure('changed', 'picklebuddy: slot_blocks unreadable');
      }
    }
    slotBlocks = slotBlocks.filter((b) => b.from <= date && date <= b.to);
    const dow = weekday(date);

    return courts.map((c) => {
      const day = c.weekly_schedule?.[String(dow)];
      const runsToday = !c.operating_days || c.operating_days.includes(dow);
      const open = day?.open ?? c.open_hour;
      let close = day?.close ?? c.close_hour;
      if (close <= open) close += 24;
      const covers = (h: number, s: number, e: number) => h >= s && h < (e <= s ? e + 24 : e);
      const takenBy = (h: number) =>
        bookings.some((b) => b.court_id === c.id && b.hours_booked.includes(h)) ||
        holds.some((x) => x.court_id === c.id && x.hour === h) ||
        // shortcut: only this date's sessions are read, so an overnight session from the day before
        // is missed; fine while ATP opens at 6 AM, revisit if a venue runs past midnight.
        openPlay.some(
          (p) =>
            (p.court_id === c.id || p.court_ids?.includes(c.id)) &&
            covers(h, p.start_hour, p.end_hour),
        ) ||
        tournaments.some(
          (t) =>
            (!t.court_ids?.length || t.court_ids.includes(c.id)) &&
            covers(h, t.block_start ?? 0, t.block_end ?? 24),
        );
      const closedBy = (h: number) =>
        blocked.length > 0 ||
        slotBlocks.some(
          (b) => (b.courts.length === 0 || b.courts.includes(c.id)) && covers(h, b.s, b.e),
        );

      const slots = [];
      for (let h = open; runsToday && h < close; h++) {
        const status: SlotStatus = closedBy(h) ? 'closed' : takenBy(h) ? 'booked' : 'open';
        const price =
          day?.shifts?.find((s) => h >= s.open && h < s.close)?.price ?? c.price_per_hour;
        slots.push({
          start: localAt(date, h * 60),
          end: localAt(date, (h + 1) * 60),
          status,
          ...(price != null && { priceCentavos: pesosToCentavos(price) }),
        });
      }
      return { courtKey: c.id, courtName: c.name, slots };
    });
  },
};
