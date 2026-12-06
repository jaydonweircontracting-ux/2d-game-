// diag2 — clocks, bake landing, zoom-back pixels.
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

  // 1. Clock check: record e.timeStamp vs performance.now() per pointermove.
  await page.evaluate(() => {
    window.__ev = [];
    const c = document.getElementById('game');
    c.addEventListener('pointermove', (e) => { window.__ev.push({ ts: +e.timeStamp.toFixed(1), now: +performance.now().toFixed(1) }); });
  });
  await page.mouse.move(195, 422);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) { await page.mouse.move(195 + i * 10, 422, { steps: 1 }); await sleep(20); }
  await page.mouse.up();
  const ev = await page.evaluate(() => window.__ev);
  console.log('CLOCKS:', JSON.stringify({ n: ev.length, first: ev[0], last: ev[ev.length - 1], spanTs: ev.length ? +(ev[ev.length - 1].ts - ev[0].ts).toFixed(1) : null, spanNow: ev.length ? +(ev[ev.length - 1].now - ev[0].now).toFixed(1) : null }));

  // 2. Bake landing: after panTo + setZoom(0.05), sample planetView over time.
  await page.evaluate(() => { const sc = window.__lr.startCenter(); window.__lr.panTo(sc.x, sc.y); window.__lr.setZoom(0.05); });
  for (const wait of [500, 1500, 3000, 6000]) {
    await sleep(wait === 500 ? 500 : wait - (wait === 1500 ? 500 : wait === 3000 ? 1500 : 3000));
    const v = await page.evaluate(() => {
      const pv = window.__lr.planetView();
      const cam = window.__lr.camera();
      const t = window.__lr.planetTileAt(300, 300);
      return { bakeMs: +window.__lr.planetBakeMs().toFixed(1), cx: +pv.cx.toFixed(1), cy: +pv.cy.toFixed(1), bx: pv.bx, by: pv.by, cam, tile300: t };
    });
    console.log(`BAKE@${wait}ms:`, JSON.stringify(v));
  }

  // 3. Zoom-back: far scroll, back to settlements, zoom 0.2x, pixel breakdown + screenshot.
  await page.evaluate(() => { window.__lr.setZoom(0.05); window.__lr.setTime(12 * 60); window.__lr.panTo(4000, -3000); });
  await sleep(3000);
  await page.evaluate(() => { window.__lr.panTo(0, 84); });
  await sleep(500);
  await page.evaluate(() => { window.__lr.setZoom(0.2); });
  await sleep(3000);
  const zb = await page.evaluate(() => {
    const c = document.getElementById('game');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let black = 0; const seen = new Set();
    let grass = 0, water = 0, tree = 0;
    for (let i = 0; i < d.length; i += 16) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (r < 10 && g < 10 && b < 10) black++;
      seen.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
      if (Math.abs(r - 99) <= 28 && Math.abs(g - 168) <= 28 && Math.abs(b - 68) <= 28) grass++;
      if (Math.abs(r - 31) <= 28 && Math.abs(g - 111) <= 28 && Math.abs(b - 125) <= 28) water++;
      if (Math.abs(r - 47) <= 28 && Math.abs(g - 107) <= 28 && Math.abs(b - 42) <= 28) tree++;
    }
    return { cam: window.__lr.camera(), zoom: window.__lr.zoom(), black, distinct: seen.size, grass, water, tree };
  });
  console.log('ZOOM-BACK:', JSON.stringify(zb));
  await page.screenshot({ path: 'probe/shots/diag-zoomback.png' });
  await browser.close();
})().catch((e) => { console.error('DIAG2 ERROR', e); process.exit(1); });
