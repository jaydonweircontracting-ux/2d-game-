// Focused diag: reproduce the M5 farm sequence (crop observe,
// field plant, mature, ripe, directPerson) from a fresh boot
// and log exactly what `ripe` is before the directPerson
// evaluate — probe run 2 crashed there with r undefined.
import { chromium } from 'playwright-core';

const URL = 'http://localhost:8903/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exe = '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';

(async () => {
  const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 200)));
  await page.goto(URL + '?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });

  await page.evaluate(() => { window.__lr.setSeed(42); window.__lr.setTime(12 * 60); window.__lr.pause(); window.__lr.setPeopleEnabled(true); window.__lr.setPeopleSpeed(20); window.__lr.setTimeScale(6); window.__lr.resume(); });
  await sleep(800);

  const cropProbe = await page.evaluate(() => {
    for (let gy = -160; gy <= 160; gy += 2) {
      for (let gx = -160; gx <= 160; gx += 2) {
        const p = window.__lr.plantAt(gx, gy);
        if (!p || p.kind !== 'crop' || p.stage === 'seed' || p.stage === 'dead') continue;
        for (const d of [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]) {
          const ax = gx + d.x;
          const ay = gy + d.y;
          const t = window.__lr.tileAt(ax, ay);
          if (t === 'water' || t === 'shallow') continue;
          const p0 = window.__lr.people()[4];
          window.__lr.directPerson(p0.id, ax, ay);
          window.__lr.setPersonNeeds(p0.id, { hunger: 90, thirst: 90, energy: 90, warmth: 80, health: 100 });
          window.__lr.setPersonTraits(p0.id, { curiosity: 95, ambition: 60, caution: 10 });
          return { id: p0.id, crop: { x: gx, y: gy }, at: { x: ax, y: ay } };
        }
      }
    }
    return null;
  });
  console.log('CROPPROBE', JSON.stringify(cropProbe));
  let observed = false;
  if (cropProbe) {
    const t0 = Date.now();
    while (Date.now() - t0 < 40000) {
      const d = await page.evaluate((id) => window.__lr.personDetail(id), cropProbe.id);
      if (d && d.knowledge.some((k) => k.id === 'farming' && k.level >= 1)) { observed = true; break; }
      await sleep(500);
    }
  }
  console.log('OBSERVED', observed);

  const fieldProbe = await page.evaluate(() => {
    const list = window.__lr.people();
    let best = null;
    let bestScore = -1;
    for (const p of list) {
      if (window.__lr.temperature(p.homeX, p.homeY) < 0.4) continue;
      let score = 0;
      for (let y = p.homeY - 9; y <= p.homeY + 9; y++) {
        for (let x = p.homeX - 9; x <= p.homeX + 9; x++) {
          const t = window.__lr.tileAt(x, y);
          if (t === 'grass' || t === 'dirt') score++;
        }
      }
      if (score > bestScore) { bestScore = score; best = p; }
    }
    if (!best) return null;
    const farmBefore = window.__lr.farm();
    const fieldsBefore = farmBefore.fields.filter((f) => f.site === best.site).length;
    window.__lr.setPersonKnowledge(best.id, 'farming', 3);
    window.__lr.setPersonSeeds(best.id, 5, 0);
    window.__lr.setPersonNeeds(best.id, { hunger: 90, thirst: 90, energy: 90, warmth: 80, health: 100 });
    window.__lr.directPerson(best.id, best.homeX, best.homeY);
    return { id: best.id, site: best.site, home: { x: best.homeX, y: best.homeY }, fieldsBefore, score: bestScore };
  });
  console.log('FIELDPROBE', JSON.stringify(fieldProbe));
  let fieldSeen = false;
  if (fieldProbe) {
    const t0 = Date.now();
    while (Date.now() - t0 < 40000) {
      const f = await page.evaluate(() => window.__lr.farm());
      const fieldsNow = f.fields.filter((fld) => fld.site === fieldProbe.site).length;
      const d = await page.evaluate((id) => window.__lr.personDetail(id), fieldProbe.id);
      if (fieldsNow > fieldProbe.fieldsBefore || (d && d.seeds.wheat + d.seeds.barley < 5)) { fieldSeen = true; break; }
      await sleep(500);
    }
  }
  console.log('FIELDSEEN', fieldSeen);

  // Grow to maturity (same as probe: pan camera, advance days).
  let matureSeen = false;
  let fieldCentre = null;
  if (fieldProbe && fieldSeen) {
    fieldCentre = await page.evaluate((site) => {
      const f = window.__lr.farm();
      const fld = f.fields.find((x) => x.site === site);
      if (!fld || !fld.tiles.length) return null;
      const xs = fld.tiles.map((t) => t.x);
      const ys = fld.tiles.map((t) => t.y);
      const cx = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
      const cy = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
      window.__lr.panTo(cx, cy);
      return { x: cx, y: cy, tiles: fld.tiles.length, variety: fld.variety };
    }, fieldProbe.site);
    for (let i = 0; i < 28 && !matureSeen; i++) {
      await page.evaluate(() => window.__lr.advanceDays(1));
      matureSeen = await page.evaluate((site) => {
        const f2 = window.__lr.farm();
        return f2.fields.some((fld2) => fld2.site === site && fld2.tiles.some((t) => {
          const p = window.__lr.plantAt(t.x, t.y);
          return p && p.kind === 'crop' && p.stage === 'mature';
        }));
      }, fieldProbe.site);
    }
  }
  console.log('MATURESEEN', matureSeen, 'CENTRE', JSON.stringify(fieldCentre));

  // The exact crash site.
  if (fieldProbe && matureSeen) {
    const ripe = await page.evaluate((site) => {
      const f = window.__lr.farm();
      for (const fld of f.fields.filter((x) => x.site === site)) {
        for (const t of fld.tiles) {
          const p = window.__lr.plantAt(t.x, t.y);
          if (p && p.kind === 'crop' && p.stage === 'mature') return t;
        }
      }
      return null;
    }, fieldProbe.site);
    console.log('RIPE typeof:', typeof ripe, 'value:', JSON.stringify(ripe));
    if (ripe) {
      const res = await page.evaluate((fp, r) => {
        window.__lr.directPerson(fp.id, r.x, r.y);
        window.__lr.setPersonNeeds(fp.id, { hunger: 90, thirst: 90, energy: 90, warmth: 80, health: 100 });
        return { ok: true, at: { x: r.x, y: r.y } };
      }, fieldProbe, ripe);
      console.log('DIRECTPERSON', JSON.stringify(res));
    } else {
      console.log('RIPE was null — directPerson block skipped, no crash');
    }
  }
  await browser.close();
})().catch((e) => { console.error('DIAG CRASH:', e); process.exit(1); });
