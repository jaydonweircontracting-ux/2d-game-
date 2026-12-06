// Verify the V3 fixes in the live game: the killPerson death
// fix (step() now checks health BEFORE decayNeeds heals), the
// justice chain with a food-carrying victim, and rebellion from
// the FARTHEST site (dissent survives where the leader's faith
// cannot reach). Plague + rot already PASS in diag-v3-five.
import { chromium } from 'playwright-core';

const URL = 'http://localhost:8903/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exe = '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const out = (name, ok, data) => console.log((ok ? 'PASS' : 'FAIL') + ': ' + name + ' ' + JSON.stringify(data));

(async () => {
  const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 200)));
  await page.goto(URL + '?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });

  await page.evaluate(() => { window.__lr.setSeed(42); window.__lr.setTime(12 * 60); window.__lr.pause(); window.__lr.setPeopleEnabled(true); window.__lr.setPeopleSpeed(20); window.__lr.setTimeScale(0); });
  await sleep(500);
  let ks = null;
  for (let i = 0; i < 40; i++) {
    await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(30); });
    await sleep(600);
    ks = await page.evaluate(() => ({ kingdoms: window.__lr.society().kingdoms.length, pop: window.__lr.society().population, day: window.__lr.society().day }));
    if (ks.kingdoms >= 1) break;
  }
  console.log('KINGDOM:', JSON.stringify(ks));
  const k0 = await page.evaluate(() => { const k = window.__lr.society().kingdoms[0]; return k ? { id: k.id, sites: [...k.sites], capitalSite: k.capitalSite, leaderId: k.leaderId } : null; });
  console.log('K0:', JSON.stringify(k0));

  // 1. BURIAL — target inside kingdom 0, grove law, killPerson.
  // The fix: a well-fed health-0 person must die on the next
  // step instead of healing back above 0 in decayNeeds.
  const burialTarget = await page.evaluate((k) => {
    const ps = window.__lr.people().filter((p) => k.sites.includes(p.site) && p.ageDays >= 18 * 120);
    const p = ps[0];
    if (!p) return null;
    window.__lr.setBurial(k.id, 'grove');
    const soil = window.__lr.soilAt(p.x, p.y);
    const killed = window.__lr.killPerson(p.id, 'test burial');
    return { id: p.id, x: p.x, y: p.y, site: p.site, fertility: soil.fertility, killed,
      hunger: window.__lr.personDetail(p.id)?.needs.hunger };
  }, k0);
  await page.evaluate(() => { window.__lr.setTimeScale(24); window.__lr.resume(); });
  await sleep(8000);
  await page.evaluate(() => { window.__lr.pause(); window.__lr.setTimeScale(0); window.__lr.advanceDays(2); });
  await sleep(600);
  const burialAfter = burialTarget ? await page.evaluate((b) => {
    const life = window.__lr.lifeRecord(b.id);
    const stillAlive = !!window.__lr.people().find((p) => p.id === b.id);
    return { burial: life?.burial ?? null, fertility: window.__lr.soilAt(b.x, b.y).fertility,
      event: window.__lr.chronicle().some((e) => e.title.includes('grove')), stillAlive,
      deathCause: life?.deathCause ?? null };
  }, burialTarget) : null;
  out('burial', !!burialTarget && burialAfter?.burial === 'grove' && (burialAfter?.fertility ?? 0) >= (burialTarget?.fertility ?? 0) + 0.1 && !!burialAfter?.event && !burialAfter?.stillAlive,
    { burialTarget, burialAfter });

  // 2. JUSTICE — give the victim food outright (setPersonCarried),
  // teleport the candidate next to them, force the crime.
  const crimeSetup = await page.evaluate(() => {
    const ps = window.__lr.people();
    for (const cand of ps) {
      if (cand.ageDays < 18 * 120) continue;
      const d = window.__lr.personDetail(cand.id);
      if ((d?.traits?.ambition ?? 99) > 70) continue;
      const victim = ps.find((q) => q.id !== cand.id && q.site === cand.site);
      if (!victim) continue;
      window.__lr.setPersonCarried(victim.id, victim.carried ?? 0, 5);
      window.__lr.directPerson(cand.id, victim.x, victim.y);
      window.__lr.forceCrime(cand.id);
      return { cand: cand.id, victim: victim.id, site: cand.site };
    }
    return { cand: null, victim: null, site: null };
  });
  let crimeState = null;
  for (let i = 0; i < 6 && crimeSetup.cand !== null; i++) {
    await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(30); });
    await sleep(600);
    crimeState = await page.evaluate((t) => {
      const ks2 = window.__lr.kingdom();
      const d = window.__lr.personDetail(t.cand);
      return { crimes: ks2.crimes.length, jailed: d?.jailedUntil ?? 0, day: window.__lr.society().day,
        titles: window.__lr.chronicle().filter((e) => e.title.includes('steals') || e.title.includes('irons')).map((e) => e.title) };
    }, crimeSetup);
    if ((crimeState?.crimes ?? 0) >= 1) break;
  }
  out('justice', crimeSetup.cand !== null && (crimeState?.crimes ?? 0) >= 1 && (crimeState?.jailed ?? 0) > 0,
    { crimeSetup, crimeState });

  // 3. REBELLION — farthest site from the capital (the leader's
  // faith cannot reach it to convert the dissenters), grove
  // re-applied every day, max tax.
  const rebelSite = await page.evaluate((k) => {
    const sites = window.__lr.peopleSites();
    const cap = sites[k.capitalSite];
    let site = k.sites[0]; let best = -1;
    for (const s of k.sites) {
      const xy = sites[s];
      if (!xy) continue;
      const d = Math.hypot(xy.x - cap.x, xy.y - cap.y);
      if (d > best) { best = d; site = s; }
    }
    window.__lr.setTaxRate(k.id, 0.5);
    window.__lr.forceFaith(k.leaderId, 'hearth');
    const ps = window.__lr.people().filter((p) => p.site === site && p.id !== k.leaderId);
    for (const p of ps) window.__lr.forceFaith(p.id, 'grove');
    return { kingdomId: k.id, site, residents: ps.length, dist: best };
  }, k0);
  let rebelState = null;
  for (let i = 0; i < 34 && rebelSite; i++) {
    await page.evaluate((r) => {
      const leader = window.__lr.kingdoms().find((k) => k.id === r.kingdomId)?.leaderId;
      const ps = window.__lr.people().filter((p) => p.site === r.site && p.id !== leader);
      for (const p of ps) window.__lr.forceFaith(p.id, 'grove');
    }, rebelSite);
    await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(1); });
    await sleep(300);
    rebelState = await page.evaluate((r) => {
      const ks2 = window.__lr.kingdoms();
      const k = ks2.find((x) => x.id === r.kingdomId);
      return { inRealm: k?.sites.includes(r.site) ?? false,
        unrest: window.__lr.kingdom().unrest.find((u) => u.kingdomId === r.kingdomId)?.value ?? null,
        event: window.__lr.chronicle().some((e) => e.title.includes('rebels')) };
    }, rebelSite);
    if (rebelState && !rebelState.inRealm) break;
  }
  out('rebellion', !!rebelSite && !!rebelState && !rebelState.inRealm && rebelState.event, { rebelSite, rebelState });

  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
