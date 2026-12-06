// perf-age — decisive test for the probe's failed perf
// section: is the game genuinely slow on an AGED world, or
// was the probe's page throttled? Fresh boot, live mode,
// fast-forward to day ~300 with advanceDays, then measure
// ground idle 1x and ground 24x with the same rAF recorder
// perf-measure uses.
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function stats(deltas) {
  const s = [...deltas].sort((a, b) => a - b);
  if (!s.length) return { n: 0 };
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), max: +s[s.length - 1].toFixed(1), over50ms: s.filter((d) => d > 50).length, over100ms: s.filter((d) => d > 100).length };
}
async function recordFrames(page, ms) {
  await page.evaluate(() => {
    window.__perf = []; window.__perfLast = 0; window.__perfStop = false;
    const tick = () => { const now = performance.now(); if (window.__perfLast) window.__perf.push(now - window.__perfLast); window.__perfLast = now; if (!window.__perfStop) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await sleep(ms);
  return stats(await page.evaluate(() => { window.__perfStop = true; return window.__perf; }));
}
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto('http://localhost:8903/?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(3000);
  // Baseline on the fresh world first.
  const site0 = await page.evaluate(() => { const s = window.__lr.peopleSites()[0]; return s ? { x: s.x, y: s.y } : { x: 0, y: 0 }; });
  await page.evaluate(([x, y]) => { window.__lr.panTo(x, y); window.__lr.setZoom(1); window.__lr.setTimeScale(1); }, [site0.x, site0.y]);
  await sleep(2000);
  console.log('fresh day1 idle 1x', JSON.stringify(await recordFrames(page, 8000)));
  // Age the world in chunks.
  for (const chunk of [60, 60, 60, 60, 60]) {
    const t0 = Date.now();
    await page.evaluate((n) => window.__lr.advanceDays(n), chunk);
    const day = await page.evaluate(() => window.__lr.time().day);
    const pop = await page.evaluate(() => window.__lr.people().length);
    const sites = await page.evaluate(() => window.__lr.peopleSites().length);
    console.log(`aged to day ${day} (chunk ${chunk} took ${((Date.now() - t0) / 1000).toFixed(1)}s) people=${pop} sites=${sites}`);
  }
  await page.evaluate(([x, y]) => { window.__lr.panTo(x, y); window.__lr.setZoom(1); window.__lr.setTimeScale(1); }, [site0.x, site0.y]);
  await sleep(2000);
  console.log('aged idle 1x', JSON.stringify(await recordFrames(page, 8000)));
  await page.evaluate(() => { window.__lr.setTimeScale(24); });
  await sleep(1000);
  console.log('aged 24x', JSON.stringify(await recordFrames(page, 12000)));
  await browser.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
