import { describe, expect, it } from 'vitest';
import booked from '../fixtures/dinkpoint/booked-slots.json?raw';
import courts from '../fixtures/dinkpoint/courts.json?raw';
import hours from '../fixtures/dinkpoint/operating-hours.json?raw';
import overrides from '../fixtures/dinkpoint/overrides.json?raw';
import { dinkpoint } from '../../src/readers/dinkpoint';
import { count, fakeCtx, mutate, slotAt, venue } from './helpers';

const url = new URL('https://dinkpointpanabo.com/book');
const v = venue({ readerId: 'dinkpoint', readerConfig: dinkpoint.configFromUrl(url) });
const COURT1 = 'a132b6e3-38d4-43c5-b6b4-c391201069a9';
const routes = (o: Partial<Record<'booked' | 'overrides' | 'hours', string>> = {}) =>
  fakeCtx([
    [/\/rest\/v1\/courts\?/, courts],
    [/get_booked_slots_with_status\?p_booking_date=2026-12-23$/, o.booked ?? booked],
    [/\/api\/court-availability\?date=2026-12-23$/, o.overrides ?? overrides],
    [/\/api\/operating-hours\?date=2026-12-23$/, o.hours ?? hours],
  ]);

describe('dinkpoint reader', () => {
  it('matches the Dink Point site only', () => {
    expect(dinkpoint.matches(url)).toBe(true);
    expect(dinkpoint.matches(new URL('https://dinkpoint.example.com'))).toBe(false);
  });

  it('builds 6 courts from 6 AM to midnight, booked from the booked-slots feed', async () => {
    const ctx = routes();
    const days = await dinkpoint.fetchDay(v, '2026-12-23', ctx);
    expect(days.map((d) => d.courtName)).toEqual([
      'Court 1',
      'Court 2',
      'Court 3',
      'Court 4',
      'Court 5',
      'Court 6',
    ]);
    expect(days[0]!.slots).toHaveLength(18); // 06:00 to 23:00, closes 00:00
    expect(count(days, 'booked')).toBe(9);
    expect(count(days, 'open')).toBe(99);
    expect(slotAt(days, 'Court 1', '2026-12-23T20:00')).toEqual({
      start: '2026-12-23T20:00',
      end: '2026-12-23T21:00',
      status: 'booked',
      priceCentavos: 26000,
    });
    expect(slotAt(days, 'Court 3', '2026-12-23T09:00')?.priceCentavos).toBe(21000);
    expect(slotAt(days, 'Court 6', '2026-12-23T23:00')?.end).toBe('2026-12-24T00:00');
    expect(ctx.seen[0]!.headers.get('apikey')).toMatch(/^sb_publishable_/);
  });

  it('applies overrides and late hours like the site does', async () => {
    const o = JSON.stringify({
      overrides: [
        {
          court_id: COURT1,
          booking_date: '2026-12-23',
          start_time: '06:00:00',
          status: 'unavailable',
        },
        {
          court_id: COURT1,
          booking_date: '2026-12-23',
          start_time: '07:00:00',
          status: 'open_play',
        },
        // An "available" override does not hide a real booking (same as the site).
        {
          court_id: COURT1,
          booking_date: '2026-12-23',
          start_time: '20:00:00',
          status: 'available',
        },
      ],
    });
    const late = JSON.stringify({
      operatingHours: { open_time: '06:00:00', close_time: '02:00:00', is_open: true },
    });
    const days = await dinkpoint.fetchDay(v, '2026-12-23', routes({ overrides: o, hours: late }));
    expect(slotAt(days, 'Court 1', '2026-12-23T06:00')?.status).toBe('closed');
    expect(slotAt(days, 'Court 1', '2026-12-23T07:00')?.status).toBe('booked');
    expect(slotAt(days, 'Court 1', '2026-12-23T20:00')?.status).toBe('booked');
    // 1 AM belongs to the night of the 23rd, on the 24th's calendar date.
    expect(slotAt(days, 'Court 1', '2026-12-24T01:00')).toMatchObject({
      end: '2026-12-24T02:00',
      priceCentavos: 26000,
    });
  });

  it('shows no slots on a closed day, and fails as changed on an unknown booking status', async () => {
    const shut = JSON.stringify({
      operatingHours: { open_time: '06:00:00', close_time: '00:00:00', is_open: false },
    });
    const closed = await dinkpoint.fetchDay(v, '2026-12-23', routes({ hours: shut }));
    expect(closed.every((d) => d.slots.length === 0)).toBe(true);
    const odd = mutate(booked, (d) => {
      (d as { status: string }[])[0]!.status = 'cancelled';
    });
    await expect(
      dinkpoint.fetchDay(v, '2026-12-23', routes({ booked: odd })),
    ).rejects.toMatchObject({ kind: 'changed' });
  });
});
