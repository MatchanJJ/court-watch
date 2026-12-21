import { politeFetch } from '../readers/http';
import { readerById } from '../readers';
import {
  ReaderFailure,
  type ReaderContext,
  type ReaderErrorKind,
  type Venue,
} from '../readers/types';
import { loadSettings } from '../settings';
import { manila } from '../time';
import { backoffUntil, planChecks } from './planner';

type VenueRow = {
  id: number;
  name: string;
  booking_url: string;
  reader_id: string;
  reader_config: string;
  opens_at: string;
  closes_at: string;
  price_per_hour_centavos: number | null;
};
type HealthRow = {
  venue_id: number;
  failures_in_row: number;
  next_check_after: string | null;
};

const KEEP_CHECKS_DAYS = 14;
const PRUNE_AT_MIN = 3 * 60; // 03:00 Manila, once a day
// Most requests one check can make (PickleBuddy: 8 per date plus its company lookup).
const MAX_REQUESTS_PER_CHECK = 10;

export type Deps = { fetch: typeof fetch };

/** One venue's due dates for this run; the unit the queue carries (TRD: Check pipeline). */
export type VenueJob = { venueId: number; dates: string[] };

/** Plan and check every venue in this one invocation. Tests use it; production goes through the queue. */
export async function runChecks(env: Env, now: Date, deps: Deps): Promise<void> {
  for (const job of await planRun(env, now)) await checkVenue(env, now, job, deps);
}

/** Prune once a day, then group the due checks by venue, keeping the planner's order. */
export async function planRun(env: Env, now: Date): Promise<VenueJob[]> {
  const db = env.DB;
  const settings = await loadSettings(db);
  if (
    manila(now).minutes >= PRUNE_AT_MIN &&
    manila(now).minutes < PRUNE_AT_MIN + settings.check_interval_min
  )
    await prune(db, now);

  const venues = (await db.prepare('select * from venues where is_active = 1').all<VenueRow>())
    .results;
  const health = (await db.prepare('select * from venue_health').all<HealthRow>()).results;
  const snaps = (
    await db
      .prepare('select venue_id, play_date, fetched_at from snapshots')
      .all<{ venue_id: number; play_date: string; fetched_at: string }>()
  ).results;

  const due = planChecks({
    now,
    settings,
    venues,
    health: new Map(
      health.map((h) => [
        h.venue_id,
        { nextCheckAfter: h.next_check_after ? new Date(h.next_check_after) : null },
      ]),
    ),
    lastSuccess: new Map(
      snaps.map((s) => [`${s.venue_id}|${s.play_date}`, new Date(s.fetched_at)]),
    ),
  });
  const jobs = new Map<number, VenueJob>();
  for (const { venueId, date } of due) {
    const job = jobs.get(venueId) ?? { venueId, dates: [] };
    job.dates.push(date);
    jobs.set(venueId, job);
  }
  console.log(JSON.stringify({ job: 'plan', due: due.length, venues: jobs.size }));
  return [...jobs.values()];
}

/**
 * Read one venue's due dates, one request at a time, and save each. Runs as its own invocation,
 * so each venue gets the full per-invocation CPU and request limits.
 */
export async function checkVenue(env: Env, now: Date, job: VenueJob, deps: Deps): Promise<void> {
  const db = env.DB;
  const settings = await loadSettings(db);
  const row = await db
    .prepare('select * from venues where id = ? and is_active = 1')
    .bind(job.venueId)
    .first<VenueRow>();
  if (!row) return; // switched off or removed since the plan

  let requests = 0;
  const counted = politeFetch(((input, init) => {
    requests++;
    return deps.fetch(input, init);
  }) as typeof fetch);
  const ctx: ReaderContext = {
    fetch: counted,
    timeZone: 'Asia/Manila',
    log: (msg, data) => console.log(JSON.stringify({ job: 'reader', msg, ...data })),
    memo: new Map(),
  };

  // Good reads are saved together in one write at the end: one D1 round trip per check, not per date.
  const reads: Read[] = [];
  let failure: { date: string; ms: number; f: ReaderFailure } | undefined;
  // Sequential on purpose: one request per venue at a time, and an easy budget to count.
  for (const date of job.dates) {
    // shortcut: assumes no check needs more than MAX_REQUESTS_PER_CHECK; raise it with a new reader.
    if (settings.max_requests_per_run - requests <= MAX_REQUESTS_PER_CHECK) break;
    const started = Date.now();
    try {
      const reader = readerById(row.reader_id);
      if (!reader) throw new ReaderFailure('changed', `no reader '${row.reader_id}'`);
      const courts = await reader.fetchDay(toVenue(row), date, ctx);
      reads.push({ date, ms: Date.now() - started, courts });
    } catch (e) {
      const f =
        e instanceof ReaderFailure ? e : new ReaderFailure('changed', `unexpected: ${String(e)}`);
      failure = { date, ms: Date.now() - started, f };
      break; // don't hammer a venue that just failed
    }
  }
  // Successes first: they reset the failure count that saveFailure then adds to.
  if (reads.length) await saveSuccess(db, row, now, reads);
  if (failure)
    await saveFailure(
      db,
      row,
      failure.date,
      now,
      failure.ms,
      failure.f,
      settings.check_interval_min,
    );
  console.log(JSON.stringify({ job: 'checks', venue: row.id, dates: job.dates.length, requests }));
}

function toVenue(r: VenueRow): Venue {
  return {
    id: r.id,
    name: r.name,
    bookingUrl: r.booking_url,
    readerId: r.reader_id,
    readerConfig: JSON.parse(r.reader_config),
    opensAt: r.opens_at,
    closesAt: r.closes_at,
    pricePerHourCentavos: r.price_per_hour_centavos,
  };
}

type Read = { date: string; ms: number; courts: unknown };

async function saveSuccess(db: D1Database, v: VenueRow, now: Date, reads: Read[]) {
  const at = now.toISOString();
  // A day whose courts match the saved fingerprint only gets a new fetched_at: no need to resend its JSON.
  const saved = new Map(
    (
      await db
        .prepare('select play_date, courts_hash from snapshots where venue_id = ?')
        .bind(v.id)
        .all<{ play_date: string; courts_hash: string | null }>()
    ).results.map((r) => [r.play_date, r.courts_hash]),
  );
  const snap = db.prepare(
    `insert into snapshots (venue_id, play_date, fetched_at, courts_json, courts_hash) values (?, ?, ?, ?, ?)
     on conflict (venue_id, play_date) do update set fetched_at = excluded.fetched_at,
       courts_json = excluded.courts_json, courts_hash = excluded.courts_hash`,
  );
  const touch = db.prepare(
    'update snapshots set fetched_at = ? where venue_id = ? and play_date = ?',
  );
  const check = db.prepare(
    "insert into checks (venue_id, play_date, started_at, duration_ms, outcome) values (?, ?, ?, ?, 'ok')",
  );
  const writes = await Promise.all(
    reads.map(async (r) => {
      const json = JSON.stringify(r.courts);
      const hash = await fingerprint(json);
      return saved.get(r.date) === hash
        ? touch.bind(at, v.id, r.date)
        : snap.bind(v.id, r.date, at, json, hash);
    }),
  );
  await db.batch([
    ...writes,
    ...reads.map((r) => check.bind(v.id, r.date, at, r.ms)),
    db
      .prepare(
        `insert into venue_health (venue_id, last_success_at, failures_in_row) values (?, ?, 0)
         on conflict (venue_id) do update set last_success_at = excluded.last_success_at, failures_in_row = 0,
           last_error = null, next_check_after = null`,
      )
      .bind(v.id, at),
  ]);
}

async function fingerprint(json: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function saveFailure(
  db: D1Database,
  v: VenueRow,
  date: string,
  now: Date,
  ms: number,
  f: ReaderFailure,
  intervalMin: number,
) {
  const at = now.toISOString();
  const prev = await db
    .prepare('select * from venue_health where venue_id = ?')
    .bind(v.id)
    .first<HealthRow>();
  const failures = (prev?.failures_in_row ?? 0) + 1;
  const next = backoffUntil(now, failures, intervalMin).toISOString();
  const detail = f.detail.slice(0, 500);
  await db.batch([
    db
      .prepare(
        'insert into checks (venue_id, play_date, started_at, duration_ms, outcome, detail) values (?, ?, ?, ?, ?, ?)',
      )
      .bind(v.id, date, at, ms, f.kind satisfies ReaderErrorKind, detail),
    db
      .prepare(
        `insert into venue_health (venue_id, failures_in_row, last_error, next_check_after) values (?, ?, ?, ?)
         on conflict (venue_id) do update set failures_in_row = excluded.failures_in_row, last_error = excluded.last_error,
           next_check_after = excluded.next_check_after`,
      )
      .bind(v.id, failures, `${f.kind}: ${detail}`, next),
  ]);
}

async function prune(db: D1Database, now: Date) {
  const cutoff = new Date(now.getTime() - KEEP_CHECKS_DAYS * 86_400_000).toISOString();
  await db.batch([
    db.prepare('delete from checks where started_at < ?').bind(cutoff),
    db.prepare('delete from snapshots where play_date < ?').bind(manila(now).date),
  ]);
}
