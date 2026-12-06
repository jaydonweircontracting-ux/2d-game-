// Debug the far-view sample: pan to (4000,-3000) at zoom
// 0.05, wait for the bake, then report zoom/time/planetView
// and the canvas pixel mix + a screenshot.
import { chromium } from 'playwright-core';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome' });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.on('pageerror', (e) => console.log('PAGEERROR:', String(e)));
await page.goto('http://localhost:8903/?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__lr, { timeout: 15000 });
await sleep(500);
await page.evaluate(() => { window.__lr.setZoom(0.05); window.__lr.setTime(12 * 60); window.__lr.panTo(4000, -3000); });
let baked = false;
for (let i = 0; i < 40; i++) {
  await sleep(250);
  baked = await page.evaluate(() => {
    const v = window.__lr.planetView();
    return v.bx === Math.floor(v.cx / 32) * 32 && v.by === Math.floor(v.cy / 32) * 32;
  });
  if (baked) break;
}
console.log('baked:', baked, JSON.stringify(await page.evaluate(() => window.__lr.planetView())), 'time:', JSON.stringify(await page.evaluate(() => window.__lr.time())));
const px = await page.evaluate(() => {
  const c = document.getElementById('game');
  const g = c.getContext('2d');
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let white = 0, dark = 0, mid = 0, total = 0;
  const buckets = {};
  for (let i = 0; i < d.length; i += 16) {
    total++;
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    if (r > 240 && gg > 240 && b > 240) white++;
    else if (r < 20 && gg < 20 && b < 20) dark++;
    else mid++;
    const key = `${Math.floor(r / 64)},${Math.floor(gg / 64)},${Math.floor(b / 64)}`;
    buckets[key] = (buckets[key] || 0) + 1;
  }
  const top = Object.entries(buckets).sort((a, b) => b[1] - a[1]).slice(0, 5);
  return { whiteFrac: +(white / total).toFixed(3), darkFrac: +(dark / total).toFixed(3), midFrac: +(mid / total).toFixed(3), top };
});
console.log('pixels:', JSON.stringify(px));
await page.screenshot({ path: 'probe/shots/globe-far-debug.png' });
await browser.close();
