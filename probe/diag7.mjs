// diag7 — replicate the focus sequence to the flick drag, polling the
// camera every 50ms during the drag to see if it moves at all.
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = 'http://localhost:8903/';
async function tapButton(pg, id) {
  const pt = await pg.evaluate((elId) => {
    const b = document.getElementById(elId);
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, id);
  if (!pt) throw new Error('no button #' + id);
  await pg.touchscreen.tap(pt.x, pt.y);
}
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(URL + '?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(500);
  await page.evaluate(() => window.__lr.pause());
  // Elements open/close like the main probe.
  await tapButton(page, 'elements-hud-btn');
  await sleep(300);
  await tapButton(page, 'elements-btn');
  await sleep(300);
  await tapButton(page, 'map-close');
  await sleep(200);
  // Planet zoom + tap attempt like the main probe.
  await page.evaluate(() => { const sc = window.__lr.startCenter(); window.__lr.panTo(sc.x, sc.y); window.__lr.setZoom(0.05); });
  await sleep(1500);
  const tile = await page.evaluate(() => window.__lr.planetTileAt(300, 300));
  await page.mouse.click(300, 300);
  await sleep(300);
  const camTap = await page.evaluate(() => window.__lr.camera());
  console.log('TAP:', JSON.stringify({ tile, camTap, pass: tile && Math.abs(camTap.x - tile.x) < 2 && Math.abs(camTap.y - tile.y) < 2 }));
  // Flick warmup panTos like the main probe.
  await page.evaluate(() => { window.__lr.setZoom(0.05); });
  await sleep(1200);
  await page.evaluate(() => { const c = window.__lr.camera(); window.__lr.panTo(c.x - 160, c.y); });
  await sleep(1200);
  await page.evaluate(() => { const c = window.__lr.camera(); window.__lr.panTo(c.x + 160, c.y); });
  await sleep(1200);
  // Poll the camera every 50ms during the drag.
  await page.evaluate(() => {
    window.__camPoll = [{ t: performance.now(), ...window.__lr.camera() }];
    window.__pollOn = true;
    const loop = () => { if (window.__pollOn) { window.__camPoll.push({ t: performance.now(), ...window.__lr.camera() }); setTimeout(loop, 50); } };
    setTimeout(loop, 50);
  });
  await page.mouse.move(195, 422);
  await page.mouse.down();
  for (let i = 1; i <= 24; i++) { await page.mouse.move(195 + i * 10, 422, { steps: 1 }); await sleep(20); }
  await page.mouse.up();
  const camAtRelease = await page.evaluate(() => window.__lr.camera());
  const velRelease = await page.evaluate(() => { const v = window.__lr.planetView(); return +Math.hypot(v.vx, v.vy).toFixed(1); });
  await sleep(2500);
  await page.evaluate(() => { window.__pollOn = false; });
  const poll = await page.evaluate(() => window.__camPoll);
  const camAfter = await page.evaluate(() => window.__lr.camera());
  const inertiaTravel = +Math.hypot(camAfter.x - camAtRelease.x, camAfter.y - camAtRelease.y).toFixed(1);
  const endVel = await page.evaluate(() => { const v = window.__lr.planetView(); return +Math.hypot(v.vx, v.vy).toFixed(1); });
  console.log('FLICK:', JSON.stringify({ velRelease, inertiaTravel, endVel, camAtRelease, camAfter, pollN: poll.length, pollFirst: poll[0], pollLast: poll[poll.length - 1] }));
  await browser.close();
})().catch((e) => { console.error('DIAG7 ERROR', e); process.exit(1); });
