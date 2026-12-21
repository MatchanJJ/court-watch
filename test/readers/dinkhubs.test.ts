import { describe, expect, it } from 'vitest';
import availability from '../fixtures/dinkhubs/availability.json?raw';
import courts from '../fixtures/dinkhubs/courts.json?raw';
import { dinkhubs } from '../../src/readers/dinkhubs';
import { count, fakeCtx, mutate, slotAt, venue } from './helpers';

const url = new URL('https://picklezonepanabo.dinkhubs.com');
const v = venue({ readerId: 'dinkhubs', readerConfig: dinkhubs.configFromUrl(url) });
const routes = (avail = availability) =>
  fakeCtx([
    [/\/api\/courts$/, courts],
    [/\/api\/reservations\/availability\?date=2026-12-22$/, avail],
  ]);

describe('dinkhubs reader', () => {
  it('matches DinkHubs links and keeps the origin', () => {
    expect(dinkhubs.matches(url)).toBe(true);
    expect(dinkhubs.matches(new URL('https://dinksidepanabo.rezerv.co'))).toBe(false);
    expect(v.readerConfig).toEqual({ origin: 'https://picklezonepanabo.dinkhubs.com' });
  });

  it('turns the fixture into 5 courts of hourly slots', async () => {
    const days = await dinkhubs.fetchDay(v, '2026-12-22', routes());
    expect(days.map((d) => d.courtName)).toEqual([
      'COURT 1(OPEN COURT)',
      'COURT 2(OPEN COURT)',
      'COURT 3(OPEN COURT)',
      'COURT 4(COVERED COURT)',
      'COURT 5(COVERED COURT)',
    ]);
    expect(count(days, 'open')).toBe(81);
    expect(count(days, 'booked')).toBe(14);
    expect(slotAt(days, 'COURT 3(OPEN COURT)', '2026-12-22T19:00')).toEqual({
      start: '2026-12-22T19:00',
      end: '2026-12-22T20:00',
      status: 'booked',
      priceCentavos: 20000,
    });
    // The last slot ends at midnight, which is the next calendar date.
    expect(slotAt(days, 'COURT 5(COVERED COURT)', '2026-12-22T23:00')?.end).toBe(
      '2026-12-23T00:00',
    );
  });

  it('treats Blocked (a held reservation) as booked', async () => {
    const held = mutate(availability, (d) => ((d as { status: string }[])[0]!.status = 'Blocked'));
    const days = await dinkhubs.fetchDay(v, '2026-12-22', routes(held));
    expect(slotAt(days, 'COURT 1(OPEN COURT)', '2026-12-22T05:00')?.status).toBe('booked');
  });

  it('fails as changed on an unknown slot status', async () => {
    const bad = mutate(availability, (d) => ((d as { status: string }[])[0]!.status = 'Reserved'));
    await expect(dinkhubs.fetchDay(v, '2026-12-22', routes(bad))).rejects.toMatchObject({
      kind: 'changed',
      // A readable reason for /admin (zod/mini has no messages unless English is loaded).
      message: expect.stringMatching(/Invalid option: expected one of .* at 0\.status/),
    });
  });

  it('fails as changed when a slot names a court it does not list', async () => {
    const bad = mutate(availability, (d) => ((d as { courtId: number }[])[0]!.courtId = 999));
    await expect(dinkhubs.fetchDay(v, '2026-12-22', routes(bad))).rejects.toMatchObject({
      kind: 'changed',
    });
  });
});
