// Focused verify for the probe-side pan-back fix: replay
// the globe block's far pans, pan back to the start, zoom to
// 0.2x, and confirm the flat view reads varied terrain
// (distinct colours > 100, like the zoom-back-in check).
import { chromium } from 'playwright-core';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome' });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.on('pageerror', (e) => console.log('PAGEERROR:', String(e)));
await page.goto('http://localhost:8903/?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__lr, { timeout: 15000 });
await sleep(500);
// Globe block tail: far pans, then the pan-back.
await page.evaluate(() => { window.__lr.setZoom(0.05); window.__lr.setTime(12 * 60); window.__lr.panTo(4000, -3000); });
await sleep(2000);
await page.evaluate(() => { window.__lr.panTo(-20000, 20000); });
await sleep(2000);
await page.evaluate(() => { window.__lr.panTo(0, 84); });
await sleep(500);
// The zoom-back-in check.
await page.evaluate(() => { window.__lr.setZoom(0.2); });
await sleep(800);
const res = await page.evaluate(() => {
  const c = document.getElementById('game');
  const g = c.getContext('2d');
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const set = new Set();
  let black = 0;
  for (let i = 0; i < d.length; i += 16) {
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    if (r < 20 && gg < 20 && b < 20) black++;
    set.add(`${r},${gg},${b}`);
  }
  return { planet: window.__lr.planet(), black, distinct: set.size };
});
console.log('zoom-back-in after pan-back:', JSON.stringify(res), res.planet === false && res.distinct > 100 ? 'PASS' : 'FAIL');
await browser.close();
