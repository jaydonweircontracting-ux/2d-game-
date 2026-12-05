// shots-audit — overhaul audit pass: screenshots at zooms
// 0.25/1/2/5, morning/noon/dusk/night, all 4 seasons, plus
// map, globe, coast, river, mountain. Saves PNGs to
// probe/shots/audit2/. Run with the dist server on 8903.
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
  fs.mkdirSync('probe/shots/audit', { recursive: true });
  await page.goto(URL + '?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(600);
  await page.evaluate(() => window.__lr.pause());

  const forest = await findSpot(page, (x, y) => (window.__lr.biome(x, y) === 'forest' || window.__lr.biome(x, y) === 'denseForest') && window.__lr.terrainAt(x, y) === 'tree');
  const pond = await findSpot(page, (x, y) => {
    if (window.__lr.terrainAt(x, y) !== 'water') return false;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      if (window.__lr.terrainAt(x + dx, y + dy) === 'grass') return true;
    }
    return false;
  });
  const coast = await findSpot(page, (x, y) => {
    if (window.__lr.terrainAt(x, y) !== 'water') return false;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (window.__lr.terrainAt(x + dx, y + dy) === 'sand') return true;
    }
    return false;
  });
  const peak = await findSpot(page, (x, y) => window.__lr.elevation(x, y) > 0.97 && window.__lr.biome(x, y) === 'mountain');
  const grass = await findSpot(page, (x, y) => window.__lr.biome(x, y) === 'grassland' || window.__lr.biome(x, y) === 'plains');
  console.log(JSON.stringify({ forest, pond, coast, peak, grass }));

  const shot = async (name, fn, spot) => { await page.evaluate(fn, spot); await sleep(450); await page.screenshot({ path: `probe/shots/audit2/${name}.png` }); };

  // Zooms on the forest at noon, summer.
  if (forest) {
    await shot('z025-forest', (p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(12 * 60); window.__lr.setSeason(1); window.__lr.setZoom(0.25); }, forest);
    await shot('z1-forest', (p) => { window.__lr.setZoom(1); }, forest);
    await shot('z2-forest', (p) => { window.__lr.setZoom(2); }, forest);
    await shot('z5-forest', (p) => { window.__lr.setZoom(5); }, forest);
    await shot('z1-morning', (p) => { window.__lr.setZoom(1); window.__lr.setTime(6 * 60 + 45); }, forest);
    await shot('z1-dusk', (p) => { window.__lr.setTime(17 * 60); }, forest);
    await shot('z1-night', (p) => { window.__lr.setTime(0); }, forest);
    // Seasons at noon.
    await shot('season-spring', (p) => { window.__lr.setTime(12 * 60); window.__lr.setSeason(0); }, forest);
    await shot('season-summer', (p) => { window.__lr.setSeason(1); }, forest);
    await shot('season-autumn', (p) => { window.__lr.setSeason(2); }, forest);
    await shot('season-winter', (p) => { window.__lr.setSeason(3); }, forest);
    await shot('season-winter-night', (p) => { window.__lr.setTime(0); }, forest);
  }
  // Water: pond at noon + dusk, coast.
  if (pond) {
    await shot('pond-noon', (p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(12 * 60); window.__lr.setSeason(1); window.__lr.setZoom(1); }, pond);
    await shot('pond-dusk', (p) => { window.__lr.setTime(17 * 60); }, pond);
    await shot('pond-night', (p) => { window.__lr.setTime(0); }, pond);
    await shot('pond-z025', (p) => { window.__lr.setTime(12 * 60); window.__lr.setZoom(0.25); }, pond);
  }
  if (coast) {
    await shot('coast-noon', (p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(12 * 60); window.__lr.setSeason(1); window.__lr.setZoom(1); }, coast);
    await shot('coast-z025', (p) => { window.__lr.setZoom(0.25); }, coast);
  }
  if (peak) {
    await shot('mountain-noon', (p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(12 * 60); window.__lr.setSeason(1); window.__lr.setZoom(1); }, peak);
    await shot('mountain-z025', (p) => { window.__lr.setZoom(0.25); }, peak);
  }
  if (grass) {
    await shot('grassland-noon', (p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(12 * 60); window.__lr.setSeason(1); window.__lr.setZoom(1); }, grass);
    await shot('grassland-z2', (p) => { window.__lr.setZoom(2); }, grass);
  }
  // Map + globe (from the forest).
  if (forest) {
    await page.evaluate((p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(12 * 60); window.__lr.setSeason(1); window.__lr.setZoom(1); window.__lr.openMap(); }, forest);
    await sleep(600);
    await page.screenshot({ path: 'probe/shots/audit2/map-flat.png' });
    await page.evaluate(() => window.__lr.setGlobe(true));
    await sleep(600);
    await page.screenshot({ path: 'probe/shots/audit2/map-globe.png' });
    await page.evaluate(() => window.__lr.closeMap());
  }
  await browser.close();
  console.log('audit shots done');
})();
