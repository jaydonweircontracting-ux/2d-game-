// Repro for the user bug: "When scrolling the globe
// everything turns white" — zoom to the planet view (<0.1x)
// and drag/flick the globe, then sample the canvas. A healthy
// frame is mostly black starfield + the planet disc; a white
// frame is >50% near-white pixels.
import { chromium } from 'playwright-core';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = 'http://localhost:8903/?testmode=1&seed=42';
const CHROME = '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__lr, null, { timeout: 15000 });
await sleep(500);

const sample = () => page.evaluate(() => {
  const c = document.getElementById('game');
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let white = 0, dark = 0, total = 0;
  for (let i = 0; i < d.length; i += 16) {
    total++;
    const r = d[i], g = d[i + 1], b = d[i + 2];
    if (r > 240 && g > 240 && b > 240) white++;
    if (r < 20 && g < 20 && b < 20) dark++;
  }
  return { whiteFrac: +(white / total).toFixed(3), darkFrac: +(dark / total).toFixed(3), w: c.width, h: c.height };
});

const alive = () => page.evaluate(() => {
  const a = window.__lr.planetView();
  return new Promise((res) => setTimeout(() => {
    const b = window.__lr.planetView();
    res({ camMoved: Math.hypot(b.cx - a.cx, b.cy - a.cy), vx: b.vx, vy: b.vy });
  }, 500));
});

// Baseline: planet view at noon.
await page.evaluate(() => { window.__lr.setZoom(0.05); window.__lr.setTime(12 * 60); });
await sleep(800);
console.log('BASELINE planet:', JSON.stringify(await sample()), 'planet?', await page.evaluate(() => window.__lr.planet()));

// Drag 1: a long slow drag across the globe (mouse pointer).
await page.mouse.move(195, 422);
await page.mouse.down();
for (let i = 1; i <= 20; i++) { await page.mouse.move(195 - i * 12, 422, { steps: 1 }); await sleep(16); }
await page.mouse.up();
await sleep(800);
console.log('AFTER slow drag:', JSON.stringify(await sample()), JSON.stringify(await page.evaluate(() => window.__lr.planetView())));

// Drag 2: a fast flick (big quick moves).
await page.mouse.move(195, 422);
await page.mouse.down();
for (let i = 1; i <= 10; i++) { await page.mouse.move(195 - i * 30, 422 - i * 4, { steps: 1 }); await sleep(8); }
await page.mouse.up();
await sleep(300);
console.log('AFTER flick (spinning):', JSON.stringify(await sample()), JSON.stringify(await page.evaluate(() => window.__lr.planetView())));
await sleep(1500);
console.log('AFTER flick settles:', JSON.stringify(await sample()), 'alive:', JSON.stringify(await alive()));

// Drag 3: many repeated drags back and forth (the user
// scrolling around), then a zoom-out drag at minimum zoom.
for (let k = 0; k < 5; k++) {
  await page.mouse.move(195, 422);
  await page.mouse.down();
  for (let i = 1; i <= 15; i++) { await page.mouse.move(195 + (k % 2 ? -1 : 1) * i * 18, 422, { steps: 1 }); await sleep(10); }
  await page.mouse.up();
  await sleep(200);
}
console.log('AFTER 5 drags:', JSON.stringify(await sample()), 'alive:', JSON.stringify(await alive()));

// Camera jump: fling the camera far away (inertia can carry
// it thousands of tiles), then scroll back.
await page.evaluate(() => { window.__lr.panTo(5000, -3000); });
await sleep(1000);
console.log('AFTER far jump:', JSON.stringify(await sample()));
await page.evaluate(() => { window.__lr.panTo(0, 84); });
await sleep(1000);
console.log('AFTER jump back:', JSON.stringify(await sample()));

// Zoom levels: scroll the globe at 0.02x, 0.05x, 0.09x.
for (const z of [0.02, 0.09, 0.05]) {
  await page.evaluate((zz) => { window.__lr.setZoom(zz); }, z);
  await page.mouse.move(195, 422);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) { await page.mouse.move(195 - i * 15, 422 + i * 5, { steps: 1 }); await sleep(12); }
  await page.mouse.up();
  await sleep(700);
  console.log(`AFTER drag at zoom ${z}:`, JSON.stringify(await sample()));
}

console.log('ERRORS:', JSON.stringify(errors));
await browser.close();
