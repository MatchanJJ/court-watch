import * as z from 'zod/mini';
import { getJson, memo } from './http';
import { localAt, pesosToCentavos } from './time';
import type { CourtDay, Reader, SlotStatus } from './types';

// docs/recon.md: Dink Point — its own Next.js site on Supabase. Derived the way its /book page does.
const SITE = 'https://dinkpointpanabo.com';
const REST = 'https://mgbqmmldtwugumzygzvp.supabase.co/rest/v1';
// Public "publishable" key shipped in the site's own JavaScript; the anonymous visitor role.
const KEY = 'sb_publishable_tp6P051wkydjd6fe-LlP1g_XILmgCfR';
const AUTH = { apikey: KEY, authorization: `Bearer ${KEY}` };

const time = z.string().check(z.regex(/^\d{2}:\d{2}(:\d{2})?$/));
const Courts = z.array(z.object({ id: z.string(), name: z.string() }));
// The page counts pending, confirmed and completed as taken; any other status is new to us.
const Booked = z.array(
  z.object({
    court_id: z.string(),
    start_time: time,
    status: z.nullable(z.enum(['pending', 'confirmed', 'completed'])),
  }),
);
const Overrides = z.object({
  overrides: z.array(
    z.object({
      court_id: z.string(),
      booking_date: z.string(),
      start_time: time,
      status: z.enum(['available', 'open_play', 'booked', 'unavailable']),
    }),
  ),
});
const Hours = z.object({
  operatingHours: z.object({ open_time: time, close_time: time, is_open: z.boolean() }),
});
const OVERRIDE: Record<'open_play' | 'booked' | 'unavailable', SlotStatus> = {
  open_play: 'booked',
  booked: 'booked',
  unavailable: 'closed',
};

// The page's fixed hour rows: 6 AM to 1 AM; 12 AM and 1 AM are the night of the booking date.
const ROWS = [...Array.from({ length: 18 }, (_, i) => i + 6), 0, 1];
const clock = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
// shortcut: copies the page's hard-coded prices (₱260 from 3 PM to 1 AM, else ₱210); recheck in recon if the page changes.
const pesos = (h: number) => (h >= 15 || h <= 1 ? 260 : 210);

export const dinkpoint: Reader = {
  id: 'dinkpoint',
  kind: 'feed',
  matches: (url) =>
    url.hostname === 'dinkpointpanabo.com' || url.hostname === 'www.dinkpointpanabo.com',
  configFromUrl: () => ({}),

  async fetchDay(_venue, date, ctx) {
    const courts = await memo(ctx, 'dinkpoint:courts', () =>
      getJson(
        ctx,
        `${REST}/courts?select=id,name&status=eq.available&order=name.asc`,
        Courts,
        'dinkpoint courts',
        AUTH,
      ),
    );
    const booked = await getJson(
      ctx,
      `${REST}/rpc/get_booked_slots_with_status?p_booking_date=${date}`,
      Booked,
      'dinkpoint booked slots',
      AUTH,
    );
    const { overrides } = await getJson(
      ctx,
      `${SITE}/api/court-availability?date=${date}`,
      Overrides,
      'dinkpoint overrides',
    );
    const { operatingHours: oh } = await getJson(
      ctx,
      `${SITE}/api/operating-hours?date=${date}`,
      Hours,
      'dinkpoint hours',
    );

    const open = clock(oh.open_time);
    const close = clock(oh.close_time);
    const hours = oh.is_open
      ? ROWS.filter((h) => {
          const a = h * 60;
          return open < close ? a >= open && a < close : a >= open || a < close;
        })
      : [];
    return courts.map((c): CourtDay => ({
      courtKey: c.id,
      courtName: c.name,
      slots: hours.map((h) => {
        const hh = `${String(h).padStart(2, '0')}:00`;
        const min = (h < 6 ? h + 24 : h) * 60;
        const o = overrides.find(
          (x) => x.court_id === c.id && x.booking_date === date && x.start_time.startsWith(hh),
        );
        const status: SlotStatus =
          o && o.status !== 'available'
            ? OVERRIDE[o.status]
            : booked.some((b) => b.court_id === c.id && b.start_time.startsWith(hh))
              ? 'booked'
              : 'open';
        return {
          start: localAt(date, min),
          end: localAt(date, min + 60),
          status,
          priceCentavos: pesosToCentavos(pesos(h)),
        };
      }),
    }));
  },
};
