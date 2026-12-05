// Visual check: world map with the Elements overlay on.
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto('http://localhost:8903/?seed=42', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__lr, { timeout: 15000 });
await sleep(500);
await page.evaluate(() => { window.__lr.openMap(); window.__lr.setElementsOverlay(true); });
await sleep(400);
await page.screenshot({ path: '/tmp/lr-shot-elements.png' });
await browser.close();
console.log('done');
