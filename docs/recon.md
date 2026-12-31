# Recon: what each booking site exposes

Phase 0, 2026-12-21, signed out. Each site was loaded in a real Chromium browser through [`recon/recon.mjs`](../recon/recon.mjs). The script recorded the booking grid's requests, then each feed was fetched once without a browser through [`recon/fixtures.mjs`](../recon/fixtures.mjs). Fixtures are for **2026-12-22** under `test/fixtures/<reader>/`, with personal fields replaced by `<redacted>` and a check that no phone number or email is left.

## Summary

| Venue | Platform → reader | Verdict | Requests per check | Booking link opens a date? |
| --- | --- | --- | --- | --- |
| HomeCourt PickleHouse | Custom (Laravel + Alpine) → `homecourt` | **Readable** | 1 (covers every date) | No |
| Dinkside Panabo | Rezerv → `rezerv` | **Readable** | 1 | No |
| Pickle Zone Panabo | DinkHubs → `dinkhubs` | **Readable** | 2 (courts + availability) | No |
| ATP Arena | PickleBuddy (Supabase) → `picklebuddy` | **Readable, derived** | 8 small queries per week | No |
| Supreme Court | **DulaCo** → `dulaco` | **Readable, derived** | 3 | No |
| Paddle Top (added 2026-12-22) | Custom (React + Supabase) → `paddletop` | **Readable** | 1 | No |
| Pick-A-Ball Zone (added 2026-12-22) | **PickleCourt** → `picklecourt` | **Readable** | 2 (venue lookup once per job + availability) | No |
| Dink Point (added 2026-12-22) | Custom (Next.js + Supabase) → `dinkpoint` | **Readable, derived** | 3 per date (+ courts once per job) | No |
| Panabo Dink House (added 2026-12-22) | **PickleCourt** → `picklecourt` | **Readable** | 2 (venue lookup once per job + availability) | No |
| Pickle Labs (added 2026-12-22) | **PickleConnect** (Supabase) → `pickleconnect` | **Readable, derived** | 3 per job (a week at a time) | No |
| Paddle Buddies (added 2027-01-01) | **PickleCourt** → `picklecourt` | **Readable** | 2 (venue lookup once per job + availability) | No |

No venue needs a browser reader. No robots.txt or terms forbids automated reading. All feeds answered a plain `fetch` with the `CourtWatch/1.0` User-Agent from a home connection. Requests from Cloudflare Worker addresses are untested until the first deploy, which matters most for Supreme Court (see below).

"Derived" means the feed has no open/booked list. The reader rebuilds availability the way the site's own page does: opening hours minus bookings, holds, open play and blocks. Those readers carry more risk of showing a slot as open by mistake, so they fail as `changed` on any block type they don't model (see each section).

## HomeCourt PickleHouse — `homecourt`

- **Public slots:** yes. The court grid appears after you pick a court, with no login.
- **Feed:** there is no XHR. `GET https://www.homecourtpicklehouse.com/booking` returns HTML with everything embedded in an Alpine component:
  - `x-data="bookingForm([...courts])"`: courts `{id, name, status, operating_hours_start: "04:00:00", operating_hours_end: "01:00:00", classification}`.
  - `existingBookings: JSON.parse('[...]')`: **every future booking for all dates** (513 rows on 2026-12-21, out to March 2027). Each row is `{court_id, booking_date, start_time, end_time, booking_status}` with status `Confirmed` or `Pending Verification`. There are no names in it.
  - `pricing: JSON.parse('{rules:[{label, start_hour, end_hour, rate}], open_hour}')`: ₱250 morning, ₱300 afternoon, ₱350 evening.
  - `serverNow: '2026-12-21T20:13:08'`.
- **Site logic (copied from its script):** slots run hourly from the open hour through the close hour inclusive (04:00 … 01:00, so the last one is 1–2 AM). Hours before `open_hour` belong to the next calendar day. A slot is taken when a `confirmed` or `*pending*` booking covers it. Past slots are disabled.
- **Slot length:** 60 min.
- **Booking link:** `/booking?court_id=N` preselects a court. `?date=` is ignored; the date is set by the server to today.
- **Terms:** a Privacy Policy and House Rules modal on the page. Nothing about automated access. robots.txt: `Disallow:` (empty), so everything is allowed.
- **Fixture:** `homecourt/booking.html`, trimmed to the `bookingForm` element and script.

## Dinkside Panabo — `rezerv`

- **Public slots:** yes, under "Court Availability" (`/appointment-booking?apptId=…&locationId=…`), no login.
- **Feed:** `GET https://customer-api.rezerv.co/v3/appt-schedule/timeslot_calendar?apptId={apptId}&locationId={locationId}&apptDate=YYYY-MM-DD`
  - **Requires `Origin: https://dinksidepanabo.rezerv.co`**. Without it the API answers `500 "Object reference not set…"`, because the business is resolved from the Origin.
  - Response: `{code: 0, data: {appointmentDate, slotDuration: 60, resourceOpeningTime: "08:00:00", resourceClosedTime: "1.00:00:00", resourceSlots: [{id, name: "Court 1", slots: [{startTime: "08:00:00", endTime: "09:00:00", price: 200, status}]}]}}`. Times are .NET TimeSpans, so midnight is `1.00:00:00`.
  - Status: `Available` → open, `Unavailable` → booked, `Closed` → closed (past hours today). 6 courts, 08:00–24:00, ₱200–330.
  - No personal data.
- **Slot length:** 60 min (`slotDuration`).
- **Booking link:** `?date=` is ignored. The page always opens on today.
- **Terms:** venue T&C (`/v1/legal`) covers payment and cancellation only. robots.txt allows everything except `/account/`.
- **Fixture:** `rezerv/timeslot-calendar.json`.

## Pickle Zone Panabo — `dinkhubs`

- **Public slots:** yes, a week grid on the home page, no login.
- **Feed:** same origin, no special headers.
  - `GET /api/courts` → `[{id: 150, name: "COURT 1(OPEN COURT)", pricePerHour: 200, isUnderMaintenance}]`
  - `GET /api/reservations/availability?date=YYYY-MM-DD` → `[{courtId, startTime: "2026-12-22T05:00:00", endTime, status: "Available"|"Booked"|"Blocked", bookerName, transactionId, remarks, openPlaySessionId}]`
  - `Blocked` (seen live for 2026-12-23) carries a transaction id, so it is a held reservation and maps to booked.
  - `bookerName`, `transactionId` and `remarks` are personal. The reader drops them and the fixture has them redacted.
  - `/api/settings/public` holds the hours per weekday (`openHour: 5, closeHour: 24`). A SignalR hub (`/bookingHub`) pushes live updates; we don't use it.
- **Slot length:** 60 min.
- **Booking link:** `?date=` is ignored.
- **Terms:** none found (`dinkhubs.com/terms` is 404). robots.txt is 404, so no restriction.
- **Fixtures:** `dinkhubs/courts.json`, `dinkhubs/availability.json`.

## ATP Arena — `picklebuddy`

- **Public slots:** yes, through "Book a Court" (`/?book=true`), no login.
- **Feed:** Supabase PostgREST at `https://piaekpyoekrcvyzhreqk.supabase.co/rest/v1/`. It needs `apikey` and `Authorization: Bearer` set to the site's **publishable** key (`sb_publishable_…`), which is served to every browser in the site's JS. The company is found by slug: `companies?slug=eq.atparena` → `id`.
  - `courts?company_id=eq.{id}&is_active=eq.true`: `{id, name, price_per_hour, open_hour: 6, close_hour: 23, operating_days, weekly_schedule: {"0": {open, close, shifts: [{open, close, price}]}}}`
  - `bookings?select=court_id,hours_booked,status,booking_date&booking_date=eq.D&status=neq.cancelled`: `hours_booked: [18, 19, 20]`
  - `booking_holds` (live 15-min holds), `open_play_sessions` (court_ids, start_hour, end_hour, is_overnight), `blocked_days`, `court_custom_hours`, `tournaments` (block_booking), `settings` keys `feature_slot_block` and `slot_blocks` (JSON string: `{from, to, courts: [], s, e, reason}`. An empty `courts` list means all courts; there is a real one on 2026-12-25, 06:00–15:00, "Christmas day").
  - Every select is narrowed to the columns we need, so no personal data comes back.
  - Date filters take a range (`booking_date=gte.D&booking_date=lte.D+6`, verified live 2026-12-22), so the reader asks for a week once per check and splits it by date: 9 requests per check instead of 8 per date.
- **Derived logic:** a slot is open when the hour is inside that weekday's `weekly_schedule` for the court and not covered by a booking, hold, open play, tournament block, slot block or blocked day. The reader fails as `changed` if `court_custom_hours` is non-empty (not modelled yet).
- **Slot length:** 60 min.
- **Booking link:** `/?book=true`; `?date=` is ignored.
- **Terms:** no terms page found. robots.txt is Cloudflare-managed: `Allow: /`, `Content-Signal: search=yes, ai-train=no`. Court Watch isn't AI training, so this is fine.
- **Fixtures:** `picklebuddy/*.json` (8 files).

## Supreme Court — `dulaco`

- **Platform:** DulaCo (the `hide_dulaco_branding` flag; terms at `/terms` are DulaCo's). The earlier plain-fetch refusal didn't happen this time. The page loads a Cloudflare JS challenge script, but the browser was not blocked and the API answered plain fetches from a home connection. **Still to check: requests from a Cloudflare Worker.**
- **Public slots:** yes, no login.
- **Feed:** same origin, no special headers.
  - `GET /api/venue?venue=supremecourtpicklehub` (~200 KB): `venue`, `courts` (**28 pickleball courts plus 2 `table_tennis` tables**, so filter on `sport_slug`), `schedules` (per weekday and sport: `open_hour: 0, close_hour: 24, off_peak_rate: 200, peak_rate: 300, peak_hours`, `closed_gaps`), `holidayOverrides`, `maintenanceBlocks` (`court_id, block_date, start_hour, end_hour`).
  - `GET /api/bookings?date=D&includeNextDayTail=1&includeTournamentBlocks=1`: `{bookings: [{courtId, bookingDate, startTime: 21, endTime: 22, status: "CONFIRMED", holdExpiresAt, customerName, customerEmail, …}], tournamentBlocks}`. **It publicly exposes customer names and emails.** The reader keeps only court, hours and status; the fixture has them redacted.
  - `GET /api/open-plays?startDate=D&endDate=D&summary=scheduler&light=1`: open-play sessions hold courts (`courtIds`, `startHour`, `endHour`) and include player names (`playerPreviews`), which are dropped.
- **Derived logic:** open = inside the schedule for that sport and weekday, not booked or held, not in an open play, maintenance block or tournament block. The reader fails as `changed` on a non-empty `holidayOverrides` or `closed_gaps` until those are modelled.
- **Slot length:** 60 min. Open 24 hours.
- **Booking link:** `?date=` is ignored.
- **Terms:** DulaCo's terms cover venues, payments and AI receipt checks, with nothing on automated access. robots.txt is Cloudflare-managed `Allow: /`, the same as PickleBuddy.
- **Fixtures:** `supremecourt/venue.json` (trimmed to what a reader needs), `bookings.json`, `open-plays.json`.

## Paddle Top — `paddletop`

Added 2026-12-22 at Mark's request.

- **Public slots:** yes, a booking grid on https://paddle-top-website.pages.dev/, no login. 4 courts.
- **Feed:** Supabase RPC `POST https://ofznfywgvkwlvxzahezd.supabase.co/rest/v1/rpc/get_court_availability` with body `{"p_date":"YYYY-MM-DD"}`. The `apikey` and Bearer are the site's public publishable key from its JavaScript.
  - Returns `{configured, hourly_rate_php, hold_duration_minutes, courts: [{court_id, court_name, slots: [{time: "HH:MM", status: "available"|"booked"|"held"|"past"|"closed", price_php}]}]}`. No personal data.
  - A GET is refused ("cannot execute UPDATE in a read-only transaction"). The function also tidies up expired holds, so it only takes POST. The site's own page makes the same call for every visitor, and the reader never creates a hold.
  - `held` (someone mid-booking) maps to booked. `past` maps to closed, and so does `closed` (a venue closure, first seen for Dec 24, 20:00 on).
- **Slot length:** 60 min, 08:00 to 23:00 (closes 24:00). Prices: ₱200 before 16:00, ₱300 from 16:00 (seen 2026-12-22).
- **Booking link:** the home page; there's no dated link.
- **Terms:** none found. robots.txt isn't a real file: the app returns its own page for it, so there's no restriction.
- **Fixture:** `paddletop/availability.json`.

## Pick-A-Ball Zone — `picklecourt`

Added 2026-12-22 at Mark's request.

- **Public slots:** yes, https://pick-a-ballzone.picklecourt.ph/book, no login. 2 courts.
- **Platform:** PickleCourt, a multi-venue booking app; every venue is `<name>.picklecourt.ph` (some use their own domain) on one API, `https://api.picklecourt.ph/api`.
- **Feed:**
  - `GET /businesses` with `Origin: https://<venue site>` lists only that venue, with its `facilities[].id` (27 here). Without the Origin it lists all 68 venues on the platform.
  - `GET /availability?facility_id=27&date=YYYY-MM-DD` → `{data: {rate_periods, courts: [{court_id, court_name, status, slots: [{time: "HH:MM", status, price}]}]}}`.
  - Slot statuses in the site's CourtGrid code: `available`, `booked`, `blocked`, `open_play`, `unavailable`, `pending_verification`, `reserved_temporarily`, `payment_retry`, `payment_rejected`, `internal`. Only `available` maps to open; `unavailable` maps to closed and the rest to booked. `blocked` carries `block_reason` (it held a booker's name) and `block_category` (`private_event`). The reader drops those fields and the fixture has the name redacted.
  - `/disabled-dates?facility_id=` lists the blocks too; not needed, since availability already applies them.
- **Hours:** vary by weekday (Sun–Thu 08:00–24:00, Fri 08:00–17:00, Sat 18:00–24:00); the feed returns only real slots. Prices ₱200, ₱250 from 17:00.
- **Booking link:** `/book`; there's no dated link.
- **Terms:** robots.txt allows everything but `/admin`, `/club`, `/account`, `/my-bookings` and checkout pages. We only call the API.
- **Fixtures:** `picklecourt/businesses.json` (trimmed), `picklecourt/availability.json` (2026-12-22, booker names redacted).

## Dink Point — `dinkpoint`

Added 2026-12-22 at Mark's request.

- **Public slots:** yes, https://dinkpointpanabo.com/book, no login. 6 courts.
- **Feed:** there's no open/booked list, so the reader derives each slot the way the `/book` page does.
  - Courts: Supabase `GET /rest/v1/courts?select=id,name&status=eq.available&order=name.asc` with the site's public publishable key.
  - Bookings: Supabase RPC `get_booked_slots_with_status?p_booking_date=` (answers GET, so it's read-only) → `[{court_id, start_time, status}]`. The page counts `pending`, `confirmed`, `completed` as taken. Any other status fails as `changed` until we see it.
  - Overrides: `GET /api/court-availability?date=` → `{overrides: [{court_id, booking_date, start_time, status}]}`. `open_play`/`booked` mean booked, `unavailable` means closed, and `available` doesn't hide a real booking.
  - Hours: `GET /api/operating-hours?date=` → `{operatingHours: {open_time, close_time, is_open}}`.
  - No personal data in any of these.
- **Rows:** the page's fixed hours 06:00 to 01:00, limited to that day's opening hours. 00:00 and 01:00 belong to the night of the booking date.
- **Prices:** hard-coded in the page, not the courts table (which says ₱240): ₱260 from 15:00 to 01:00, else ₱210. The reader copies that. If the page changes it, our prices are wrong until recon catches it.
- **Booking link:** `/book`; there's no dated link.
- **Terms:** none found. robots.txt is 404.
- **Fixtures:** `dinkpoint/courts.json`, `booked-slots.json`, `overrides.json`, `operating-hours.json` (2026-12-23).

## Panabo Dink House — `picklecourt`

Added 2026-12-22 at Mark's request.

- **Public slots:** yes, https://panabodinkhouse.com/book, no login. 3 courts.
- **Platform:** PickleCourt under its own domain, so no new reader: the venue's `reader_config.origin` is `https://panabodinkhouse.com`, and `/businesses` with that Origin lists only Panabo Dink House (facility 13).
- **Feed:** the same `/availability` as Pick-A-Ball Zone. It already applies maintenance blocks listed in `/disabled-dates`.
- **Hours:** 07:00–24:00 on the day checked. Prices ₱150, ₱200 from 12:00, ₱250 from 17:00.
- **Terms:** robots.txt allows everything but `/admin`, `/club`, `/account`, `/my-bookings` and checkout pages.
- **Fixtures:** none new; the `picklecourt` fixtures cover the feed.

## Paddle Buddies — `picklecourt`

Added 2027-01-01 at Mark's request.

- **Public slots:** yes, https://paddle-buddies.picklecourt.ph/book, no login. 2 courts.
- **Platform:** PickleCourt, so no new reader. `/businesses` with Origin `https://paddle-buddies.picklecourt.ph` lists only Paddle Buddies (facility 10).
- **Feed:** the same `/availability` as Pick-A-Ball Zone.
- **Hours:** 09:00–24:00 on the two days checked. Prices ₱100, ₱150 or ₱250 on a Tuesday, ₱250 all day on a Saturday.
- **Fixtures:** none new; the `picklecourt` fixtures cover the feed.

## Pickle Labs — `pickleconnect`

Added 2026-12-22 at Mark's request.

- **Public slots:** yes, https://pickle-connect.com/court_booking.html?slug=pickle-labs, no login. 2 courts.
- **Platform:** PickleConnect, a multi-venue booking app on Supabase (`https://ipqdiwsriwvaedndmkfa.supabase.co/rest/v1`); each venue is a `slug`. The anon key is public, in the site's `supabase-config.js`.
- **Feed (what the reader asks for):**
  - `facilities?select=id,operating_hours,max_booking_days&slug=eq.<slug>`. `operating_hours` has a schedule per weekday (`open`, `close`, `closed`, `hourly_status`) and `custom_dates` that override it, e.g. holiday hours.
  - `courts?select=id,name,is_active,price_per_hour,availability_hours,time_pricing,day_pricing&facility_id=eq.<id>`. The site's own `select=*` also returns each court's livestream `stream_key`, so the reader names its columns.
  - `sessions?select=court_id,start_time,bookings!inner(status)&bookings.status=in.(confirmed,checked_in)&facility_id=eq.<id>&start_time=…` for a week: only the booked sessions, about 9 KB instead of 41 KB. The site also reads booker `user_id`s and `profiles.full_name`; the reader asks only for the booking status.
- **Site logic (copied from its script):**
  - Hours come from the weekday schedule, replaced by a custom date that has `hourly_status`; a custom date with `closed: true` has no slots. Hours marked `closed` are hidden; a custom date's `blocked` hours show as blocked.
  - A slot is taken when any session on that court and hour has a `confirmed` or `checked_in` booking. `pending_payment` shows yellow but stays bookable.
  - Price is the court's `time_pricing` period for the hour (early morning, morning, afternoon, normal, evening, each with its own range), else `price_per_hour`.
  - The page creates missing sessions from the visitor's browser each time a date is opened. The reader never writes; it builds slots from the hours, so it doesn't depend on sessions existing.
- **Derived:** the reader fails as `changed` on what it doesn't model: bundles (`slot_groups`), `open_play_slots`, weekly `blocked` hours, per-court `availability_hours`, `day_pricing`, overnight hours, and a full page of 1000 sessions.
- **Hours:** 00:00–24:00 most days, with holiday overrides (Dec 24 closes 22:00, Dec 25 opens 15:00, Jan 1 closed). Prices ₱250–₱350 by period.
- **Terms:** robots.txt allows everything but admin, staff, club, check-in and kiosk pages.
- **Fixtures:** `pickleconnect/facility.json`, `courts.json`, `sessions.json` (week from 2026-12-22): only the columns above, so no names or user ids.

## What this changes in the design (needs Mark's call)

1. **Supreme Court is on DulaCo**, so its reader is `dulaco`, a platform reader, not a custom one.
2. **No site opens a booking link on a given date.** `bookingUrl` returns the venue's booking page for every reader, so FR-7's "on the chosen date" never applies yet.
3. **"One request" is per venue, not per check.** PickleBuddy needs 8 small sequential queries and DulaCo 3. They still go one at a time with the 10 s timeout each. The TRD pipeline diagram says "one request".
4. **HomeCourt returns all dates in one page.** `fetchDay` is per date, so 7 calls would load the same ~220 KB page 7 times. Proposal: `ReaderContext` gets a per-run memo, so a reader can reuse one response for several dates in the same run.
5. **Rezerv needs `apptId` and `locationId`**, which only appear on the "Court Availability" link, not the home link. Proposal: the admin pastes that link, and `configFromUrl` reads both IDs plus the subdomain for the `Origin` header.
6. **Slots after midnight.** HomeCourt runs to 2 AM and counts 00:00–02:00 as part of the day before. DulaCo is open 24 h and returns a next-day "tail". Proposal: a play date covers the venue's business day, so a slot can carry the next calendar date in `start`.
7. **The 45-minute stale rule against hourly checks for days 3–7.** Those days are re-read once their last read is over 60 minutes old, so they show "can't tell" for about 15–30 minutes of every hour. The rule is settled, so the code keeps 45 minutes for every date. An option if that annoys players: stale after three missed checks for that date (45 min for today and tomorrow, 3 h for days 3–7).
8. **Supreme Court has 28 courts**, so its grid section is long. The Design Brief's "sort by most open" helps. Collapsing venues with many courts could be a Phase 4 detail.
