// shots-mountains — reproduce the elevation/mountain problem:
// screenshots of genuinely mountainous regions at 3 zooms, plus
// a mountain coastline and a high plateau, on seeds 42 and 99.
// Saves PNGs to probe/shots/. Run with the dist server on 8903.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = 'http://localhost:8903/';
async function findMountain(page, pred) {
  return await page.evaluate((predSrc) => {
    const pred = eval(predSrc);
    const start = window.__lr.startCenter();
    for (let r = 0; r <= 400; r += 8) {
      for (let y = start.y - r; y <= start.y + r; y += 4) {
        for (let x = start.x - r; x <= start.x + r; x += 4) {
          if (pred(x, y)) return { x, y, e: window.__lr.elevation(x, y), b: window.__lr.biome(x, y) };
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

  // Highest mountain peak area on seed 42.
  const peak = await findMountain(page, (x, y) => window.__lr.elevation(x, y) > 0.97 && window.__lr.biome(x, y) === 'mountain');
  console.log('seed42 peak:', JSON.stringify(peak));
  await page.evaluate((p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(12 * 60); window.__lr.setZoom(2); }, peak);
  await sleep(400);
  await page.screenshot({ path: 'probe/shots/m-peak-zoom2.png' });
  await page.evaluate(() => window.__lr.setZoom(1));
  await sleep(400);
  await page.screenshot({ path: 'probe/shots/m-peak-zoom1.png' });
  await page.evaluate(() => window.__lr.setZoom(0.5));
  await sleep(400);
  await page.screenshot({ path: 'probe/shots/m-peak-zoom05.png' });

  // Mountain coastline: mountain tile next to water.
  const coast = await findMountain(page, (x, y) => window.__lr.biome(x, y) === 'mountain' && (window.__lr.elevation(x + 3, y) < 0.4 || window.__lr.elevation(x - 3, y) < 0.4 || window.__lr.elevation(x, y + 3) < 0.4 || window.__lr.elevation(x, y - 3) < 0.4));
  console.log('seed42 mountain coast:', JSON.stringify(coast));
  if (coast) {
    await page.evaluate((p) => { window.__lr.panTo(p.x, p.y); window.__lr.setZoom(1); }, coast);
    await sleep(400);
    await page.screenshot({ path: 'probe/shots/m-coast-zoom1.png' });
  }
  // High plateau: e 0.62..0.75, grassland/forest (not mountain).
  const plat = await findMountain(page, (x, y) => { const e = window.__lr.elevation(x, y); return e > 0.65 && e < 0.75 && window.__lr.biome(x, y) !== 'mountain'; });
  console.log('seed42 plateau:', JSON.stringify(plat));
  if (plat) {
    await page.evaluate((p) => { window.__lr.panTo(p.x, p.y); window.__lr.setZoom(1); }, plat);
    await sleep(400);
    await page.screenshot({ path: 'probe/shots/m-plateau-zoom1.png' });
  }

  // Warm mountain: a high peak where it is warm enough that no
  // snow falls — rock, strata and hillshade have to carry it.
  const warm = await findMountain(page, (x, y) => window.__lr.biome(x, y) === 'mountain' && window.__lr.temperature(x, y) > 0.35 && window.__lr.elevation(x, y) > 0.9);
  console.log('seed42 warm peak:', JSON.stringify(warm));
  if (warm) {
    await page.evaluate((p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(12 * 60); window.__lr.setZoom(1); }, warm);
    await sleep(400);
    await page.screenshot({ path: 'probe/shots/m-warm-zoom1.png' });
    await page.evaluate(() => window.__lr.setZoom(2));
    await sleep(400);
    await page.screenshot({ path: 'probe/shots/m-warm-zoom2.png' });
  }

  // Seed 99 mountain at zoom 1.
  await page.goto(URL + '?seed=99', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(600);
  await page.evaluate(() => window.__lr.pause());
  const peak99 = await findMountain(page, (x, y) => window.__lr.elevation(x, y) > 0.97 && window.__lr.biome(x, y) === 'mountain');
  console.log('seed99 peak:', JSON.stringify(peak99));
  if (peak99) {
    await page.evaluate((p) => { window.__lr.panTo(p.x, p.y); window.__lr.setTime(12 * 60); window.__lr.setZoom(1); }, peak99);
    await sleep(400);
    await page.screenshot({ path: 'probe/shots/m-peak99-zoom1.png' });
  }
  console.log('shots saved');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
