import { env } from 'cloudflare:workers';
import { applyD1Migrations } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { readerById, readerFor } from '../src/readers';

describe('seeded venues', () => {
  it('each picks its reader from its link, with the config that reader derives', async () => {
    // checker tests clear venues; re-run the seed into a clean table.
    await env.DB.batch(
      ['checks', 'snapshots', 'venue_health', 'venues'].map((t) =>
        env.DB.prepare(`delete from ${t}`),
      ),
    );
    await env.DB.prepare("delete from d1_migrations where name = '0003_seed_venues.sql'").run();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    const { results } = await env.DB.prepare(
      'select booking_url, reader_id, reader_config from venues',
    ).all<{
      booking_url: string;
      reader_id: string;
      reader_config: string;
    }>();
    expect(results).toHaveLength(5);
    for (const v of results) {
      const url = new URL(v.booking_url);
      expect(readerFor(url)?.id).toBe(v.reader_id);
      expect(JSON.parse(v.reader_config)).toEqual(readerById(v.reader_id)!.configFromUrl(url));
    }
  });
});
