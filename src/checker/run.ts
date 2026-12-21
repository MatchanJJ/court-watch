import { politeFetch } from '../readers/http';
import { readerById } from '../readers';
import {
  ReaderFailure,
  type ReaderContext,
  type ReaderErrorKind,
  type Venue,
} from '../readers/types';
import { loadSettings } from '../settings';
import type { Notify } from '../telegram';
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
  alerted_at: string | null;
};

const ALERT_AFTER = 3;
const KEEP_CHECKS_DAYS = 14;
const PRUNE_AT_MIN = 3 * 60; // 03:00 Manila, once a day
// Most requests one check can make (PickleBuddy: 8 per date plus its company lookup).
const MAX_REQUESTS_PER_CHECK = 10;

export type Deps = { fetch: typeof fetch; notify: Notify };

/** One cron run: plan, read one venue and date at a time, save, alert (TRD: Check pipeline). */
export async function runChecks(env: Env, now: Date, deps: Deps): Promise<void> {
  const db = env.DB;
  const settings = await loadSettings(db);
  if (
    manila(now).minutes >= PRUNE_AT_MIN &&
    manila(now).minutes < PRUNE_AT_MIN + settings.check_interval_min
  )
    await prune(db, now);

  const venues = (await db.prepare('select * from venues where is_active = 1').all<VenueRow>())
    .results;
  const health = new Map(
    (await db.prepare('select * from venue_health').all<HealthRow>()).results.map((h) => [
      h.venue_id,
      h,
    ]),
  );
  const snaps = (
    await db
      .prepare('select venue_id, play_date, fetched_at from snapshots')
      .all<{ venue_id: number; play_date: string; fetched_at: string }>()
  ).results;

  const due = planChecks({
    now,
    settings,
    venues: venues.map((v) => ({ id: v.id, opensAt: v.opens_at, closesAt: v.closes_at })),
    health: new Map(
      [...health].map(([id, h]) => [
        id,
        { nextCheckAfter: h.next_check_after ? new Date(h.next_check_after) : null },
      ]),
    ),
    lastSuccess: new Map(
      snaps.map((s) => [`${s.venue_id}|${s.play_date}`, new Date(s.fetched_at)]),
    ),
  });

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
  const failedThisRun = new Set<number>();

  // Sequential on purpose: one request per venue at a time, and an easy budget to count.
  for (const { venueId, date } of due) {
    if (failedThisRun.has(venueId)) continue; // don't hammer a venue that just failed
    // shortcut: assumes no check needs more than MAX_REQUESTS_PER_CHECK; raise it with a new reader.
    if (settings.max_requests_per_run - requests <= MAX_REQUESTS_PER_CHECK) break;
    const row = venues.find((v) => v.id === venueId)!;
    const started = Date.now();
    try {
      const reader = readerById(row.reader_id);
      if (!reader) throw new ReaderFailure('changed', `no reader '${row.reader_id}'`);
      const courts = await reader.fetchDay(toVenue(row), date, ctx);
      await saveSuccess(
        db,
        row,
        date,
        now,
        Date.now() - started,
        courts,
        health.get(venueId),
        deps.notify,
      );
      // Later dates in this run must see the venue as recovered, or each would re-send the message.
      health.set(venueId, {
        venue_id: venueId,
        failures_in_row: 0,
        next_check_after: null,
        alerted_at: null,
      });
    } catch (e) {
      const f =
        e instanceof ReaderFailure ? e : new ReaderFailure('changed', `unexpected: ${String(e)}`);
      failedThisRun.add(venueId);
      const h = await saveFailure(
        db,
        row,
        date,
        now,
        Date.now() - started,
        f,
        settings.check_interval_min,
        deps.notify,
      );
      health.set(venueId, h);
    }
  }
  console.log(JSON.stringify({ job: 'checks', due: due.length, requests }));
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

async function saveSuccess(
  db: D1Database,
  v: VenueRow,
  date: string,
  now: Date,
  ms: number,
  courts: unknown,
  prev: HealthRow | undefined,
  notify: Notify,
) {
  const at = now.toISOString();
  await db.batch([
    db
      .prepare(
        `insert into snapshots (venue_id, play_date, fetched_at, courts_json) values (?, ?, ?, ?)
         on conflict (venue_id, play_date) do update set fetched_at = excluded.fetched_at, courts_json = excluded.courts_json`,
      )
      .bind(v.id, date, at, JSON.stringify(courts)),
    db
      .prepare(
        "insert into checks (venue_id, play_date, started_at, duration_ms, outcome) values (?, ?, ?, ?, 'ok')",
      )
      .bind(v.id, date, at, ms),
    db
      .prepare(
        `insert into venue_health (venue_id, last_success_at, failures_in_row) values (?, ?, 0)
         on conflict (venue_id) do update set last_success_at = excluded.last_success_at, failures_in_row = 0,
           last_error = null, next_check_after = null, alerted_at = null`,
      )
      .bind(v.id, at),
  ]);
  if (prev?.alerted_at)
    await notify(`✅ Court Watch: ${v.name} is back. Checks are working again.`);
}

async function saveFailure(
  db: D1Database,
  v: VenueRow,
  date: string,
  now: Date,
  ms: number,
  f: ReaderFailure,
  intervalMin: number,
  notify: Notify,
): Promise<HealthRow> {
  const at = now.toISOString();
  const prev = await db
    .prepare('select * from venue_health where venue_id = ?')
    .bind(v.id)
    .first<HealthRow>();
  const failures = (prev?.failures_in_row ?? 0) + 1;
  const alert = failures >= ALERT_AFTER && !prev?.alerted_at;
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
        `insert into venue_health (venue_id, failures_in_row, last_error, next_check_after, alerted_at) values (?, ?, ?, ?, ?)
         on conflict (venue_id) do update set failures_in_row = excluded.failures_in_row, last_error = excluded.last_error,
           next_check_after = excluded.next_check_after, alerted_at = coalesce(venue_health.alerted_at, excluded.alerted_at)`,
      )
      .bind(v.id, failures, `${f.kind}: ${detail}`, next, alert ? at : null),
  ]);
  if (alert)
    await notify(
      `⚠️ Court Watch: ${v.name} has had ${failures} failed checks in a row.\nLast error: ${f.kind}: ${detail}\nIts slots show as "can't tell" until a check succeeds.`,
    );
  return {
    venue_id: v.id,
    failures_in_row: failures,
    next_check_after: next,
    alerted_at: alert ? at : (prev?.alerted_at ?? null),
  };
}

async function prune(db: D1Database, now: Date) {
  const cutoff = new Date(now.getTime() - KEEP_CHECKS_DAYS * 86_400_000).toISOString();
  await db.batch([
    db.prepare('delete from checks where started_at < ?').bind(cutoff),
    db.prepare('delete from snapshots where play_date < ?').bind(manila(now).date),
  ]);
}
