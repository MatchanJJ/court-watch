import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { readerFor } from '../readers';
import { politeFetch } from '../readers/http';
import { ReaderFailure, type CourtDay, type Reader } from '../readers/types';
import { inCheckWindow } from '../checker/planner';
import { loadSettings } from '../settings';
import { manila } from '../time';
import { requirePassword } from './auth';

type VenueRow = {
  id: number;
  name: string;
  booking_url: string;
  reader_id: string;
  opens_at: string;
  closes_at: string;
  price_per_hour_centavos: number | null;
  is_active: number;
  last_success_at: string | null;
  failures_in_row: number | null;
  last_error: string | null;
};

export const admin = new Hono<{ Bindings: Env }>();
admin.use('*', requirePassword);

/** Reader and config come from the link, on the server; never from the form. */
function derive(
  link: string,
): { url: URL; reader: Reader; config: Record<string, string> } | { error: string } {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return { error: 'That is not a web address.' };
  }
  if (url.protocol !== 'https:') return { error: 'Use the https:// booking link.' };
  const reader = readerFor(url);
  if (!reader)
    return { error: 'No reader for this site yet. A new platform needs a new reader file.' };
  try {
    return { url, reader, config: reader.configFromUrl(url) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const HHMM = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
function venueFields(f: Record<string, string | File>) {
  const s = (k: string) => (typeof f[k] === 'string' ? (f[k] as string).trim() : '');
  const errors: string[] = [];
  const name = s('name');
  if (!name || name.length > 80) errors.push('Name is required (80 characters at most).');
  const opens = s('opens_at');
  const closes = s('closes_at');
  if (!HHMM.test(opens) || !HHMM.test(closes))
    errors.push('Hours must be HH:MM, like 06:00 or 24:00.');
  const priceText = s('price');
  const price = priceText === '' ? null : Math.round(Number(priceText) * 100);
  if (price != null && !(Number.isFinite(price) && price >= 0))
    errors.push('Price is pesos per hour, like 300.');
  return { name, opens, closes, price, active: f.is_active === 'on' ? 1 : 0, errors };
}

const isUnique = (e: unknown) => String(e).includes('UNIQUE');

/** Same reader and same config is the same venue, however the link is spelled. */
async function alreadySaved(
  db: D1Database,
  readerId: string,
  config: Record<string, string>,
  exceptId = 0,
) {
  const row = await db
    .prepare('select id from venues where reader_id = ? and reader_config = ? and id != ?')
    .bind(readerId, JSON.stringify(config), exceptId)
    .first();
  return row != null;
}
const DUPLICATE = 'That venue is already saved (same booking site).';
// Matches the backoff: by the third failure in a row it is not a one-off blip.
const NEEDS_ATTENTION = 3;

admin.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `select v.*, h.last_success_at, h.failures_in_row, h.last_error
     from venues v left join venue_health h on h.venue_id = v.id order by v.is_active desc, v.name`,
  ).all<VenueRow>();
  const { stale_after_min: staleMin } = await loadSettings(c.env.DB);
  const now = new Date();
  const ago = new Date(now.getTime() - staleMin * 60_000);
  // A job Cloudflare cuts off (CPU limit) writes nothing, so it never counts as a failure:
  // catch it as a venue that has been in its check window long enough but has no fresh read.
  const silent = (v: VenueRow) =>
    !!v.is_active &&
    !!v.last_success_at &&
    inCheckWindow(manila(now).minutes, v.opens_at, v.closes_at) &&
    inCheckWindow(manila(ago).minutes, v.opens_at, v.closes_at) &&
    Date.parse(v.last_success_at) < ago.getTime();
  const attention = (v: VenueRow) => (v.failures_in_row ?? 0) >= NEEDS_ATTENTION || silent(v);
  const failing = results.filter((v) => v.is_active && attention(v));
  return c.html(
    <Layout title="Venues">
      {failing.length > 0 ? (
        <p class="bad" role="status">
          Needs attention: {failing.map((v) => v.name).join(', ')}. Their slots show "can't tell"
          until a check succeeds.
        </p>
      ) : (
        <p role="status">All active venues are reading fine.</p>
      )}
      <table>
        <thead>
          <tr>
            <th>Venue</th>
            <th>Reader</th>
            <th>Hours</th>
            <th>Health</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {results.map((v) => (
            <tr class={v.is_active ? undefined : 'off'}>
              <td>
                {v.name}
                {!v.is_active && ' (off)'}
              </td>
              <td>{v.reader_id}</td>
              <td>
                {v.opens_at}–{v.closes_at}
              </td>
              <td>
                {v.last_success_at
                  ? `Last success ${v.last_success_at.slice(0, 16).replace('T', ' ')} UTC`
                  : 'Never read'}
                {silent(v) && (
                  <div class="bad">
                    <strong>Needs attention. </strong>No fresh read in {staleMin} minutes; the check
                    may be getting cut off.
                  </div>
                )}
                {(v.failures_in_row ?? 0) > 0 && (
                  <div class="bad">
                    {(v.failures_in_row ?? 0) >= NEEDS_ATTENTION && (
                      <strong>Needs attention. </strong>
                    )}
                    {v.failures_in_row} failures in a row: {v.last_error}
                  </div>
                )}
              </td>
              <td>
                <a href={`/admin/venues/${v.id}`}>Edit</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Add a venue</h2>
      <form method="post" action="/admin/preview">
        <label>
          Booking link <input name="url" type="url" required placeholder="https://…" />
        </label>
        <button>Check this link</button>
      </form>
    </Layout>,
  );
});

admin.post('/preview', async (c) => {
  const link = String((await c.req.parseBody()).url ?? '');
  const d = derive(link);
  if ('error' in d)
    return c.html(
      <Layout title="Add a venue">
        <p class="bad">{d.error}</p>
        <a href="/admin">Back</a>
      </Layout>,
    );
  const date = manila(new Date()).date;
  let courts: CourtDay[] | null = null;
  let failure = '';
  try {
    const venue = {
      id: 0,
      name: '',
      bookingUrl: d.url.href,
      readerId: d.reader.id,
      readerConfig: d.config,
      opensAt: '',
      closesAt: '',
      pricePerHourCentavos: null,
    };
    courts = await d.reader.fetchDay(venue, date, {
      fetch: politeFetch(fetch.bind(globalThis)),
      timeZone: 'Asia/Manila',
      log: () => {},
      memo: new Map(),
    });
  } catch (e) {
    failure = e instanceof ReaderFailure ? `${e.kind}: ${e.detail}` : String(e);
  }
  return c.html(
    <Layout title="Add a venue">
      <p>Reader: {d.reader.id}</p>
      {failure ? (
        <p class="bad">Test check failed: {failure}</p>
      ) : (
        <>
          <p>Test check for {date} found:</p>
          <table>
            <thead>
              <tr>
                <th>Court</th>
                <th>Open</th>
                <th>Booked</th>
                <th>Closed</th>
                <th>Hours</th>
              </tr>
            </thead>
            <tbody>
              {courts!.map((ct) => {
                const n = (st: string) => ct.slots.filter((s) => s.status === st).length;
                return (
                  <tr>
                    <td>{ct.courtName}</td>
                    <td>{n('open')}</td>
                    <td>{n('booked')}</td>
                    <td>{n('closed')}</td>
                    <td>
                      {ct.slots.length
                        ? `${ct.slots[0]!.start.slice(11)}–${ct.slots.at(-1)!.end.slice(11)}`
                        : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      <VenueForm action="/admin/venues" url={d.url.href} submit="Save venue" />
    </Layout>,
  );
});

admin.post('/venues', async (c) => {
  const f = await c.req.parseBody();
  const d = derive(String(f.url ?? ''));
  const v = venueFields(f);
  const errors = 'error' in d ? [d.error, ...v.errors] : v.errors;
  if (errors.length || 'error' in d) return c.html(<ErrorPage errors={errors} />, 400);
  if (await alreadySaved(c.env.DB, d.reader.id, d.config))
    return c.html(<ErrorPage errors={[DUPLICATE]} />, 400);
  try {
    await c.env.DB.prepare(
      `insert into venues (name, booking_url, reader_id, reader_config, opens_at, closes_at, price_per_hour_centavos)
       values (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(v.name, d.url.href, d.reader.id, JSON.stringify(d.config), v.opens, v.closes, v.price)
      .run();
  } catch (e) {
    if (isUnique(e)) return c.html(<ErrorPage errors={[DUPLICATE]} />, 400);
    throw e;
  }
  return c.redirect('/admin', 303);
});

admin.get('/venues/:id', async (c) => {
  const v = await c.env.DB.prepare('select * from venues where id = ?')
    .bind(Number(c.req.param('id')))
    .first<VenueRow>();
  if (!v) return c.notFound();
  return c.html(
    <Layout title={`Edit ${v.name}`}>
      <VenueForm action={`/admin/venues/${v.id}`} url={v.booking_url} v={v} submit="Save changes" />
    </Layout>,
  );
});

admin.post('/venues/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const f = await c.req.parseBody();
  const d = derive(String(f.url ?? ''));
  const v = venueFields(f);
  const errors = 'error' in d ? [d.error, ...v.errors] : v.errors;
  if (errors.length || 'error' in d) return c.html(<ErrorPage errors={errors} />, 400);
  if (await alreadySaved(c.env.DB, d.reader.id, d.config, id))
    return c.html(<ErrorPage errors={[DUPLICATE]} />, 400);
  try {
    const r = await c.env.DB.prepare(
      `update venues set name = ?, booking_url = ?, reader_id = ?, reader_config = ?, opens_at = ?, closes_at = ?,
       price_per_hour_centavos = ?, is_active = ? where id = ?`,
    )
      .bind(
        v.name,
        d.url.href,
        d.reader.id,
        JSON.stringify(d.config),
        v.opens,
        v.closes,
        v.price,
        v.active,
        id,
      )
      .run();
    if (!r.meta.changes) return c.notFound();
  } catch (e) {
    if (isUnique(e)) return c.html(<ErrorPage errors={[DUPLICATE]} />, 400);
    throw e;
  }
  return c.redirect('/admin', 303);
});

admin.get('/health', async (c) => {
  const { results } = await c.env.DB.prepare(
    `select v.name, c.play_date, c.started_at, c.duration_ms, c.outcome, c.detail
     from checks c join venues v on v.id = c.venue_id order by c.started_at desc, c.id desc limit 200`,
  ).all<{
    name: string;
    play_date: string;
    started_at: string;
    duration_ms: number;
    outcome: string;
    detail: string | null;
  }>();
  return c.html(
    <Layout title="Recent checks">
      <table>
        <thead>
          <tr>
            <th>When (UTC)</th>
            <th>Venue</th>
            <th>Date</th>
            <th>Outcome</th>
            <th>ms</th>
            <th>Detail</th>
          </tr>
        </thead>
        <tbody>
          {results.map((r) => (
            <tr class={r.outcome === 'ok' ? undefined : 'bad'}>
              <td>{r.started_at.slice(0, 16).replace('T', ' ')}</td>
              <td>{r.name}</td>
              <td>{r.play_date}</td>
              <td>{r.outcome}</td>
              <td>{r.duration_ms}</td>
              <td>{r.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Layout>,
  );
});

function VenueForm(p: { action: string; url: string; submit: string; v?: VenueRow }) {
  const price = p.v?.price_per_hour_centavos;
  return (
    <form method="post" action={p.action} class="stack">
      <label>
        Booking link <input name="url" type="url" required value={p.url} />
      </label>
      <label>
        Name <input name="name" required maxlength={80} value={p.v?.name ?? ''} />
      </label>
      <label>
        Opens (HH:MM){' '}
        <input
          name="opens_at"
          required
          pattern="([01]\d|2[0-3]):[0-5]\d"
          value={p.v?.opens_at ?? ''}
        />
      </label>
      <label>
        Closes (HH:MM, 24:00 for midnight){' '}
        <input name="closes_at" required value={p.v?.closes_at ?? ''} />
      </label>
      <label>
        Price per hour in pesos (optional){' '}
        <input name="price" inputmode="decimal" value={price == null ? '' : String(price / 100)} />
      </label>
      <label>
        <input type="checkbox" name="is_active" checked={p.v ? p.v.is_active === 1 : true} /> Active
      </label>
      <button>{p.submit}</button>
    </form>
  );
}

function ErrorPage({ errors }: { errors: string[] }) {
  return (
    <Layout title="Not saved">
      <ul class="bad">
        {errors.map((e) => (
          <li>{e}</li>
        ))}
      </ul>
      <a href="/admin">Back</a>
    </Layout>
  );
}

function Layout({ title, children }: { title: string; children: Child }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>{title} · Court Watch admin</title>
        <style>{`body{font-family:system-ui,sans-serif;margin:16px;max-width:1000px;color-scheme:light dark}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px;border-bottom:1px solid #8884;vertical-align:top}
.bad{color:#c0392b}.off{opacity:.6}.stack{display:grid;gap:10px;max-width:480px;margin-top:16px}
label{display:grid;gap:4px}input,button{font:inherit;padding:8px;min-height:44px}nav a{margin-right:12px}`}</style>
      </head>
      <body>
        <nav>
          <a href="/admin">Venues</a>
          <a href="/admin/health">Recent checks</a>
          <a href="/">Grid</a>
        </nav>
        <h1>{title}</h1>
        {children}
      </body>
    </html>
  );
}
