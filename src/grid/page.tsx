import { raw } from 'hono/html';
import { addDays } from '../readers/time';
import { manila } from '../time';
import { searchHours, type Cell, type Day, type Match, type VenueDay } from './model';

export type PageQuery = {
  from?: number;
  to?: number;
  /** The venue whose timeslots are open; none means the dashboard of venue cards. */
  venue?: number;
  slot?: string;
};

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LABEL: Record<Cell['status'], string> = {
  open: 'open',
  booked: 'booked',
  closed: 'closed',
  unknown: "can't tell",
};
const SYMBOL: Record<Cell['status'], string> = { open: '', booked: '✕', closed: '', unknown: '?' };

/** 19 -> '7 PM', 24 -> '12 AM' */
/** A short court list: names up to 3, else "18 courts: 7–15, 17–26" (or "A, B and 16 more"). */
export function courtList(names: string[]): string {
  if (names.length <= 3) return names.join(', ');
  const nums = names.map((n) => /^Court (\d+)$/.exec(n)?.[1]).map(Number);
  if (nums.some((n) => !n)) return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  nums.sort((a, b) => a - b);
  const runs: string[] = [];
  for (const [i, n] of nums.entries()) {
    if (i > 0 && n === nums[i - 1]! + 1)
      runs[runs.length - 1] = `${runs.at(-1)!.split('–')[0]}–${n}`;
    else runs.push(String(n));
  }
  return `${names.length} courts: ${runs.join(', ')}`;
}

export function hourLabel(h: number): string {
  const x = h % 24;
  return `${x % 12 === 0 ? 12 : x % 12} ${x < 12 ? 'AM' : 'PM'}`;
}
const shortHour = (h: number) => hourLabel(h).replace(' AM', 'a').replace(' PM', 'p');
const peso = (c?: number) =>
  c == null ? '' : `₱${(c / 100).toLocaleString('en-PH', { maximumFractionDigits: 0 })}/hr`;
const checked = (v: VenueDay) =>
  v.state.kind === 'fresh'
    ? v.state.minutesAgo < 1
      ? 'Checked just now'
      : `Checked ${v.state.minutesAgo} min ago`
    : "Can't check right now";

function dateChip(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === addDays(today, 1)) return 'Tomorrow';
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAY[d.getUTCDay()]} ${d.getUTCDate()}`;
}

function href(date: string, q: PageQuery, over: Partial<PageQuery> = {}): string {
  const m = { ...q, ...over };
  const p = new URLSearchParams({ date });
  if (m.from != null) p.set('from', String(m.from));
  if (m.to != null) p.set('to', String(m.to));
  if (m.venue != null) p.set('venue', String(m.venue));
  if (m.slot) p.set('slot', m.slot);
  return `/?${p}`;
}

export function GridPage(props: { day: Day; now: Date; q: PageQuery; matches: Match[] | null }) {
  const { day, now, q, matches } = props;
  const today = manila(now).date;
  const nowHour = day.date === today ? Math.floor(manila(now).minutes / 60) : null;
  const sheet = q.slot && q.venue != null ? findSheet(day, q.venue, q.slot) : null;
  const venue = q.venue != null ? day.venues.find((v) => v.id === q.venue) : undefined;
  const options = Array.from({ length: 24 }, (_, i) => i + 4); // 4 AM to 3 AM next day
  const ends = options.map((h) => h + 1); // 5 AM to 4 AM next day
  const hours = searchHours(q);
  const range =
    q.from != null && q.to != null
      ? `${hourLabel(q.from)} to ${hourLabel(q.to)}`
      : q.from != null
        ? `from ${hourLabel(q.from)}`
        : `before ${hourLabel(q.to ?? 0)}`;

  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <title>{venue ? `${venue.name} · Court Watch` : 'Court Watch'}</title>
        <style>{raw(CSS)}</style>
        {/* Runs before paint so a saved theme never flashes the other one. */}
        <script>{raw(THEME_HEAD)}</script>
      </head>
      <body>
        {venue && (
          // Stays on screen while scrolling a long venue grid, so the way back is always one tap.
          <nav class="topbar" aria-label="Breadcrumb">
            <a class="back" href={href(day.date, { ...q, venue: undefined, slot: undefined })}>
              ← All venues
            </a>
            <span class="crumb" aria-current="page">
              {venue.name}
            </span>
          </nav>
        )}
        <header>
          <div class="brand">
            <h1>
              <a class="home" href={href(day.date, { ...q, venue: undefined, slot: undefined })}>
                Court Watch
              </a>
            </h1>
            {/* Shown by the script; without JavaScript the page just follows the device setting. */}
            <button
              type="button"
              class="theme"
              id="theme"
              data-state="light"
              aria-label="Switch to dark mode"
              hidden
            >
              <span class="tsky tnight" aria-hidden="true">
                {STARS.map(([x, y, r, ms], i) => (
                  <span
                    class="tstar"
                    style={`left:${x}%;top:${y}%;width:${r * 2}px;height:${r * 2}px;animation-duration:${ms}ms;animation-delay:${-i * 530}ms`}
                  />
                ))}
              </span>
              <span class="tsky tday" aria-hidden="true" />
              <span class="tbody tmoon" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                </svg>
              </span>
              <span class="tbody tsun" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2m-7.07-17.07 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                </svg>
              </span>
            </button>
          </div>
          <p class="sub">Open pickleball courts in Panabo. Book on each venue's own site.</p>
          <form method="get" action="/" class="filters">
            <label>
              Day
              {/* Native calendar, limited to the 7 days the grid covers; picking a day reloads. */}
              <input
                type="date"
                name="date"
                value={day.date}
                min={today}
                max={addDays(today, 6)}
                required
                onchange="this.form.requestSubmit()"
              />
            </label>
            {venue && <input type="hidden" name="venue" value={venue.id} />}
            <label>
              From
              <select name="from">
                <option value="">Any time</option>
                {options.map((h) => (
                  <option value={h} selected={q.from === h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              To
              <select name="to">
                <option value="">Any time</option>
                {ends.map((h) => (
                  <option value={h} selected={q.to === h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit">Find a slot</button>
            {(q.from != null || q.to != null) && (
              <a href={href(day.date, { venue: q.venue })}>Clear</a>
            )}
          </form>
        </header>

        <main>
          {q.from != null && q.to != null && q.to <= q.from && (
            <p class="empty" role="status">
              Pick a To time after {hourLabel(q.from)}.
            </p>
          )}
          {matches && (
            <section class="found" aria-live="polite">
              <h2>
                Free {range}, {dateChip(day.date, today).toLowerCase()}
              </h2>
              {matches.length === 0 ? (
                <p class="empty">
                  {q.from != null && q.to != null
                    ? `No court is free the whole time ${range}. Try a shorter range or another day.`
                    : `Nothing free ${range}. Try another time or day.`}
                </p>
              ) : (
                <ul>
                  {matches.map((m) => {
                    const v = day.venues.find((x) => x.id === m.venueId)!;
                    return (
                      <li>
                        <strong>{m.venueName}</strong>
                        <span>
                          {courtList(m.courts)}, {hourLabel(m.start)}–{hourLabel(m.start + hours)}
                        </span>
                        <span class="price">{peso(m.priceCentavos)}</span>
                        <a href={href(day.date, { ...q, venue: v.id, slot: undefined })}>
                          See times
                        </a>
                        <a class="book" href={v.bookingUrl} target="_blank" rel="noopener">
                          Book on {v.name}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {q.venue != null && !venue ? (
            <p class="empty">
              That venue isn't on Court Watch.{' '}
              <a href={href(day.date, { ...q, venue: undefined, slot: undefined })}>
                See all venues
              </a>
            </p>
          ) : venue ? (
            <VenueView v={venue} day={day} q={q} nowHour={nowHour} />
          ) : (
            <section aria-labelledby="venues-title">
              <h2 id="venues-title" class="sr">
                Venues
              </h2>
              <ul class="cards">
                {day.venues.map((v) => (
                  <li>
                    <VenueCard v={v} day={day} q={q} nowHour={nowHour} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {venue && (
            <p class="legend" aria-hidden="true">
              <span class="c open"></span> Open <span class="c booked">✕</span> Booked{' '}
              <span class="c unknown">?</span> Can't tell <span class="c closed"></span> Closed
            </p>
          )}
          <p class="note">
            Court Watch only reads each venue's public booking page and never books for you. Open
            means open at the last check; always confirm on the venue's site.
          </p>
        </main>

        {sheet && (
          <dialog open class="sheet" aria-labelledby="sheet-title">
            <h2 id="sheet-title">{sheet.venue.name}</h2>
            <p>
              {sheet.court}, {hourLabel(sheet.cell.hour)}–{hourLabel(sheet.cell.hour + 1)}
            </p>
            {sheet.cell.priceCentavos != null && (
              <p class="price">{peso(sheet.cell.priceCentavos)}</p>
            )}
            <p class="fresh">{checked(sheet.venue)}</p>
            <a class="book big" href={sheet.venue.bookingUrl} target="_blank" rel="noopener">
              Book on {sheet.venue.name}
            </a>
            <a class="close" href={href(day.date, { ...q, slot: undefined })}>
              Close
            </a>
          </dialog>
        )}
        <script>{raw(SCRIPT)}</script>
      </body>
    </html>
  );
}

/** A dashboard card: one venue's day at a glance; the whole card opens its timeslots. */
function VenueCard(props: { v: VenueDay; day: Day; q: PageQuery; nowHour: number | null }) {
  const { v, day, q, nowHour } = props;
  const open = v.courts.flatMap((c) => c.cells).filter((c) => c.status === 'open');
  const next = day.hours.find(
    (h) =>
      (nowHour == null || h >= nowHour) &&
      v.courts.some((c) => c.cells.some((x) => x.hour === h && x.status === 'open')),
  );
  const prices = open.map((c) => c.priceCentavos).filter((p): p is number => p != null);
  const fresh = v.state.kind === 'fresh';
  const tone = !fresh ? 'unknown' : open.length === 0 ? 'none' : 'open';
  const summary = !fresh
    ? "Its data is too old to show; check the venue's own site."
    : open.length === 0
      ? 'Every court is booked or closed for this day.'
      : next != null
        ? `Next open at ${hourLabel(next)}.`
        : 'Open slots later in the day.';
  return (
    <a class="card" href={href(day.date, { ...q, venue: v.id, slot: undefined })}>
      <div class="cover-wrap">
        <div class={`cover ${tone}`}>
          <span class="pill">{checked(v)}</span>
          {!fresh ? (
            <span class="big">Can't tell</span>
          ) : (
            <span class="big">
              {open.length}
              <small> open {open.length === 1 ? 'slot' : 'slots'}</small>
            </span>
          )}
        </div>
        {/* The notch: a block with a concave corner, plus a fillet at each end where the cut meets
            the cover's edges. Painted in the page colour, so the cover seems bitten. */}
        <span class="notch" aria-hidden="true" />
        <span class="fillet f-top" aria-hidden="true" />
        <span class="fillet f-left" aria-hidden="true" />
        <span class="disc" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M7 7h10v10" />
            <path d="M7 17 17 7" />
          </svg>
        </span>
      </div>
      <h3 class="ctitle">{v.name}</h3>
      <p class="cdesc">{summary}</p>
      {v.courts.length > 0 && (
        <ul class="tags">
          <li>
            {v.courts.length} {v.courts.length === 1 ? 'court' : 'courts'}
          </li>
          {fresh && prices.length > 0 && <li>from {peso(Math.min(...prices))}</li>}
        </ul>
      )}
    </a>
  );
}

/** One venue's timeslots: its own header and scroll pane. */
function VenueView(props: { v: VenueDay; day: Day; q: PageQuery; nowHour: number | null }) {
  const { v: all, day: allDay, q, nowHour } = props;
  // Only this venue's own hours: from its first to its last hour that isn't closed.
  const used = allDay.hours.flatMap((_, i) =>
    all.courts.some((c) => c.cells[i]!.status !== 'closed') ? [i] : [],
  );
  const [lo, hi] = used.length ? [used[0]!, used.at(-1)! + 1] : [0, allDay.hours.length];
  const day = { ...allDay, hours: allDay.hours.slice(lo, hi) };
  const v = { ...all, courts: all.courts.map((c) => ({ ...c, cells: c.cells.slice(lo, hi) })) };
  return (
    <>
      <section class="venue" aria-labelledby="vname">
        <div class="vhead">
          <h2 class="vname" id="vname">
            {v.name}
          </h2>
          <span class={v.state.kind === 'fresh' ? 'fresh' : 'stale'}>{checked(v)}</span>
          <span class="links">
            <a class="book" href={v.bookingUrl} target="_blank" rel="noopener">
              Book on {v.name}
            </a>
          </span>
        </div>
        {day.hours.length === 0 ? (
          <p class="empty pad">No court times saved for this day yet.</p>
        ) : (
          <div class="scroller">
            <table>
              <thead>
                <tr>
                  <th class="pin" scope="col">
                    <span class="sr">Court</span>
                  </th>
                  {day.hours.map((h) => (
                    <th scope="col" class={h === nowHour ? 'now' : undefined}>
                      {shortHour(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {v.courts.length === 0 ? (
                  <tr>
                    <th class="pin court" scope="row">
                      Courts
                    </th>
                    {day.hours.map((h) => (
                      <td class={h === nowHour ? 'now' : undefined}>
                        <span
                          class="c unknown"
                          role="img"
                          aria-label={`${hourLabel(h)}, can't tell`}
                        >
                          ?
                        </span>
                      </td>
                    ))}
                  </tr>
                ) : (
                  v.courts.map((c, ci) => (
                    <tr>
                      <th class="pin court" scope="row">
                        {c.name}
                      </th>
                      {c.cells.map((cell) => {
                        // The venue is in the heading; repeating it in 600+ cells made Supreme Court's page 119 KB.
                        const label = `${c.name}, ${hourLabel(cell.hour)}, ${LABEL[cell.status]}`;
                        return (
                          <td class={cell.hour === nowHour ? 'now' : undefined}>
                            {cell.status === 'open' ? (
                              <a
                                class="c open"
                                aria-label={label}
                                href={href(day.date, {
                                  ...q,
                                  slot: `${ci + 1}-${cell.hour}`,
                                })}
                              />
                            ) : (
                              <span class={`c ${cell.status}`} role="img" aria-label={label}>
                                {SYMBOL[cell.status]}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

/** The tapped cell ("court position-hour"), only if it is still open in the data the page shows. */
function findSheet(day: Day, venueId: number, slot: string) {
  const [pos, hour] = slot.split('-');
  const venue = day.venues.find((v) => v.id === venueId);
  const court = venue?.courts[Number(pos) - 1];
  const cell = court?.cells.find((c) => String(c.hour) === hour);
  if (!venue || !court || !cell || cell.status !== 'open') return null;
  return { venue, court: court.name, cell };
}

// Scroll each venue's pane to the current hour on load; instant, so reduced motion needs nothing extra.
const THEME_HEAD = `try{const t=localStorage.getItem('theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch{}`;

// x%, y%, radius px, twinkle ms
const STARS: [number, number, number, number][] = [
  [24, 22, 1.6, 2100],
  [66, 16, 1.2, 2600],
  [80, 42, 1.8, 1900],
  [38, 58, 1.1, 2900],
  [58, 74, 1.4, 2300],
  [14, 72, 1.2, 2500],
];

const SCRIPT = `(() => {
  const b = document.getElementById('theme');
  const root = document.documentElement;
  const current = () => root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sync = () => {
    const t = current();
    b.dataset.state = t;
    b.setAttribute('aria-label', t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  };
  // Sun and moon ride one arc centred below the button: one sets, the other rises.
  const D = 1740, R = 115, N = 30;
  const frames = (side, spin, rising) => Array.from({ length: N + 1 }, (_, i) => {
    const t = i / N;
    const k = rising ? -(2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2) : t * t * t;
    const a = k * Math.PI / 2;
    return {
      offset: t,
      transform: 'translate(' + side * R * Math.sin(a) + '%,' + R * (1 - Math.cos(a)) + '%) rotate(' + side * spin * k + 'deg)' + (rising ? ' scale(' + (1 - 0.28 * k) + ')' : ''),
      opacity: rising ? Math.min(1, t / 0.3) : t < 0.55 ? 1 : (1 - t) / 0.45,
    };
  });
  const moon = b.querySelector('.tmoon'), sun = b.querySelector('.tsun');
  const night = b.querySelector('.tnight'), day = b.querySelector('.tday');
  let flight = [];
  b.hidden = false;
  sync();
  b.addEventListener('click', () => {
    const next = current() === 'dark' ? 'light' : 'dark';
    const apply = () => {
      root.dataset.theme = next;
      sync();
    };
    // One cross-fade of the whole page; fading each element's colour lags nested text.
    if (still() || !document.startViewTransition) apply();
    else document.startViewTransition(apply);
    try { localStorage.setItem('theme', next); } catch {}
    // Pressed again mid-swap: play the running swap backwards from where it is.
    if (flight.length) { for (const a of flight) a.reverse(); return; }
    if (still() || !b.animate) return;
    const light = next === 'light';
    const sky = { duration: D, easing: 'cubic-bezier(.65,0,.35,1)', fill: 'both' };
    const pair = [
      (light ? moon : sun).animate(light ? frames(-1, 25, false) : frames(1, 120, false), { duration: D * 0.65, fill: 'both' }),
      (light ? sun : moon).animate(light ? frames(1, 120, true) : frames(-1, 25, true), { duration: D * 0.64, delay: D * 0.36, fill: 'both' }),
      night.animate([{ opacity: light ? 1 : 0 }, { opacity: light ? 0 : 1 }], sky),
      day.animate([{ opacity: light ? 0 : 1 }, { opacity: light ? 1 : 0 }], sky),
    ];
    flight = pair;
    Promise.all(pair.map((a) => a.finished)).then(() => {
      if (flight !== pair) return;
      flight = [];
      for (const a of pair) a.cancel();
    }, () => {});
  });
  for (const g of document.querySelectorAll('.scroller')) {
    const n = g.querySelector('thead .now');
    if (n) g.scrollLeft = Math.max(0, n.offsetLeft - g.querySelector('.pin').offsetWidth - 8);
  }
})();`;

const CSS = `
:root{--bg:#f4f4f4;--fg:#111;--muted:#5c5c5c;--line:#e0e0e0;--card:#fff;--accent:#111;--on-accent:#fff;
--booked:#d6d6d6;--unknown:#5c5c5c;--pin:#fff;--open:#fafafa;
--cover-open:#111;--cover-none:#e6e6e6;--cover-unknown:#e6e6e6;--cover-ink:#fff;
font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-variant-numeric:tabular-nums;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#0e0e0e;--fg:#f0f0f0;--muted:#a6a6a6;--line:#2c2c2c;--card:#181818;
--accent:#f0f0f0;--on-accent:#0e0e0e;--booked:#3a3a3a;--unknown:#a6a6a6;--pin:#181818;--open:#202020;
--cover-open:#f0f0f0;--cover-none:#242424;--cover-unknown:#242424;--cover-ink:#0e0e0e}}
:root[data-theme=dark]{--bg:#0e0e0e;--fg:#f0f0f0;--muted:#a6a6a6;--line:#2c2c2c;--card:#181818;
--accent:#f0f0f0;--on-accent:#0e0e0e;--booked:#3a3a3a;--unknown:#a6a6a6;--pin:#181818;--open:#202020;
--cover-open:#f0f0f0;--cover-none:#242424;--cover-unknown:#242424;--cover-ink:#0e0e0e;color-scheme:dark}
:root[data-theme=light]{color-scheme:light}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font-size:15px;line-height:1.4}
header,main{padding:12px 16px;max-width:1200px;margin:0 auto}h1{margin:0;font-size:22px}
.sub{margin:2px 0 10px;color:var(--muted)}
.filters{display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin-top:10px}
.filters label{display:flex;flex-direction:column;font-size:13px;color:var(--muted);gap:2px}
select,button,input{min-height:44px;font:inherit;padding:0 10px;border-radius:8px;border:1px solid var(--line);
background:var(--card);color:var(--fg)}
button{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:600}
.filters a{min-height:44px;display:flex;align-items:center;color:var(--accent)}
.found{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:12px}
.found h2{font-size:16px;margin:0 0 8px}.found ul{list-style:none;margin:0;padding:0}
.found li{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}
.price{color:var(--muted)}.empty{color:var(--muted)}
.venue{background:var(--card);border:1px solid var(--line);border-radius:12px;margin-bottom:12px;overflow:hidden}
.scroller{overflow-x:auto;border-top:1px solid var(--line)}
table{border-collapse:separate;border-spacing:0}
th,td{padding:2px;text-align:center;font-weight:400}
thead th{position:sticky;top:0;background:var(--card);font-size:12px;color:var(--muted);padding:6px 2px;z-index:1}
.pin{position:sticky;left:0;z-index:2;background:var(--card);text-align:left;min-width:120px;max-width:160px;padding:4px 8px}
thead .pin{z-index:3}
.vhead{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 12px;padding:10px 12px 6px}
.vname{font-size:16px;margin:0}.fresh,.stale{font-size:12px;color:var(--muted)}
.stale{color:var(--unknown);font-weight:600}
.links{display:flex;gap:12px;flex-wrap:wrap;width:100%}
.book{display:inline-flex;align-items:center;min-height:32px;color:var(--accent);font-weight:600;text-decoration:none}
.cards{list-style:none;margin:0;padding:0;display:grid;gap:32px 20px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.card{display:flex;flex-direction:column;border-radius:24px;color:var(--fg);text-decoration:none}
.cover-wrap{position:relative}
.cover{position:relative;display:flex;flex-direction:column;justify-content:space-between;align-items:flex-start;gap:16px;
min-height:168px;padding:16px 18px 20px;border-radius:24px;overflow:hidden;background:var(--cover);transition:filter .3s}
.cover.open{--cover:var(--cover-open)}.cover.none{--cover:var(--cover-none);--cover-ink:var(--muted)}
.cover.unknown{--cover:var(--cover-unknown);--cover-ink:var(--unknown);
background-image:repeating-linear-gradient(45deg,transparent 0 10px,color-mix(in srgb,var(--fg) 6%,transparent) 10px 12px)}
.cover.unknown .big{font-size:28px}
.card:hover .cover{filter:brightness(.97)}
.pill{font-size:12px;padding:4px 10px;border-radius:999px;background:var(--card);color:var(--fg);border:1px solid var(--line)}
.big{font-size:44px;font-weight:700;line-height:1;letter-spacing:-.02em;color:var(--cover-ink);padding-right:72px}
.big small{display:block;margin-top:6px;font-size:14px;font-weight:600;letter-spacing:0}
/* Notch geometry: disc 64px in an 80px block, radius 80 - 64/2 = 48, fillets 24px. */
.notch{position:absolute;right:0;bottom:0;width:80px;height:80px;border-top-left-radius:48px;background:var(--bg)}
.fillet{position:absolute;width:24px;height:24px;
background:radial-gradient(circle at top left,transparent 23.5px,var(--bg) 24px)}
.f-top{right:0;bottom:80px}.f-left{right:80px;bottom:0}
.disc{position:absolute;right:0;bottom:0;width:64px;height:64px;display:flex;align-items:center;justify-content:center;
border-radius:50%;background:var(--card);border:1px solid var(--line);color:var(--fg);transition:background-color .3s,color .3s,scale .3s}
.disc svg{transition:translate .3s}
.card:hover .disc,.card:focus-visible .disc{background:var(--accent);border-color:var(--accent);color:var(--on-accent);scale:1.05}
.card:hover .disc svg,.card:focus-visible .disc svg{translate:2px -2px}
.card:focus-visible{outline:3px solid var(--accent);outline-offset:6px}
@media (prefers-reduced-motion:reduce){.cover,.disc,.disc svg{transition:none}}
.ctitle{margin:16px 0 0;font-size:20px;font-weight:600;letter-spacing:-.01em}
.cdesc{margin:6px 0 0;font-size:14px;color:var(--muted)}
.tags{list-style:none;display:flex;flex-wrap:wrap;gap:6px;margin:12px 0 0;padding:0}
.tags li{font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;padding:4px 8px;border-radius:6px;
background:var(--booked);color:var(--fg)}
.topbar{position:sticky;top:0;z-index:10;display:flex;align-items:center;gap:12px;padding:0 16px;background:var(--card);
border-bottom:1px solid var(--line)}
.back{display:inline-flex;align-items:center;min-height:44px;color:var(--accent);font-weight:600;text-decoration:none}
.crumb{color:var(--muted);font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.home{color:inherit;text-decoration:none}
.brand{display:flex;align-items:center;justify-content:space-between;gap:12px}
.theme{position:relative;isolation:isolate;display:inline-flex;flex-shrink:0;width:44px;height:44px;padding:0;
border:1px solid var(--line);border-radius:50%;overflow:hidden;background:var(--bg);cursor:pointer;transition:filter .2s}
.theme[hidden]{display:none}.theme:hover{filter:brightness(1.1)}
.theme:focus-visible{outline:2px solid var(--fg);outline-offset:2px}
.tsky{position:absolute;inset:0;z-index:-1;pointer-events:none}
.tnight{background:linear-gradient(180deg,#090f2a 0%,#16204b 60%,#2a2f66 100%);opacity:0}
.tday{background:linear-gradient(180deg,#4ea8ff 0%,#9fd3ff 60%,#e3f3ff 100%)}
.tstar{position:absolute;border-radius:50%;background:#fff;opacity:.6;animation:twinkle 2.4s ease-in-out infinite}
@keyframes twinkle{0%,100%{opacity:.35}50%{opacity:1}}
.tbody{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.tbody svg{width:50%;height:50%}
.tmoon{color:#fde68a;filter:drop-shadow(0 0 8px rgba(252,211,77,.6));opacity:0;transform:translate(-115%,115%)}
.tsun{color:#fb923c;filter:drop-shadow(0 0 10px rgba(251,146,60,.7))}
.theme[data-state=dark] .tnight,.theme[data-state=dark] .tmoon{opacity:1;transform:none}
.theme[data-state=dark] .tday{opacity:0}
.theme[data-state=dark] .tsun{opacity:0;transform:translate(115%,115%)}
@media (prefers-reduced-motion:reduce){.tstar{animation:none}}
::view-transition-old(root),::view-transition-new(root){animation-duration:1.74s;animation-timing-function:cubic-bezier(.65,0,.35,1)}
.theme{view-transition-name:theme}::view-transition-old(theme){display:none}::view-transition-new(theme){animation:none}
.pad{padding:0 12px 12px}
.court{font-size:13px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.c{display:flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:6px;
font-weight:700;text-decoration:none}
a.c{width:44px;height:44px}
.c.open{background:var(--open);border:1px solid var(--line)}
a.c.open:hover{border-color:var(--muted)}
.c.booked{background:var(--booked);color:var(--muted);font-weight:400}
.c.closed{background:transparent}
.c.unknown{color:var(--unknown);border:1px dashed var(--unknown);
background:repeating-linear-gradient(45deg,transparent 0 5px,color-mix(in srgb,var(--unknown) 22%,transparent) 5px 7px)}
.now{box-shadow:inset 2px 0 0 var(--accent)}
.legend{display:flex;gap:8px;align-items:center;flex-wrap:wrap;color:var(--muted);font-size:13px;margin-top:12px}
.legend .c{width:22px;height:22px;font-size:12px}
.note{color:var(--muted);font-size:12px}
.sheet{position:fixed;z-index:20;inset:auto 0 0 0;margin:0 auto;width:100%;max-width:520px;border:0;border-radius:16px 16px 0 0;
padding:20px;background:var(--card);color:var(--fg);box-shadow:0 -8px 30px rgba(0,0,0,.25)}
.sheet h2{margin:0 0 4px}.sheet p{margin:4px 0}
.book.big{display:flex;justify-content:center;min-height:48px;margin-top:12px;background:var(--accent);
color:var(--on-accent);border-radius:10px}
.close{display:flex;justify-content:center;min-height:44px;align-items:center;color:var(--muted)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
`;
