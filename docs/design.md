# Court Watch - Design

Dec 21, 2026 · @Mark

Court Watch is a view-only page that shows open pickleball court slots across Panabo’s booking sites in one grid, refreshed every 15 minutes, with a link to book on each venue’s own site.

## Why and goals

Finding a free court in Panabo means opening five booking sites one by one, each with its own layout, and comparing them in your head. Court Watch puts them in one grid.

**Goals**

- For a chosen date (today to 6 days ahead): a dashboard card per venue with its open slots at a glance, and per venue a grid of every court, hour by hour, marked open, booked, closed or can’t tell.
- Each venue shows when it was last checked.
- A Book button opens the venue’s own booking page, on the chosen date where the site allows it.
- A venue on a platform Court Watch already reads is added by pasting its link, with no code.
- A new booking platform is added by writing one reader file, with nothing else in the app changing.

**Non-goals for v1**

- Booking, holding or paying for slots; logging in to any venue’s site; alerts when a slot opens; user accounts; a native app.

**Anti-goals: it fails even if it technically works when**

- A slot shows as open when the venue’s site would say it is booked. Wrong data is worse than no data.
- It loads venues’ sites often enough to annoy them or get blocked.
- Friends need to sign in just to look.

## How it works

**1. Readers and venues.** A reader knows how to read one booking platform (Rezerv, DinkHubs, PickleBuddy) or one custom site (HomeCourt). A venue is a saved entry: name, booking link, which reader, opening hours and price. Five venues today might need only four or five readers; the next venue on a known platform needs none.

**2. Checking.** A timer runs the Worker every 15 minutes. Today and tomorrow are checked every run; days 3 to 7 once an hour. Checks run around the clock, closed hours included: people book online at night, and a venue checked only while open would show “can’t tell” every evening. Each venue gets one request at a time.

**3. Saving.** A successful check replaces that venue’s saved slots for that date. A failed check keeps nothing new and leaves the old slots marked with their age.

**4. Freshness.** Slots older than 45 minutes (three missed checks) are shown as “can’t check right now”, never as open. After three failures in a row the venue is marked “needs attention” on `/admin`, which the admin checks; there are no push alerts.

**5. The page.** Pick a date and see the grid. A time range (“7 PM to 9 PM”) narrows the venue cards to those hours, with how many courts are free the whole time, and highlights those hours in a venue's grid. Tapping an open slot shows the venue, court, time and price with a Book button.

**6. Adding a venue.** On the admin page, paste a booking link. The app matches the web address to a reader (rezerv.co goes to the Rezerv reader), runs a test check, shows the result, and saves it. An address no reader knows is flagged as needing a new reader.

**7. Reader kinds.** v1 readers call the data feed the site’s own page uses. A browser-based reader can be added later for a site with no usable feed; it plugs into the same interface, so nothing else changes.

## Approaches

Chosen: feed readers first, on one interface that a browser reader can join later. The grids already load their slots from a feed, so reading it directly is the same data with fewer moving parts, it is free on Cloudflare, and it is the lightest load on the venues’ sites.

| Option | Why it fits | Trade-off |
| --- | --- | --- |
| **Feed readers on a Cloudflare Worker (chosen)** | Free, fast, one small request per venue per run; same Worker + D1 setup as Rain Alert | Each feed is found once by hand; a reader breaks when its site changes |
| Real browser on a timer | Reads any page a person can see | Needs a server that runs a browser; slower, heavier, more likely to be blocked |
| Feeds first, browser as backup | Covers a site with no usable feed | Two runtimes to maintain; worth it only once a site forces it |

The main risk is a site changing its feed without warning. Saved-response tests, a strict check of every feed’s shape, “can’t check right now” on stale data, and a “needs attention” mark on `/admin` after three failures keep that from turning into wrong data.

## Venues, open questions and calls to check

First look on 2026-12-21, from a plain page fetch with no browser and no login. Phase 0 confirms each one in a real browser.

| Venue | Booking site | Platform | First look |
| --- | --- | --- | --- |
| HomeCourt PickleHouse | [homecourtpicklehouse.com/booking](https://www.homecourtpicklehouse.com/booking) | Custom site | Public court grid (Courts 1 to 7), times appear after picking a court, no login |
| ATP Arena | [atparena.playpicklebuddy.com](https://atparena.playpicklebuddy.com) | PickleBuddy | Date picker and court grid that loads in the browser |
| Dinkside Panabo | [dinksidepanabo.rezerv.co](https://dinksidepanabo.rezerv.co) | Rezerv | Browser-only app; slots not visible to a plain fetch |
| Pickle Zone Panabo | [picklezonepanabo.dinkhubs.com](https://picklezonepanabo.dinkhubs.com) | DinkHubs | Browser-only app; slots not visible to a plain fetch |
| Supreme Court | [reserve-supremecourt.com](https://reserve-supremecourt.com) | Unknown | Refused the plain fetch; may block automated visitors |

**Settled**

- Anyone with the link can see the page, with no login. Visitors only read saved data, so their traffic never reaches the venues’ sites.
- The grid shows 7 days: today and the next 6.
- The name is Court Watch.

**Calls I made (change any)**

- Checks every 15 minutes for today and tomorrow, hourly for days 3 to 7, around the clock.
- Slots older than 45 minutes show as “can’t check right now”.
- A “needs attention” mark on `/admin` after three failures in a row, or after 45 minutes with no fresh read (a job Cloudflare cuts off writes no failure), cleared on the next good read.
- The admin page asks for a password (a Worker secret only you know), so only you can add or edit venues.
- Nothing about bookers is stored: no names, numbers or booking details, only court, time, status and price.
- Alerts for a slot opening up, and a Find a court tab inside Court Split, wait for after v1.
