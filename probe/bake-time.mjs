import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome' });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.goto('http://localhost:8903/?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__lr, { timeout: 15000 });
await sleep(500);
for (const [x, y] of [[0, 84], [5000, -3000], [-8000, 4000], [20000, 20000]]) {
  await page.evaluate(([px, py]) => window.__lr.panTo(px, py), [x, y]);
  await sleep(300);
  const ms = await page.evaluate(() => window.__lr.planetBakeMs());
  console.log(`bake at (${x},${y}): ${ms.toFixed(1)}ms`);
}
await browser.close();
