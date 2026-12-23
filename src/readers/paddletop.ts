import * as z from 'zod/mini';
import { getJson } from './http';
import { localAt, pesosToCentavos } from './time';
import { ReaderFailure, type CourtDay, type Reader, type SlotStatus } from './types';

// docs/recon.md: Paddle Top — its own site on Supabase. The page's booking grid calls this function.
const API = 'https://ofznfywgvkwlvxzahezd.supabase.co/rest/v1/rpc/get_court_availability';
// Public "publishable" key shipped in the site's own JavaScript; the anonymous visitor role.
const KEY = 'sb_publishable_V_2aspFkcSK-f63Y1g4OAA_bPGy1Lgx';

const Availability = z.object({
  configured: z.boolean(),
  courts: z.nullish(
    z.array(
      z.object({
        court_id: z.string(),
        court_name: z.string(),
        slots: z.array(
          z.object({
            time: z.string().check(z.regex(/^\d{2}:\d{2}$/)),
            status: z.enum(['available', 'booked', 'held', 'past', 'closed']),
            price_php: z.number(),
          }),
        ),
      }),
    ),
  ),
});
// 'held' is someone mid-booking; 'past' is an hour already gone today; 'closed' is a venue closure.
const STATUS: Record<'available' | 'booked' | 'held' | 'past' | 'closed', SlotStatus> = {
  available: 'open',
  booked: 'booked',
  held: 'booked',
  past: 'closed',
  closed: 'closed',
};

export const paddletop: Reader = {
  id: 'paddletop',
  kind: 'feed',
  matches: (url) => url.hostname === 'paddle-top-website.pages.dev',
  configFromUrl: () => ({}),

  async fetchDay(_venue, date, ctx) {
    // POST only: the function also expires old holds, which a read-only GET refuses.
    const data = await getJson(
      ctx,
      API,
      Availability,
      'paddletop availability',
      { apikey: KEY, authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
      JSON.stringify({ p_date: date }),
    );
    if (!data.configured || !data.courts)
      throw new ReaderFailure('changed', 'paddletop: online booking is not configured');
    return data.courts.map((c): CourtDay => {
      let prev = -1;
      return {
        courtKey: c.court_id,
        courtName: c.court_name,
        slots: c.slots.map((s) => {
          const [h, m] = s.time.split(':').map(Number);
          let min = h! * 60 + m!;
          if (min <= prev) min += 1440; // a slot after midnight belongs to the next date
          prev = min;
          return {
            start: localAt(date, min),
            end: localAt(date, min + 60),
            status: STATUS[s.status],
            priceCentavos: pesosToCentavos(s.price_php),
          };
        }),
      };
    });
  },
};
