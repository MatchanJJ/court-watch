import { env } from 'cloudflare:workers';
import { sign } from 'hono/jwt';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import availability from './fixtures/dinkhubs/availability.json?raw';
import courts from './fixtures/dinkhubs/courts.json?raw';
import { app } from '../src/index';

const TEAM = 'courtwatch-test.cloudflareaccess.com';
const AUD = 'test-aud-123';
const ORIGIN = 'https://court-watch.test';
let privateJwk: JsonWebKey & { kid: string };
let publicJwk: JsonWebKey & { kid: string };

const cfg = { ...env, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD } as Env;
const token = (over: Record<string, unknown> = {}) =>
  sign(
    {
      iss: `https://${TEAM}`,
      aud: [AUD],
      email: 'mark@example.com',
      exp: Math.floor(Date.now() / 1000) + 600,
      ...over,
    },
    privateJwk,
    'RS256',
  );

async function req(path: string, init: RequestInit & { jwt?: string | null } = {}, e: Env = cfg) {
  const headers = new Headers(init.headers);
  const jwt = init.jwt === undefined ? await token() : init.jwt;
  if (jwt) headers.set('cf-access-jwt-assertion', jwt);
  if (init.method === 'POST' && !headers.has('origin')) headers.set('origin', ORIGIN);
  const res = await app.request(`${ORIGIN}${path}`, { ...init, headers }, e);
  return { status: res.status, body: (await res.text()).replaceAll('&#39;', "'"), res };
}
const form = (data: Record<string, string>) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(data).toString(),
});

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  privateJwk = {
    ...((await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey),
    kid: 'k1',
    alg: 'RS256',
  };
  publicJwk = {
    ...((await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey),
    kid: 'k1',
    alg: 'RS256',
  };
});

const realFetch = globalThis.fetch;
beforeEach(async () => {
  await env.DB.batch(
    ['checks', 'snapshots', 'venue_health', 'venues'].map((t) =>
      env.DB.prepare(`delete from ${t}`),
    ),
  );
  await env.DB.prepare(
    `insert into venues (id, name, booking_url, reader_id, reader_config, opens_at, closes_at) values
     (1, 'Pickle Zone Panabo', 'https://picklezonepanabo.dinkhubs.com', 'dinkhubs', '{"origin":"https://picklezonepanabo.dinkhubs.com"}', '05:00', '24:00')`,
  ).run();
  // Access certs, plus the venue feeds a test check reads. Anything else is a test bug.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === `https://${TEAM}/cdn-cgi/access/certs`) return Response.json({ keys: [publicJwk] });
    if (url.endsWith('/api/courts')) return new Response(courts);
    if (url.includes('/api/reservations/availability')) return new Response(availability);
    return realFetch(input);
  });
});
afterEach(() => vi.restoreAllMocks());

describe('admin access', () => {
  it('refuses everyone while Access is not configured', async () => {
    expect((await req('/admin', {}, env)).status).toBe(403);
  });

  it('refuses a missing, forged, expired or wrong-audience token', async () => {
    expect((await req('/admin', { jwt: null })).status).toBe(403);
    expect((await req('/admin', { jwt: 'not.a.jwt' })).status).toBe(403);
    expect(
      (await req('/admin', { jwt: await token({ exp: Math.floor(Date.now() / 1000) - 60 }) }))
        .status,
    ).toBe(403);
    expect((await req('/admin', { jwt: await token({ aud: ['someone-else'] }) })).status).toBe(403);
    expect(
      (await req('/admin', { jwt: await token({ iss: 'https://evil.cloudflareaccess.com' }) }))
        .status,
    ).toBe(403);
  });

  it('lets a valid Access token in', async () => {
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
