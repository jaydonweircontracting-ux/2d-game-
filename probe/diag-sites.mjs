// Diag 2: when do founders spread across sites? Read site distribution
// immediately after boot, then after the 800ms clock run.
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
  const dump = () => page.evaluate(() => {
    const ps = window.__lr.people();
    const sites = window.__lr.peopleSites();
    const per = {};
    for (const p of ps) per[p.site] = (per[p.site] || 0) + 1;
    return { n: ps.length, siteCount: sites.length, per, day: window.__lr.time().day, huts: window.__lr.huts().length };
  });
  console.log('AT BOOT:', JSON.stringify(await dump()));
  await page.evaluate(() => { window.__lr.setSeed(42); window.__lr.setTime(12 * 60); window.__lr.pause(); window.__lr.setPeopleEnabled(true); window.__lr.setPeopleSpeed(20); window.__lr.setTimeScale(24); window.__lr.resume(); });
  console.log('AFTER setSeed, before sleep:', JSON.stringify(await dump()));
  await sleep(800);
  console.log('AFTER 800ms run:', JSON.stringify(await dump()));
  await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(4); });
  await sleep(700);
  console.log('AFTER advanceDays(4):', JSON.stringify(await dump()));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
