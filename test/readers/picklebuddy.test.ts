import { afterEach, describe, expect, it, vi } from 'vitest';
import blockedDays from '../fixtures/picklebuddy/blocked-days.json?raw';
import holds from '../fixtures/picklebuddy/booking-holds.json?raw';
import bookings from '../fixtures/picklebuddy/bookings.json?raw';
import company from '../fixtures/picklebuddy/company.json?raw';
import customHours from '../fixtures/picklebuddy/court-custom-hours.json?raw';
import courts from '../fixtures/picklebuddy/courts.json?raw';
import openPlay from '../fixtures/picklebuddy/open-play-sessions.json?raw';
import slotBlocks from '../fixtures/picklebuddy/slot-blocks.json?raw';
import tournaments from '../fixtures/picklebuddy/tournaments.json?raw';
import { picklebuddy } from '../../src/readers/picklebuddy';
import { count, fakeCtx, slotAt, slotsOf, venue, type Route } from './helpers';

const url = new URL('https://atparena.playpicklebuddy.com');
const v = venue({ readerId: 'picklebuddy', readerConfig: picklebuddy.configFromUrl(url) });
const C1 = 'COURT 1 | INDOOR';
const C4 = 'COURT 4 | OUTDOOR';

function ctx(over: Partial<Record<string, string>> = {}) {
  const f = {
    company,
    courts,
    bookings,
    holds,
    openPlay,
    blockedDays,
    customHours,
    tournaments,
    slotBlocks,
    ...over,
  };
  const r: Route[] = [
    [/\/companies\?/, f.company],
    [/\/courts\?/, f.courts],
    [/\/bookings\?/, f.bookings],
    [/\/booking_holds\?/, f.holds],
    [/\/open_play_sessions\?/, f.openPlay],
    [/\/blocked_days\?/, f.blockedDays],
    [/\/court_custom_hours\?/, f.customHours],
    [/\/tournaments\?/, f.tournaments],
    [/\/settings\?/, f.slotBlocks],
  ];
  return fakeCtx(r);
}

describe('picklebuddy reader', () => {
  afterEach(() => vi.useRealTimers());

  it('matches PickleBuddy links and keeps the slug', () => {
    expect(picklebuddy.matches(url)).toBe(true);
    expect(v.readerConfig).toEqual({ slug: 'atparena' });
  });

  it('derives 4 courts, 6 AM to 11 PM, from schedule minus bookings', async () => {
    const days = await picklebuddy.fetchDay(v, '2026-12-22', ctx());
    expect(days).toHaveLength(4);
    expect(slotsOf(days)).toHaveLength(4 * 17);
    expect(count(days, 'booked')).toBe(15);
    expect(slotAt(days, C1, '2026-12-22T08:00')?.status).toBe('booked');
    expect(slotAt(days, C1, '2026-12-22T10:00')).toEqual({
      start: '2026-12-22T10:00',
      end: '2026-12-22T11:00',
      status: 'open',
      priceCentavos: 20000,
    });
    expect(slotAt(days, C4, '2026-12-22T19:00')?.priceCentavos).toBe(30000);
    expect(slotAt(days, C1, '2026-12-22T22:00')?.status).toBe('booked');
  });

  it('sends the public key on every request, narrowed to this company and a week', async () => {
    const c = ctx();
    await picklebuddy.fetchDay(v, '2026-12-22', c);
    for (const s of c.seen) expect(s.headers.get('apikey')).toMatch(/^sb_publishable_/);
    const b = c.seen.find((s) => s.url.includes('/bookings?'))!.url;
    expect(decodeURIComponent(b)).toMatch(/booking_date=gte\.[\d-]+&booking_date=lte\.[\d-]+/);
    expect(decodeURIComponent(b)).toContain('company_id=eq.98805633-336e-4d66-b33c-4dbc9ddbb797');
  });

  it('blocks holds, open play, tournaments and slot blocks', async () => {
    const id = JSON.parse(courts)[3].id as string;
    const days = await picklebuddy.fetchDay(
      v,
      '2026-12-22',
      ctx({
        holds: JSON.stringify([{ court_id: id, hour: 6, date: '2026-12-22' }]),
        openPlay: JSON.stringify([
          {
            court_id: null,
            court_ids: [id],
            start_hour: 7,
            end_hour: 9,
            is_overnight: false,
            status: 'open',
            session_date: '2026-12-22',
          },
        ]),
        tournaments: JSON.stringify([
          {
            court_ids: [id],
            block_booking: true,
            block_start: 12,
            block_end: 14,
            start_date: '2026-12-22',
            end_date: '2026-12-22',
            status: 'upcoming',
          },
        ]),
        slotBlocks: JSON.stringify([
          { key: 'feature_slot_block', value: 'on' },
          {
            key: 'slot_blocks',
            value: JSON.stringify([
              { from: '2026-12-22', to: '2026-12-22', courts: [], s: 21, e: 23 },
            ]),
          },
        ]),
      }),
    );
    expect(
      ['06:00', '07:00', '08:00', '12:00', '13:00'].map(
        (h) => slotAt(days, C4, `2026-12-22T${h}`)?.status,
      ),
    ).toEqual(['booked', 'booked', 'booked', 'booked', 'booked']);
    expect(slotAt(days, C4, '2026-12-22T09:00')?.status).toBe('open');
    expect(slotAt(days, C4, '2026-12-22T21:00')?.status).toBe('closed');
    expect(slotAt(days, C1, '2026-12-22T21:00')?.status).toBe('closed');
  });

  it('reads a week once per check and splits it by date', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T08:00:00+08:00') });
    const other = (rows: string, d: string) =>
      JSON.stringify(
        (JSON.parse(rows) as Record<string, unknown>[]).map((r) => ({ ...r, booking_date: d })),
      );
    // The 22nd's bookings plus the same again on the 23rd: each day sees only its own.
    const both = JSON.stringify([
      ...JSON.parse(bookings),
      ...JSON.parse(other(bookings, '2026-12-23')),
    ]);
    const custom = JSON.stringify([{ court_id: 'x', date: '2026-12-24', open_hour: 8 }]);
    const c = ctx({ bookings: both, customHours: custom });
    const d22 = await picklebuddy.fetchDay(v, '2026-12-22', c);
    const d23 = await picklebuddy.fetchDay(v, '2026-12-23', c);
    expect(count(d22, 'booked')).toBe(15);
    expect(count(d23, 'booked')).toBe(15);
    expect(c.seen).toHaveLength(9); // company + 8 week queries, shared by both dates
    // Custom hours fail only the date they apply to.
    await expect(picklebuddy.fetchDay(v, '2026-12-24', c)).rejects.toMatchObject({
      kind: 'changed',
    });
  });

  it('closes every court on a blocked day', async () => {
    const days = await picklebuddy.fetchDay(
      v,
      '2026-12-22',
      ctx({ blockedDays: JSON.stringify([{ block_date: '2026-12-22', reason: 'x' }]) }),
    );
    expect(count(days, 'open')).toBe(0);
  });

  it('fails as changed on custom hours it does not model, or a changed shape', async () => {
    const custom = JSON.stringify([
      { court_id: 'x', date: '2026-12-22', open_hour: 8, close_hour: 12 },
    ]);
    await expect(
      picklebuddy.fetchDay(v, '2026-12-22', ctx({ customHours: custom })),
    ).rejects.toMatchObject({ kind: 'changed' });
    const bad = JSON.stringify([
      { court_id: 'x', hours: '18-20', status: 'confirmed', booking_date: '2026-12-22' },
    ]);
    await expect(
      picklebuddy.fetchDay(v, '2026-12-22', ctx({ bookings: bad })),
    ).rejects.toMatchObject({ kind: 'changed' });
  });

  it('reports a rejected key as blocked', async () => {
    const c = fakeCtx([[/./, '{"message":"Invalid API key"}', 401]]);
    await expect(picklebuddy.fetchDay(v, '2026-12-22', c)).rejects.toMatchObject({
      kind: 'blocked',
    });
  });
});
