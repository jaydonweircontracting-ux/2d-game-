// spec-mini — targeted verification of the three Specieon
// probe fixes (bridges/rifts over 500y, live-year scrub
// tile, registry-based divergence). Fresh boot only;
// the full suite stays in probe/probe-world.mjs.
import { chromium } from 'playwright-core';
const results = [];
function check(name, ok, detail) { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}: ${JSON.stringify(detail)}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
  // Reach year 3 so a few years of drift have flips to show.
  const specYear = await page.evaluate(() => {
    const info = window.__lr.timelineInfo();
    if (info.liveYear < 3) window.__lr.advanceDays((3 - info.liveYear) * 120);
    return window.__lr.timelineInfo();
  });
  const specFlips = await page.evaluate(() => {
    const live = window.__lr.timelineInfo().liveYear;
    const f = window.__lr.driftFlips(1, 100, -256, -256, 255, 255);
    const br = window.__lr.bridgeAndRiftEvents(1, 500, -256, -256, 255, 255);
    const fLive = window.__lr.driftFlips(1, live, -256, -256, 255, 255);
    return { landToSea: f.landToSeaTotal, seaToLand: f.seaToLandTotal,
      firstFlipLive: fLive.seaToLand[0] ?? fLive.landToSea[0] ?? null, live,
      bridges: br.filter((e) => e.kind === 'bridge').length,
      rifts: br.filter((e) => e.kind === 'rift').length, sample: br.slice(0, 3) };
  });
  check('continental drift moves coastlines both ways over 100 years (live hook)', specFlips.landToSea > 50 && specFlips.seaToLand > 50, specFlips);
  check('land bridges rise and seas open over 500 years (live hook)', specFlips.bridges >= 3 && specFlips.rifts >= 3, specFlips);
  const specScrub = await page.evaluate((flip) => {
    if (!flip) return null;
    const live = window.__lr.timelineInfo().liveYear;
    window.__lr.timelineScrub(1);
    const at1 = { elev: window.__lr.elevation(flip.x, flip.y), tile: window.__lr.tileAt(flip.x, flip.y), info: window.__lr.timelineInfo() };
    window.__lr.timelineScrub(live);
    const atLive = { elev: window.__lr.elevation(flip.x, flip.y), tile: window.__lr.tileAt(flip.x, flip.y), info: window.__lr.timelineInfo() };
    window.__lr.timelineReturn();
    const back = { elev: window.__lr.elevation(flip.x, flip.y), tile: window.__lr.tileAt(flip.x, flip.y), info: window.__lr.timelineInfo() };
    return { live, at1, atLive, back };
  }, specFlips.firstFlipLive);
  check('timeline scrubbing shows the same tile as land in one year and sea in another, then returns to the present',
    !!specScrub && specScrub.at1.elev !== specScrub.atLive.elev && specScrub.at1.info.scrubYear === 1 && specScrub.atLive.info.scrubYear === specScrub.live
    && specScrub.back.info.scrubYear === null && specScrub.back.elev === specScrub.atLive.elev,
    specScrub);
  await page.evaluate(() => { document.getElementById('timeline-btn').click(); });
  await sleep(300);
  const specTimelinePanel = await page.evaluate(() => {
    const p = document.getElementById('timeline-panel');
    const s = document.getElementById('timeline-slider');
    return { visible: !!p && !p.hidden, max: s ? Number(s.max) : null, value: s ? Number(s.value) : null, text: document.getElementById('timeline-readout')?.textContent ?? '' };
  });
  check('the Timeline panel opens with the slider at the live year', specTimelinePanel.visible && specTimelinePanel.max === specYear.liveYear && specTimelinePanel.value === specYear.liveYear, specTimelinePanel);
  await page.evaluate(() => { document.getElementById('timeline-close').click(); });
  const specAst = await page.evaluate(() => {
    const cam = window.__lr.camera();
    let target = null;
    for (let y = Math.round(cam.y) - 100; y <= Math.round(cam.y) + 100 && !target; y++) {
      for (let x = Math.round(cam.x) - 100; x <= Math.round(cam.x) + 100; x++) {
        if (window.__lr.elevation(x, y) > 0.45) { target = { x, y }; break; }
      }
    }
    if (!target) return null;
    const elevBefore = window.__lr.elevation(target.x, target.y);
    const before = window.__lr.tileAt(target.x, target.y);
    window.__lr.forceAsteroid(target.x, target.y);
    const impacts = window.__lr.asteroidImpacts();
    return { target, before, after: window.__lr.tileAt(target.x, target.y),
      elevBefore: +elevBefore.toFixed(4), elevAfter: +window.__lr.elevation(target.x, target.y).toFixed(4),
      impacts: impacts.length, last: impacts[impacts.length - 1] ?? null };
  });
  check('a forced asteroid strike craters the land to rock and is recorded',
    !!specAst && specAst.after === 'rock' && specAst.elevAfter < specAst.elevBefore && specAst.impacts >= 1
    && specAst.last?.x === specAst.target.x && specAst.last?.y === specAst.target.y,
    specAst);
  const specDiv = await page.evaluate(() => {
    let tree = window.__lr.evolutionTree();
    let iso = null;
    if (tree.length === 0) {
      iso = window.__lr.findIsolatedTree(-160, -160, 160, 160);
      if (iso) {
        window.__lr.panTo(iso.x, iso.y);
        window.__lr.advanceDays(300);
        tree = window.__lr.evolutionTree();
      }
    }
    return { iso, tree, counts: window.__lr.variantCounts() };
  });
  check('isolated trees diverge into named variants in the live game',
    specDiv.tree.length > 0, specDiv);
  await page.evaluate(() => { document.getElementById('evolution-btn').click(); });
  await sleep(300);
  const specEvoPanel = await page.evaluate(() => {
    const p = document.getElementById('evolution-panel');
    return { visible: !!p && !p.hidden, text: document.getElementById('evolution-readout')?.textContent ?? '' };
  });
  check('the Evolution panel opens and shows the real variant tree',
    specEvoPanel.visible && (specEvoPanel.text.includes('variant') || specEvoPanel.text.includes('No plant has diverged yet')),
    { visible: specEvoPanel.visible, snippet: specEvoPanel.text.slice(0, 200) });
  await page.evaluate(() => { document.getElementById('evolution-close').click(); });
  const specSettle = await page.evaluate(() => window.__lr.settlementDivergence());
  check('settlement divergence is measurable in the live game',
    Array.isArray(specSettle.pairs) && specSettle.pairs.length > 0
    && specSettle.pairs.every((p) => p.divergence >= 0 && p.divergence <= 1 && p.knowledgeDivergence >= 0 && p.knowledgeDivergence <= 1),
    specSettle);
  check('no page errors', errors.length === 0, { errors });
  const fails = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - fails}/${results.length} checks passed`);
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
