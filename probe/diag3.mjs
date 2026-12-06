// diag3 — synth tap with a verified non-null tile; camera reads around it.
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = 'http://localhost:8903/';
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(URL + '?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(500);
  await page.evaluate(() => window.__lr.pause());
  await page.evaluate(() => { const sc = window.__lr.startCenter(); window.__lr.panTo(sc.x, sc.y); window.__lr.setZoom(0.05); });
  await sleep(2000);
  // Wait until the tile mapping is stable and non-null.
  let tile = null;
  for (let i = 0; i < 20; i++) {
    tile = await page.evaluate(() => window.__lr.planetTileAt(300, 300));
    if (tile) break;
    await sleep(250);
  }
  console.log('TILE:', JSON.stringify(tile));
  const cam0 = await page.evaluate(() => window.__lr.camera());
  // Synthetic tap, camera read in the same task right after pointerup.
  const synth = await page.evaluate(async () => {
    const c = document.getElementById('game');
    c.dispatchEvent(new PointerEvent('pointerdown', { clientX: 300, clientY: 300, pointerId: 7, bubbles: true }));
    c.dispatchEvent(new PointerEvent('pointerup', { clientX: 300, clientY: 300, pointerId: 7, bubbles: true }));
    const immediate = window.__lr.camera();
    await new Promise((r) => setTimeout(r, 300));
    return { immediate, after300: window.__lr.camera() };
  });
  console.log('SYNTH:', JSON.stringify({ cam0, ...synth }));
  // Real CDP click now (tile verified non-null just before).
  const tile2 = await page.evaluate(() => window.__lr.planetTileAt(300, 300));
  await page.mouse.click(300, 300);
  await sleep(300);
  const camReal = await page.evaluate(() => window.__lr.camera());
  console.log('REAL:', JSON.stringify({ tile2, camReal }));
  await browser.close();
})().catch((e) => { console.error('DIAG3 ERROR', e); process.exit(1); });
