// Quick visual check: screenshot spawn, a mountain, and a coast.
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto('http://localhost:8903/?seed=42', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__lr, { timeout: 15000 });
await sleep(600);
await page.screenshot({ path: '/tmp/lr-shot-spawn.png' });
const spots = await page.evaluate(() => {
  let mountain = null, coast = null, desert = null;
  for (let y = -160; y < 160 && (!mountain || !coast || !desert); y += 4) {
    for (let x = -160; x < 160 && (!mountain || !coast || !desert); x += 4) {
      if (!mountain && window.__lr.elevation(x, y) > 0.85) mountain = [x, y];
      if (!coast && window.__lr.biome(x, y) === 'beach') coast = [x, y];
      if (!desert && window.__lr.biome(x, y) === 'desert') desert = [x, y];
    }
  }
  return { mountain, coast, desert };
});
console.log('spots', JSON.stringify(spots));
if (spots.mountain) {
  await page.evaluate(([x, y]) => window.__lr.panTo(x, y), spots.mountain);
  await sleep(400);
  await page.screenshot({ path: '/tmp/lr-shot-mountain.png' });
}
if (spots.coast) {
  await page.evaluate(([x, y]) => window.__lr.panTo(x, y), spots.coast);
  await sleep(400);
  await page.screenshot({ path: '/tmp/lr-shot-coast.png' });
}
await browser.close();
console.log('done');
