// Targeted disasters smoke test (NOT a third full probe run):
// boots the built game once, forces every disaster, checks the
// visible canvas effect AND the sim effect. Run once only.
import { chromium } from 'playwright-core';
const results = [];
function check(name, ok, detail) { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}: ${JSON.stringify(detail)}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
const URL = 'http://localhost:8903/';
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
  await page.goto(URL + '?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await page.evaluate(() => window.__lr.pause());
  await sleep(300);

  const plates = await page.evaluate(() => {
    const ids = new Set();
    for (let y = -256; y <= 255; y += 32) for (let x = -256; x <= 255; x += 32) ids.add(window.__lr.plateAt(x, y));
    let boundary = null;
    outer: for (let y = -256; y <= 255; y += 8) {
      for (let x = -256; x <= 255; x += 8) {
        const b = window.__lr.boundaryAt(x, y);
        if (b) { boundary = b; break outer; }
      }
    }
    return { plates: ids.size, volcanoes: window.__lr.volcanoes().length, boundary, years: window.__lr.plateYears() };
  });
  check('plates: several plates, volcanoes, boundary, Year 1 at day 1', plates.plates >= 5 && plates.volcanoes >= 4 && plates.boundary !== null && plates.years === 1, plates);

  const rain = await page.evaluate(() => {
    const cam = window.__lr.camera();
    let tile = null;
    for (let y = Math.floor(cam.y) - 48; y < cam.y + 48 && !tile; y++) {
      for (let x = Math.floor(cam.x) - 48; x < cam.x + 48 && !tile; x++) {
        if (['water', 'shallow'].includes(window.__lr.tileAt(x, y))) continue;
        const m = window.__lr.soilAt(x, y).moisture;
        if (m > 0.15 && m < 0.5) tile = { x, y, before: m };
      }
    }
    if (!tile) return { tile: null };
    const avgMoisture = (cx, cy) => {
      let sum = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) sum += window.__lr.soilAt(cx + dx, cy + dy).moisture;
      return sum / 25;
    };
    const beforeAvg = avgMoisture(tile.x, tile.y);
    window.__lr.forceRain(tile.x, tile.y);
    const afterAvg = avgMoisture(tile.x, tile.y);
    return { tile, beforeAvg, afterAvg, storms: window.__lr.stormsToday().length, toast: document.getElementById('event-toast').textContent };
  });
  check('rain wets soil, storm live, toast names it', !!rain.tile && rain.afterAvg > rain.beforeAvg + 0.1 && rain.storms >= 1 && /rain|storm/i.test(rain.toast), rain);

  const fire = await page.evaluate(() => {
    const cam = window.__lr.camera();
    let tile = null;
    for (let y = Math.floor(cam.y) - 48; y < cam.y + 48 && !tile; y++) {
      for (let x = Math.floor(cam.x) - 48; x < cam.x + 48 && !tile; x++) {
        const p = window.__lr.plantAt(x, y);
        if (p && p.kind === 'tree' && p.stage === 'mature') tile = { x, y };
      }
    }
    if (!tile) return { tile: null };
    window.__lr.forceFire(tile.x, tile.y);
    const burning = window.__lr.burningIn(tile.x - 2, tile.y - 2, tile.x + 2, tile.y + 2).length;
    window.__lr.panTo(tile.x, tile.y);
    window.__lr.setZoom(1);
    return { tile, burning };
  });
  await sleep(400);
  const flamePx = fire.tile ? await countPixels(page, 'game', [255, 140, 30], 70) : 0;
  const fireAfter = fire.tile ? await page.evaluate((t) => {
    window.__lr.advanceDays(2);
    return { plant: window.__lr.plantAt(t.x, t.y), terrain: window.__lr.tileAt(t.x, t.y) };
  }, fire.tile) : { plant: 'n/a', terrain: 'n/a' };
  check('fire shows flames, consumes tree, leaves dirt', !!fire.tile && fire.burning >= 1 && flamePx > 20 && fireAfter.plant === null && fireAfter.terrain === 'dirt', { fire, flamePx, fireAfter });

  const volc = await page.evaluate(() => window.__lr.volcanoes()[0]);
  const erup = await page.evaluate((v) => {
    window.__lr.panTo(v.x, v.y);
    window.__lr.setZoom(1);
    window.__lr.forceEruption(v.x, v.y);
    return { lava: window.__lr.lavaIn(v.x - 30, v.y - 30, v.x + 30, v.y + 30) };
  }, volc);
  await sleep(400);
  const lavaPx = erup.lava.length ? await countPixels(page, 'game', [255, 170, 40], 70) : 0;
  const erupAfter = erup.lava.length ? await page.evaluate((lv) => {
    const first = lv[0];
    window.__lr.advanceDays(5);
    return { lavaLeft: window.__lr.lavaIn(first.x - 30, first.y - 30, first.x + 30, first.y + 30).length, rock: window.__lr.rockLayer(first.x, first.y), terrain: window.__lr.tileAt(first.x, first.y) };
  }, erup.lava) : { lavaLeft: -1, rock: 'n/a', terrain: 'n/a' };
  check('eruption flows visible lava that cools to basalt', erup.lava.length > 0 && lavaPx > 20 && erupAfter.lavaLeft === 0 && erupAfter.rock === 'basalt' && erupAfter.terrain === 'rock', { volcano: volc.name, lavaTiles: erup.lava.length, lavaPx, erupAfter });

  const tor = await page.evaluate(() => {
    const cam = window.__lr.camera();
    const dir = window.__lr.disasterWindDir(window.__lr.time().day);
    const dx = Math.cos(dir), dy = Math.sin(dir);
    const pathTrees = (cx, cy) => {
      let n = 0;
      for (let i = 0; i < 10; i++) {
        const p = window.__lr.plantAt(Math.round(cx + dx * i), Math.round(cy + dy * i));
        if (p && p.kind === 'tree' && p.stage === 'mature') n++;
      }
      return n;
    };
    let patch = null;
    for (let y = -48; y <= 32 && !patch; y += 8) {
      for (let x = -48; x <= 32 && !patch; x += 8) {
        if (pathTrees(x + 8, y + 8) >= 3) patch = { x: x + 8, y: y + 8, before: pathTrees(x + 8, y + 8) };
      }
    }
    if (!patch) return { patch: null };
    window.__lr.forceTornado(patch.x, patch.y);
    const now = window.__lr.tornadoesNow().length;
    let dirt = 0;
    for (let y = patch.y - 16; y <= patch.y + 16; y++) for (let x = patch.x - 16; x <= patch.x + 16; x++) if (window.__lr.tileAt(x, y) === 'dirt') dirt++;
    return { patch, now, after: pathTrees(patch.x, patch.y), dirt };
  });
  check('tornado live, uproots path trees, leaves dirt trail', !!tor.patch && tor.now >= 1 && tor.after === 0 && tor.dirt >= 5, tor);

  const tsu = await page.evaluate(() => {
    const sea = window.__lr.seaLevel();
    let coast = null;
    for (let y = -96; y <= 96 && !coast; y++) {
      for (let x = -96; x <= 96 && !coast; x++) {
        if (['water', 'shallow'].includes(window.__lr.tileAt(x, y))) continue;
        if (window.__lr.elevation(x, y) < sea + 0.06) coast = { x, y };
      }
    }
    if (!coast) return { coast: null };
    const hit = window.__lr.forceTsunami(coast.x, coast.y);
    if (!hit) return { coast, hit: null };
    const flooded = window.__lr.floodsIn(hit.x - 15, hit.y - 15, hit.x + 15, hit.y + 15).length;
    const terrFlood = window.__lr.tileAt(hit.x, hit.y);
    window.__lr.advanceDays(3);
    return { coast, hit, flooded, terrFlood, terrAfter: window.__lr.tileAt(hit.x, hit.y), floodsAfter: window.__lr.floodsIn(hit.x - 15, hit.y - 15, hit.x + 15, hit.y + 15).length };
  });
  check('tsunami floods coast then recedes', !!tsu.coast && !!tsu.hit && tsu.flooded > 0 && tsu.terrFlood === 'shallow' && tsu.terrAfter !== 'shallow' && tsu.floodsAfter === 0, tsu);

  const mud = await page.evaluate(() => {
    let steep = null;
    for (let y = -96; y <= 96 && !steep; y++) {
      for (let x = -96; x <= 96 && !steep; x++) {
        if (['water', 'shallow'].includes(window.__lr.tileAt(x, y))) continue;
        const here = window.__lr.elevation(x, y);
        let drop = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) drop = Math.max(drop, here - window.__lr.elevation(x + dx, y + dy));
        if (drop > 0.06) steep = { x, y };
      }
    }
    if (!steep) return { steep: null };
    const hit = window.__lr.forceMudslide(steep.x, steep.y);
    return { steep, hit, terrain: hit ? window.__lr.tileAt(hit.x, hit.y) : null };
  });
  const quake = await page.evaluate(() => {
    window.__lr.forceQuake(0, 0);
    return { amp: window.__lr.shakeAmp(60), logged: window.__lr.disasterLog().some((e) => e.kind === 'quake') };
  });
  check('mudslide strips slope to rock; quake shakes', !!mud.steep && !!mud.hit && mud.terrain === 'rock' && quake.amp > 0 && quake.logged, { mud, quake });

  const hills = await page.evaluate(() => {
    let mtn = null;
    for (let y = -256; y <= 255 && !mtn; y += 4) {
      for (let x = -256; x <= 255 && !mtn; x += 4) {
        if (window.__lr.elevation(x, y) > 0.75) mtn = { x, y };
      }
    }
    if (!mtn) return { mtn: null };
    window.__lr.panTo(mtn.x, mtn.y);
    window.__lr.setZoom(1);
    const dayBefore = window.__lr.time().day;
    window.__lr.advanceDays(120);
    const dayAfter = window.__lr.time().day;
    return { mtn, dayBefore, dayAfter, years: window.__lr.plateYears(), expectYear: Math.floor((dayAfter - 1) / 120) + 1 };
  });
  await sleep(400);
  const rockPx = hills.mtn ? await countPixels(page, 'game', [120, 110, 100], 45) : 0;
  const snowPx = hills.mtn ? await countPixels(page, 'game', [240, 244, 248], 14) : 0;
  check('mountains read as rock/snow; 120 days move plates a year on', !!hills.mtn && (rockPx + snowPx) > 50 && hills.years === hills.expectYear && hills.dayAfter === hills.dayBefore + 120, { hills, rockPx, snowPx });

  check('no page errors', errors.length === 0, { errors });
  const fails = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - fails}/${results.length} disaster checks passed`);
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
