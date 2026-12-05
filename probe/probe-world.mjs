// probe-world — The Long Run, world-generation milestone.
// Terrain, rivers, biomes, geology, vegetation, seeds, and the
// full periodic table as deposits — verified in a real
// phone-sized browser. No character, no sim, no gameplay.
//
// Deterministic where it counts: seeds are fixed with ?seed= and
// chunk strings / data are compared across reloads and seeds —
// no wall-clock reads.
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
    season: window.__lr.seasonName(),
  }));
  const grassPx = await countPixels(page, 'game', [99, 168, 68]);
  const waterDeepPx = await countPixels(page, 'game', [28, 78, 138]);
  const waterShallowPx = await countPixels(page, 'game', [58, 122, 181]);
  const waterPx = waterDeepPx + waterShallowPx;
  const treePx = await countPixels(page, 'game', [47, 107, 42]);
  check('boots and the land renders: grass, river water, trees', boot.seed === 42 && grassPx > 1000 && waterPx > 50 && treePx > 50, { boot, grassPx, waterPx, treePx });

  // The view starts on a river tile.
  const onRiver = await page.evaluate(() => {
    const cam = window.__lr.camera();
    return { tile: window.__lr.tileAt(Math.round(cam.x), Math.round(cam.y)), river: window.__lr.riverAt(Math.round(cam.x), Math.round(cam.y)) };
  });
  check('the view starts on the river', onRiver.river === true, { onRiver });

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

  // Different seeds put rivers in different places (real data).
  const rivers99 = await page.evaluate(() => window.__lr.riversIn(-128, -128, 127, 127).map(([x, y]) => x + ',' + y).sort());
  await page.goto(URL + '?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  const rivers42 = await page.evaluate(() => window.__lr.riversIn(-128, -128, 127, 127).map(([x, y]) => x + ',' + y).sort());
  const riverSet99 = new Set(rivers99);
  const shared = rivers42.filter((k) => riverSet99.has(k)).length;
  const riverJac = shared / Math.max(1, rivers42.length + rivers99.length - shared);
  check('different seeds move the rivers', rivers42.length > 20 && rivers99.length > 20 && riverJac < 0.5, { rivers42: rivers42.length, rivers99: rivers99.length, jaccard: +riverJac.toFixed(3) });

  // Rivers are real water, and they flow downhill into water.
  const riverReal = await page.evaluate(() => {
    const paths = window.__lr.riverPaths(-64, -64, 63, 63);
    let waterTiles = 0;
    let uphill = 0;
    let checked = 0;
    for (const [x, y] of window.__lr.riversIn(-64, -64, 63, 63)) {
      if (window.__lr.tileAt(x, y) === 'water' || window.__lr.tileAt(x, y) === 'shallow') waterTiles++;
    }
    for (const p of paths) {
      checked++;
      for (let i = 1; i < p.length; i++) {
        if (window.__lr.elevation(p[i][0], p[i][1]) > window.__lr.elevation(p[i - 1][0], p[i - 1][1]) + 0.005) uphill++;
      }
    }
    return { riverTiles: window.__lr.riversIn(-64, -64, 63, 63).length, waterTiles, paths: checked, uphill };
  });
  check('rivers are water and flow downhill', riverReal.waterTiles === riverReal.riverTiles && riverReal.uphill === 0 && riverReal.paths >= 1, { riverReal });

  // Oceans exist, with beaches on the shore (pure-field scan).
  const sea = await page.evaluate(() => {
    let ocean = 0, beach = 0, deep = 0;
    for (let y = -128; y < 128; y += 2) {
      for (let x = -128; x < 128; x += 2) {
        const b = window.__lr.biome(x, y);
        if (b === 'ocean') ocean++;
        if (b === 'beach') beach++;
        if (window.__lr.depth(x, y) === 'deep') deep++;
      }
    }
    return { ocean, beach, deep };
  });
  check('oceans and beaches exist', sea.ocean > 50 && sea.beach > 10 && sea.deep > 50, { sea });

  // Trees grow in forest clusters (forests), not scattered dots.
  const forest = await page.evaluate(() => {
    // Find a forest biome tile near the start, then scan around it.
    const start = window.__lr.startCenter();
    let fx = start.x, fy = start.y;
    outer: for (let r = 0; r <= 160; r += 8) {
      for (let y = start.y - r; y <= start.y + r; y += 4) {
        for (let x = start.x - r; x <= start.x + r; x += 4) {
          const b = window.__lr.biome(x, y);
          if (b === 'forest' || b === 'denseForest') { fx = x; fy = y; break outer; }
        }
      }
    }
    let trees = 0, blocks = 0;
    for (let y = fy - 24; y < fy + 24; y++) {
      for (let x = fx - 24; x < fx + 24; x++) {
        if (window.__lr.tileAt(x, y) === 'tree') trees++;
      }
    }
    for (let y = fy - 24; y < fy + 22; y += 2) {
      for (let x = fx - 24; x < fx + 22; x += 2) {
        let n = 0;
        for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
          if (window.__lr.tileAt(x + dx, y + dy) === 'tree') n++;
        }
        if (n >= 5) blocks++;
      }
    }
    return { fx, fy, trees, blocks };
  });
  check('trees grow in forest clusters', forest.trees > 50 && forest.blocks >= 3, { forest });

  // No bare stretches: after generating a neighbourhood, every
  // terrain type is present in real amounts.
  await tapButton(page, 'map-btn');
  await sleep(300);
  const variety = await page.evaluate(() => window.__lr.counts());
  check('the land has grass, trees, water, sand and dirt in real amounts', variety.grass > 1000 && variety.tree > 50 && (variety.water + variety.shallow) > 100 && variety.sand > 20 && variety.dirt > 10, { variety });

  // The world map renders the generated terrain.
  const mapOpen = await page.evaluate(() => window.__lr.mapOpen());
  const mapGreen = await countPixels(page, 'map-canvas', [99, 168, 68]);
  const mapBlue = await countPixels(page, 'map-canvas', [28, 78, 138]);
  check('the world map opens and shows grass and water', mapOpen && mapGreen > 500 && mapBlue > 20, { mapOpen, mapGreen, mapBlue });
  await tapButton(page, 'map-close');
  await sleep(200);
  const mapClosed = await page.evaluate(() => window.__lr.mapOpen());
  check('the world map closes', mapClosed === false, { mapClosed });

  // The minimap is circular, shows the local land, and follows the view.
  const corner = await pixelAt(page, 'minimap', 0, 0);
  const miniInfo = await page.evaluate(() => {
    const cam = window.__lr.camera();
    const tx = Math.floor(cam.x) + 6;
    const ty = Math.floor(cam.y);
    const t = window.__lr.tileAt(tx, ty);
    const sp = window.__lr.treeSpecies(tx, ty);
    return { terrain: t, species: sp, cam };
  });
  const miniPxBefore = await pixelAt(page, 'minimap', 70, 64);
  const CANOPY = { oak: [47, 107, 42], birch: [127, 184, 74], pine: [31, 82, 51], spruce: [39, 89, 46], palm: [63, 122, 42], willow: [143, 174, 74] };
  const expectedGrass = [[78, 143, 54], [99, 168, 68], [121, 182, 87]];
  let miniMatches = false;
  if (miniInfo.terrain === 'grass') miniMatches = expectedGrass.some((c) => closeTo(miniPxBefore, c));
  else if (miniInfo.terrain === 'water') miniMatches = closeTo(miniPxBefore, [28, 78, 138]);
  else if (miniInfo.terrain === 'shallow') miniMatches = closeTo(miniPxBefore, [58, 122, 181]);
  else if (miniInfo.terrain === 'sand') miniMatches = closeTo(miniPxBefore, [217, 194, 122]);
  else if (miniInfo.terrain === 'dirt') miniMatches = closeTo(miniPxBefore, [138, 106, 68]);
  else if (miniInfo.terrain === 'rock') miniMatches = closeTo(miniPxBefore, [141, 141, 148], 40);
  else if (miniInfo.terrain === 'snow') miniMatches = closeTo(miniPxBefore, [238, 242, 245], 40);
  else if (miniInfo.terrain === 'wetland') miniMatches = closeTo(miniPxBefore, [93, 138, 74], 40);
  else if (miniInfo.terrain === 'tree') miniMatches = miniInfo.species ? closeTo(miniPxBefore, CANOPY[miniInfo.species], 40) : false;
  check('the minimap is circular and shows the local terrain', corner[3] === 0 && miniMatches, { corner, miniInfo, miniPxBefore });
  // Pan the view onto deep water: the minimap centre follows.
  await page.evaluate(() => {
    for (let y = 0; y < 128; y += 4) {
      for (let x = 0; x < 128; x += 4) {
        if (window.__lr.depth(x, y) === 'deep') { window.__lr.panTo(x, y); return; }
      }
    }
  });
  await sleep(400);
  const miniPxSea = await pixelAt(page, 'minimap', 70, 64);
  const seaFollows = closeTo(miniPxSea, [28, 78, 138]);
  check('panning onto deep water moves the minimap with the view', seaFollows, { miniPxSea });

  // Seed difference, measured on data: elevation grids differ.
  const elevDiff = await page.evaluate(() => {
    const e42 = [];
    for (let y = -32; y < 32; y += 4) for (let x = -32; x < 32; x += 4) e42.push(window.__lr.elevation(x, y));
    window.__lr.setSeed(99);
    let diff = 0;
    let i = 0;
    for (let y = -32; y < 32; y += 4) for (let x = -32; x < 32; x += 4) { diff += Math.abs(window.__lr.elevation(x, y) - e42[i++]); }
    window.__lr.setSeed(42);
    return diff / e42.length;
  });
  check('different seeds build different elevation (mean abs diff > 0.05)', elevDiff > 0.05, { meanAbsDiff: +elevDiff.toFixed(4) });

  // Ores, biomes, habitats: present in real numbers across a
  // latitude strip (128 wide, 512 tall — wide enough that even
  // the rarest legacy ores turn up).
  const strip = await page.evaluate(() => window.__lr.regionStats(-64, -256, 63, 255));
  const biomesPresent = Object.values(strip.biome).filter((n) => n > 0).length;
  const oresPresent = Object.values(strip.ore).filter((n) => n > 0).length;
  const habitatsPresent = Object.values(strip.habitat).filter((n) => n > 0).length;
  const speciesPresent = Object.values(strip.species).filter((n) => n > 0).length;
  check('all six ores are in the ground', oresPresent === 6, { ore: strip.ore });
  check('at least 8 biomes present across the latitude strip', biomesPresent >= 8, { biome: strip.biome });
  check('at least 6 habitats and 4 tree species present', habitatsPresent >= 6 && speciesPresent >= 4, { habitat: strip.habitat, species: strip.species });
  check('mountains rise in the strip (max elevation > 0.8)', strip.maxElev > 0.8, { maxElev: +strip.maxElev.toFixed(3) });

  // Seasons change the look: tap the season button, autumn arrives.
  const grassSummer = await countPixels(page, 'game', [99, 168, 68]);
  await tapButton(page, 'season-btn');
  await sleep(300);
  const seasonName = await page.evaluate(() => window.__lr.seasonName());
  const grassAutumn = await countPixels(page, 'game', [99, 168, 68]);
  check('the season button changes the season and the palette', seasonName === 'Autumn' && grassAutumn < grassSummer * 0.5, { seasonName, grassSummer, grassAutumn });
  await page.evaluate(() => window.__lr.setSeason(1));
  await sleep(200);

  // Elements: the full table, deposits in the ground, presence.
  const elTable = await page.evaluate(() => ({
    count: window.__lr.elementsList().length,
    fe: window.__lr.elementInfo('Fe'),
    tc: window.__lr.elementInfo('Tc'),
    og: window.__lr.elementInfo('Og'),
    au: window.__lr.elementInfo('Au'),
    missing: window.__lr.elementInfo('Xx'),
  }));
  check('the element table is the full 118, synthetic flagged', elTable.count === 118 && elTable.fe.occurrence === 'natural' && elTable.fe.tier === 'abundant' && elTable.tc.occurrence === 'synthetic' && elTable.og.occurrence === 'synthetic' && elTable.au.tier === 'rare' && elTable.missing === null, { count: elTable.count, fe: elTable.fe, tc: elTable.tc, og: elTable.og, au: elTable.au });

  const stripEl = await page.evaluate(() => {
    const s = window.__lr.regionStats(-64, -256, 63, 255);
    return { distinct: Object.values(s.elements).filter((n) => n > 0).length, presence: s.presence.length, hasGold: (s.elements.Au ?? 0) > 0, hasUranium: (s.elements.U ?? 0) > 0 };
  });
  check('dozens of deposit elements and all 92 natural elements present in the strip', stripEl.distinct >= 50 && stripEl.presence === 92 && stripEl.hasGold && stripEl.hasUranium, { stripEl });

  const pres = await page.evaluate(() => {
    let land = null, ocean = null;
    outer: for (let y = -64; y < 64; y += 4) for (let x = -64; x < 64; x += 4) {
      if (!land && window.__lr.elevation(x, y) >= window.__lr.seaLevel()) land = [x, y];
      if (!ocean && window.__lr.biome(x, y) === 'ocean') ocean = [x, y];
      if (land && ocean) break outer;
    }
    return { land: land ? window.__lr.elementsAt(land[0], land[1]) : null, ocean: ocean ? window.__lr.elementsAt(ocean[0], ocean[1]) : null };
  });
  check('presence: air over land, seawater in the ocean', pres.land?.includes('N') && pres.land?.includes('O') && pres.ocean?.includes('H') && pres.ocean?.includes('Cl'), { pres });

  // Different seeds move the deposits.
  const dep42 = await page.evaluate(() => window.__lr.depositsIn(-64, -64, 63, 63).map((d) => d.x + ',' + d.y).sort());
  await page.evaluate(() => window.__lr.setSeed(99));
  const dep99 = await page.evaluate(() => window.__lr.depositsIn(-64, -64, 63, 63).map((d) => d.x + ',' + d.y).sort());
  await page.evaluate(() => window.__lr.setSeed(42));
  const depSet99 = new Set(dep99);
  const depShared = dep42.filter((k) => depSet99.has(k)).length;
  const depJac = depShared / Math.max(1, dep42.length + dep99.length - depShared);
  check('different seeds move the deposits', dep42.length > 100 && dep99.length > 100 && depJac < 0.8, { dep42: dep42.length, dep99: dep99.length, jaccard: +depJac.toFixed(3) });

  // The Elements overlay on the world map: markers you can see,
  // and tap-to-inspect on a real deposit.
  await tapButton(page, 'map-btn');
  await sleep(300);
  await tapButton(page, 'elements-btn');
  await sleep(300);
  const overlay = await page.evaluate(() => ({
    on: window.__lr.elementsOverlay(),
    legend: document.getElementById('map-legend').textContent,
  }));
  const blueDots = await countPixels(page, 'map-canvas', [122, 168, 232]);
  check('the Elements overlay shows deposit markers and a legend', overlay.on === true && overlay.legend.includes('deposits in view') && blueDots > 100, { overlay, blueDots });
  const markerTap = await page.evaluate(() => {
    const g = window.__lr.mapGeom();
    const deps = window.__lr.depositsIn(g.ox, g.oy, g.ox + g.tiles - 1, g.oy + g.tiles - 1);
    if (!deps.length) return null;
    const d = deps[Math.floor(deps.length / 2)];
    const c = document.getElementById('map-canvas');
    const r = c.getBoundingClientRect();
    return { x: r.left + ((d.x - g.ox) * g.scale + g.scale / 2) * (r.width / c.width), y: r.top + ((d.y - g.oy) * g.scale + g.scale / 2) * (r.height / c.height), element: d.element };
  });
  let inspectOk = false;
  let inspectText = '';
  if (markerTap) {
    await page.touchscreen.tap(markerTap.x, markerTap.y);
    await sleep(200);
    inspectText = await page.evaluate(() => window.__lr.mapInfo());
    inspectOk = inspectText.includes(markerTap.element) && inspectText.includes('·');
  }
  check('tapping a deposit marker inspects it', inspectOk, { markerTap, inspectText });
  await tapButton(page, 'map-close');
  await sleep(200);

  check('no page errors', errors.length === 0, { errors });
  const fails = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - fails}/${results.length} checks passed`);
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
