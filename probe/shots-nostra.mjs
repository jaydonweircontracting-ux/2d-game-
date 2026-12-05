// shots-nostra — NOSTRA "NOW" look: morning forest, pond at
// noon, golden hour, night fireflies, plus a mountain range
// and the map view. Saves PNGs to probe/shots/. Run with the
// dist server on 8903.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = 'http://localhost:8903/';
async function findSpot(page, pred) {
  return await page.evaluate((predSrc) => {
    const pred = eval(predSrc);
    const start = window.__lr.startCenter();
    for (let r = 0; r <= 400; r += 8) {
      for (let y = start.y - r; y <= start.y + r; y += 4) {
        for (let x = start.x - r; x <= start.x + r; x += 4) {
          if (pred(x, y)) return { x, y };
        }
      }
    }
    return null;
  }, pred.toString());
}
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  fs.mkdirSync('probe/shots', { recursive: true });
  await page.goto(URL + '?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(600);
  await page.evaluate(() => window.__lr.pause());

  // Morning forest: dense pines at dawn, long soft shadows.
  const forest = await findSpot(page, (x, y) => (window.__lr.biome(x, y) === 'forest' || window.__lr.biome(x, y) === 'denseForest') && window.__lr.terrainAt(x, y) === 'tree');
  console.log('forest:', JSON.stringify(forest));
  if (forest) {
    await page.evaluate((p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(6 * 60 + 45); window.__lr.setZoom(1); }, forest);
    await sleep(500);
    await page.screenshot({ path: 'probe/shots/n-morning-forest.png' });
    await page.evaluate(() => window.__lr.setTime(12 * 60));
    await sleep(400);
    await page.screenshot({ path: 'probe/shots/n-noon-forest.png' });
  }

  // Pond at noon: water with reeds and rocks on the bank.
  const pond = await findSpot(page, (x, y) => {
    if (window.__lr.terrainAt(x, y) !== 'water') return false;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const t = window.__lr.terrainAt(x + dx, y + dy);
      if (t === 'grass') return true;
    }
    return false;
  });
  console.log('pond:', JSON.stringify(pond));
  if (pond) {
    await page.evaluate((p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(12 * 60); window.__lr.setZoom(1); }, pond);
    await sleep(500);
    await page.screenshot({ path: 'probe/shots/n-pond-noon.png' });
  }

  // Golden hour on the same forest: beams, gold grass, rims.
  if (forest) {
    await page.evaluate((p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(17 * 60); window.__lr.setZoom(1); }, forest);
    await sleep(500);
    await page.screenshot({ path: 'probe/shots/n-golden-forest.png' });
    // Night in the same forest: vignette, fireflies, silhouettes.
    await page.evaluate(() => window.__lr.setTime(0));
    await sleep(500);
    await page.screenshot({ path: 'probe/shots/n-night-forest.png' });
  }

  // A mountain range at noon, ground view, and the map on it.
  const peak = await findSpot(page, (x, y) => window.__lr.elevation(x, y) > 0.97 && window.__lr.biome(x, y) === 'mountain');
  console.log('peak:', JSON.stringify(peak));
  if (peak) {
    await page.evaluate((p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(12 * 60); window.__lr.setZoom(1); }, peak);
    await sleep(500);
    await page.screenshot({ path: 'probe/shots/n-mountains.png' });
    await page.evaluate(() => window.__lr.openMap());
    await sleep(600);
    await page.screenshot({ path: 'probe/shots/n-map-mountains.png' });
  }
  console.log('shots saved');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
