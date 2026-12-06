// diag4 — real mouse click on the planet, tile verified non-null first;
// also poll bake state around the click. Map is never opened here.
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
  // Mimic the main probe's pre-planet activity: a 0.1x pan, then back.
  await page.evaluate(() => { window.__lr.setZoom(0.1); });
  await sleep(1500);
  await page.evaluate(() => { const c = window.__lr.camera(); window.__lr.panTo(c.x + 64, c.y + 32); });
  await sleep(600);
  await page.evaluate(() => { const sc = window.__lr.startCenter(); window.__lr.panTo(sc.x, sc.y); window.__lr.setZoom(0.05); });
  await sleep(1500);
  const pre = await page.evaluate(() => {
    const pv = window.__lr.planetView();
    return { planet: window.__lr.planet(), tile: window.__lr.planetTileAt(300, 300), bx: pv.bx, by: pv.by, cx: +pv.cx.toFixed(1), cy: +pv.cy.toFixed(1), cam: window.__lr.camera() };
  });
  console.log('PRE:', JSON.stringify(pre));
  await page.mouse.click(300, 300);
  await sleep(300);
  const post = await page.evaluate(() => {
    const pv = window.__lr.planetView();
    return { tile: window.__lr.planetTileAt(300, 300), bx: pv.bx, by: pv.by, cam: window.__lr.camera() };
  });
  console.log('POST-CLICK:', JSON.stringify(post));
  // Try again with a longer settle, in case the bake was mid-flight.
  await sleep(3000);
  const pre2 = await page.evaluate(() => {
    const pv = window.__lr.planetView();
    return { tile: window.__lr.planetTileAt(300, 300), bx: pv.bx, by: pv.by, cam: window.__lr.camera() };
  });
  console.log('PRE2:', JSON.stringify(pre2));
  await page.mouse.click(300, 300);
  await sleep(300);
  const post2 = await page.evaluate(() => window.__lr.camera());
  console.log('POST-CLICK2:', JSON.stringify(post2));
  await browser.close();
})().catch((e) => { console.error('DIAG4 ERROR', e); process.exit(1); });
