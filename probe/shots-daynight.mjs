// Visual check: same forest view at noon, dusk and midnight.
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto('http://localhost:8903/?seed=42', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__lr, { timeout: 15000 });
await page.evaluate(() => window.__lr.pause());
await page.evaluate(() => {
  const start = window.__lr.startCenter();
  outer: for (let r = 0; r <= 160; r += 8) {
    for (let y = start.y - r; y <= start.y + r; y += 4) {
      for (let x = start.x - r; x <= start.x + r; x += 4) {
        const b = window.__lr.biome(x, y);
        if (b === 'forest' || b === 'denseForest') { window.__lr.panTo(x, y); break outer; }
      }
    }
  }
});
await sleep(400);
await page.evaluate(() => window.__lr.setTime(12 * 60));
await sleep(300);
await page.screenshot({ path: '/tmp/lr-shot-noon.png' });
await page.evaluate(() => window.__lr.setTime(17 * 60 + 30));
await sleep(300);
await page.screenshot({ path: '/tmp/lr-shot-dusk.png' });
await page.evaluate(() => window.__lr.setTime(0));
await sleep(300);
await page.screenshot({ path: '/tmp/lr-shot-midnight.png' });
await browser.close();
console.log('done');
