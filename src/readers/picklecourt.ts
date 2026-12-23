import * as z from 'zod/mini';
import { getJson, memo } from './http';
import { localAt, pesosToCentavos } from './time';
import { ReaderFailure, type CourtDay, type Reader, type SlotStatus } from './types';

// docs/recon.md: Pick-A-Ball Zone — PickleCourt platform (one API for every *.picklecourt.ph venue).
const API = 'https://api.picklecourt.ph/api';

// The API picks the venue from the Origin header; with it, /businesses lists only that venue.
const Businesses = z.object({
  data: z.array(z.object({ facilities: z.array(z.object({ id: z.number() })) })),
});
const STATUSES = [
  'available',
  'booked',
  'blocked',
  'open_play',
  'unavailable',
  'pending_verification',
  'reserved_temporarily',
  'payment_retry',
  'payment_rejected',
  'internal',
] as const;
// Zod drops every other field, including block_reason, which can hold the booker's name.
const Availability = z.object({
  data: z.object({
    courts: z.array(
      z.object({
        court_id: z.number(),
        court_name: z.string(),
        slots: z.array(
          z.object({
            time: z.string().check(z.regex(/^\d{2}:\d{2}$/)),
            status: z.enum(STATUSES),
            price: z.nullable(z.number()),
          }),
        ),
      }),
    ),
  }),
});
// The statuses the site's own CourtGrid knows. 'blocked' covers private events and maintenance.
// A payment being held, checked or retried is someone else's booking, so it counts as booked.
const STATUS: Record<(typeof STATUSES)[number], SlotStatus> = {
  available: 'open',
  booked: 'booked',
  blocked: 'booked',
  open_play: 'booked',
  unavailable: 'closed',
  pending_verification: 'booked',
  reserved_temporarily: 'booked',
  payment_retry: 'booked',
  payment_rejected: 'booked',
  internal: 'booked',
};

export const picklecourt: Reader = {
  id: 'picklecourt',
  kind: 'feed',
  matches: (url) =>
    url.hostname.endsWith('.picklecourt.ph') && url.hostname !== 'api.picklecourt.ph',
  configFromUrl: (url) => ({ origin: url.origin }),

  async fetchDay(venue, date, ctx) {
    const headers = { origin: venue.readerConfig.origin! };
    const facilityId = await memo(ctx, `picklecourt:${headers.origin}`, async () => {
      const biz = await getJson(
        ctx,
        `${API}/businesses`,
        Businesses,
        'picklecourt businesses',
        headers,
      );
      const ids = biz.data.flatMap((b) => b.facilities.map((f) => f.id));
      if (ids.length !== 1)
        throw new ReaderFailure('changed', `picklecourt: expected 1 facility, got ${ids.length}`);
      return ids[0]!;
    });
    const av = await getJson(
      ctx,
      `${API}/availability?facility_id=${facilityId}&date=${date}`,
      Availability,
      'picklecourt availability',
      headers,
    );
    return av.data.courts.map((c): CourtDay => {
      let prev = -1;
      return {
        courtKey: String(c.court_id),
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
            ...(s.price != null && { priceCentavos: pesosToCentavos(s.price) }),
          };
        }),
      };
    });
  },
};
