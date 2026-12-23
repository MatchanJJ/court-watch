import { describe, expect, it } from 'vitest';
import availability from '../fixtures/paddletop/availability.json?raw';
import { paddletop } from '../../src/readers/paddletop';
import { count, fakeCtx, mutate, slotAt, venue } from './helpers';

const url = new URL('https://paddle-top-website.pages.dev/');
const v = venue({ readerId: 'paddletop', readerConfig: paddletop.configFromUrl(url) });
const routes = (body = availability) => fakeCtx([[/rpc\/get_court_availability$/, body]]);

describe('paddletop reader', () => {
  it('matches the Paddle Top site only', () => {
    expect(paddletop.matches(url)).toBe(true);
    expect(paddletop.matches(new URL('https://other.pages.dev'))).toBe(false);
  });

  it('turns the fixture into 4 courts of hourly slots with prices', async () => {
    const ctx = routes();
    const days = await paddletop.fetchDay(v, '2026-12-22', ctx);
    expect(days.map((d) => d.courtName)).toEqual(['Court 1', 'Court 2', 'Court 3', 'Court 4']);
    expect(count(days, 'open')).toBe(61);
    expect(count(days, 'booked')).toBe(3);
    expect(slotAt(days, 'Court 1', '2026-12-22T19:00')).toEqual({
      start: '2026-12-22T19:00',
      end: '2026-12-22T20:00',
      status: 'booked',
      priceCentavos: 30000,
    });
    expect(slotAt(days, 'Court 2', '2026-12-22T08:00')?.priceCentavos).toBe(20000);
    // The last slot ends at midnight, which is the next calendar date.
    expect(slotAt(days, 'Court 4', '2026-12-22T23:00')?.end).toBe('2026-12-23T00:00');
    // One POST for the date, with the site's public key.
    expect(ctx.seen).toHaveLength(1);
    expect(ctx.seen[0]!.headers.get('apikey')).toMatch(/^sb_publishable_/);
  });

  it('maps held as booked, past and closed as closed', async () => {
    const body = mutate(availability, (d) => {
      const slots = (d as { courts: { slots: { status: string }[] }[] }).courts[0]!.slots;
      slots[0]!.status = 'past';
      slots[1]!.status = 'held';
      slots[2]!.status = 'closed';
    });
    const days = await paddletop.fetchDay(v, '2026-12-22', routes(body));
    expect(slotAt(days, 'Court 1', '2026-12-22T08:00')?.status).toBe('closed');
    expect(slotAt(days, 'Court 1', '2026-12-22T09:00')?.status).toBe('booked');
    expect(slotAt(days, 'Court 1', '2026-12-22T10:00')?.status).toBe('closed');
  });

  it('fails as changed on an unknown status or when booking is switched off', async () => {
    const odd = mutate(availability, (d) => {
      (d as { courts: { slots: { status: string }[] }[] }).courts[0]!.slots[0]!.status = 'reserved';
    });
    await expect(paddletop.fetchDay(v, '2026-12-22', routes(odd))).rejects.toMatchObject({
      kind: 'changed',
    });
    const off = JSON.stringify({
      configured: false,
      message: 'Online booking is not configured yet.',
    });
    await expect(paddletop.fetchDay(v, '2026-12-22', routes(off))).rejects.toMatchObject({
      kind: 'changed',
    });
  });
});
