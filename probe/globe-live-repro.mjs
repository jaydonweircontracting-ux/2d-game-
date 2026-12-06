// Repro v3: LIVE conditions (no testmode — clock, people,
// disasters all running) + the map-panel globe. The user
// plays live, not in testmode.
import { chromium } from 'playwright-core';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = 'http://localhost:8903/?seed=42';
const CHROME = '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__lr, { timeout: 15000 });
await sleep(1000);

const sampleGame = () => page.evaluate(() => {
  const c = document.getElementById('game');
  const g = c.getContext('2d');
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let white = 0, dark = 0, total = 0;
  for (let i = 0; i < d.length; i += 16) {
    total++;
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    if (r > 240 && gg > 240 && b > 240) white++;
    if (r < 20 && gg < 20 && b < 20) dark++;
  }
  return { whiteFrac: +(white / total).toFixed(3), darkFrac: +(dark / total).toFixed(3) };
});
const sampleMap = () => page.evaluate(() => {
  const c = document.getElementById('map-canvas');
  if (!c || c.width === 0) return null;
  const g = c.getContext('2d');
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let white = 0, total = 0;
  for (let i = 0; i < d.length; i += 16) {
    total++;
    if (d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240) white++;
  }
  return { whiteFrac: +(white / total).toFixed(3), w: c.width, h: c.height };
});
const cdp = await ctx.newCDPSession(page);
async function touch(type, points) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
}
const tp = (x, y, id = 1) => ({ x, y, id });

console.log('LIVE boot, people enabled?', await page.evaluate(() => window.__lr.people().enabled));

// Planet view, live clock running, touch drags + flicks.
await page.evaluate(() => { window.__lr.setZoom(0.05); window.__lr.setTime(12 * 60); });
await sleep(800);
console.log('LIVE planet baseline:', JSON.stringify(await sampleGame()));
for (let k = 0; k < 3; k++) {
  await touch('touchStart', [tp(195, 422)]);
  for (let i = 1; i <= 15; i++) { await touch('touchMove', [tp(195 - i * 14, 422 + (k % 2 ? i * 3 : -i * 3))]); await sleep(12); }
  await touch('touchEnd', []);
  await sleep(500);
  console.log(`LIVE after drag ${k + 1}:`, JSON.stringify(await sampleGame()));
}
// Let the live clock run 2 minutes of game time at 1x while
// the globe spins from a flick, sampling throughout.
await touch('touchStart', [tp(195, 422)]);
for (let i = 1; i <= 10; i++) { await touch('touchMove', [tp(195 - i * 30, 422)]); await sleep(8); }
await touch('touchEnd', []);
for (let s = 0; s < 6; s++) {
  await sleep(1000);
  console.log(`LIVE spinning t+${s + 1}s:`, JSON.stringify(await sampleGame()), JSON.stringify(await page.evaluate(() => window.__lr.planetView())));
}

// Map panel globe: open the map, switch to globe, drag on it.
await page.evaluate(() => { window.__lr.setZoom(1); window.__lr.panTo(0, 84); });
await page.click('#map-btn');
await sleep(500);
console.log('MAP flat open:', JSON.stringify(await sampleMap()));
await page.click('#globe-btn');
await sleep(800);
console.log('MAP globe open:', JSON.stringify(await sampleMap()));
const mapBox = await page.locator('#map-canvas').boundingBox();
if (mapBox) {
  const cx = mapBox.x + mapBox.width / 2;
  const cy = mapBox.y + mapBox.height / 2;
  await touch('touchStart', [tp(cx, cy)]);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [tp(cx - i * 8, cy)]); await sleep(14); }
  await touch('touchEnd', []);
  await sleep(800);
  console.log('MAP globe after drag:', JSON.stringify(await sampleMap()));
}
console.log('ERRORS:', JSON.stringify(errors));
await browser.close();
