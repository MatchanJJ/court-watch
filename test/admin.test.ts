import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import availability from './fixtures/dinkhubs/availability.json?raw';
import courts from './fixtures/dinkhubs/courts.json?raw';
import { app } from '../src/index';

const PASSWORD = 'correct horse battery staple';
const ORIGIN = 'https://court-watch.test';
const cfg = { ...env, ADMIN_PASSWORD: PASSWORD } as Env;
const basic = (user: string, pw: string) => `Basic ${btoa(`${user}:${pw}`)}`;

async function req(path: string, init: RequestInit & { auth?: string | null } = {}, e: Env = cfg) {
  const headers = new Headers(init.headers);
  const auth = init.auth === undefined ? basic('admin', PASSWORD) : init.auth;
  if (auth) headers.set('authorization', auth);
  if (init.method === 'POST' && !headers.has('origin')) headers.set('origin', ORIGIN);
  const res = await app.request(`${ORIGIN}${path}`, { ...init, headers }, e);
  return { status: res.status, body: (await res.text()).replaceAll('&#39;', "'"), res };
}
const form = (data: Record<string, string>) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(data).toString(),
});

const realFetch = globalThis.fetch;
beforeEach(async () => {
  await env.DB.batch(
    ['checks', 'snapshots', 'venue_health', 'venues', 'login_failures'].map((t) =>
      env.DB.prepare(`delete from ${t}`),
    ),
  );
  await env.DB.prepare(
    `insert into venues (id, name, booking_url, reader_id, reader_config, opens_at, closes_at) values
     (1, 'Pickle Zone Panabo', 'https://picklezonepanabo.dinkhubs.com', 'dinkhubs', '{"origin":"https://picklezonepanabo.dinkhubs.com"}', '05:00', '24:00')`,
  ).run();
  // The venue feeds a test check reads. Anything else is a test bug.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/api/courts')) return new Response(courts);
    if (url.includes('/api/reservations/availability')) return new Response(availability);
    return realFetch(input);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('admin access', () => {
  it('refuses everyone while no password is set', async () => {
    expect((await req('/admin', {}, env)).status).toBe(403);
  });

  it('asks for the password and refuses a wrong one', async () => {
    const none = await req('/admin', { auth: null });
    expect(none.status).toBe(401);
    expect(none.res.headers.get('www-authenticate')).toMatch(/^Basic/);
    expect((await req('/admin', { auth: basic('admin', 'guess') })).status).toBe(401);
    expect((await req('/admin', { auth: basic('mark', PASSWORD) })).status).toBe(401);
  });

  it('locks an IP out after 5 wrong passwords, even for the right one', async () => {
    const from = (ip: string, auth: string) =>
      req('/admin', { auth, headers: { 'cf-connecting-ip': ip } });
    for (let i = 0; i < 5; i++)
      expect((await from('1.2.3.4', basic('admin', `guess${i}`))).status).toBe(401);
    const locked = await from('1.2.3.4', basic('admin', PASSWORD));
    expect(locked.status).toBe(429);
    expect(Number(locked.res.headers.get('retry-after'))).toBeGreaterThan(0);
    // Another address is not affected.
    expect((await from('5.6.7.8', basic('admin', PASSWORD))).status).toBe(200);
  });

  it('lets the right password in', async () => {
    const r = await req('/admin');
    expect(r.status).toBe(200);
    expect(r.body).toContain('Pickle Zone Panabo');
  });

  it('refuses a POST from another site', async () => {
    const r = await req('/admin/venues/1', {
      ...form({ name: 'x' }),
      headers: { ...form({}).headers, origin: 'https://evil.test' },
    });
    expect(r.status).toBe(403);
  });
});

describe('admin venues', () => {
  it('shows health per venue', async () => {
    await env.DB.prepare(
      "insert into venue_health (venue_id, last_success_at, failures_in_row, last_error) values (1, '2026-12-22T10:00:00.000Z', 2, 'timeout: slow')",
    ).run();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T10:10:00Z') });
    const r = await req('/admin');
    expect(r.body).toContain('timeout: slow');
    expect(r.body).toMatch(/2 failures in a row/);
    expect(r.body).toContain('All active venues are reading fine.');
  });

  it('flags a venue with 3 failures in a row as needing attention', async () => {
    await env.DB.prepare(
      "insert into venue_health (venue_id, failures_in_row, last_error) values (1, 3, 'changed: new status')",
    ).run();
    const r = await req('/admin');
    expect(r.body).toMatch(/Needs attention: [^<]*\./);
    expect(r.body).toContain('changed: new status');
  });

  it('flags a venue with no fresh read during its hours, as a cut-off job writes no failure', async () => {
    await env.DB.prepare(
      "insert into venue_health (venue_id, last_success_at, failures_in_row) values (1, '2026-12-22T10:00:00.000Z', 0)",
    ).run();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T11:00:00Z') }); // 7 PM Manila, open
    let r = await req('/admin');
    expect(r.body).toMatch(/Needs attention: Pickle Zone Panabo/);
    expect(r.body).toMatch(/No fresh read in \d+ minutes/);
    vi.setSystemTime(new Date('2026-12-22T17:00:00Z')); // 1 AM Manila, closed: no checks expected
    r = await req('/admin');
    expect(r.body).toContain('All active venues are reading fine.');
  });

  it('names a link no reader knows', async () => {
    const r = await req('/admin/preview', form({ url: 'https://example.com/book' }));
    expect(r.body).toContain('No reader for this site yet');
  });

  it('explains a Rezerv home link instead of guessing', async () => {
    const r = await req('/admin/preview', form({ url: 'https://dinksidepanabo.rezerv.co' }));
    expect(r.body).toContain('Court Availability');
  });

  it('runs a test check and shows the courts it found', async () => {
    const r = await req('/admin/preview', form({ url: 'https://other.dinkhubs.com' }));
    expect(r.body).toContain('Reader: dinkhubs');
    expect(r.body).toContain('COURT 1(OPEN COURT)');
    expect(r.body).toMatch(/value="https:\/\/other\.dinkhubs\.com\/?"/);
  });

  it('saves a new venue with the reader and config derived on the server', async () => {
    const r = await req(
      '/admin/venues',
      form({
        url: 'https://other.dinkhubs.com',
        name: 'Other Hub',
        opens_at: '06:00',
        closes_at: '22:00',
        price: '250',
        reader_id: 'homecourt',
      }),
    );
    expect(r.status).toBe(303);
    const v = await env.DB.prepare("select * from venues where name = 'Other Hub'").first<
      Record<string, unknown>
    >();
    expect(v).toMatchObject({
      reader_id: 'dinkhubs',
      reader_config: '{"origin":"https://other.dinkhubs.com"}',
      opens_at: '06:00',
      closes_at: '22:00',
      price_per_hour_centavos: 25000,
    });
  });

  it('rejects bad hours and a link already saved', async () => {
    const bad = await req(
      '/admin/venues',
      form({ url: 'https://other.dinkhubs.com', name: 'X', opens_at: '6am', closes_at: '22:00' }),
    );
    expect(bad.status).toBe(400);
    expect(bad.body).toMatch(/HH:MM/);
    const dup = await req(
      '/admin/venues',
      form({
        url: 'https://picklezonepanabo.dinkhubs.com',
        name: 'Dup',
        opens_at: '06:00',
        closes_at: '22:00',
      }),
    );
    expect(dup.status).toBe(400);
    expect(dup.body).toContain('already saved');
  });

  it('edits a venue and switches it off', async () => {
    const r = await req(
      '/admin/venues/1',
      form({
        name: 'Pickle Zone',
        opens_at: '05:00',
        closes_at: '23:00',
        price: '',
        url: 'https://picklezonepanabo.dinkhubs.com',
      }),
    );
    expect(r.status).toBe(303);
    const v = await env.DB.prepare(
      'select name, closes_at, is_active from venues where id = 1',
    ).first();
    expect(v).toEqual({ name: 'Pickle Zone', closes_at: '23:00', is_active: 0 });
  });

  it('lists recent checks newest first', async () => {
    await env.DB.batch([
      env.DB.prepare(
        "insert into checks (venue_id, play_date, started_at, duration_ms, outcome) values (1, '2026-12-22', '2026-12-22T10:00:00.000Z', 900, 'ok')",
      ),
      env.DB.prepare(
        "insert into checks (venue_id, play_date, started_at, duration_ms, outcome, detail) values (1, '2026-12-22', '2026-12-22T10:15:00.000Z', 10000, 'timeout', 'slow')",
      ),
    ]);
    const r = await req('/admin/health');
    expect(r.body.indexOf('timeout')).toBeLessThan(r.body.indexOf('>ok<'));
  });
});
