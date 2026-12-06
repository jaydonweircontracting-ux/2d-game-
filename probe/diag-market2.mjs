// Focused diag 2: replicate the probe V3 sequence EXACTLY
// (20 growth chunks, then the decree clock-run, then the
// market glut) and dump markets/perSite/granary after each
// step, to find why kingdomPrices(0) went null in probe 1.
import { chromium } from 'playwright-core';

const URL = 'http://localhost:8903/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exe = '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const dump = (label) => page.evaluate((l) => {
  const ks = window.__lr.kingdom();
  const ps = window.__lr.people();
  const perSite = {};
  for (const p of ps) perSite[p.site] = (perSite[p.site] ?? 0) + 1;
  console.log(l, JSON.stringify({ day: window.__lr.society().day, kingdoms: window.__lr.society().kingdoms.length,
    markets0: ks.markets.find((m) => m.site === 0)?.prices.find((p) => p.good === 'grain'),
    prices0: window.__lr.kingdomPrices(0).find((p) => p.good === 'grain'),
    granary0: window.__lr.granaryAt(0).grain, perSite }));
  return null;
}, label);

let page;
(async () => {
  const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'log') console.log(m.text()); });
  await page.goto(URL + '?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });

  await page.evaluate(() => { window.__lr.setSeed(42); window.__lr.setTime(12 * 60); window.__lr.pause(); window.__lr.setPeopleEnabled(true); window.__lr.setPeopleSpeed(20); window.__lr.setTimeScale(0); });
  await sleep(500);
  for (let i = 0; i < 20; i++) {
    await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(30); });
    await sleep(600);
  }
  await dump('GROWTH-DONE');
  // Decree sequence, exactly as the probe does it (k0 null).
  await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(1); });
  await sleep(600);
  await page.evaluate(() => { window.__lr.setTimeScale(24); window.__lr.resume(); });
  await sleep(15000);
  await page.evaluate(() => { window.__lr.pause(); window.__lr.setTimeScale(0); });
  await dump('AFTER-DECREE-CLOCK');
  // Market sequence.
  const marketPick = await page.evaluate(() => {
    const ks = window.__lr.kingdom();
    let best = null;
    for (const m of ks.markets) {
      const g = m.prices.find((p) => p.good === 'grain')?.price ?? 0;
      if (!best || g > best.grain) best = { site: m.site, grain: g };
    }
    return best;
  });
  console.log('MARKETPICK', JSON.stringify(marketPick));
  if (marketPick) await page.evaluate((site) => { window.__lr.addGranary(site, 'grain', 100); }, marketPick.site);
  await dump('AFTER-ADD');
  await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(1); });
  await sleep(600);
  await dump('AFTER-ADVANCE');
  const marketAfter = await page.evaluate((site) => {
    const prices = window.__lr.kingdomPrices(site);
    return { grain: prices.find((p) => p.good === 'grain')?.price ?? null, n: prices.length };
  }, marketPick.site);
  console.log('MARKETAFTER', JSON.stringify(marketAfter));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
