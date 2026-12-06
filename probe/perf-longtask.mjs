// perf-longtask — what are the >50ms tasks at 24x? Uses the
// PerformanceObserver longtask API with attribution, live
// mode, 30s at 24x over the settlement.
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = process.argv[2] || 'http://localhost:8903/';
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(URL + '?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(3000);
  const site0 = await page.evaluate(() => { const s = window.__lr.peopleSites()[0]; return s ? { x: s.x, y: s.y } : { x: 0, y: 0 }; });
  await page.evaluate(([x, y]) => { window.__lr.panTo(x, y); window.__lr.setZoom(1); window.__lr.setTimeScale(24); }, [site0.x, site0.y]);
  await page.evaluate(() => {
    window.__lt = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        window.__lt.push({
          start: +e.startTime.toFixed(0),
          dur: +e.duration.toFixed(0),
          name: e.name,
          attr: (e.attribution || []).map((a) => `${a.containerType}:${a.containerName || ''}:${a.containerSrc || ''}`).join(' | '),
        });
      }
    }).observe({ entryTypes: ['longtask'] });
  });
  await sleep(30000);
  const lts = await page.evaluate(() => window.__lt);
  const ctx = await page.evaluate(() => ({ people: window.__lr.people().length, sites: window.__lr.peopleSites().length, day: window.__lr.time().day, huts: window.__lr.people().length }));
  console.log('context', JSON.stringify(ctx));
  console.log('longtasks:', lts.length);
  const sorted = [...lts].sort((a, b) => b.dur - a.dur).slice(0, 15);
  for (const t of sorted) console.log(JSON.stringify(t));
  const over100 = lts.filter((t) => t.dur > 100).length;
  const over200 = lts.filter((t) => t.dur > 200).length;
  console.log('over100ms:', over100, 'over200ms:', over200, 'total longtask time ms:', lts.reduce((a, t) => a + t.dur, 0));
  await browser.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
