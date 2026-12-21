// Dev-only: checks whether a booking page opens on a given date via a URL parameter. Loads each candidate once.
import { chromium } from 'playwright';
const D = process.argv[2] ?? '2026-12-24';
const CANDIDATES = [
  `https://picklezonepanabo.dinkhubs.com/?date=${D}`,
  `https://dinksidepanabo.rezerv.co/appointment-booking?apptId=71f9945e-b73d-4814-83ee-97d16683815a&locationId=a8bab8b5-82e6-4908-9728-64a82082757a&date=${D}`,
  `https://atparena.playpicklebuddy.com/?book=true&date=${D}`,
  `https://reserve-supremecourt.com/?date=${D}`,
];
const b = await chromium.launch();
for (const url of CANDIDATES) {
  const p = await b.newPage();
  const asked = [];
  p.on('request', (r) => {
    if (/date=|apptDate=|booking_date|block_date/.test(r.url()))
      asked.push(
        decodeURIComponent(r.url())
          .match(/(apptDate|date|booking_date|block_date)=[^&]*/g)
          ?.join(' '),
      );
  });
  await p
    .goto(url, { waitUntil: 'networkidle', timeout: 45000 })
    .catch((e) => asked.push('ERR ' + e.message.split('\n')[0]));
  console.log(
    url.slice(0, 70),
    '\n   feeds asked for:',
    [...new Set(asked)].slice(0, 6).join(' | '),
  );
  await p.close();
}
await b.close();
