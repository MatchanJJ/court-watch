# App flow

Players open one link and land on today’s grid; everything else is a filter, a tap on an open slot, or the Book button.

## 1. The grid (home)

1. Open the link; today’s grid shows, scrolled to the current hour.
2. Swipe the date chips to pick another day, up to 6 days ahead.
3. Scroll sideways through the hours; venue and court names stay pinned on the left.

```text
Court Watch              Today  Tue  Wed  Thu ›

                 5P   6P   7P   8P   9P   10P
HomeCourt   C1   ■    ■    □    □    ■    □
            C2   □    ■    ■    □    □    □
  checked 6 min ago                     [Book]
ATP Arena   C1   ■    ■    ■    ■    □    □
  checked 9 min ago                     [Book]
Supreme     C1   ?    ?    ?    ?    ?    ?
  can't check right now                 [Book]

□ open   ■ booked   ? can't tell
```

## 2. Find a slot

1. Tap Find a slot, set “From 7 PM, 2 hours in a row”.
2. The answer lists only venues with that run free, best match first (example prices):

```text
Free for 2 hours from 7 PM, today
HomeCourt PickleHouse   Court 1, 7-9 PM   ₱300/hr  [Book]
Pickle Zone Panabo      Court 2, 7-9 PM   ₱250/hr  [Book]
```

## 3. Slot details

1. Tap any open cell.
2. A bottom sheet shows venue, court, time, price per hour and when it was checked, with Book.
3. Book opens the venue’s own site in a new tab, on that date when its reader supports a direct link.

## 4. Admin (Mark only, behind Cloudflare Access)

1. Venues: list with status, last success and failures in a row; edit or switch off.
2. Add venue: paste a booking link. The app names the reader it matched (or “no reader for this site yet”), runs a test check and shows the courts and slots it found. Fill in hours and price, then Save.
3. Health: recent check outcomes per venue, newest first.
