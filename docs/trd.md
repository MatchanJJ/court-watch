# Technical requirements (TRD)

One Cloudflare Worker does everything: a timer runs the readers, D1 stores the latest slots, and the same Worker renders the page.

## Architecture and stack

One Worker handles two jobs. On its timer it picks the checks that are due, runs each venue’s reader, and saves the result in D1. On a page request it reads D1 and renders the grid on the server, so the page is fast and the venues’ sites never see a visitor’s traffic.

| Layer | Choice | Why |
| --- | --- | --- |
| Runtime | Cloudflare Workers with a Cron Trigger and a Queue | Free, no server, same as Rain Alert; the queue splits each run into one invocation per venue so each fits the Workers Free CPU limit (10 ms) |
| Framework | Hono with TypeScript; pages in Hono JSX, rendered on the server, plus a little client script for filters | One deploy, fast on phones, no front-end build to maintain |
| Database | Cloudflare D1, raw SQL migrations | Same setup and habits as Rain Alert |
| Feed checks | Zod schemas for every feed response, written with `zod/mini` | A changed feed fails loudly as “site changed” instead of producing wrong slots; `zod/mini` keeps the Worker small, since each 15-minute check usually starts cold and loading full Zod cost most of its 10 ms CPU |
| Tests | Vitest with @cloudflare/vitest-plugin, running in workerd with real D1 | The setup Rain Alert already uses |
| Admin access | Basic Auth on /admin, password in the Worker secret ADMIN\_PASSWORD; posts must be same-origin; 5 wrong passwords from one IP in a 15-minute window lock it out until the window ends (table `login_failures`) | No Zero Trust setup; one long random password only Mark knows |
| CI and deploy | GitHub Actions: typecheck, lint, test on each PR; deploy and D1 migrations on merge to main | Same pipeline as Rain Alert |

Watch the Workers free plan’s per-run limits on CPU time and outgoing requests. If a run gets close, each run takes only the most overdue checks and leaves the rest for the next one.

## Check pipeline

Only a clean read replaces what players see.

```mermaid
flowchart TD
  cron["Cron trigger<br/>every 15 minutes"] --> planner["Planner<br/>picks due venue + date"] --> queue["Queue<br/>one message per venue"] --> reader["Reader for the platform<br/>one request, 10 s timeout"]
  reader <--> feed["Venue's booking feed<br/>outside Court Watch"]
  reader --> check["Zod shape check<br/>keeps court, time, status"]
  check -- ok --> snap["D1 snapshot<br/>replaced only when ok"] --> grid["Grid page<br/>stale after 45 min"] --> players["Players<br/>tap Book on venue's site"]
  check -- fail --> health["Venue health<br/>failures in a row, backoff"] --> adm["/admin<br/>needs attention after 3 failures"]
```

A failed or changed read never touches the saved slots; it only counts toward the venue’s health on `/admin`, and the page marks the venue stale once its last good read passes 45 minutes.

## Reader interface and registry

Every reader returns the same shape, so the checker, the database and the page never know which platform the slots came from.

```ts
export type SlotStatus = 'open' | 'booked' | 'closed';

export type Slot = {
  start: string;            // '2026-12-21T19:00' local time, Asia/Manila
  end: string;
  status: SlotStatus;
  priceCentavos?: number;   // when the feed gives one
};

export type CourtDay = { courtKey: string; courtName: string; slots: Slot[] };

export type ReaderError =
  | { kind: 'network' | 'timeout' | 'blocked'; detail: string }
  | { kind: 'changed'; detail: string };   // response no longer matches the schema

export interface Reader {
  id: string;                               // 'rezerv', 'dinkhubs', 'picklebuddy', 'homecourt'
  kind: 'feed' | 'browser';                 // v1 ships feed readers only
  matches(url: URL): boolean;               // picks the reader from a booking link
  configFromUrl(url: URL): Record<string, string>;  // e.g. the venue's slug
  fetchDay(venue: Venue, date: string, ctx: ReaderContext): Promise<CourtDay[]>;
  bookingUrl?(venue: Venue, date: string): string;  // direct link to that date, if supported
}
```

- readers/index.ts holds the list of readers. Adding a platform means adding one file there and nothing else.
- Each reader parses its response with a strict Zod schema and keeps only the fields in Slot, so booker details never leave the reader.
- ReaderContext carries fetch with the User-Agent and timeout already set, the venue’s time zone, and a logger.
- A browser reader, if one is ever needed, implements the same interface with kind ‘browser’ and runs somewhere that can drive a browser; the checker treats its results the same way.

## Database schema (D1)

The latest good result per venue and date is kept whole as JSON; history is kept only as check outcomes, for 14 days.

```sql
create table venues (
  id integer primary key,
  name text not null,
  booking_url text not null unique,
  reader_id text not null,                 -- matches Reader.id
  reader_config text not null default '{}',  -- JSON from configFromUrl
  opens_at text not null,                  -- '06:00', local time
  closes_at text not null,                 -- '24:00'
  price_per_hour_centavos integer,
  is_active integer not null default 1,
  created_at text not null default (datetime('now'))
);

create table snapshots (                   -- latest successful read per venue and date
  venue_id integer not null references venues(id),
  play_date text not null,                 -- 'YYYY-MM-DD'
  fetched_at text not null,
  courts_json text not null,               -- CourtDay[]
  courts_hash text,                        -- SHA-256 of courts_json; an unchanged read only updates fetched_at
  primary key (venue_id, play_date)
);

create table checks (                      -- every attempt, pruned after 14 days
  id integer primary key,
  venue_id integer not null references venues(id),
  play_date text not null,
  started_at text not null,
  duration_ms integer not null,
  outcome text not null check (outcome in ('ok', 'network', 'timeout', 'blocked', 'changed')),
  detail text
);

create table venue_health (
  venue_id integer primary key references venues(id),
  last_success_at text,
  failures_in_row integer not null default 0,
  last_error text,
  next_check_after text                    -- backoff
);

create table settings (key text primary key, value text not null);
-- check_interval_min, days_ahead, stale_after_min, near_days, far_interval_min
```

## Scheduling, politeness, privacy, testing and deployment

**Scheduling**

- Cron every 15 minutes. A planner picks the due pairs of venue and date: today and tomorrow every run; days 3 to 7 when the last success is over 60 minutes old; around the clock, closed hours included; never before next\_check\_after. The cron only plans: it sends one queue message per due venue (`court-watch-checks`, batch size 1), and each message is checked in its own invocation, its dates one at a time, stopping at the venue's first failure. The days it read cleanly are saved together in one D1 batch at the end of the job; a day whose courts match the saved courts_hash only gets a new fetched_at. The request budget applies per venue job.
- Backoff after failures: skip 1, 2, 4 then 4 runs (at most one check an hour) until a success resets it.
- Prune checks older than 14 days and snapshots for past dates once a day.

**Politeness**

- One request per venue at a time; 10-second timeout; User-Agent “CourtWatch/1.0” with a contact address.
- Phase 0 checks each site’s terms and robots.txt. A site that forbids automated reading is shown as a link only.

**Privacy**

- Readers keep only the Slot fields; a test asserts the saved JSON holds no other keys.
- Saved test fixtures have names and numbers replaced before they are committed.

**Routes**

- GET / with ?date, ?from, ?to and ?hours renders the grid.
- GET /api/day?date returns the day as JSON, for Court Split later.
- /admin (password): venues, add by link with a test check, and health.

**Testing**

- Each reader: parse tests on saved real responses, plus a deliberately changed response that must fail as “changed”.
- Planner: which checks are due at given times, backoff.
- Stale rule: slots older than 45 minutes render as can’t tell.
- Page cache: `/` and `/api/day` send `Cache-Control: public, max-age=60` and Workers Caching (`[cache]` in `wrangler.toml`) serves repeat views without running the Worker. To keep the stale rule exact, those pages treat data as stale one minute early. Every other response is `no-store`.
- Worker tests run in workerd with real D1 through @cloudflare/vitest-plugin.

**Deployment**

- GitHub Actions on every PR: typecheck, lint, test.
- On merge to main: wrangler deploy and D1 migrations.
- Secrets set by you: CLOUDFLARE\_API\_TOKEN in GitHub; ADMIN\_PASSWORD as a Worker secret.
- Repo MatchanJJ/court-watch, branches per conventionalbranch.org, one PR per phase.
