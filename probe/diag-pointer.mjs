// diag-pointer — why don't planet taps / flicks reach the canvas?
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
  await sleep(1500);
  const hit = await page.evaluate(() => {
    const out = {};
    for (const [x, y] of [[300, 300], [195, 422], [195, 422]]) {
      const el = document.elementFromPoint(x, y);
      out[`${x},${y}`] = el ? `${el.tagName}#${el.id || ''}.${(el.className || '').toString().slice(0, 30)}` : 'null';
    }
    // All elements stacked at (300,300), topmost last.
    out.stack300 = document.elementsFromPoint(300, 300).map((el) => `${el.tagName}#${el.id || ''}`).slice(0, 6);
    out.canvasRect = (() => { const r = document.getElementById('game').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })();
    return out;
  });
  console.log('HIT:', JSON.stringify(hit));
  // Synthetic pointer events straight on the canvas.
  const synth = await page.evaluate(async () => {
    const c = document.getElementById('game');
    const cam0 = window.__lr.camera();
    const t = window.__lr.planetTileAt(300, 300);
    c.dispatchEvent(new PointerEvent('pointerdown', { clientX: 300, clientY: 300, pointerId: 99, bubbles: true }));
    c.dispatchEvent(new PointerEvent('pointerup', { clientX: 300, clientY: 300, pointerId: 99, bubbles: true }));
    await new Promise((r) => setTimeout(r, 200));
    const cam1 = window.__lr.camera();
    return { cam0, t, cam1, moved: cam1.x !== cam0.x || cam1.y !== cam0.y };
  });
  console.log('SYNTH-TAP:', JSON.stringify(synth));
  // Real CDP mouse click, then read camera + what got the pointerdown.
  await page.evaluate(() => { window.__pd = null; document.getElementById('game').addEventListener('pointerdown', (e) => { window.__pd = { x: e.clientX, y: e.clientY, id: e.pointerId }; }, { once: true }); });
  await page.mouse.click(300, 300);
  await sleep(300);
  const real = await page.evaluate(() => ({ pd: window.__pd, cam: window.__lr.camera() }));
  console.log('REAL-CLICK:', JSON.stringify(real));
  // Drag: does the camera move during a real mouse drag?
  const drag = await page.evaluate(() => window.__lr.camera());
  await page.mouse.move(195, 422);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) { await page.mouse.move(195 + i * 10, 422, { steps: 1 }); await sleep(20); }
  const midDrag = await page.evaluate(() => window.__lr.camera());
  await page.mouse.up();
  await sleep(300);
  const afterDrag = await page.evaluate(() => window.__lr.camera());
  console.log('DRAG:', JSON.stringify({ before: drag, mid: midDrag, after: afterDrag }));
  await browser.close();
})().catch((e) => { console.error('DIAG ERROR', e); process.exit(1); });
