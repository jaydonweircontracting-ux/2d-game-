// Repro v4: sustained globe spinning (the user scrolling
// around the planet for a while) — watch the white fraction
// and the JS heap. Hypothesis: the unbounded chunk caches
// (world.chunks, sim chunks) grow with every new bake centre
// until the mobile tab dies white.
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
  const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : -1;
  return { whiteFrac: +(white / total).toFixed(3), darkFrac: +(dark / total).toFixed(3), heapMB: mem };
});
const cdp = await ctx.newCDPSession(page);
async function touch(type, points) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
}
const tp = (x, y, id = 1) => ({ x, y, id });

await page.evaluate(() => { window.__lr.setZoom(0.05); window.__lr.setTime(12 * 60); });
await sleep(800);
console.log('start:', JSON.stringify(await sample()), JSON.stringify(await page.evaluate(() => window.__lr.planetView())));

// 40 flicks in alternating directions, sampling heap + white.
for (let k = 0; k < 40; k++) {
  const dir = k % 2 ? 1 : -1;
  await touch('touchStart', [tp(195, 422)]);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [tp(195 + dir * i * 30, 422)]); await sleep(8); }
  await touch('touchEnd', []);
  await sleep(700);
  if (k % 5 === 0 || k === 39) {
    const s = await sample();
    const pv = await page.evaluate(() => window.__lr.planetView());
    console.log(`flick ${k + 1}:`, JSON.stringify(s), 'cam:', Math.round(pv.cx), Math.round(pv.cy));
  }
}
console.log('ERRORS:', JSON.stringify(errors));
await browser.close();
