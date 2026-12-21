// Dev-only recon: open each booking site once, signed out, pick a date, and record
// the requests its booking grid makes. Never fills or submits a booking form.
// Usage: node recon.mjs [siteId ...]   Output: recon/out/<siteId>/ (gitignored)
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';

const UA_NOTE = 'CourtWatch-recon/0.1 (+https://github.com/MatchanJJ/court-watch)';
const SAMPLE_CHARS = 4000;

// pickDate runs after the first load; it only clicks date/court navigation.
// The date picked is tomorrow (Asia/Manila), so the grid has to make a fresh request for it.
const tomorrow = new Date(Date.now() + 8 * 3600e3 + 86400e3);
const DAY = tomorrow.getUTCDate();
export const SITES = {
  homecourt: {
    url: 'https://www.homecourtpicklehouse.com/booking',
    pickDate: async (p) => {
      await p.getByText('Court 1', { exact: true }).first().click();
      await p.waitForTimeout(2000);
    },
  },
  rezerv: {
    url: 'https://dinksidepanabo.rezerv.co',
    pickDate: async (p) => {
      await p.getByText('Court Availability').first().click();
      await p.waitForLoadState('networkidle').catch(() => {});
      await p
        .getByText(String(DAY), { exact: true })
        .first()
        .click({ timeout: 8000 })
        .catch(() => {});
    },
  },
  dinkhubs: {
    url: 'https://picklezonepanabo.dinkhubs.com',
    pickDate: (p) => p.getByText(String(DAY), { exact: true }).first().click(),
  },
  picklebuddy: {
    url: 'https://atparena.playpicklebuddy.com',
    pickDate: async (p) => {
      await p.getByText('Book a Court').first().click();
      await p.waitForLoadState('networkidle').catch(() => {});
      await p
        .getByText(String(DAY), { exact: true })
        .first()
        .click({ timeout: 8000 })
        .catch(() => {});
    },
  },
  dinkhouse: { url: 'https://panabodinkhouse.com/book' },
  pickleconnect: { url: 'https://pickle-connect.com/court_booking.html?slug=pickle-labs' },
  supremecourt: {
    url: 'https://reserve-supremecourt.com',
    pickDate: async (p) => {
      await p.getByText('BOOK NOW').first().click();
      await p.waitForLoadState('networkidle').catch(() => {});
      await p
        .getByText(String(DAY), { exact: true })
        .first()
        .click({ timeout: 8000 })
        .catch(() => {});
    },
  },
};

const ids = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SITES);
const browser = await chromium.launch();
const baseUA = await browser.newPage().then(async (p) => {
  const ua = await p.evaluate(() => navigator.userAgent);
  await p.close();
  return ua;
});

for (const id of ids) {
  const site = SITES[id];
  const dir = new URL(`./out/${id}/`, import.meta.url);
  await mkdir(dir, { recursive: true });
  const ctx = await browser.newContext({
    // Real browser UA, with a note naming us, so the site sees what a person's browser sends.
    userAgent: `${baseUA} ${UA_NOTE}`,
    timezoneId: 'Asia/Manila',
    locale: 'en-PH',
  });
  const page = await ctx.newPage();
  const log = [];
  page.on('response', async (res) => {
    const req = res.request();
    const type = req.resourceType();
    if (!['xhr', 'fetch', 'document', 'websocket', 'eventsource'].includes(type)) return;
    let body = '';
    try {
      body = await res.text();
    } catch {
      body = '<unreadable>';
    }
    const n = log.length;
    // Full JSON bodies stay in out/ (gitignored); fixtures are scrubbed copies of these.
    if (/json/.test(res.headers()['content-type'] ?? ''))
      await writeFile(new URL(`body-${String(n).padStart(2, '0')}.json`, dir), body).catch(
        () => {},
      );
    log.push({
      t: new Date().toISOString(),
      type,
      method: req.method(),
      url: req.url(),
      postData: req.postData()?.slice(0, 1000) ?? null,
      reqHeaders: maskHeaders(await req.allHeaders()),
      status: res.status(),
      contentType: res.headers()['content-type'] ?? '',
      sample: body.slice(0, SAMPLE_CHARS),
      n,
      pageUrl: page.url(),
    });
  });
  page.on('websocket', (ws) => log.push({ type: 'websocket-open', url: ws.url() }));

  let error = null;
  try {
    await page.goto(site.url, { waitUntil: 'networkidle', timeout: 45000 });
    await page.screenshot({ path: new URL('landing.png', dir).pathname.slice(1), fullPage: true });
    if (site.pickDate) {
      await site.pickDate(page);
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
      await page.screenshot({
        path: new URL('after-date.png', dir).pathname.slice(1),
        fullPage: true,
      });
    }
  } catch (e) {
    error = String(e);
  }
  const text = await page.innerText('body').catch(() => '');
  const html = await page.content().catch(() => '');
  await writeFile(
    new URL('requests.json', dir),
    JSON.stringify({ site: site.url, error, log }, null, 2),
  );
  await writeFile(new URL('page.txt', dir), text);
  await writeFile(new URL('page.html', dir), html);
  console.log(`${id}: ${log.length} requests${error ? ' ERROR ' + error.split('\n')[0] : ''}`);
  await ctx.close();
}
await browser.close();

// Keeps header names and masks values that could be tokens, so out/ never holds a usable secret.
function maskHeaders(h) {
  const secret = /authorization|apikey|api-key|cookie|token/i;
  return Object.fromEntries(
    Object.entries(h).map(([k, v]) => [k, secret.test(k) ? `<${v.length} chars>` : v]),
  );
}
