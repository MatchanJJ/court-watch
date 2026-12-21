import { describe, expect, it } from 'vitest';
import calendar from '../fixtures/rezerv/timeslot-calendar.json?raw';
import { rezerv } from '../../src/readers/rezerv';
import { count, fakeCtx, mutate, slotAt, venue } from './helpers';

const link = new URL(
  'https://dinksidepanabo.rezerv.co/appointment-booking?apptId=71f9945e-b73d-4814-83ee-97d16683815a&locationId=a8bab8b5-82e6-4908-9728-64a82082757a',
);
const v = venue({ readerId: 'rezerv', readerConfig: rezerv.configFromUrl(link) });
const ctx = (body = calendar) => fakeCtx([[/timeslot_calendar\?.*apptDate=2026-12-22$/, body]]);

describe('rezerv reader', () => {
  it('reads the venue from the Court Availability link', () => {
    expect(rezerv.matches(link)).toBe(true);
    expect(v.readerConfig).toEqual({
      origin: 'https://dinksidepanabo.rezerv.co',
      apptId: '71f9945e-b73d-4814-83ee-97d16683815a',
      locationId: 'a8bab8b5-82e6-4908-9728-64a82082757a',
    });
  });

  it('refuses a home-page link, which has no appointment ids', () => {
    expect(() => rezerv.configFromUrl(new URL('https://dinksidepanabo.rezerv.co'))).toThrow(
      /Court Availability/,
    );
  });

  it('sends the Origin header the API needs', async () => {
    const c = ctx();
    await rezerv.fetchDay(v, '2026-12-22', c);
    expect(c.seen[0]!.headers.get('origin')).toBe('https://dinksidepanabo.rezerv.co');
  });

  it('turns the fixture into 6 courts, 08:00 to midnight', async () => {
    const days = await rezerv.fetchDay(v, '2026-12-22', ctx());
    expect(days).toHaveLength(6);
    expect(count(days, 'open')).toBe(72);
    expect(count(days, 'booked')).toBe(24);
    expect(slotAt(days, 'Court 1', '2026-12-22T19:00')?.status).toBe('booked');
    expect(slotAt(days, 'Court 1', '2026-12-22T23:00')).toEqual({
      start: '2026-12-22T23:00',
      end: '2026-12-23T00:00',
      status: 'open',
      priceCentavos: 33000,
    });
  });

  it('maps Closed to closed', async () => {
    const closed = mutate(calendar, (d) => {
      (
        d as { data: { resourceSlots: { slots: { status: string }[] }[] } }
      ).data.resourceSlots[0]!.slots[0]!.status = 'Closed';
    });
    const days = await rezerv.fetchDay(v, '2026-12-22', ctx(closed));
    expect(slotAt(days, 'Court 1', '2026-12-22T08:00')?.status).toBe('closed');
  });

  it('fails as changed on an error envelope or unknown status', async () => {
    const envelope = JSON.stringify({ code: 500, message: 'An error has occurred.', data: 'x' });
    await expect(rezerv.fetchDay(v, '2026-12-22', ctx(envelope))).rejects.toMatchObject({
      kind: 'changed',
    });
    const odd = mutate(calendar, (d) => {
      (
        d as { data: { resourceSlots: { slots: { status: string }[] }[] } }
      ).data.resourceSlots[0]!.slots[0]!.status = 'Waitlist';
    });
    await expect(rezerv.fetchDay(v, '2026-12-22', ctx(odd))).rejects.toMatchObject({
      kind: 'changed',
    });
  });
});
