import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import courts from '../fixtures/pickleconnect/courts.json?raw';
import facility from '../fixtures/pickleconnect/facility.json?raw';
import sessions from '../fixtures/pickleconnect/sessions.json?raw';
import { pickleconnect } from '../../src/readers/pickleconnect';
import { count, fakeCtx, mutate, slotAt, venue } from './helpers';

const url = new URL('https://pickle-connect.com/court_booking.html?slug=pickle-labs');
const v = venue({ readerId: 'pickleconnect', readerConfig: pickleconnect.configFromUrl(url) });
const ctx = (fac = facility) =>
  fakeCtx([
    [/\/facilities\?/, fac],
    [/\/courts\?/, courts],
    [/\/sessions\?/, sessions],
  ]);

describe('pickleconnect reader', () => {
  // The fixtures are the week from 2026-12-22 (Manila).
  beforeEach(() =>
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T08:00:00+08:00') }),
  );
  afterEach(() => vi.useRealTimers());

  it('matches PickleConnect booking links and keeps the slug', () => {
    expect(pickleconnect.matches(url)).toBe(true);
    expect(pickleconnect.configFromUrl(url)).toEqual({ slug: 'pickle-labs' });
    expect(pickleconnect.matches(new URL('https://pickle-connect.com/'))).toBe(false);
  });

  it('marks hours with a confirmed booking as booked, the rest open, with period prices', async () => {
    const days = await pickleconnect.fetchDay(v, '2026-12-22', ctx());
    expect(days.map((d) => [d.courtName, d.slots.length])).toEqual([
      ['Court 1', 24],
      ['Court 2', 24],
    ]);
    expect(count(days, 'booked')).toBe(13);
    expect(slotAt(days, 'Court 2', '2026-12-22T06:00')?.status).toBe('booked');
    expect(slotAt(days, 'Court 1', '2026-12-22T06:00')).toEqual({
      start: '2026-12-22T06:00',
      end: '2026-12-22T07:00',
      status: 'open',
      priceCentavos: 28000, // morning, 4-9
    });
    expect(slotAt(days, 'Court 1', '2026-12-22T23:00')?.end).toBe('2026-12-23T00:00');
    expect(slotAt(days, 'Court 1', '2026-12-22T00:00')?.priceCentavos).toBe(35000);
  });

  it('applies a custom date: shorter hours, and closed hours left out', async () => {
    const c = ctx();
    const eve = await pickleconnect.fetchDay(v, '2026-12-24', c); // closes 22:00
    expect(eve[0]!.slots.at(-1)?.end).toBe('2026-12-24T22:00');
    const xmas = await pickleconnect.fetchDay(v, '2026-12-25', c); // 0-14 closed
    expect(xmas[0]!.slots[0]?.start).toBe('2026-12-25T15:00');
    expect(xmas[0]!.slots).toHaveLength(9);
  });

  it("shows a custom date's blocked hour as closed", async () => {
    const days = await pickleconnect.fetchDay(v, '2026-12-21', ctx());
    expect(slotAt(days, 'Court 1', '2026-12-21T00:00')?.status).toBe('closed');
    expect(slotAt(days, 'Court 1', '2026-12-21T01:00')?.status).not.toBe('closed');
  });

  it('reads the whole week in 3 requests, asking only for booking status', async () => {
    const c = ctx();
    for (let d = 22; d <= 28; d++) await pickleconnect.fetchDay(v, `2026-12-${d}`, c);
    expect(c.seen).toHaveLength(3);
    expect(c.seen.every((s) => s.headers.get('apikey'))).toBe(true);
    const q = c.seen.map((s) => decodeURIComponent(s.url)).join(' ');
    expect(q).toContain('bookings!inner(status)');
    expect(q).toContain('&bookings.status=in.(confirmed,checked_in)');
    expect(q).not.toMatch(/user_id|full_name|profiles|stream_key|select=\*/);
  });

  it('fails as changed on a bundle (slot_groups) it does not model', async () => {
    const fac = mutate(facility, (d) => {
      (
        d as [{ operating_hours: { custom_dates: Record<string, unknown> } }]
      )[0].operating_hours.custom_dates['2026-12-22'] = {
        open: '00:00',
        close: '24:00',
        closed: false,
        slot_groups: [{ id: 'g', court_ids: [], start_hour: 18, end_hour: 22 }],
      };
    });
    await expect(pickleconnect.fetchDay(v, '2026-12-22', ctx(fac))).rejects.toMatchObject({
      kind: 'changed',
    });
  });
});
