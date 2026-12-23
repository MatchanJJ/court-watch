// Dev-only: fetch one real response per feed for one date, scrub personal data, and write
// test/fixtures/<reader>/. One request per feed, one site at a time, project User-Agent.
// Usage: node fixtures.mjs [YYYY-MM-DD] (default: tomorrow in Asia/Manila)
import { mkdir, writeFile } from 'node:fs/promises';

const D = process.argv[2] ?? new Date(Date.now() + 8 * 3600e3 + 86400e3).toISOString().slice(0, 10);
const UA = 'CourtWatch/1.0 (+https://github.com/MatchanJJ/court-watch)';
const OUT = new URL('../test/fixtures/', import.meta.url);

// PickleBuddy's public Supabase key, served to every visitor's browser in the site's own JS.
const PB = 'https://piaekpyoekrcvyzhreqk.supabase.co/rest/v1';
const PB_KEY = 'sb_publishable_Hq6wJ2AGdLjDC-dwKoRKFQ_PIFjp0bN';
const PB_CO = '98805633-336e-4d66-b33c-4dbc9ddbb797';
const pbHeaders = { apikey: PB_KEY, authorization: `Bearer ${PB_KEY}` };
// PickleConnect's public anon key, served to every visitor in its supabase-config.js.
const PC = 'https://ipqdiwsriwvaedndmkfa.supabase.co/rest/v1';
const PC_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlwcWRpd3NyaXd2YWVkbmRta2ZhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzExNzU2MzEsImV4cCI6MjA4Njc1MTYzMX0.62BvoyS9hfD9WT7uQj0idfwK3U5DTEXI2Fqg2BekPmw';
const PC_FAC = '3da5971b-0ee6-4e34-ae1a-7c2e365a3607'; // Pickle Labs
const pcHeaders = { apikey: PC_KEY, authorization: `Bearer ${PC_KEY}` };
const PC_TO = new Date(Date.parse(`${D}T00:00:00Z`) + 7 * 86400e3).toISOString().slice(0, 10);
const RZ_ORIGIN = {
  origin: 'https://dinksidepanabo.rezerv.co',
  referer: 'https://dinksidepanabo.rezerv.co/',
};
const RZ =
  'apptId=71f9945e-b73d-4814-83ee-97d16683815a&locationId=a8bab8b5-82e6-4908-9728-64a82082757a';

const SITES = {
  homecourt: [['booking.html', 'https://www.homecourtpicklehouse.com/booking']],
  dinkhubs: [
    ['courts.json', 'https://picklezonepanabo.dinkhubs.com/api/courts'],
    [
      'availability.json',
      `https://picklezonepanabo.dinkhubs.com/api/reservations/availability?date=${D}`,
    ],
  ],
  rezerv: [
    [
      'timeslot-calendar.json',
      `https://customer-api.rezerv.co/v3/appt-schedule/timeslot_calendar?${RZ}&apptDate=${D}`,
      RZ_ORIGIN,
    ],
  ],
  pickleconnect: [
    [
      'facility.json',
      `${PC}/facilities?select=id,operating_hours,max_booking_days&slug=eq.pickle-labs`,
      pcHeaders,
    ],
    [
      'courts.json',
      `${PC}/courts?select=id,name,is_active,price_per_hour,availability_hours,time_pricing,day_pricing&facility_id=eq.${PC_FAC}&order=name.asc`,
      pcHeaders,
    ],
    [
      'sessions.json',
      `${PC}/sessions?select=court_id,start_time,bookings!inner(status)&bookings.status=in.(confirmed,checked_in)&facility_id=eq.${PC_FAC}&start_time=gte.${D}T00:00:00%2B08:00&start_time=lt.${PC_TO}T00:00:00%2B08:00&order=start_time.asc`,
      pcHeaders,
    ],
  ],
  picklebuddy: [
    [
      'courts.json',
      `${PB}/courts?select=*&company_id=eq.${PB_CO}&is_active=eq.true&order=display_order.asc`,
      pbHeaders,
    ],
    [
      'bookings.json',
      `${PB}/bookings?select=court_id,hours_booked,status,booking_date&company_id=eq.${PB_CO}&booking_date=eq.${D}&status=neq.cancelled`,
      pbHeaders,
    ],
    [
      'booking-holds.json',
      `${PB}/booking_holds?select=court_id,hour,date&company_id=eq.${PB_CO}&date=eq.${D}&expires_at=gt.${new Date().toISOString()}`,
      pbHeaders,
    ],
    [
      'open-play-sessions.json',
      `${PB}/open_play_sessions?select=court_id,court_ids,start_hour,end_hour,is_overnight,status&company_id=eq.${PB_CO}&session_date=eq.${D}&status=neq.cancelled`,
      pbHeaders,
    ],
    [
      'blocked-days.json',
      `${PB}/blocked_days?select=block_date,reason&company_id=eq.${PB_CO}&block_date=eq.${D}`,
      pbHeaders,
    ],
    [
      'court-custom-hours.json',
      `${PB}/court_custom_hours?select=*&company_id=eq.${PB_CO}&date=eq.${D}`,
      pbHeaders,
    ],
    [
      'tournaments.json',
      `${PB}/tournaments?select=court_ids,block_booking,block_start,block_end,start_date,end_date,status&company_id=eq.${PB_CO}&block_booking=eq.true&start_date=lte.${D}&end_date=gte.${D}`,
      pbHeaders,
    ],
    [
      'slot-blocks.json',
      `${PB}/settings?select=key,value&company_id=eq.${PB_CO}&key=in.(feature_slot_block,slot_blocks)`,
      pbHeaders,
    ],
  ],
  dulaco: [
    ['venue.json', 'https://reserve-supremecourt.com/api/venue?venue=supremecourtpicklehub'],
    [
      'bookings.json',
      `https://reserve-supremecourt.com/api/bookings?date=${D}&includeNextDayTail=1&includeTournamentBlocks=1`,
    ],
    [
      'open-plays.json',
      `https://reserve-supremecourt.com/api/open-plays?startDate=${D}&endDate=${D}&summary=scheduler&light=1`,
    ],
  ],
};

// Keys whose values identify a person or a booking. Court and venue names are kept.
const PERSONAL =
  /^(bookerName|customerName|customerEmail|hostName|transactionId|remarks|cartGroupId|contact_phone|phone|email|support_email|mobile|whatsAppNumber|notes?|reference.*|.*_by)$/i;
// Venue-side payloads the readers never need; dropped to keep fixtures small and free of extras.
const DROP =
  /^(miniShop|consumables|equipmentRental|venueBulletins|venueProfileDetails|description|photo_url|photo_label|logo_url|inclusions|playerPreviews|joinedPlayer|lockedPartnerPairs|courtNames|reclub\w*|customQrUrl)$/;

function scrub(v, key = '') {
  if (Array.isArray(v)) return v.map((x) => scrub(x));
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v)
        .filter(([k]) => !DROP.test(k))
        .map(([k, x]) => [
          k,
          PERSONAL.test(k) && x != null && x !== '' ? '<redacted>' : scrub(x, k),
        ]),
    );
  return v;
}

// HomeCourt: keep only the bookingForm script and its x-data (courts, existingBookings, pricing, serverNow).
function trimHomecourt(html) {
  const xdata = html.match(/<[^>]*x-data="bookingForm\([^"]*\)"[^>]*>/)?.[0];
  const start = html.indexOf('function bookingForm');
  const script = html.slice(
    html.lastIndexOf('<script', start),
    html.indexOf('</script>', start) + 9,
  );
  if (!xdata || start < 0) throw new Error('homecourt: bookingForm not found');
  return `<!-- Trimmed from https://www.homecourtpicklehouse.com/booking on ${new Date().toISOString()} -->\n<div ${xdata.slice(xdata.indexOf('x-data'), -1)}></div>\n${script}\n`;
}

// Supreme Court's venue payload is ~200 KB of shop and settings data; keep what a reader needs.
function keep(site, file, j) {
  if (site !== 'dulaco' || file !== 'venue.json') return j;
  const { id, name, slug, perCourtHoursEnabled, onlineBookingWindow } = j.venue;
  return {
    activationStatus: j.activationStatus,
    venue: { id, name, slug, perCourtHoursEnabled, onlineBookingWindow },
    courts: j.courts.map(({ id, name, sort_order, sport_slug, sport_slugs, is_active }) => ({
      id,
      name,
      sort_order,
      sport_slug,
      sport_slugs,
      is_active,
    })),
    schedules: j.schedules,
    holidayOverrides: j.holidayOverrides,
    // Full history is ~170 KB; keep the fixture date plus three others so date filtering is tested.
    maintenanceBlocks: [
      ...j.maintenanceBlocks.filter((b) => b.block_date === D),
      ...j.maintenanceBlocks.filter((b) => b.block_date !== D).slice(0, 3),
    ],
  };
}

const PHONE = /(\+?63|0)9\d{2}[\s-]?\d{3}[\s-]?\d{4}/;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;

const only = process.argv.slice(3);
for (const [site, feeds] of Object.entries(SITES)) {
  if (only.length && !only.includes(site)) continue;
  const dir = new URL(`${site}/`, OUT);
  await mkdir(dir, { recursive: true });
  for (const [file, url, headers = {}] of feeds) {
    const res = await fetch(url, {
      headers: { 'user-agent': UA, ...headers },
      signal: AbortSignal.timeout(10000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${site}/${file}: HTTP ${res.status}`);
    const out = file.endsWith('.html')
      ? trimHomecourt(text)
      : JSON.stringify(scrub(keep(site, file, JSON.parse(text))), null, 1);
    // Last line of defence: nothing that looks like a phone number or email gets written.
    const leak = out.match(PHONE) ?? out.match(EMAIL);
    if (leak && !/^(hello@playpicklebuddy\.com)$/.test(leak[0]))
      throw new Error(`${site}/${file}: personal data left: ${leak[0].slice(0, 4)}…`);
    await writeFile(new URL(file, dir), out);
    console.log(`${site}/${file}: ${res.status} ${out.length}B`);
  }
}
console.log(`date ${D}`);
