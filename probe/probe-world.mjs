// probe-world — The Long Run, world-only pass.
// Code + terrain + chunks + map + minimap, verified in a real
// phone-sized browser. No character, no sim, no gameplay yet.
//
// Deterministic where it counts: seeds are fixed with ?seed= and
// chunk strings are compared across reloads — no wall-clock reads.
import { chromium } from 'playwright-core';
const results = [];
function check(name, ok, detail) { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}: ${JSON.stringify(detail)}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function tapButton(pg, id) {
  const pt = await pg.evaluate((elId) => {
    const b = document.getElementById(elId);
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, id);
  if (!pt) throw new Error('no button #' + id);
  await pg.touchscreen.tap(pt.x, pt.y);
}
// Count pixels close to a colour on a canvas (tolerant match).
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
async function pixelAt(pg, canvasId, x, y) {
  return pg.evaluate(([id, px, py]) => {
    const c = document.getElementById(id);
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(px, py, 1, 1).data;
    return [d[0], d[1], d[2], d[3]];
  }, [canvasId, x, y]);
}
function closeTo(a, b, tol = 30) {
  return Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol && Math.abs(a[2] - b[2]) <= tol;
}
const URL = 'http://localhost:8903/';
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });

  // Boot: the world renders — grass, water, trees all on screen.
  await page.goto(URL + '?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(500);
  const boot = await page.evaluate(() => ({
    seed: window.__lr.seed(),
    cam: window.__lr.camera(),
    start: window.__lr.startCenter(),
    chunks: window.__lr.chunkCount(),
  }));
  const grassPx = await countPixels(page, 'game', [99, 168, 68]);
  const waterPx = await countPixels(page, 'game', [28, 78, 138]);
  const treePx = await countPixels(page, 'game', [47, 107, 42]);
  check('boots and the land renders: grass, river water, trees', boot.seed === 42 && grassPx > 1000 && waterPx > 50 && treePx > 50, { boot, grassPx, waterPx, treePx });

  // The view starts on the river.
  const onRiver = await page.evaluate(() => {
    const cam = window.__lr.camera();
    return window.__lr.tileAt(Math.round(cam.x), Math.round(cam.y));
  });
  check('the view starts on the river', onRiver === 'water', { onRiver });

  // Determinism: the same seed reproduces the same chunks, exactly.
  const chunkA = await page.evaluate(() => window.__lr.chunk(3, 3));
  await page.goto(URL + '?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  const chunkB = await page.evaluate(() => window.__lr.chunk(3, 3));
  await page.goto(URL + '?seed=99', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  const chunkC = await page.evaluate(() => window.__lr.chunk(3, 3));
  check('same seed reproduces the same chunk exactly', chunkA === chunkB && chunkA.length === 256, { same: chunkA === chunkB, len: chunkA.length });
  check('a different seed builds a different chunk', chunkA !== chunkC, { diff: chunkA !== chunkC });

  // Different seeds put the river in different places.
  const riverDiff = await page.evaluate(() => {
    const ys = [20, 48, 80].map((x) => window.__lr.riverY(x));
    return ys;
  });
  await page.goto(URL + '?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  const river42 = await page.evaluate(() => [20, 48, 80].map((x) => window.__lr.riverY(x)));
  const riverMoves = riverDiff.some((y, i) => Math.abs(y - river42[i]) > 2);
  check('different seeds move the river', riverMoves, { river99: riverDiff, river42 });

  // The river is real water, running across the land (not the sea).
  const riverReal = await page.evaluate(() => {
    let hits = 0;
    for (let x = 30; x <= 80; x++) {
      if (window.__lr.tileAt(x, Math.round(window.__lr.riverY(x))) === 'water') hits++;
    }
    return { hits, of: 51 };
  });
  check('the river runs across the land as water', riverReal.hits >= 40, { riverReal });

  // The sea is there, west of a wobbling coast.
  const sea = await page.evaluate(() => {
    const coast = window.__lr.coastX(60);
    return { coast, west: window.__lr.tileAt(Math.floor(coast) - 4, 60), east: window.__lr.tileAt(Math.floor(coast) + 4, 60) };
  });
  check('the sea sits west of the coast', sea.west === 'water' && sea.east !== 'water', { sea });

  // Trees grow in clusters (forests), not scattered dots.
  const forest = await page.evaluate(() => {
    // Scan a 48x48 region around the start for 3x3 blocks full of trees.
    let blocks = 0;
    let trees = 0;
    for (let y = 36; y < 84; y++) {
      for (let x = 24; x < 72; x++) {
        if (window.__lr.tileAt(x, y) === 'tree') trees++;
      }
    }
    for (let y = 36; y < 82; y += 2) {
      for (let x = 24; x < 70; x += 2) {
        let n = 0;
        for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
          if (window.__lr.tileAt(x + dx, y + dy) === 'tree') n++;
        }
        if (n >= 5) blocks++;
      }
    }
    return { trees, blocks };
  });
  check('trees grow in forest clusters', forest.trees > 50 && forest.blocks >= 3, { forest });

  // No bare stretches: after generating a neighbourhood, every
  // terrain type is present in real amounts.
  await tapButton(page, 'map-btn');
  await sleep(300);
  const variety = await page.evaluate(() => window.__lr.counts());
  check('the land has grass, trees, water, sand and dirt in real amounts', variety.grass > 1000 && variety.tree > 50 && variety.water > 100 && variety.sand > 20 && variety.dirt > 20, { variety });

  // The world map renders the generated terrain.
  const mapOpen = await page.evaluate(() => window.__lr.mapOpen());
  const mapGreen = await countPixels(page, 'map-canvas', [99, 168, 68]);
  const mapBlue = await countPixels(page, 'map-canvas', [28, 78, 138]);
  check('the world map opens and shows grass and water', mapOpen && mapGreen > 500 && mapBlue > 50, { mapOpen, mapGreen, mapBlue });
  await tapButton(page, 'map-close');
  await sleep(200);
  const mapClosed = await page.evaluate(() => window.__lr.mapOpen());
  check('the world map closes', mapClosed === false, { mapClosed });

  // The minimap is circular, shows the local land, and follows the view.
  const corner = await pixelAt(page, 'minimap', 0, 0);
  const miniBefore = await page.evaluate(() => {
    const cam = window.__lr.camera();
    const tx = Math.floor(cam.x) + 6;
    const ty = Math.floor(cam.y);
    return { terrain: window.__lr.tileAt(tx, ty), cam };
  });
  const miniPxBefore = await pixelAt(page, 'minimap', 70, 64);
  const expectedGrass = [[78, 143, 54], [99, 168, 68], [121, 182, 87]];
  const miniMatches = miniBefore.terrain === 'grass'
    ? expectedGrass.some((c) => closeTo(miniPxBefore, c))
    : miniBefore.terrain === 'water' ? closeTo(miniPxBefore, [28, 78, 138])
    : miniBefore.terrain === 'sand' ? closeTo(miniPxBefore, [217, 194, 122])
    : miniBefore.terrain === 'dirt' ? closeTo(miniPxBefore, [138, 106, 68])
    : closeTo(miniPxBefore, [47, 107, 42]);
  check('the minimap is circular and shows the local terrain', corner[3] === 0 && miniMatches, { corner, miniBefore, miniPxBefore });
  // Pan the view out over the sea: the minimap centre follows.
  await page.evaluate(() => {
    const coast = window.__lr.coastX(60);
    window.__lr.panTo(coast - 6, 60);
  });
  await sleep(400);
  const miniPxSea = await pixelAt(page, 'minimap', 70, 64);
  const seaFollows = closeTo(miniPxSea, [28, 78, 138]);
  check('panning over the sea moves the minimap with the view', seaFollows, { miniPxSea });

  check('no page errors', errors.length === 0, { errors });
  const fails = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - fails}/${results.length} checks passed`);
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
