// diag5 — (A) do touchscreen taps leave a stale pointer that breaks
// later mouse drags/taps? (B) zoom-back distinct over time, no map open.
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
async function voidAndPalette(pg) {
  return pg.evaluate(() => {
    const c = document.getElementById('game');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let black = 0; const seen = new Set();
    for (let i = 0; i < d.length; i += 16) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (r < 10 && g < 10 && b < 10) black++;
      seen.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
    }
    return { black, distinct: seen.size };
  });
}
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(URL + '?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(500);
  await page.evaluate(() => window.__lr.pause());

  // (A) Elements open/close exactly like the main probe, then a mouse drag.
  await tapButton(page, 'elements-hud-btn');
  await sleep(300);
  await tapButton(page, 'elements-btn');
  await sleep(300);
  await tapButton(page, 'map-close');
  await sleep(200);
  const mapHidden = await page.evaluate(() => document.getElementById('map-panel').hidden);
  const camA0 = await page.evaluate(() => window.__lr.camera());
  await page.mouse.move(195, 422);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) { await page.mouse.move(195 + i * 10, 422, { steps: 1 }); await sleep(20); }
  await page.mouse.up();
  await sleep(300);
  const camA1 = await page.evaluate(() => window.__lr.camera());
  console.log('A-TOUCH-THEN-DRAG:', JSON.stringify({ mapHidden, camA0, camA1, moved: camA1.x !== camA0.x }));

  // Planet tap after the same touchscreen history.
  await page.evaluate(() => { const sc = window.__lr.startCenter(); window.__lr.panTo(sc.x, sc.y); window.__lr.setZoom(0.05); });
  await sleep(1500);
  const tileA = await page.evaluate(() => window.__lr.planetTileAt(300, 300));
  await page.mouse.click(300, 300);
  await sleep(300);
  const camA2 = await page.evaluate(() => window.__lr.camera());
  console.log('A-PLANET-TAP:', JSON.stringify({ tileA, camA2, pass: tileA && Math.abs(camA2.x - tileA.x) < 2 && Math.abs(camA2.y - tileA.y) < 2 }));

  // (B) Zoom-back distinct over time, map never opened this session.
  await page.evaluate(() => { window.__lr.setZoom(0.05); window.__lr.setTime(12 * 60); window.__lr.panTo(4000, -3000); });
  await sleep(3000);
  await page.evaluate(() => { window.__lr.panTo(-20000, 20000); });
  await sleep(4000);
  await page.evaluate(() => { window.__lr.panTo(0, 84); });
  await sleep(500);
  await page.evaluate(() => { window.__lr.setZoom(0.2); });
  for (const wait of [800, 3000, 8000]) {
    await sleep(wait === 800 ? 800 : wait === 3000 ? 2200 : 5000);
    const v = await voidAndPalette(page);
    console.log(`B-ZOOMBACK@${wait}ms:`, JSON.stringify(v));
  }
  await page.screenshot({ path: 'probe/shots/diag5-zoomback.png' });
  await browser.close();
})().catch((e) => { console.error('DIAG5 ERROR', e); process.exit(1); });
