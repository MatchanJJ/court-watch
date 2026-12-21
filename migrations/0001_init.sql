-- Court Watch initial schema. Spec: docs/trd.md (Database schema).
-- Timestamps are ISO-8601 UTC text; play_date and opening hours are Asia/Manila local.

create table venues (
  id integer primary key,
  name text not null,
  booking_url text not null unique,
  reader_id text not null,                   -- matches Reader.id
  reader_config text not null default '{}',  -- JSON from configFromUrl
  opens_at text not null,                    -- '06:00', local time
  closes_at text not null,                   -- '24:00'; earlier than opens_at means after midnight
  price_per_hour_centavos integer,
  is_active integer not null default 1,
  created_at text not null default (datetime('now'))
);

-- Latest successful read per venue and date
create table snapshots (
  venue_id integer not null references venues(id),
  play_date text not null,                   -- 'YYYY-MM-DD'
  fetched_at text not null,
  courts_json text not null,                 -- CourtDay[]
  primary key (venue_id, play_date)
);

-- Every attempt, pruned after 14 days
create table checks (
  id integer primary key,
  venue_id integer not null references venues(id),
  play_date text not null,
  started_at text not null,
  duration_ms integer not null,
  outcome text not null check (outcome in ('ok', 'network', 'timeout', 'blocked', 'changed')),
  detail text
);
create index checks_by_venue on checks (venue_id, started_at);

create table venue_health (
  venue_id integer primary key references venues(id),
  last_success_at text,
  failures_in_row integer not null default 0,
  last_error text,
  next_check_after text,                     -- backoff
  alerted_at text
);

create table settings (key text primary key, value text not null);

insert into settings (key, value) values
  ('check_interval_min', '15'),
  ('days_ahead', '7'),
  ('stale_after_min', '45'),
  ('near_days', '2'),
  ('far_interval_min', '60');
