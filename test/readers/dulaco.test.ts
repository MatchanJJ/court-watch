import { describe, expect, it } from 'vitest';
import bookings from '../fixtures/dulaco/bookings.json?raw';
import openPlays from '../fixtures/dulaco/open-plays.json?raw';
import venueJson from '../fixtures/dulaco/venue.json?raw';
import { dulaco } from '../../src/readers/dulaco';
import { count, fakeCtx, mutate, slotAt, slotsOf, venue } from './helpers';

const url = new URL('https://reserve-supremecourt.com');
const v = venue({ readerId: 'dulaco', readerConfig: dulaco.configFromUrl(url) });
const ctx = (over: { venue?: string; bookings?: string; openPlays?: string } = {}) =>
  fakeCtx([
    [/\/api\/venue/, over.venue ?? venueJson],
    [/\/api\/bookings\?date=2026-12-22/, over.bookings ?? bookings],
    [/\/api\/open-plays\?startDate=2026-12-22&endDate=2026-12-22/, over.openPlays ?? openPlays],
  ]);

describe('dulaco reader', () => {
  it('matches known DulaCo venue domains', () => {
    expect(dulaco.matches(url)).toBe(true);
    expect(dulaco.matches(new URL('https://example.com'))).toBe(false);
    expect(v.readerConfig).toEqual({ origin: 'https://reserve-supremecourt.com' });
  });

  it('derives 28 pickleball courts, open 24 hours, minus bookings and open play', async () => {
    const days = await dulaco.fetchDay(v, '2026-12-22', ctx());
    expect(days).toHaveLength(28);
    expect(days.some((d) => d.courtName.startsWith('TABLE'))).toBe(false);
    expect(slotsOf(days)).toHaveLength(28 * 24);
    expect(count(days, 'booked')).toBe(88);
    expect(slotAt(days, 'Court 9', '2026-12-22T21:00')?.status).toBe('booked');
    expect(slotAt(days, 'Court 1', '2026-12-22T02:00')?.status).toBe('booked'); // open play
    expect(slotAt(days, 'Court 1', '2026-12-22T08:00')).toEqual({
      start: '2026-12-22T08:00',
      end: '2026-12-22T09:00',
      status: 'open',
      priceCentavos: 20000,
    });
    expect(slotAt(days, 'Court 7', '2026-12-22T23:00')?.priceCentavos).toBe(30000); // peak hour
  });

  it('loads the venue once per run and never keeps customer details', async () => {
    const c = ctx();
    const days = await dulaco.fetchDay(v, '2026-12-22', c);
    await dulaco.fetchDay(v, '2026-12-22', c);
    expect(c.seen.filter((s) => s.url.includes('/api/venue'))).toHaveLength(1);
    expect(JSON.stringify(days)).not.toMatch(/customer|redacted|@/i);
  });

  it('closes maintenance blocks and ignores cancelled bookings', async () => {
    const c9 = JSON.parse(venueJson).courts.find((c: { name: string }) => c.name === 'Court 9').id;
    const withBlock = mutate(venueJson, (d) => {
      (d as { maintenanceBlocks: unknown[] }).maintenanceBlocks.push({
        court_id: c9,
        block_date: '2026-12-22',
        start_hour: 10,
        end_hour: 12,
      });
    });
    const cancelled = mutate(bookings, (d) => {
      for (const b of (d as { bookings: { status: string }[] }).bookings) b.status = 'CANCELLED';
    });
    const days = await dulaco.fetchDay(
      v,
      '2026-12-22',
      ctx({ venue: withBlock, bookings: cancelled }),
    );
    expect(slotAt(days, 'Court 9', '2026-12-22T10:00')?.status).toBe('closed');
    expect(slotAt(days, 'Court 9', '2026-12-22T21:00')?.status).toBe('open');
  });

  it('checks the shape of maintenance blocks on the date read, and ignores other dates', async () => {
    const block = (date: string) =>
      mutate(venueJson, (d) => {
        (d as { maintenanceBlocks: unknown[] }).maintenanceBlocks.push({
          court_id: 'x',
          block_date: date,
          start_hour: 'ten',
        });
      });
    await expect(
      dulaco.fetchDay(v, '2026-12-22', ctx({ venue: block('2026-12-22') })),
    ).rejects.toMatchObject({ kind: 'changed' });
    await expect(
      dulaco.fetchDay(v, '2026-12-22', ctx({ venue: block('2026-11-01') })),
    ).resolves.toHaveLength(28);
  });

  it('fails as changed on holiday overrides, closed gaps or tournament blocks it does not model', async () => {
    const holiday = mutate(venueJson, (d) => {
      (d as { holidayOverrides: unknown[] }).holidayOverrides.push({
        date: '2026-12-22',
        closed: true,
      });
    });
    await expect(dulaco.fetchDay(v, '2026-12-22', ctx({ venue: holiday }))).rejects.toMatchObject({
      kind: 'changed',
    });
    const gaps = mutate(venueJson, (d) => {
      for (const s of (d as { schedules: { closed_gaps: unknown }[] }).schedules)
        s.closed_gaps = [{ start: 3, end: 5 }];
    });
    await expect(dulaco.fetchDay(v, '2026-12-22', ctx({ venue: gaps }))).rejects.toMatchObject({
      kind: 'changed',
    });
    const tb = mutate(bookings, (d) => {
      (d as { tournamentBlocks: unknown[] }).tournamentBlocks.push({ date: '2026-12-22' });
    });
    await expect(dulaco.fetchDay(v, '2026-12-22', ctx({ bookings: tb }))).rejects.toMatchObject({
      kind: 'changed',
    });
  });
});
