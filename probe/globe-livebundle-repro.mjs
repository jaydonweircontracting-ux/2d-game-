// Repro v2: REAL touch (CDP Input.dispatchTouchEvent) —
// touch drags and pinch-zooms on the planet view, the way an
// iPhone does them. Mouse drags (repro v1) stayed healthy.
import { chromium } from 'playwright-core';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = 'http://localhost:8904/?testmode=1&seed=42';
const CHROME = '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__lr, { timeout: 15000 });
await sleep(500);

const sample = () => page.evaluate(() => {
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
  return { whiteFrac: +(white / total).toFixed(3), darkFrac: +(dark / total).toFixed(3), w: c.width, h: c.height };
});
const cdp = await ctx.newCDPSession(page);
async function touch(type, points) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
}
const tp = (x, y, id = 1) => ({ x, y, id });

await page.evaluate(() => { window.__lr.setZoom(0.05); window.__lr.setTime(12 * 60); });
await sleep(800);
console.log('BASELINE (touch ctx, dpr2):', JSON.stringify(await sample()));

// Touch drag across the globe.
await touch('touchStart', [tp(195, 422)]);
for (let i = 1; i <= 20; i++) { await touch('touchMove', [tp(195 - i * 12, 422)]); await sleep(16); }
await touch('touchEnd', []);
await sleep(800);
console.log('AFTER touch drag:', JSON.stringify(await sample()), JSON.stringify(await page.evaluate(() => window.__lr.planetView())));

// Touch flick.
await touch('touchStart', [tp(195, 422)]);
for (let i = 1; i <= 10; i++) { await touch('touchMove', [tp(195 - i * 30, 422)]); await sleep(8); }
await touch('touchEnd', []);
await sleep(300);
console.log('AFTER touch flick:', JSON.stringify(await sample()));
await sleep(1500);
console.log('AFTER flick settles:', JSON.stringify(await sample()));

// Pinch OUT (spread fingers -> zoom in) then pinch IN
// (fingers together -> zoom out, crossing into the planet).
await touch('touchStart', [tp(170, 422, 1), tp(220, 422, 2)]);
for (let i = 1; i <= 10; i++) {
  await touch('touchMove', [tp(170 - i * 8, 422, 1), tp(220 + i * 8, 422, 2)]);
  await sleep(16);
}
await touch('touchEnd', []);
await sleep(700);
console.log('AFTER pinch out:', JSON.stringify(await sample()), 'zoom:', await page.evaluate(() => window.__lr.planetView().zoom));
await touch('touchStart', [tp(120, 422, 1), tp(270, 422, 2)]);
for (let i = 1; i <= 10; i++) {
  await touch('touchMove', [tp(120 + i * 9, 422, 1), tp(270 - i * 9, 422, 2)]);
  await sleep(16);
}
await touch('touchEnd', []);
await sleep(700);
console.log('AFTER pinch in:', JSON.stringify(await sample()), 'zoom:', await page.evaluate(() => window.__lr.planetView().zoom));

// Pinch IN hard at the planet: fingers almost together,
// repeated — the gesture that zooms out to minimum.
for (let k = 0; k < 3; k++) {
  await touch('touchStart', [tp(150, 422, 1), tp(240, 422, 2)]);
  for (let i = 1; i <= 8; i++) {
    await touch('touchMove', [tp(150 + i * 6, 422, 1), tp(240 - i * 6, 422, 2)]);
    await sleep(12);
  }
  await touch('touchEnd', []);
  await sleep(300);
}
console.log('AFTER 3 pinch-ins:', JSON.stringify(await sample()), 'zoom:', await page.evaluate(() => window.__lr.planetView().zoom));

// Drag at minimum zoom.
await page.evaluate(() => { window.__lr.setZoom(0.02); });
await touch('touchStart', [tp(195, 422)]);
for (let i = 1; i <= 15; i++) { await touch('touchMove', [tp(195 - i * 10, 422 + i * 6)]); await sleep(14); }
await touch('touchEnd', []);
await sleep(800);
console.log('AFTER touch drag at 0.02x:', JSON.stringify(await sample()));

console.log('ERRORS:', JSON.stringify(errors));
await browser.close();
