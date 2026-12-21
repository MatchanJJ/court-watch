import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import availability from './fixtures/dinkhubs/availability.json?raw';
import courts from './fixtures/dinkhubs/courts.json?raw';
import { planRun, runChecks, type VenueJob } from '../src/checker/run';
import worker from '../src/index';

// 2026-12-22 19:00 Manila. Pickle Zone opens 05:00-24:00, so it is inside its window.
const at = (local: string) => new Date(`${local}:00+08:00`);
const NOW = at('2026-12-22T19:00');

type Reply = { status: number; body: string } | 'timeout';
let replies: (url: string) => Reply;
let requests: string[];

const fetchFn = (async (input: RequestInfo | URL) => {
  const url = String(input);
  requests.push(url);
  const r = replies(url);
  if (r === 'timeout') throw new DOMException('timed out', 'TimeoutError');
  return new Response(r.body, { status: r.status });
}) as typeof fetch;
const deps = () => ({ fetch: fetchFn });

const okReplies = (url: string): Reply =>
  url.endsWith('/api/courts')
    ? { status: 200, body: courts }
    : url.includes('availability?date=2026-12-22')
      ? { status: 200, body: availability }
      : { status: 200, body: '[]' }; // other dates: no slots, still a clean read

async function addVenue(
  over: Partial<{ reader_id: string; is_active: number; booking_url: string }> = {},
) {
  const r = await env.DB.prepare(
    `insert into venues (name, booking_url, reader_id, reader_config, opens_at, closes_at, is_active)
     values ('Pickle Zone Panabo', ?, ?, ?, '05:00', '24:00', ?) returning id`,
  )
    .bind(
      over.booking_url ?? 'https://picklezonepanabo.dinkhubs.com',
      over.reader_id ?? 'dinkhubs',
      JSON.stringify({ origin: 'https://picklezonepanabo.dinkhubs.com' }),
      over.is_active ?? 1,
    )
    .first<{ id: number }>();
  return r!.id;
}

const health = (id: number) =>
  env.DB.prepare('select * from venue_health where venue_id = ?').bind(id).first<{
    failures_in_row: number;
    last_error: string | null;
    next_check_after: string | null;
    last_success_at: string | null;
  }>();

beforeEach(async () => {
  await env.DB.batch(
    ['checks', 'snapshots', 'venue_health', 'venues'].map((t) =>
      env.DB.prepare(`delete from ${t}`),
    ),
  );
  replies = okReplies;
  requests = [];
});

describe('runChecks', () => {
  it('saves a snapshot per date and logs ok checks', async () => {
    const id = await addVenue();
    await runChecks(env, NOW, deps());
    const snaps = await env.DB.prepare(
      'select play_date, courts_json from snapshots where venue_id = ? order by play_date',
    )
      .bind(id)
      .all<{ play_date: string; courts_json: string }>();
    expect(snaps.results.map((s) => s.play_date)).toEqual([
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
    ]);
    const today = JSON.parse(snaps.results[0]!.courts_json);
    expect(today).toHaveLength(5);
    expect(Object.keys(today[0].slots[0]).sort()).toEqual([
      'end',
      'priceCentavos',
      'start',
      'status',
    ]);
    const checks = await env.DB.prepare(
      "select count(*) n from checks where outcome = 'ok'",
    ).first<{ n: number }>();
    expect(checks!.n).toBe(7);
    expect((await health(id))!.failures_in_row).toBe(0);
  });

  it('only refreshes fetched_at for a day that did not change, and resaves one that did', async () => {
    const id = await addVenue();
    await runChecks(env, NOW, deps());
    // Mark the saved JSON so a resend would be visible.
    await env.DB.prepare('update snapshots set courts_json = \'"kept"\' where venue_id = ?')
      .bind(id)
      .run();
    replies = (url) =>
      url.includes('availability?date=2026-12-23')
        ? { status: 200, body: availability } // tomorrow now has bookings
        : okReplies(url);
    const later = at('2026-12-22T19:15');
    await runChecks(env, later, deps());
    const rows = await env.DB.prepare(
      "select play_date, fetched_at, courts_json = '\"kept\"' kept from snapshots where venue_id = ? and play_date <= '2026-12-23' order by play_date",
    )
      .bind(id)
      .all();
    expect(rows.results).toEqual([
      { play_date: '2026-12-22', fetched_at: later.toISOString(), kept: 1 },
      { play_date: '2026-12-23', fetched_at: later.toISOString(), kept: 0 },
    ]);
  });

  it('sends one request at a time, with the Court Watch User-Agent', async () => {
    await addVenue();
    let inFlight = 0;
    let maxInFlight = 0;
    let ua = '';
    const slow = (async (input: RequestInfo | URL, init?: RequestInit) => {
      ua = new Headers(init?.headers).get('user-agent') ?? '';
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      return fetchFn(input, init);
    }) as typeof fetch;
    await runChecks(env, NOW, { ...deps(), fetch: slow });
    expect(maxInFlight).toBe(1);
    expect(ua).toMatch(/^CourtWatch\/1\.0/);
  });

  it('keeps the last good snapshot when a read fails, and backs off', async () => {
    const id = await addVenue();
    await runChecks(env, NOW, deps());
    replies = (url) =>
      url.includes('availability') ? { status: 200, body: '{"new":"shape"}' } : okReplies(url);
    const later = at('2026-12-22T19:15');
    await runChecks(env, later, deps());

    const snap = await env.DB.prepare(
      "select fetched_at from snapshots where venue_id = ? and play_date = '2026-12-22'",
    )
      .bind(id)
      .first<{ fetched_at: string }>();
    expect(snap!.fetched_at).toBe(NOW.toISOString());
    const h = (await health(id))!;
    expect(h.failures_in_row).toBe(1);
    expect(h.last_error).toMatch(/^changed: /);
    expect(h.next_check_after).toBe(new Date(later.getTime() + 29 * 60_000).toISOString());
    // A failure stops that venue's run: no point hammering it for the other dates.
    const outcomes = await env.DB.prepare('select outcome from checks where started_at = ?')
      .bind(later.toISOString())
      .all();
    expect(outcomes.results).toEqual([{ outcome: 'changed' }]);
  });

  it('saves the good days read before a failure, then counts the failure', async () => {
    const id = await addVenue();
    replies = (url) =>
      url.includes('availability?date=2026-12-23')
        ? { status: 200, body: '{"new":"shape"}' }
        : okReplies(url);
    await runChecks(env, NOW, deps());
    const snaps = await env.DB.prepare('select play_date from snapshots where venue_id = ?')
      .bind(id)
      .all();
    expect(snaps.results).toEqual([{ play_date: '2026-12-22' }]);
    const outcomes = await env.DB.prepare('select outcome from checks order by id').all();
    expect(outcomes.results).toEqual([{ outcome: 'ok' }, { outcome: 'changed' }]);
    expect((await health(id))!.failures_in_row).toBe(1);
  });

  it('records timeouts and blocks with their own outcome', async () => {
    await addVenue();
    replies = () => 'timeout';
    await runChecks(env, NOW, deps());
    replies = () => ({ status: 403, body: 'no' });
    await runChecks(env, at('2026-12-22T20:00'), deps());
    const rows = await env.DB.prepare('select outcome from checks order by id').all();
    expect(rows.results).toEqual([{ outcome: 'timeout' }, { outcome: 'blocked' }]);
  });

  it('counts failures in a row and resets them on recovery', async () => {
    const id = await addVenue();
    replies = () => ({ status: 500, body: 'down' });
    // Hourly runs are always past the backoff.
    for (const t of ['19:00', '20:00', '21:00', '22:00'])
      await runChecks(env, at(`2026-12-22T${t}`), deps());
    expect((await health(id))!.failures_in_row).toBe(3); // 22:00 falls inside the 74-min backoff

    replies = okReplies;
    await runChecks(env, at('2026-12-22T23:00'), deps());
    const h = (await health(id))!;
    expect(h.failures_in_row).toBe(0);
    expect(h.next_check_after).toBeNull();
  });

  it('skips inactive venues', async () => {
    await addVenue({ is_active: 0 });
    await runChecks(env, NOW, deps());
    expect(requests).toHaveLength(0);
  });

  it('stops starting checks when the run request budget is nearly spent', async () => {
    await env.DB.prepare(
      "update settings set value = '12' where key = 'max_requests_per_run'",
    ).run();
    await addVenue();
    await runChecks(env, NOW, deps());
    // Each DinkHubs check is 2 requests; with a 12 budget and a 10-request reserve, 1 check fits.
    expect(requests).toHaveLength(2);
    await env.DB.prepare(
      "update settings set value = '45' where key = 'max_requests_per_run'",
    ).run();
  });

  it('prunes old checks and past snapshots once a day', async () => {
    const id = await addVenue();
    await env.DB.batch([
      env.DB.prepare(
        "insert into checks (venue_id, play_date, started_at, duration_ms, outcome) values (?, '2026-12-01', '2026-12-01T00:00:00.000Z', 1, 'ok')",
      ).bind(id),
      env.DB.prepare(
        "insert into snapshots (venue_id, play_date, fetched_at, courts_json) values (?, '2026-12-21', '2026-12-21T00:00:00.000Z', '[]')",
      ).bind(id),
    ]);
    await runChecks(env, at('2026-12-22T03:00'), deps()); // 03:00 is the daily prune
    const n = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n;
    expect(await n("select count(*) n from checks where play_date = '2026-12-01'")).toBe(0);
    expect(await n("select count(*) n from snapshots where play_date = '2026-12-21'")).toBe(0);
  });
});

describe('queued checks', () => {
  it('plans one job per due venue, with its dates in the planner order', async () => {
    const a = await addVenue();
    const b = await addVenue({ booking_url: 'https://other.dinkhubs.com' });
    const jobs = await planRun(env, NOW);
    expect(jobs.map((j) => j.venueId)).toEqual([a, b]);
    expect(jobs[0]!.dates).toEqual([
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
    ]);
    expect(requests).toHaveLength(0); // planning never calls a venue
  });

  it('the cron sends those jobs to the queue instead of checking itself', async () => {
    await addVenue();
    const sent: VenueJob[] = [];
    const CHECKS = {
      sendBatch: async (msgs: { body: VenueJob }[]) => void sent.push(...msgs.map((m) => m.body)),
    };
    await worker.scheduled!({ scheduledTime: NOW.getTime(), cron: '*/15 * * * *', noRetry() {} }, {
      ...env,
      CHECKS,
    } as unknown as Env);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.dates).toHaveLength(7);
    expect(await env.DB.prepare('select count(*) n from checks').first('n')).toBe(0);
  });
});
