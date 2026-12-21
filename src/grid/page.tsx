import { raw } from 'hono/html';
import { addDays } from '../readers/time';
import { manila, playDates } from '../time';
import type { Cell, Day, Match, VenueDay } from './model';

export type PageQuery = {
  from?: number;
  to?: number;
  hours?: number;
  hide: number[];
  slot?: string;
};

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LABEL: Record<Cell['status'], string> = {
  open: 'open',
  booked: 'booked',
  closed: 'closed',
  unknown: "can't tell",
};
const SYMBOL: Record<Cell['status'], string> = { open: '✓', booked: '', closed: '', unknown: '?' };

/** 19 -> '7 PM', 24 -> '12 AM' */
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
  if (m.hours != null) p.set('hours', String(m.hours));
  if (m.hide.length) p.set('hide', m.hide.join(','));
  if (m.slot) p.set('slot', m.slot);
  return `/?${p}`;
}

export function GridPage(props: { day: Day; now: Date; q: PageQuery; matches: Match[] | null }) {
  const { day, now, q, matches } = props;
  const today = manila(now).date;
  const nowHour = day.date === today ? Math.floor(manila(now).minutes / 60) : null;
  const shown = day.venues.filter((v) => !q.hide.includes(v.id));
  const hidden = day.venues.filter((v) => q.hide.includes(v.id));
  const sheet = q.slot ? findSheet(day, q.slot) : null;
  const options = Array.from({ length: 24 }, (_, i) => i + 4); // 4 AM to 3 AM next day

  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <title>Court Watch</title>
        <style>{raw(CSS)}</style>
      </head>
      <body>
        <header>
          <h1>Court Watch</h1>
          <p class="sub">Open pickleball courts in Panabo. Book on each venue's own site.</p>
          <nav class="chips" aria-label="Date">
            {playDates(now, 7).map((d) => (
              <a
                href={href(d, { ...q, slot: undefined })}
                aria-current={d === day.date ? 'date' : undefined}
              >
                {dateChip(d, today)}
              </a>
            ))}
          </nav>
          <form method="get" action="/" class="filters">
            <input type="hidden" name="date" value={day.date} />
            {q.hide.length > 0 && <input type="hidden" name="hide" value={q.hide.join(',')} />}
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
              Hours in a row
              <select name="hours">
                <option value="">Any</option>
                {[1, 2, 3, 4].map((n) => (
                  <option value={n} selected={q.hours === n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit">Find a slot</button>
            {(q.from != null || q.hours != null || q.hide.length > 0) && (
              <a href={href(day.date, { hide: [] })}>Clear</a>
            )}
          </form>
        </header>

        <main>
          {matches && (
            <section class="found" aria-live="polite">
              <h2>
                {q.hours ?? 1} {(q.hours ?? 1) === 1 ? 'hour' : 'hours'} free from{' '}
                {hourLabel(q.from ?? 0)}, {dateChip(day.date, today).toLowerCase()}
              </h2>
              {matches.length === 0 ? (
                <p class="empty">
                  Nothing free from {hourLabel(q.from ?? 0)} for {q.hours ?? 1}{' '}
                  {(q.hours ?? 1) === 1 ? 'hour' : 'hours'}. Try another time or day.
                </p>
              ) : (
                <ul>
                  {matches.map((m) => {
                    const v = day.venues.find((x) => x.id === m.venueId)!;
                    return (
                      <li>
                        <strong>{m.venueName}</strong>
                        <span>
                          {m.courts.join(', ')}, {hourLabel(m.start)}–
                          {hourLabel(m.start + (q.hours ?? 1))}
                        </span>
                        <span class="price">{peso(m.priceCentavos)}</span>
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

          {day.hours.length === 0 ? (
            <p class="empty">No court times saved for this day yet.</p>
          ) : (
            <div class="scroller" id="grid">
              <table>
                <thead>
                  <tr>
                    <th class="pin" scope="col">
                      <span class="sr">Venue and court</span>
                    </th>
                    {day.hours.map((h) => (
                      <th
                        scope="col"
                        class={h === nowHour ? 'now' : undefined}
                        id={h === nowHour ? 'now' : undefined}
                      >
                        {shortHour(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                {shown.map((v) => (
                  <tbody>
                    <tr class="venue">
                      <th scope="rowgroup" colspan={day.hours.length + 1}>
                        <div class="vhead">
                          <span class="vname">{v.name}</span>
                          <span class={v.state.kind === 'fresh' ? 'fresh' : 'stale'}>
                            {checked(v)}
                          </span>
                          <span class="links">
                            <a class="book" href={v.bookingUrl} target="_blank" rel="noopener">
                              Book on {v.name}
                            </a>
                            <a
                              class="hide"
                              href={href(day.date, {
                                ...q,
                                slot: undefined,
                                hide: [...q.hide, v.id],
                              })}
                            >
                              Hide
                            </a>
                          </span>
                        </div>
                      </th>
                    </tr>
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
                              aria-label={`${v.name}, ${hourLabel(h)}, can't tell`}
                            >
                              ?
                            </span>
                          </td>
                        ))}
                      </tr>
                    ) : (
                      v.courts.map((c) => (
                        <tr>
                          <th class="pin court" scope="row">
                            {c.name}
                          </th>
                          {c.cells.map((cell) => {
                            const label = `${v.name}, ${c.name}, ${hourLabel(cell.hour)}, ${LABEL[cell.status]}`;
                            return (
                              <td class={cell.hour === nowHour ? 'now' : undefined}>
                                {cell.status === 'open' ? (
                                  <a
                                    class="c open"
                                    aria-label={label}
                                    href={href(day.date, {
                                      ...q,
                                      slot: `${v.id}|${c.key}|${cell.hour}`,
                                    })}
                                  >
                                    ✓
                                  </a>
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
                ))}
              </table>
            </div>
          )}

          {hidden.length > 0 && (
            <p class="hidden-list">
              Hidden:{' '}
              {hidden.map((v) => (
                <a
                  href={href(day.date, {
                    ...q,
                    slot: undefined,
                    hide: q.hide.filter((id) => id !== v.id),
                  })}
                >
                  Show {v.name}
                </a>
              ))}
            </p>
          )}

          <p class="legend" aria-hidden="true">
            <span class="c open">✓</span> Open <span class="c booked"></span> Booked{' '}
            <span class="c unknown">?</span> Can't tell <span class="c closed"></span> Closed
          </p>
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

/** The tapped cell, only if it is still open in the data the page shows. */
function findSheet(day: Day, slot: string) {
  const [vid, key, hour] = slot.split('|');
  const venue = day.venues.find((v) => String(v.id) === vid);
  const court = venue?.courts.find((c) => c.key === key);
  const cell = court?.cells.find((c) => String(c.hour) === hour);
  if (!venue || !court || !cell || cell.status !== 'open') return null;
  return { venue, court: court.name, cell };
}

// Scroll the grid to the current hour on load; instant, so reduced motion needs nothing extra.
const SCRIPT = `(() => {
  const g = document.getElementById('grid'), n = document.getElementById('now');
  if (g && n) g.scrollLeft = Math.max(0, n.offsetLeft - g.querySelector('.pin').offsetWidth - 8);
})();`;

const CSS = `
:root{--bg:#f6f7f5;--fg:#16201a;--muted:#5b665f;--line:#dde2dd;--card:#fff;--accent:#14804a;--on-accent:#fff;
--booked:#c3c9c4;--unknown:#8a6d00;--pin:#f6f7f5;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
font-variant-numeric:tabular-nums;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#0f1411;--fg:#e8ede9;--muted:#9aa69e;--line:#26302a;--card:#161d19;
--accent:#3fcf7f;--on-accent:#06210f;--booked:#3a443e;--unknown:#e7c14a;--pin:#0f1411}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font-size:15px;line-height:1.4}
header,main{padding:12px 16px;max-width:1200px;margin:0 auto}h1{margin:0;font-size:22px}
.sub{margin:2px 0 10px;color:var(--muted)}
.chips{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px}
.chips a{flex:none;min-height:44px;padding:0 14px;display:flex;align-items:center;border:1px solid var(--line);
border-radius:22px;color:var(--fg);text-decoration:none;background:var(--card)}
.chips a[aria-current]{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:600}
.filters{display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin-top:10px}
.filters label{display:flex;flex-direction:column;font-size:13px;color:var(--muted);gap:2px}
select,button{min-height:44px;font:inherit;padding:0 10px;border-radius:8px;border:1px solid var(--line);
background:var(--card);color:var(--fg)}
button{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:600}
.filters a{min-height:44px;display:flex;align-items:center;color:var(--accent)}
.found{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:12px}
.found h2{font-size:16px;margin:0 0 8px}.found ul{list-style:none;margin:0;padding:0}
.found li{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}
.price{color:var(--muted)}.empty{color:var(--muted)}
.scroller{overflow-x:auto;border:1px solid var(--line);border-radius:12px;background:var(--card)}
table{border-collapse:separate;border-spacing:0}
th,td{padding:2px;text-align:center;font-weight:400}
thead th{position:sticky;top:0;background:var(--card);font-size:12px;color:var(--muted);padding:6px 2px;z-index:1}
.pin{position:sticky;left:0;z-index:2;background:var(--card);text-align:left;min-width:120px;max-width:160px;padding:4px 8px}
thead .pin{z-index:3}
tr.venue th{padding:12px 0 4px;border-top:1px solid var(--line);text-align:left}
/* Pinned to the left edge of the scroller, one line wide, so the header never scrolls away or wraps tall. */
.vhead{position:sticky;left:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 12px;padding:0 8px;
width:min(calc(100vw - 34px),1166px)}
.vname{font-weight:700}.fresh,.stale{font-size:12px;color:var(--muted)}
.stale{color:var(--unknown);font-weight:600}
.links{display:flex;gap:12px;flex-wrap:wrap;width:100%}
.book{display:inline-flex;align-items:center;min-height:32px;color:var(--accent);font-weight:600;text-decoration:none}
.hide{font-size:12px;color:var(--muted);display:inline-flex;align-items:center}
.court{font-size:13px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.c{display:flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:6px;
font-weight:700;text-decoration:none}
a.c{width:44px;height:44px}
.c.open{background:var(--accent);color:var(--on-accent)}
.c.booked{background:var(--booked)}
.c.closed{background:transparent}
.c.unknown{color:var(--unknown);border:1px dashed var(--unknown);
background:repeating-linear-gradient(45deg,transparent 0 5px,color-mix(in srgb,var(--unknown) 22%,transparent) 5px 7px)}
.now{box-shadow:inset 2px 0 0 var(--accent)}
.legend{display:flex;gap:8px;align-items:center;flex-wrap:wrap;color:var(--muted);font-size:13px;margin-top:12px}
.legend .c{width:22px;height:22px;font-size:12px}
.note{color:var(--muted);font-size:12px}
.hidden-list{display:flex;gap:12px;flex-wrap:wrap}.hidden-list a{color:var(--accent)}
.sheet{position:fixed;z-index:20;inset:auto 0 0 0;margin:0 auto;width:100%;max-width:520px;border:0;border-radius:16px 16px 0 0;
padding:20px;background:var(--card);color:var(--fg);box-shadow:0 -8px 30px rgba(0,0,0,.25)}
.sheet h2{margin:0 0 4px}.sheet p{margin:4px 0}
.book.big{display:flex;justify-content:center;min-height:48px;margin-top:12px;background:var(--accent);
color:var(--on-accent);border-radius:10px}
.close{display:flex;justify-content:center;min-height:44px;align-items:center;color:var(--muted)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
`;
