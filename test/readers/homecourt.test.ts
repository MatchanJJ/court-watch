import { describe, expect, it } from 'vitest';
import page from '../fixtures/homecourt/booking.html?raw';
import { homecourt } from '../../src/readers/homecourt';
import { count, fakeCtx, slotAt, slotsOf, venue } from './helpers';

const url = new URL('https://www.homecourtpicklehouse.com/booking');
const v = venue({ readerId: 'homecourt', readerConfig: homecourt.configFromUrl(url) });
const ctx = (html = page) => fakeCtx([[/homecourtpicklehouse\.com\/booking$/, html]]);

describe('homecourt reader', () => {
  it('matches the HomeCourt site only', () => {
    expect(homecourt.matches(url)).toBe(true);
    expect(homecourt.matches(new URL('https://homecourtpicklehouse.com/booking'))).toBe(true);
    expect(homecourt.matches(new URL('https://example.com/booking'))).toBe(false);
  });

  it('turns the fixture into 7 courts, 4 AM to 2 AM', async () => {
    const days = await homecourt.fetchDay(v, '2026-12-22', ctx());
    expect(days.map((d) => d.courtName)).toEqual([
      'Court 1',
      'Court 2',
      'Court 3',
      'Court 4',
      'Court 5',
      'Court 6',
      'Court 7',
    ]);
    expect(slotsOf(days)).toHaveLength(7 * 22);
    expect(count(days, 'booked')).toBe(8);
    expect(slotAt(days, 'Court 3', '2026-12-22T18:00')?.status).toBe('booked');
    expect(slotAt(days, 'Court 3', '2026-12-22T22:00')?.status).toBe('open');
    expect(slotAt(days, 'Court 1', '2026-12-22T04:00')?.priceCentavos).toBe(25000);
    expect(slotAt(days, 'Court 1', '2026-12-22T13:00')?.priceCentavos).toBe(30000);
    // 1-2 AM belongs to the 22nd's business day and carries the next date.
    expect(slotAt(days, 'Court 1', '2026-12-23T01:00')).toEqual({
      start: '2026-12-23T01:00',
      end: '2026-12-23T02:00',
      status: 'open',
      priceCentavos: 35000,
    });
  });

  it('marks pending bookings as booked, as the site does', async () => {
    const pending = page.replace(
      '\\u0022court_id\\u0022:3,\\u0022booking_date\\u0022:\\u00222026-12-22\\u0022,\\u0022start_time\\u0022:\\u002218:00:00\\u0022,\\u0022end_time\\u0022:\\u002219:00:00\\u0022,\\u0022booking_status\\u0022:\\u0022Confirmed',
      '\\u0022court_id\\u0022:3,\\u0022booking_date\\u0022:\\u00222026-12-22\\u0022,\\u0022start_time\\u0022:\\u002218:00:00\\u0022,\\u0022end_time\\u0022:\\u002219:00:00\\u0022,\\u0022booking_status\\u0022:\\u0022Pending Verification',
    );
    expect(pending).not.toBe(page);
    const days = await homecourt.fetchDay(v, '2026-12-22', ctx(pending));
    expect(slotAt(days, 'Court 3', '2026-12-22T18:00')?.status).toBe('booked');
  });

  it('loads the page once per run for several dates', async () => {
    const c = ctx();
    await homecourt.fetchDay(v, '2026-12-22', c);
    await homecourt.fetchDay(v, '2026-12-23', c);
    expect(c.seen).toHaveLength(1);
  });

  it('fails as changed when the embedded data is gone', async () => {
    await expect(
      homecourt.fetchDay(v, '2026-12-22', ctx('<html>new site</html>')),
    ).rejects.toMatchObject({
      kind: 'changed',
    });
    const odd = page.replace(/Confirmed/g, 'Reserved');
    await expect(homecourt.fetchDay(v, '2026-12-22', ctx(odd))).rejects.toMatchObject({
      kind: 'changed',
    });
  });
});
