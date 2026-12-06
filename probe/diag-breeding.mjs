// Focused diag: reproduce the probe breeding-section boot exactly and
// dump society + founder demographics to find why courtships read 0.
import { chromium } from 'playwright-core';

const URL = 'http://localhost:8903/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exe = '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';

(async () => {
  const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 200)));
  await page.goto(URL + '?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });

  // Exact breeding-section boot.
  await page.evaluate(() => { window.__lr.setSeed(42); window.__lr.setTime(12 * 60); window.__lr.pause(); window.__lr.setPeopleEnabled(true); window.__lr.setPeopleSpeed(20); window.__lr.setTimeScale(24); window.__lr.resume(); });
  await sleep(800);
  const before = await page.evaluate(() => ({ soc: window.__lr.society(), time: window.__lr.time() }));
  console.log('BEFORE advanceDays:', JSON.stringify({ day: before.soc.day, fams: before.soc.families.length, fams2: before.soc.families.filter((f) => f.parents.length === 2).length, courts: before.soc.courtships.length, births: before.soc.births, gameDay: before.time.day }));
  await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(4); });
  await sleep(700);
  const after = await page.evaluate(() => {
    const s = window.__lr.society();
    const ps = window.__lr.people();
    return {
      day: s.day, fams: s.families.length, fams2: s.families.filter((f) => f.parents.length === 2).length,
      courts: s.courtships.length, births: s.births, gameDay: window.__lr.time().day,
      founders: ps.map((p) => ({ id: p.id, sex: p.sex, site: p.site, age: p.ageDays })),
    };
  });
  console.log('AFTER advanceDays(4):', JSON.stringify(after, null, 1));
  // Try forceCourtship on the first opposite-sex same-site adult pair.
  const forced = await page.evaluate(() => {
    const ps = window.__lr.people();
    const adults = ps.filter((p) => p.ageDays >= 18 * 120 && p.ageDays < 55 * 120);
    for (const a of adults) for (const b of adults) {
      if (b.id === a.id || b.site !== a.site || b.sex === a.sex) continue;
      const ok = window.__lr.forceCourtship(a.id, b.id);
      return { tried: [a.id, b.id], ok, courts: window.__lr.society().courtships.length };
    }
    return { tried: null, ok: false, courts: window.__lr.society().courtships.length };
  });
  console.log('FORCE:', JSON.stringify(forced));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
