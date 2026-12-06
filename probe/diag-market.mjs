// Focused diag: reproduce the probe V3 market sequence and dump
// markets, granary, and citizens-per-site before/after the glut,
// plus the kingdom-growth rate (pop/families/births per chunk).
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

  await page.evaluate(() => { window.__lr.setSeed(42); window.__lr.setTime(12 * 60); window.__lr.pause(); window.__lr.setPeopleEnabled(true); window.__lr.setPeopleSpeed(20); window.__lr.setTimeScale(0); });
  await sleep(500);
  for (let i = 0; i < 40; i++) {
    await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(30); });
    await sleep(600);
    const st = await page.evaluate(() => {
      const s = window.__lr.society();
      const ps = window.__lr.people();
      const perSite = {};
      for (const p of ps) perSite[p.site] = (perSite[p.site] ?? 0) + 1;
      return { kingdoms: s.kingdoms.length, pop: s.population, day: s.day,
        fams: s.families.filter((f) => f.parents.length === 2).length, births: s.births,
        perSite, courts: s.courtships.length };
    });
    console.log(`chunk ${i}: day ${st.day} pop ${st.pop} fams ${st.fams} births ${st.births} courts ${st.courts} kingdoms ${st.kingdoms} perSite ${JSON.stringify(st.perSite)}`);
    if (st.kingdoms >= 1) break;
  }

  // Market glut sequence, with full dumps.
  const before = await page.evaluate(() => {
    const ks = window.__lr.kingdom();
    const ps = window.__lr.people();
    const perSite = {};
    for (const p of ps) perSite[p.site] = (perSite[p.site] ?? 0) + 1;
    return { markets: ks.markets, granary0: window.__lr.granaryAt(0), perSite,
      prices0: window.__lr.kingdomPrices(0), day: window.__lr.society().day };
  });
  console.log('BEFORE glut:', JSON.stringify(before, null, 1));
  await page.evaluate(() => { window.__lr.addGranary(0, 'grain', 100); });
  const afterAdd = await page.evaluate(() => ({ granary0: window.__lr.granaryAt(0), prices0: window.__lr.kingdomPrices(0) }));
  console.log('AFTER addGranary (no day passed):', JSON.stringify(afterAdd));
  await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(1); });
  await sleep(600);
  const after = await page.evaluate(() => {
    const ks = window.__lr.kingdom();
    const ps = window.__lr.people();
    const perSite = {};
    for (const p of ps) perSite[p.site] = (perSite[p.site] ?? 0) + 1;
    return { markets: ks.markets, granary0: window.__lr.granaryAt(0), perSite,
      prices0: window.__lr.kingdomPrices(0), day: window.__lr.society().day };
  });
  console.log('AFTER advanceDays(1):', JSON.stringify(after, null, 1));

  // personDetail traits check for the faith probe fix.
  const traits = await page.evaluate(() => {
    const p = window.__lr.people()[0];
    return { listHasTraits: 'traits' in p, detailTraits: !!window.__lr.personDetail(p.id)?.traits,
      soc: window.__lr.personDetail(p.id)?.traits?.sociability };
  });
  console.log('TRAITS:', JSON.stringify(traits));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
