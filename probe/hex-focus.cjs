// Focused hex check: fresh page, seed 42 — mode, rotation,
// tap, globe, layers, tour. Fast feedback before the full probe.
const { chromium } = require('playwright-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome' });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://localhost:8903/?testmode=1&seed=42', { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  const out = {};
  out.setup = await page.evaluate(() => {
    window.__lr.setPeopleEnabled(true);
    window.__lr.setTimeScale(0);
    const s = window.__lr.peopleSites()[0];
    window.__lr.panTo(s.x, s.y);
    window.__lr.setZoom(1);
    window.__lr.setHexRotation(0);
    window.__lr.setHexMode(true);
    return { site: s, mode: window.__lr.hexMode() };
  });
  await sleep(1000);
  out.stats = await page.evaluate(() => window.__lr.hexStats());
  out.bounds = await page.evaluate(() => {
    const counts = {};
    for (const d of [0, 90, 180, 270]) {
      window.__lr.setHexRotation(d);
      const b = window.__lr.hexVisibleBounds();
      counts[d] = (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1);
    }
    window.__lr.setHexRotation(0);
    return counts;
  });
  out.zoomFocus = await page.evaluate(() => {
    const s = window.__lr.peopleSites()[0];
    window.__lr.panTo(s.x, s.y);
    window.__lr.setZoom(1);
    const at1 = window.__lr.hexTileScreen(s.x, s.y);
    window.__lr.setZoom(2);
    const at2 = window.__lr.hexTileScreen(s.x, s.y);
    window.__lr.setZoom(1);
    return { at1, at2 };
  });
  out.tap = await page.evaluate(() => {
    const p = window.__lr.people()[0];
    const t = window.__lr.hexScreenTile(110, 280);
    const c = window.__lr.camera();
    window.__lr.panTo(c.x + p.x - t.x, c.y + p.y - t.y);
    const sp = window.__lr.hexTileScreen(p.x, p.y);
    return { id: p.id, name: p.name, x: sp.x, y: sp.y };
  });
  await page.touchscreen.tap(out.tap.x, out.tap.y);
  await sleep(600);
  out.card = await page.evaluate(() => ({
    hidden: document.getElementById('person-info')?.hidden ?? null,
    name: document.getElementById('person-name')?.textContent ?? '',
  }));
  await page.evaluate(() => { document.getElementById('person-info').hidden = true; });
  await page.evaluate(() => window.__lr.setZoom(0.05));
  await sleep(2500);
  out.globe = await page.evaluate(() => ({
    stats: window.__lr.hexStats(),
    landmarks: window.__lr.hexLandmarks().slice(0, 4),
    nLandmarks: window.__lr.hexLandmarks().length,
  }));
  out.layers = await page.evaluate(() => {
    const tile = window.__lr.hexScreenTile(195, 422);
    const terrain = window.__lr.hexLayerColor('terrain', tile.x, tile.y);
    const elev = window.__lr.hexLayerColor('elevation', tile.x, tile.y);
    window.__lr.setHexLayer('elevation');
    return { terrain, elev, layer: window.__lr.hexLayer() };
  });
  out.tourBefore = await page.evaluate(() => window.__lr.camera());
  out.tourStarted = await page.evaluate(() => ({ ok: window.__lr.tourStart(), state: window.__lr.tourState() }));
  await sleep(8000);
  out.tourMid = await page.evaluate(() => ({ cam: window.__lr.camera(), state: window.__lr.tourState() }));
  await page.evaluate(() => window.__lr.tourStop());
  out.tourAfter = await page.evaluate(() => window.__lr.tourState());
  out.errors = errors;
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
