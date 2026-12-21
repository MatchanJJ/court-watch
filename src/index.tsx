import { Hono } from 'hono';
import { admin } from './admin/routes';
import { checkVenue, planRun, type VenueJob } from './checker/run';
import { loadDay, pickDate } from './grid/load';
import { findSlots } from './grid/model';
import { GridPage, type PageQuery } from './grid/page';

export const app = new Hono<{ Bindings: Env }>();

// With Workers Caching on, a response with no Cache-Control would be cached by default (2 h for a 200).
app.use('*', async (c, next) => {
  await next();
  if (!c.res.headers.has('cache-control')) c.res.headers.set('cache-control', 'no-store');
});

/** Public pages are cached this long; data that would turn stale within it already shows as stale. */
const PAGE_CACHE_S = 60;

app.get('/health', (c) => c.json({ ok: true }));
app.route('/admin', admin);

const int = (s: string | undefined, min: number, max: number) => {
  const n = Number(s);
  return s && Number.isInteger(n) && n >= min && n <= max ? n : undefined;
};

app.get('/', async (c) => {
  const now = new Date();
  const date = pickDate(c.req.query('date'), now);
  const q: PageQuery = {
    from: int(c.req.query('from'), 0, 30),
    to: int(c.req.query('to'), 1, 31),
    hours: int(c.req.query('hours'), 1, 8),
    venue: int(c.req.query('venue'), 1, 1_000_000),
    slot: c.req.query('slot'),
  };
  const day = await loadDay(c.env.DB, date, now, { from: q.from, to: q.to }, PAGE_CACHE_S);
  const matches =
    q.from != null || q.hours != null
      ? findSlots(day, { from: q.from ?? 0, hours: q.hours ?? 1 })
      : null;
  c.header('cache-control', `public, max-age=${PAGE_CACHE_S}`);
  return c.html(<GridPage day={day} now={now} q={q} matches={matches} />);
});

// For Court Split later: the same data the grid shows, stale rule applied.
app.get('/api/day', async (c) => {
  const now = new Date();
  const day = await loadDay(c.env.DB, pickDate(c.req.query('date'), now), now, {}, PAGE_CACHE_S);
  c.header('cache-control', `public, max-age=${PAGE_CACHE_S}`);
  return c.json(day);
});

export default {
  fetch: app.fetch,
  // The cron only plans; each due venue becomes one queue message, checked in its own invocation
  // so no single run has to fit every venue into the Workers Free CPU limit.
  async scheduled(controller, env) {
    const jobs = await planRun(env, new Date(controller.scheduledTime));
    if (jobs.length) await env.CHECKS.sendBatch(jobs.map((body) => ({ body })));
  },
  async queue(batch, env) {
    for (const m of batch.messages) {
      // Bound: Workers' fetch throws "Illegal invocation" when called as a method of another object.
      await checkVenue(env, new Date(), m.body, { fetch: fetch.bind(globalThis) });
      m.ack();
    }
  },
} satisfies ExportedHandler<Env, VenueJob>;
