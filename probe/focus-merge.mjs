// focus-merge — focused re-check of the 4 non-known-family failures
// from the merged-build probe run (202/226): Elements overlay,
// planet tap pan, globe flick, zoom-back-in. Prints diagnostics.
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = 'http://localhost:8903/';
async function countPixels(pg, canvasId, target, tol = 28) {
  return pg.evaluate(([id, tr, tg, tb, t]) => {
    const c = document.getElementById(id);
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - tr) <= t && Math.abs(d[i + 1] - tg) <= t && Math.abs(d[i + 2] - tb) <= t) n++;
    }
    return n;
  }, [canvasId, target[0], target[1], target[2], tol]);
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
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(URL + '?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(500);
  await page.evaluate(() => window.__lr.pause());

  // 1. Button geometry: does anything cover the Elements button now?
  const btns = await page.evaluate(() => {
    const ids = ['elements-hud-btn', 'society-btn', 'god-tools-btn', 'map-btn'];
    const out = {};
    for (const id of ids) {
      const b = document.getElementById(id);
      if (!b) { out[id] = null; continue; }
      const r = b.getBoundingClientRect();
      const cs = getComputedStyle(b);
      out[id] = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), display: cs.display, z: cs.zIndex };
    }
    // element at the Elements button centre — who gets the tap?
    const e = document.getElementById('elements-hud-btn').getBoundingClientRect();
    const el = document.elementFromPoint(e.x + e.width / 2, e.y + e.height / 2);
    out.topAtElementsCentre = el ? (el.id || el.tagName) : null;
    return out;
  });
  console.log('BUTTONS:', JSON.stringify(btns));

  // 2. Elements overlay: tap the HUD button, read overlay + dots, tap a marker.
  const pt = await page.evaluate(() => {
    const b = document.getElementById('elements-hud-btn');
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.touchscreen.tap(pt.x, pt.y);
  await sleep(300);
  const overlay = await page.evaluate(() => ({
    on: window.__lr.elementsOverlay(),
    legend: document.getElementById('map-legend').textContent,
  }));
  const blueDots = await countPixels(page, 'map-canvas', [122, 168, 232]);
  console.log('ELEMENTS:', JSON.stringify({ overlay, blueDots, pass: overlay.on === true && overlay.legend.includes('deposits in view') && blueDots > 100 }));
  const markerTap = await page.evaluate(() => {
    const g = window.__lr.mapGeom();
    const deps = window.__lr.depositsIn(g.ox, g.oy, g.ox + g.tiles - 1, g.oy + g.tiles - 1);
    if (!deps.length) return null;
    const d = deps[Math.floor(deps.length / 2)];
    const c = document.getElementById('map-canvas');
    const r = c.getBoundingClientRect();
    return { x: r.left + ((d.x - g.ox) * g.scale + g.scale / 2) * (r.width / c.width), y: r.top + ((d.y - g.oy) * g.scale + g.scale / 2) * (r.height / c.height), element: d.element };
  });
  if (markerTap) {
    await page.touchscreen.tap(markerTap.x, markerTap.y);
    await sleep(300);
    const inspectText = await page.evaluate(() => document.getElementById('map-info').textContent);
    console.log('MARKER-TAP:', JSON.stringify({ markerTap, inspectText, pass: inspectText.includes(markerTap.element) }));
  } else console.log('MARKER-TAP: no deposits in view');
  // Close the map: tap the HUD button again (map open covers it — use the map close path via hook state)
  await page.evaluate(() => window.__lr.setElementsOverlay(false));
  await sleep(300);

  // 3. Planet tap pan.
  await page.evaluate(() => { const sc = window.__lr.startCenter(); window.__lr.panTo(sc.x, sc.y); window.__lr.setZoom(0.05); });
  await sleep(1500);
  const planetOn = await page.evaluate(() => window.__lr.planet());
  const tapTarget = await page.evaluate(() => window.__lr.planetTileAt(300, 300));
  console.log('PLANET-TAP setup:', JSON.stringify({ planetOn, tapTarget }));
  if (tapTarget) {
    await page.mouse.click(300, 300);
    await sleep(300);
    const cam300 = await page.evaluate(() => window.__lr.camera());
    await sleep(1000);
    const cam1300 = await page.evaluate(() => window.__lr.camera());
    console.log('PLANET-TAP:', JSON.stringify({ tapTarget, cam300, cam1300, pass300: Math.abs(cam300.x - tapTarget.x) < 2 && Math.abs(cam300.y - tapTarget.y) < 2, pass1300: Math.abs(cam1300.x - tapTarget.x) < 2 && Math.abs(cam1300.y - tapTarget.y) < 2 }));
  }

  // 4. Globe flick (same sequence as the main probe).
  await page.evaluate(() => { window.__lr.setZoom(0.05); });
  await sleep(1200);
  await page.evaluate(() => { const c = window.__lr.camera(); window.__lr.panTo(c.x - 160, c.y); });
  await sleep(1200);
  await page.evaluate(() => { const c = window.__lr.camera(); window.__lr.panTo(c.x + 160, c.y); });
  await sleep(1200);
  await page.mouse.move(195, 422);
  await page.mouse.down();
  for (let i = 1; i <= 24; i++) { await page.mouse.move(195 + i * 10, 422, { steps: 1 }); await sleep(20); }
  await page.mouse.up();
  const camAtRelease = await page.evaluate(() => window.__lr.camera());
  const velRelease = await page.evaluate(() => { const v = window.__lr.planetView(); return +Math.hypot(v.vx, v.vy).toFixed(1); });
  await sleep(2500);
  const camAfter = await page.evaluate(() => window.__lr.camera());
  const inertiaTravel = +Math.hypot(camAfter.x - camAtRelease.x, camAfter.y - camAtRelease.y).toFixed(1);
  const endVel = await page.evaluate(() => { const v = window.__lr.planetView(); return +Math.hypot(v.vx, v.vy).toFixed(1); });
  console.log('FLICK:', JSON.stringify({ velRelease, inertiaTravel, endVel, pass: velRelease > 5 && inertiaTravel > 10 && endVel === 0 }));

  // 5. Zoom-back-in: far scroll, back to settlements, zoom to 0.2x, read at 800ms and 3000ms.
  await page.evaluate(() => { window.__lr.setZoom(0.05); window.__lr.setTime(12 * 60); window.__lr.panTo(4000, -3000); });
  await sleep(3000);
  await page.evaluate(() => { window.__lr.panTo(0, 84); });
  await sleep(500);
  await page.evaluate(() => { window.__lr.setZoom(0.2); });
  await sleep(800);
  const planetOff = await page.evaluate(() => window.__lr.planet());
  const flat800 = await voidAndPalette(page);
  await sleep(2200);
  const flat3000 = await voidAndPalette(page);
  console.log('ZOOM-BACK:', JSON.stringify({ planetOff, flat800, flat3000, pass800: planetOff === false && flat800.black === 0 && flat800.distinct > 100, pass3000: planetOff === false && flat3000.black === 0 && flat3000.distinct > 100 }));

  console.log('ERRORS:', JSON.stringify(errors));
  await browser.close();
})().catch((e) => { console.error('FOCUS ERROR', e); process.exit(1); });
