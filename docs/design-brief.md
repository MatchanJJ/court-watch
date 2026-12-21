# Design brief

A phone-first grid that is honest above all: open, booked and “can’t tell” must never be confused.

## Principles

- **Honest first.** Open, booked and can’t tell look clearly different, and can’t tell is never styled like open.
- **Freshness is always visible.** Every venue says when it was last checked.
- **One glance, one tap.** The grid answers “where can we play”; one tap on an open slot leads to Book.
- **The venue’s site does the booking.** Court Watch never looks like it is taking a reservation.

## Look

- Clean and sporty, neutral surfaces, one court-green accent.
- Cells: open is a filled green square with a check; booked is a grey square; closed is blank; can’t tell is a hatched square with a question mark.
- Follows the phone’s light or dark setting; check dark mode, since most browsing happens at night.
- Inter or the system font, tabular figures for times and prices; 44 px minimum tap targets.

## Grid rules

- Venue and court names pinned on the left; hours scroll sideways; the current hour marked with a thin line.
- Hour columns by default; a venue that books by 30 minutes splits its cells in two.
- Venues sort by most open slots in the visible window, so the useful ones rise to the top.
- A venue that can’t be checked keeps its row, with “can’t check right now” and the Book link, so players can still check it by hand.

## Copy

- Plain English: “Open”, “Booked”, “Can’t tell”, “Checked 6 min ago”, “Can’t check right now”.
- Book button says where it goes: “Book on HomeCourt”.
- Empty states: “Nothing free from 7 PM for 2 hours. Try another time or day.”

## Accessibility

- WCAG AA contrast in both themes; status always has a symbol as well as a colour.
- Each cell reads aloud as “Court 1, 7 PM, open”; the venue view's heading names the venue once, so the cells don't repeat it (it kept the 28-court page large).
- Respects reduced motion.
