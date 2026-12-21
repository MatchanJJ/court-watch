import { Hono } from 'hono';
import { admin } from './admin/routes';
import { runChecks } from './checker/run';
import { loadDay, pickDate } from './grid/load';
import { findSlots } from './grid/model';
import { GridPage, type PageQuery } from './grid/page';
import { telegramNotifier } from './telegram';

export const app = new Hono<{ Bindings: Env }>();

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
    hide: (c.req.query('hide') ?? '')
      .split(',')
      .map(Number)
      .filter(Number.isInteger)
      .filter((n) => n > 0),
    slot: c.req.query('slot'),
  };
  const day = await loadDay(c.env.DB, date, now, { from: q.from, to: q.to });
  const matches =
    q.from != null || q.hours != null
      ? findSlots(
          { ...day, venues: day.venues.filter((v) => !q.hide.includes(v.id)) },
          { from: q.from ?? 0, hours: q.hours ?? 1 },
        )
      : null;
  c.header('cache-control', 'public, max-age=60');
  return c.html(<GridPage day={day} now={now} q={q} matches={matches} />);
});

// For Court Split later: the same data the grid shows, stale rule applied.
app.get('/api/day', async (c) => {
  const now = new Date();
  const day = await loadDay(c.env.DB, pickDate(c.req.query('date'), now), now);
  c.header('cache-control', 'public, max-age=60');
  return c.json(day);
});

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    // Bound: Workers' fetch throws "Illegal invocation" when called as a method of another object.
    const f = fetch.bind(globalThis);
    await runChecks(env, new Date(controller.scheduledTime), {
      fetch: f,
      notify: telegramNotifier(env, f),
    });
  },
} satisfies ExportedHandler<Env>;
