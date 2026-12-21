import * as z from 'zod/mini';
import { getJson } from './http';
import { pesosToCentavos } from './time';
import { ReaderFailure, type CourtDay, type Reader, type SlotStatus } from './types';

// docs/recon.md: Pickle Zone Panabo — dinkhubs
const Courts = z.array(
  z.object({ id: z.number(), name: z.string(), pricePerHour: z.nullable(z.number()) }),
);
const Availability = z.array(
  z.object({
    courtId: z.number(),
    startTime: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)),
    endTime: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)),
    status: z.enum(['Available', 'Booked', 'Blocked']),
  }),
);
// 'Blocked' slots carry a transaction id: held for a reservation in progress (seen live 2026-12-23).
const STATUS: Record<'Available' | 'Booked' | 'Blocked', SlotStatus> = {
  Available: 'open',
  Booked: 'booked',
  Blocked: 'booked',
};

export const dinkhubs: Reader = {
  id: 'dinkhubs',
  kind: 'feed',
  matches: (url) => url.hostname.endsWith('.dinkhubs.com'),
  configFromUrl: (url) => ({ origin: url.origin }),

  async fetchDay(venue, date, ctx) {
    const origin = venue.readerConfig.origin;
    const courts = await getJson(ctx, `${origin}/api/courts`, Courts, 'dinkhubs courts');
    const slots = await getJson(
      ctx,
      `${origin}/api/reservations/availability?date=${date}`,
      Availability,
      'dinkhubs availability',
    );
    const days = new Map<number, CourtDay>(
      courts.map((c) => [c.id, { courtKey: String(c.id), courtName: c.name, slots: [] }]),
    );
    const price = new Map(courts.map((c) => [c.id, c.pricePerHour]));
    for (const s of slots) {
      const day = days.get(s.courtId);
      if (!day) throw new ReaderFailure('changed', `dinkhubs: slot for unknown court ${s.courtId}`);
      const p = price.get(s.courtId);
      day.slots.push({
        start: s.startTime.slice(0, 16),
        end: s.endTime.slice(0, 16),
        status: STATUS[s.status],
        ...(p != null && { priceCentavos: pesosToCentavos(p) }),
      });
    }
    return [...days.values()];
  },
};
