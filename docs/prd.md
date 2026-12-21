# Product requirements (PRD)

v1 answers “where can we play tonight?” from one page instead of five booking sites, and never shows a slot as open unless it was open at the last check.

## Problem, users and success

Five Panabo venues take bookings on five different sites, so finding an open court means checking each one in turn.

| User | Who | Needs |
| --- | --- | --- |
| Player | Anyone with the link, starting with Mark’s pickleball group | See where and when courts are free, then book on the venue’s site |
| Admin | Mark | Add or edit venues, see which readers are healthy, get told when one breaks |

**Success in the first month**

- Every venue whose slots are public shows in the grid.
- “Where can we play tonight, 7 to 9 PM?” is answered from the page in under 10 seconds.
- A weekly spot check of 20 slots against the venues’ own sites finds at most 1 mismatch, and no slot shown open that was booked.
- Adding a venue on a platform already supported takes under 2 minutes and no code.

## Functional requirements

**Viewing**

- FR-1 The page shows every active venue’s courts for a chosen date, today to 6 days ahead, one column per hour (or half hour where a venue books by 30 minutes).
- FR-2 Each cell is open, booked, closed (outside opening hours) or can’t tell.
- FR-3 Each venue shows when it was last checked. Slots older than 45 minutes show as can’t tell, with “can’t check right now”.
- FR-4 Filters: a time range (From and To). Venue cards count only the open slots in the range and say how many courts are free the whole time; a venue's grid keeps the whole day with the range highlighted.
- FR-5 Find a slot: one line per venue that has the asked-for hours free in a row, with its courts.
- FR-6 Tapping an open cell shows venue, court, time and price per hour (when known) and a Book button.
- FR-7 Book opens the venue’s booking page, on the chosen date when the reader supports a direct link.

**Checking**

- FR-8 A timer runs every 15 minutes. Today and tomorrow are checked every run, days 3 to 7 once an hour, and only during a venue’s opening hours plus 30 minutes before.
- FR-9 A venue gets at most one request at a time, with a 10-second timeout; after failures, checks back off to at most one an hour.
- FR-10 A check replaces the saved slots only when the response parses cleanly. Anything else keeps the old slots and records the failure.
- FR-11 Each check records its outcome: ok, network error, blocked, site changed, or timeout.

**Admin (Mark only)**

- FR-12 Paste a booking link; the app picks the reader from the web address, runs a test check, shows the parsed courts and slots, and saves the venue.
- FR-13 Edit a venue’s name, hours, price and link, or switch it off.
- FR-14 A health list shows each venue’s last success, failures in a row and last error.
- FR-15 `/admin` marks a venue “needs attention” after 3 failures in a row, or when it has had no fresh read for 45 minutes inside its check window (a job cut off by the CPU limit writes no failure), and clears it when the venue recovers. No push alerts.

**Adding platforms**

- FR-16 A new platform is one reader file implementing the reader interface, a saved-response test, and one line registering its web address. Nothing else changes.

## Non-functional requirements and out of scope

**Non-functional**

- Read-only: never books, holds, pays or logs in to a venue’s site.
- Polite: one request per venue at a time, a clear User-Agent naming Court Watch, backoff on errors, and each site’s terms and robots.txt checked in Phase 0.
- Private: only court, time, status and price are kept. Booker names, phone numbers and booking details in a feed are dropped before saving.
- Honest: stale or unreadable data is shown as can’t tell, never as open.
- Mobile first, loads in under 2 seconds on mobile data; times in Asia/Manila; prices in PHP.
- Free to run: Cloudflare Workers and D1 free plans.

**Out of scope for v1**

- Booking or paying through Court Watch
- Alerts when a slot opens
- User accounts and favourites
- Browser-based readers (added later only if a site needs one)
- Venues outside Panabo (the readers will work for them; they are just not added yet)
