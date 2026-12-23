import { describe, expect, it } from 'vitest';
import availability from '../fixtures/picklecourt/availability.json?raw';
import businesses from '../fixtures/picklecourt/businesses.json?raw';
import { picklecourt } from '../../src/readers/picklecourt';
import { count, fakeCtx, mutate, slotAt, venue } from './helpers';

const url = new URL('https://pick-a-ballzone.picklecourt.ph/book');
const v = venue({ readerId: 'picklecourt', readerConfig: picklecourt.configFromUrl(url) });
const routes = (avail = availability, biz = businesses) =>
  fakeCtx([
    [/\/api\/businesses$/, biz],
    [/\/api\/availability\?facility_id=27&date=2026-12-22$/, avail],
  ]);

describe('picklecourt reader', () => {
  it('matches PickleCourt venue sites and keeps the origin', () => {
    expect(picklecourt.matches(url)).toBe(true);
    expect(picklecourt.matches(new URL('https://api.picklecourt.ph'))).toBe(false);
    expect(v.readerConfig).toEqual({ origin: 'https://pick-a-ballzone.picklecourt.ph' });
  });

  it('finds the facility from the venue origin, then reads its courts', async () => {
    const ctx = routes();
    const days = await picklecourt.fetchDay(v, '2026-12-22', ctx);
    expect(days.map((d) => d.courtName)).toEqual(['Court # 1', 'Court # 2']);
    expect(count(days, 'open')).toBe(24);
    expect(count(days, 'booked')).toBe(8); // 6 blocked (private event) + 2 booked
    expect(slotAt(days, 'Court # 1', '2026-12-22T08:00')).toEqual({
      start: '2026-12-22T08:00',
      end: '2026-12-22T09:00',
      status: 'booked',
      priceCentavos: 20000,
    });
    expect(slotAt(days, 'Court # 2', '2026-12-22T23:00')).toMatchObject({
      end: '2026-12-23T00:00',
      status: 'open',
      priceCentavos: 25000,
    });
    // Every request names the venue by Origin; that is how the API picks it.
    expect(ctx.seen.map((s) => s.headers.get('origin'))).toEqual([
      'https://pick-a-ballzone.picklecourt.ph',
      'https://pick-a-ballzone.picklecourt.ph',
    ]);
    // The booker's name in block_reason never reaches the output.
    expect(JSON.stringify(days)).not.toContain('redacted');
  });

  it('maps open play and unavailable', async () => {
    const body = mutate(availability, (d) => {
      const s = (d as { data: { courts: { slots: { status: string }[] }[] } }).data.courts[0]!
        .slots;
      s[3]!.status = 'open_play';
      s[4]!.status = 'unavailable';
    });
    const days = await picklecourt.fetchDay(v, '2026-12-22', routes(body));
    expect(slotAt(days, 'Court # 1', '2026-12-22T11:00')?.status).toBe('booked');
    expect(slotAt(days, 'Court # 1', '2026-12-22T12:00')?.status).toBe('closed');
  });

  it.each([
    'pending_verification',
    'reserved_temporarily',
    'payment_retry',
    'payment_rejected',
    'internal',
  ])('counts %s as booked', async (status) => {
    const body = mutate(availability, (d) => {
      (
        d as { data: { courts: { slots: { status: string }[] }[] } }
      ).data.courts[0]!.slots[3]!.status = status;
    });
    const days = await picklecourt.fetchDay(v, '2026-12-22', routes(body));
    expect(slotAt(days, 'Court # 1', '2026-12-22T11:00')?.status).toBe('booked');
  });

  it('fails as changed on an unknown status or an ambiguous facility', async () => {
    const odd = mutate(availability, (d) => {
      (
        d as { data: { courts: { slots: { status: string }[] }[] } }
      ).data.courts[0]!.slots[0]!.status = 'reserved';
    });
    await expect(picklecourt.fetchDay(v, '2026-12-22', routes(odd))).rejects.toMatchObject({
      kind: 'changed',
    });
    const two = mutate(businesses, (d) => {
      (d as { data: { facilities: { id: number }[] }[] }).data[0]!.facilities.push({ id: 99 });
    });
    await expect(
      picklecourt.fetchDay(v, '2026-12-22', routes(availability, two)),
    ).rejects.toMatchObject({ kind: 'changed' });
  });
});
