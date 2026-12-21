import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { addDays } from '../src/readers/time';
import { manila } from '../src/time';

// The routes use the real clock, so snapshots are written for tomorrow (always fully in the future).
const tomorrow = () => addDays(manila(new Date()).date, 1);
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function courts(date: string) {
  const slot = (h: number, status: string) => ({
    start: `${date}T${String(h).padStart(2, '0')}:00`,
    end: `${date}T${String(h + 1).padStart(2, '0')}:00`,
    status,
    priceCentavos: 30000,
  });
  return JSON.stringify([
    {
      courtKey: '1',
      courtName: 'Court 1',
      slots: [slot(19, 'open'), slot(20, 'open'), slot(21, 'booked')],
    },
    {
      courtKey: '2',
      courtName: 'Court 2',
      slots: [slot(19, 'booked'), slot(20, 'open'), slot(21, 'open')],
    },
  ]);
}

async function seed(freshMin: number, staleMin: number) {
  await env.DB.batch(
    ['checks', 'snapshots', 'venue_health', 'venues'].map((t) =>
      env.DB.prepare(`delete from ${t}`),
    ),
  );
  await env.DB.prepare(
    `insert into venues (id, name, booking_url, reader_id, opens_at, closes_at) values
     (1, 'HomeCourt', 'https://www.homecourtpicklehouse.com/booking', 'homecourt', '04:00', '02:00'),
     (2, 'Supreme Court', 'https://reserve-supremecourt.com', 'dulaco', '00:00', '24:00'),
     (3, 'Never Read', 'https://never.dinkhubs.com', 'dinkhubs', '06:00', '24:00')`,
  ).run();
  const d = tomorrow();
  await env.DB.batch([
    env.DB.prepare('insert into snapshots values (1, ?, ?, ?)').bind(
      d,
      minutesAgo(freshMin),
      courts(d),
    ),
    env.DB.prepare('insert into snapshots values (2, ?, ?, ?)').bind(
      d,
      minutesAgo(staleMin),
      courts(d),
    ),
  ]);
}

const get = async (path: string) => {
  const res = await app.request(path, {}, env);
  // Text nodes escape ' as &#39;; decode it so assertions read like the page.
  return { status: res.status, body: (await res.text()).replaceAll('&#39;', "'") };
};

beforeEach(() => seed(6, 50));

describe('GET /', () => {
  it('renders the grid with freshness per venue and accessible cells', async () => {
    const { status, body } = await get(`/?date=${tomorrow()}`);
    expect(status).toBe(200);
    expect(body).toContain('Checked 6 min ago');
    expect(body).toContain('aria-label="HomeCourt, Court 1, 7 PM, open"');
    expect(body).toContain('aria-label="HomeCourt, Court 1, 9 PM, booked"');
    expect(body).toContain('Book on HomeCourt');
  });

  it("shows a stale venue as can't tell, never open, but keeps its Book link", async () => {
    const { body } = await get(`/?date=${tomorrow()}`);
    expect(body).toContain("Can't check right now");
    expect(body).toContain(`aria-label="Supreme Court, Court 1, 7 PM, can't tell"`);
    expect(body).not.toMatch(/aria-label="Supreme Court, [^"]*, open"/);
    expect(body).toContain('Book on Supreme Court');
    expect(body).toContain(`aria-label="Never Read, 7 PM, can't tell"`);
  });

  it('answers "from 7 PM, 2 hours" from saved data only', async () => {
    const { body } = await get(`/?date=${tomorrow()}&from=19&hours=2`);
    expect(body).toMatch(/2 hours free from 7 PM/);
    expect(body).toMatch(/<strong>HomeCourt<\/strong><span>Court 1, 7 PM–9 PM<\/span>/);
    expect(body).not.toMatch(/<strong>Supreme Court<\/strong>/);
  });

  it('says so when nothing is free', async () => {
    const { body } = await get(`/?date=${tomorrow()}&from=19&hours=3`);
    expect(body).toContain('Nothing free from 7 PM for 3 hours. Try another time or day.');
  });

  it('opens the slot sheet for an open cell only', async () => {
    const open = await get(`/?date=${tomorrow()}&slot=${encodeURIComponent('1|1|19')}`);
    expect(open.body).toMatch(
      /<dialog open[^>]*>.*HomeCourt.*Court 1, 7 PM–8 PM.*₱300\/hr.*Book on HomeCourt/s,
    );
    const stale = await get(`/?date=${tomorrow()}&slot=${encodeURIComponent('2|1|19')}`);
    expect(stale.body).not.toContain('<dialog');
  });

  it('hides venues on request and offers to show them again', async () => {
    const { body } = await get(`/?date=${tomorrow()}&hide=2`);
    expect(body).not.toContain('aria-label="Supreme Court, Court 1');
    // Collapsed in place: its header and Book link stay where they were.
    expect(body).toMatch(/id="v2".*aria-expanded="false"[^>]*>Show Supreme Court</s);
    expect(body).toContain('Book on Supreme Court');
  });

  it('falls back to today for a date outside the 7 shown', async () => {
    const { body } = await get('/?date=2020-01-01');
    const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
    // The calendar shows today and offers only the 7 days the grid covers.
    expect(body).toMatch(
      new RegExp(
        `type="date" name="date" value="${today}" min="${today}" max="\\d{4}-\\d{2}-\\d{2}"`,
      ),
    );
  });
});

describe('GET /api/day', () => {
  it('returns the day with the stale rule applied', async () => {
    const res = await app.request(`/api/day?date=${tomorrow()}`, {}, env);
    const day = (await res.json()) as {
      date: string;
      venues: { name: string; state: { kind: string } }[];
    };
    expect(day.date).toBe(tomorrow());
    expect(Object.fromEntries(day.venues.map((v) => [v.name, v.state.kind]))).toEqual({
      HomeCourt: 'fresh',
      'Supreme Court': 'stale',
      'Never Read': 'never',
    });
  });
});
