import * as z from 'zod/mini';
import { getJson } from './http';
import { localAt, pesosToCentavos } from './time';
import { ReaderFailure, type Reader, type SlotStatus } from './types';

// docs/recon.md: Dinkside Panabo — rezerv
const API = 'https://customer-api.rezerv.co/v3/appt-schedule/timeslot_calendar';
// .NET TimeSpan: 'HH:MM:SS' or 'D.HH:MM:SS' ('1.00:00:00' is midnight at the end of the day).
const TimeSpan = z.string().check(z.regex(/^(\d+\.)?\d{2}:\d{2}:\d{2}$/));
const Calendar = z.object({
  code: z.literal(0),
  data: z.object({
    appointmentDate: z.string(),
    resourceSlots: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        slots: z.array(
          z.object({
            startTime: TimeSpan,
            endTime: TimeSpan,
            price: z.nullable(z.number()),
            status: z.enum(['Available', 'Unavailable', 'Closed']),
          }),
        ),
      }),
    ),
  }),
});
const STATUS: Record<'Available' | 'Unavailable' | 'Closed', SlotStatus> = {
  Available: 'open',
  Unavailable: 'booked',
  Closed: 'closed',
};

function minutes(span: string): number {
  const [days, hms] = span.includes('.') ? span.split('.') : ['0', span];
  const [h, m] = hms!.split(':').map(Number);
  return Number(days) * 1440 + h! * 60 + m!;
}

export const rezerv: Reader = {
  id: 'rezerv',
  kind: 'feed',
  matches: (url) =>
    url.hostname.endsWith('.rezerv.co') && url.hostname !== 'customer-api.rezerv.co',
  configFromUrl(url) {
    const apptId = url.searchParams.get('apptId');
    const locationId = url.searchParams.get('locationId');
    if (!apptId || !locationId)
      throw new Error(
        'Paste the venue\'s "Court Availability" link (it has apptId and locationId).',
      );
    return { origin: url.origin, apptId, locationId };
  },

  async fetchDay(venue, date, ctx) {
    const { origin, apptId, locationId } = venue.readerConfig;
    const url = `${API}?apptId=${apptId}&locationId=${locationId}&apptDate=${date}`;
    // The API picks the business from the Origin header; without it it answers 500.
    const cal = await getJson(ctx, url, Calendar, 'rezerv calendar', {
      origin: origin!,
      referer: `${origin}/`,
    });
    if (cal.data.appointmentDate !== date)
      throw new ReaderFailure('changed', `rezerv: asked ${date}, got ${cal.data.appointmentDate}`);
    return cal.data.resourceSlots.map((r) => ({
      courtKey: r.id,
      courtName: r.name,
      slots: r.slots.map((s) => ({
        start: localAt(date, minutes(s.startTime)),
        end: localAt(date, minutes(s.endTime)),
        status: STATUS[s.status],
        ...(s.price != null && { priceCentavos: pesosToCentavos(s.price) }),
      })),
    }));
  },
};
