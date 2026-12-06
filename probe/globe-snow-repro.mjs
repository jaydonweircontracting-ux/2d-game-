// Repro v5: scroll the globe far north/south — the
// temperature falls with |y - equator|, so the visible face
// should turn to snow (#eef2f5, near-white). Sample the DISC
// (centre of screen) rather than the whole canvas.
import { chromium } from 'playwright-core';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = 'http://localhost:8903/?testmode=1&seed=42';
const CHROME = '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__lr, { timeout: 15000 });
await sleep(500);

const sampleDisc = () => page.evaluate(() => {
  const c = document.getElementById('game');
  const g = c.getContext('2d');
  const d = g.getImageData(0, 0, c.width, c.height).data;
  // Disc centre: middle of the screen; sample a 200x200 box.
  const cx0 = Math.floor(c.width / 2) - 100;
  const cy0 = Math.floor(c.height / 2) - 100;
  let white = 0, total = 0;
  for (let y = cy0; y < cy0 + 200; y++) {
    for (let x = cx0; x < cx0 + 200; x++) {
      const i = (y * c.width + x) * 4;
      total++;
      if (d[i] > 230 && d[i + 1] > 230 && d[i + 2] > 230) white++;
    }
  }
  return { discWhiteFrac: +(white / total).toFixed(3) };
});

await page.evaluate(() => { window.__lr.setZoom(0.05); window.__lr.setTime(12 * 60); });
await sleep(800);
console.log('start (0,84):', JSON.stringify(await sampleDisc()));
for (const [x, y] of [[0, -300], [0, -600], [0, -1200], [0, 1200], [0, 600], [500, -600]]) {
  await page.evaluate(([px, py]) => window.__lr.panTo(px, py), [x, y]);
  await sleep(1200);
  console.log(`panTo(${x},${y}):`, JSON.stringify(await sampleDisc()));
}
console.log('ERRORS:', JSON.stringify(errors));
await browser.close();
