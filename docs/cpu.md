# CPU limit notes

What the Workers CPU limit means for Court Watch, what we measured, what we changed, and what's left. Numbers are from December 2026.

## The limit

On the Workers Free plan, each invocation gets about 10 ms of CPU time. Waiting on the network or D1 doesn't count; parsing, validating, building slots and garbage collection do.

Court Watch has two kinds of invocation, and each gets its own limit:

- **Checks.** The cron runs every 15 minutes. It only plans, then sends one queue message per due venue, and each venue's check runs in its own invocation (TRD: Check pipeline). So the limit applies per venue per check, not per run.
- **Page views.** `/` and `/api/day` read saved data from D1 and render. Responses are cached for 60 seconds (Workers Caching), and a cache hit uses no Worker CPU.

The number of visitors doesn't change either limit. Each page view is its own invocation, and checks run on their own schedule.

## What happens when a check goes over

So far, checks over 10 ms have finished and saved their data. Cloudflare can still stop an invocation that runs too long. If it stops a check:

- That venue isn't refreshed this time. The next check, 15 minutes later, tries again.
- If a venue keeps getting stopped, its saved data passes 45 minutes old. Its cells then show "can't tell", never an old "open" (design.md: wrong data is worse than no data).
- `/admin` flags the venue with "No fresh read in N minutes".

Visitors never wait on a check; the page only reads what's already saved.

## Current numbers

CPU per check, from the 4:45 AM Manila run on 2026-12-22 and forced checks later that morning:

| Venue | Reader | CPU per check |
|---|---|---|
| HomeCourt | homecourt | 14–33 ms |
| ATP Arena | picklebuddy | 19.6 ms |
| Dinkside | rezerv | 10.4 ms |
| Paddle Top | paddletop | 9.9 ms |
| Supreme Court | dulaco | 9.1 ms |
| Dink Point | dinkpoint | 9.1 ms |
| Pickle Zone | dinkhubs | 8.2 ms |
| Pick-A-Ball Zone | picklecourt | 6.2 ms |

The same check can vary by 10 ms or more between runs, depending on whether it lands on a warm copy of the Worker or a fresh one. Compare several runs, never one against one.

## What we changed

| Change | PR | Effect |
|---|---|---|
| Split each run into one queue job per venue | earlier | Each venue gets its own 10 ms instead of sharing one |
| Shorter Supreme Court cells on the page | #22 | Less to render on its page view |
| Page caching, 60 s | #23 | Repeat page views use no Worker CPU |
| `localAt` skips the date round trip for same-day slots | #28 | Supreme Court reader: 14.5 → 4.8 ms for 7 dates, locally |
| Validate feeds with `zod/mini` instead of full Zod | #29 | Bundle 937 → 244 KB; cold load 31 → 13 ms locally; Supreme Court 28.7 → 9.1 ms per check |
| ATP Arena reads a week per request | #30 | 9 requests per check; 54.4 → 19.6 ms per check |
| Save a check's days in one D1 batch | #32 | Fewer D1 round trips; no clear CPU change once run-to-run noise is counted |
| Fingerprint snapshots and skip unchanged days | #33, reverted in #34 | 33 vs 32 ms; not worth an extra read and hashing |

## HomeCourt

HomeCourt has no data feed. Each check downloads its whole booking page, about 215 KB with roughly 480 bookings embedded, and pulls the data out of it (recon.md).

Profiling HomeCourt's check in the local Workers runtime (Chrome DevTools profiler over the inspector port, 20 runs averaged):

| Part | CPU |
|---|---|
| Pulling the bookings out of the page | ~1.2 ms |
| Building slot times | ~0.7 ms |
| zod validation | < 1 ms |
| HomeCourt's own code, total | ~2–3 ms |

The rest is per-invocation runtime work: fetching and handling the page, headers, the D1 client, logging.

Forced production checks, back to back: 2 days 24 ms and 18 ms, 7 days 26 ms and 14 ms. The number of days checked doesn't drive the cost.

So there's little left to cut in our code. HomeCourt costs more than the others mainly because its page is large, while the other sites return short JSON.

## Options if it becomes a problem

Watch `/admin` for "No fresh read". If a venue keeps getting stopped:

1. **Workers Paid plan** ($5 a month). Up to 30 s of CPU per invocation, which removes the concern for every venue. Mark's call: it's his account.
2. **A smaller data source.** Only helps if a site starts offering a feed; HomeCourt has none today (recon.md).

## How to measure

- **Live, one request at a time:** `wrangler tail court-watch --format json` shows each invocation's `cpuTime` and its log lines. A check logs `{"job":"checks","venue":N,"dates":N,"requests":N}`.
- **Past runs:** the Cloudflare GraphQL Analytics API, `workersInvocationsAdaptive` with `quantiles { cpuTimeP50 }`, filtered by `scriptName: "court-watch"`. Join on time with the `checks` table in D1 to tell which venue each invocation was.
- **Force one check:** push a message to the `court-watch-checks` queue through the Cloudflare API with body `{"venueId": N, "dates": ["YYYY-MM-DD", ...]}`. It runs like a scheduled check and makes the same requests to the venue's site, so use it sparingly.
- **Profile locally:** run a scratch Worker that calls `checkVenue` with a saved copy of the venue's response under `wrangler dev --inspector-port`, and record a CPU profile over the DevTools protocol. Delete the saved response afterwards; it holds real bookings.
