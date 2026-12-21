import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

describe('migrations', () => {
  it('create the TRD tables and seed settings', async () => {
    const { results } = await env.DB.prepare(
      "select name from sqlite_master where type = 'table' and name not like '\\_%' escape '\\' and name not in ('sqlite_sequence', 'd1_migrations') order by name",
    ).all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual([
      'checks',
      'login_failures',
      'settings',
      'snapshots',
      'venue_health',
      'venues',
    ]);
    const s = await env.DB.prepare('select value from settings where key = ?')
      .bind('stale_after_min')
      .first<{ value: string }>();
    expect(s?.value).toBe('45');
  });

  it('rejects an unknown check outcome', async () => {
    await env.DB.prepare(
      "insert into venues (name, booking_url, reader_id, opens_at, closes_at) values ('V', 'https://v.test', 'x', '06:00', '24:00')",
    ).run();
    const bad = env.DB.prepare(
      "insert into checks (venue_id, play_date, started_at, duration_ms, outcome) values (1, '2026-12-22', '2026-12-21T00:00:00Z', 1, 'weird')",
    ).run();
    await expect(bad).rejects.toThrow();
  });
});
