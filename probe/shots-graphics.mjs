// shots-graphics — screenshots of the new world graphics at
// several zooms, for a human to read before reporting.
// Saves PNGs to probe/shots/. Run with the dist server on 8903.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = 'http://localhost:8903/';
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  fs.mkdirSync('probe/shots', { recursive: true });
  await page.goto(URL + '?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(600);
  await page.evaluate(() => window.__lr.pause());
  // Forest close-up at zoom 2, noon.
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
    window.__lr.setTime(12 * 60);
    window.__lr.setZoom(2);
  });
  await sleep(400);
  await page.screenshot({ path: 'probe/shots/g-forest-zoom2.png' });
  // Same forest at zoom 1.
  await page.evaluate(() => window.__lr.setZoom(1));
  await sleep(400);
  await page.screenshot({ path: 'probe/shots/g-forest-zoom1.png' });
  // Zoomed out: the landscape at 0.5x.
  await page.evaluate(() => window.__lr.setZoom(0.5));
  await sleep(400);
  await page.screenshot({ path: 'probe/shots/g-forest-zoom05.png' });
  // River at zoom 1.5 with water detail.
  await page.evaluate(() => {
    const start = window.__lr.startCenter();
    outer: for (let r = 0; r <= 160; r += 8) {
      for (let y = start.y - r; y <= start.y + r; y += 4) {
        for (let x = start.x - r; x <= start.x + r; x += 4) {
          const t = window.__lr.tileAt(x, y);
          if (t === 'water' || t === 'shallow') { window.__lr.panTo(x, y); break outer; }
        }
      }
    }
    window.__lr.setZoom(1.5);
  });
  await sleep(400);
  await page.screenshot({ path: 'probe/shots/g-river-zoom15.png' });
  // Night forest at zoom 1: moonlight + shadows.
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
    window.__lr.setTime(0);
    window.__lr.setZoom(1);
  });
  await sleep(400);
  await page.screenshot({ path: 'probe/shots/g-forest-night.png' });
  // Autumn forest: seasonal palette check.
  await page.evaluate(() => { window.__lr.setSeason(2); window.__lr.setTime(12 * 60); });
  await sleep(400);
  await page.screenshot({ path: 'probe/shots/g-forest-autumn.png' });
  // Planet view: the world as a globe on a starfield.
  await page.evaluate(() => { window.__lr.setSeason(1); window.__lr.openMap(); window.__lr.setGlobe(true); });
  await sleep(800);
  await page.screenshot({ path: 'probe/shots/g-globe.png' });
  console.log('shots saved to probe/shots/');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
