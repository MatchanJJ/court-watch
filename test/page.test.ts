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
    env.DB.prepare(
      'insert into snapshots (venue_id, play_date, fetched_at, courts_json) values (1, ?, ?, ?)',
    ).bind(d, minutesAgo(freshMin), courts(d)),
    env.DB.prepare(
      'insert into snapshots (venue_id, play_date, fetched_at, courts_json) values (2, ?, ?, ?)',
    ).bind(d, minutesAgo(staleMin), courts(d)),
  ]);
}

const get = async (path: string) => {
  const res = await app.request(path, {}, env);
  // Text nodes escape ' as &#39;; decode it so assertions read like the page.
  return {
    status: res.status,
    headers: res.headers,
    body: (await res.text()).replaceAll('&#39;', "'"),
  };
};

beforeEach(() => seed(6, 50));

describe('GET /', () => {
  it('shows a card per venue, with open slots only from fresh data', async () => {
    const { status, body } = await get(`/?date=${tomorrow()}`);
    expect(status).toBe(200);
    expect(body).toMatch(
      /class="card" href="\/\?date=[\d-]+&amp;venue=1">.*Checked 6 min ago.*>4<small> open slots<\/small>.*HomeCourt<\/h3>.*Next open at 7 PM\..*2 courts.*from ₱300\/hr/s,
    );
    expect(body).toMatch(/venue=2">.*Can't check right now.*Can't tell.*Supreme Court<\/h3>/s);
    expect(body).toMatch(/venue=3">.*Can't tell.*Never Read<\/h3>/s);
    // Timeslots stay off the dashboard until a card is opened.
    expect(body).not.toContain('aria-label="Court 1');
  });

  it("opens one venue's timeslots from its card", async () => {
    const { body } = await get(`/?date=${tomorrow()}&venue=1`);
    expect(body).toContain('← All venues');
    expect(body).toContain('Checked 6 min ago');
    expect(body).toContain('aria-label="Court 1, 7 PM, open"');
    expect(body).toContain('aria-label="Court 1, 9 PM, booked"');
    expect(body).toContain('Book on HomeCourt');
    expect(body).not.toContain('Supreme Court');
    // Tapping a slot keeps the venue open behind the sheet.
    expect(body).toMatch(/href="\/\?date=[\d-]+&amp;venue=1&amp;slot=1-19"/);
  });

  it("shows a stale venue as can't tell, never open, but keeps its Book link", async () => {
    const stale = (await get(`/?date=${tomorrow()}&venue=2`)).body;
    expect(stale).toContain("Can't check right now");
    expect(stale).toContain(`aria-label="Court 1, 7 PM, can't tell"`);
    expect(stale).not.toMatch(/aria-label="[^"]*, open"/);
    expect(stale).toContain('Book on Supreme Court');
    const never = (await get(`/?date=${tomorrow()}&venue=3`)).body;
    expect(never).toContain(`aria-label="7 PM, can't tell"`);
  });

  it('is cached for a minute, so data that would go stale within it already shows as stale', async () => {
    const { headers } = await get(`/?date=${tomorrow()}`);
    expect(headers.get('cache-control')).toBe('public, max-age=60');
    await seed(44, 50); // 44 min old now, 45 by the end of the cached copy's minute
    const { body } = await get(`/?date=${tomorrow()}&venue=1`);
    expect(body).not.toMatch(/aria-label="[^"]*, open"/);
  });

  it('marks every other response as not cacheable', async () => {
    expect((await get('/health')).headers.get('cache-control')).toBe('no-store');
    expect((await get('/admin')).headers.get('cache-control')).toBe('no-store');
  });

  it('says so for a venue that is not saved', async () => {
    const { body } = await get(`/?date=${tomorrow()}&venue=99`);
    expect(body).toContain("That venue isn't on Court Watch.");
  });

  it('offers a light/dark toggle that applies a saved choice before paint', async () => {
    const { body } = await get(`/?date=${tomorrow()}`);
    expect(body).toMatch(
      /<button type="button" class="theme" id="theme" data-state="light" aria-label="Switch to dark mode" hidden="">/,
    );
    expect(body).toMatch(/class="tbody tmoon".*class="tbody tsun"/s);
    expect(body).toMatch(/localStorage\.getItem\('theme'\).*<\/head>/s);
    expect(body).toContain(':root[data-theme=dark]{');
  });

  it('narrows each card to a From–To range and names courts free the whole time', async () => {
    const { body } = await get(`/?date=${tomorrow()}&from=19&to=21`);
    expect(body).toMatch(/venue=1">.*>3<small> open slots<\/small>.*1 court free 7 PM–9 PM\./s);
    expect(body).not.toContain('class="found"');
    const none = (await get(`/?date=${tomorrow()}&from=19&to=22`)).body;
    expect(none).toMatch(
      /venue=1">.*>4<small> open slots<\/small>.*No court is free the whole time\./s,
    );
  });

  it('puts the venue with the most open slots in the range first', async () => {
    await env.DB.prepare(
      `insert into venues (id, name, booking_url, reader_id, opens_at, closes_at)
       values (4, 'Early Bird', 'https://early.dinkhubs.com', 'dinkhubs', '06:00', '24:00')`,
    ).run();
    const d = tomorrow();
    const slot = (h: number) => ({
      start: `${d}T${String(h).padStart(2, '0')}:00`,
      end: `${d}T${String(h + 1).padStart(2, '0')}:00`,
      status: 'open',
      priceCentavos: 20000,
    });
    // Most open over the whole day (5), but none from 7 PM.
    const early = [{ courtKey: 'a', courtName: 'Court A', slots: [6, 7, 8, 9, 10].map(slot) }];
    await env.DB.prepare(
      'insert into snapshots (venue_id, play_date, fetched_at, courts_json) values (4, ?, ?, ?)',
    )
      .bind(d, minutesAgo(6), JSON.stringify(early))
      .run();
    const order = (body: string) =>
      [...body.matchAll(/<h3 class="ctitle">([^<]+)</g)].map((m) => m[1]);
    expect(order((await get(`/?date=${d}`)).body)[0]).toBe('Early Bird');
    expect(order((await get(`/?date=${d}&from=19&to=22`)).body)[0]).toBe('HomeCourt');
  });

  it('highlights the filtered hours in the venue grid and keeps the rest of the day', async () => {
    const { body } = await get(`/?date=${tomorrow()}&venue=1&from=20&to=21`);
    expect(body).toMatch(/<th scope="col" class="sel">8p<\/th>/);
    expect(body).toMatch(/<th scope="col">7p<\/th>/);
    expect(body).toMatch(/<th scope="col">9p<\/th>/);
  });

  it('asks for an end after the start and ignores it', async () => {
    const { body } = await get(`/?date=${tomorrow()}&from=19&to=19`);
    expect(body).toContain('Pick a To time after 7 PM.');
    expect(body).toMatch(/venue=1">.*>4<small> open slots<\/small>/s);
  });

  it('opens the slot sheet for an open cell only', async () => {
    const open = await get(`/?date=${tomorrow()}&venue=1&slot=1-19`);
    expect(open.body).toMatch(
      /<dialog open[^>]*>.*HomeCourt.*Court 1, 7 PM–8 PM.*₱300\/hr.*class="book book-cta"[^>]*>Book on HomeCourt/s,
    );
    const stale = await get(`/?date=${tomorrow()}&venue=2&slot=1-19`);
    expect(stale.body).not.toContain('<dialog');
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
