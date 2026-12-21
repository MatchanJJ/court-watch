# Implementation plan

Seven phases, one pull request each, starting with a check of the five sites because every reader depends on what they expose.

## Before you start

The open questions in the Design tab are settled. Each phase is expanded into a step-by-step task list when it starts, and is one branch and one pull request into main on MatchanJJ/court-watch, with small conventional commits.

## Phase 0: Site check

Branch chore/site-recon.

- Open each of the five sites in a real browser, signed out, and watch the network requests the booking grid makes.
- For each: are slots public; the feed address, parameters and response shape; slot length; whether a booking link can open a given date; terms and robots.txt.
- Save one real response per site as a test fixture, with names and numbers replaced.
- Write docs/recon.md with what was found.

Done when:

- [ ] Every venue is marked readable, link only (login, blocked or forbidden), or needs a browser
- [ ] Every readable venue has a saved fixture

## Phase 1: Project setup

Branch chore/project-setup.

- Hono Worker in TypeScript, Vitest with @cloudflare/vitest-plugin, ESLint and Prettier.
- D1 database with the first migration; wrangler config with the cron trigger.
- CI on every PR; deploy and migrations on merge to main.

Done when:

- [ ] CI is green on the first PR
- [ ] /health answers on the deployed Worker

## Phase 2: Readers

Branch feature/readers.

- Reader interface, registry, shared ReaderContext.
- One reader per readable platform from Phase 0, each with a Zod schema, fixture tests and a changed-response test.

Done when:

- [ ] Every reader turns its fixture into the expected courts and slots
- [ ] A changed response fails as “changed”, never as empty or open slots

## Phase 3: Checker

Branch feature/checker.

- Planner, politeness rules, backoff, snapshots, check log, venue health, pruning.
- Health on `/admin`: failures in a row and the last error per venue; “needs attention” after 3 in a row, or no fresh read for 45 minutes inside the check window.

Done when:

- [ ] A day of live runs fills snapshots for every readable venue
- [ ] Pointing a venue at a bad address marks it “needs attention” on `/admin`, and fixing it clears the mark

## Phase 4: Grid page

Branch feature/grid-page.

- Server-rendered grid, date chips, filters, Find a slot, slot details sheet, Book links, stale handling, /api/day.

Done when:

- [ ] “From 7 PM, 2 hours” answers correctly against the saved data
- [ ] A venue with data older than 45 minutes shows can’t tell
- [ ] The page loads in under 2 seconds on mobile data

## Phase 5: Admin

Branch feature/admin.

- Password (Basic Auth, Worker secret ADMIN\_PASSWORD) on /admin; venues list and edit; add by link with test check; health list.

Done when:

- [ ] A sixth venue on a supported platform is added from its link in under 2 minutes
- [ ] /admin refuses anyone but you

## Phase 6: Pilot and v1.0

Branch release/v1.0.0.

- Use it with the group for a week; spot-check 20 slots against the venues’ sites; fix what comes up; tag v1.0.0.

Done when:

- [ ] At most 1 mismatch in the spot check, and no booked slot shown as open

## After v1

- A browser reader for any site Phase 0 marks as needing one
- Alerts when a chosen slot opens up
- A Find a court tab in Court Split, reading /api/day
