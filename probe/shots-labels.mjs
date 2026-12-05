// Temporary visual check: in-world labels at each zoom band.
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto('http://localhost:8903/?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__lr, { timeout: 15000 });
await sleep(500);
await page.evaluate(() => { window.__lr.setTime(12 * 60); window.__lr.pause(); const sc = window.__lr.startCenter(); window.__lr.panTo(sc.x, sc.y); });
for (const [name, z] of [['label-planet-005', 0.05], ['label-far-015', 0.15], ['label-area-035', 0.35], ['label-chunk-075', 0.75], ['label-close-15', 1.5]]) {
  await page.evaluate((zz) => window.__lr.setZoom(zz), z);
  await sleep(700);
  const wl = await page.evaluate(() => window.__lr.worldLabels());
  console.log(name, JSON.stringify(wl));
  await page.screenshot({ path: `probe/shots/${name}.png` });
}
await browser.close();
