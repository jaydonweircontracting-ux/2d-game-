// Focused diag: the 5 V3 browser failures from the parent probe run,
// with the probe-side fixes applied (plague id-0 truthiness, rot
// .some, burial target inside kingdom 0, justice pair + teleport,
// rebellion daily faith re-apply). Proves whether each is a game
// bug or a probe-setup bug.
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

  // Same growth loop as the probe's V3 section.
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
  const k0 = await page.evaluate(() => { const k = window.__lr.society().kingdoms[0]; return k ? { id: k.id, sites: [...k.sites], leaderId: k.leaderId } : null; });
  console.log('K0:', JSON.stringify(k0));
  const raidSite = k0.sites[0];

  // 1. PLAGUE — victim id 0 is valid; check !== null, not !!.
  const plagueVictim = await page.evaluate((site) => window.__lr.forcePlague(site), raidSite);
  await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(5); });
  await sleep(600);
  const plagueAfter = plagueVictim !== null ? await page.evaluate((victim) => {
    const d = window.__lr.personDetail(victim);
    return { infected: window.__lr.kingdomInfected(), health: d?.needs.health ?? null,
      plagueEvent: window.__lr.chronicle().some((e) => e.title.includes('Plague')) };
  }, plagueVictim) : null;
  out('plague', plagueVictim !== null && (plagueAfter?.infected.length ?? 0) >= 1 && (plagueAfter?.health ?? 100) < 100 && !!plagueAfter?.plagueEvent,
    { plagueVictim, plagueAfter });

  // 2. ROT — rotSites is [{site, untilDay}]; use .some, not .includes.
  await page.evaluate((site) => { window.__lr.addGranary(site, 'grain', 100); window.__lr.forceRot(site); }, raidSite);
  await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(3); });
  await sleep(600);
  const rotAfter = await page.evaluate((site) => ({
    rotEvent: window.__lr.chronicle().some((e) => e.title.includes('Rot')),
    rotSites: window.__lr.kingdom().rotSites,
    match: window.__lr.kingdom().rotSites.some((r) => r.site === site),
  }), raidSite);
  out('rot', rotAfter.rotEvent && rotAfter.match, { rotAfter });

  // 3. BURIAL — target must live in kingdom 0 (the realm whose
  // burial law we set to grove), not just any adult.
  const burialTarget = await page.evaluate((k) => {
    const ps = window.__lr.people().filter((p) => k.sites.includes(p.site) && p.ageDays >= 18 * 120);
    const p = ps[0];
    if (!p) return null;
    window.__lr.setBurial(k.id, 'grove');
    const soil = window.__lr.soilAt(p.x, p.y);
    window.__lr.killPerson(p.id, 'test burial');
    return { id: p.id, x: p.x, y: p.y, site: p.site, fertility: soil.fertility };
  }, k0);
  await page.evaluate(() => { window.__lr.setTimeScale(24); window.__lr.resume(); });
  await sleep(8000);
  await page.evaluate(() => { window.__lr.pause(); window.__lr.setTimeScale(0); window.__lr.advanceDays(2); });
  await sleep(600);
  const burialAfter = burialTarget ? await page.evaluate((b) => {
    const life = window.__lr.lifeRecord(b.id);
    const stillAlive = !!window.__lr.people().find((p) => p.id === b.id);
    return { burial: life?.burial ?? null, fertility: window.__lr.soilAt(b.x, b.y).fertility,
      event: window.__lr.chronicle().some((e) => e.title.includes('grove')), stillAlive };
  }, burialTarget) : null;
  out('burial', !!burialTarget && burialAfter?.burial === 'grove' && (burialAfter?.fertility ?? 0) >= (burialTarget?.fertility ?? 0) + 0.1 && !!burialAfter?.event,
    { burialTarget, burialAfter });

  // 4. JUSTICE — find a (candidate, victim) pair at the same site
  // with the victim carrying food, teleport the candidate next to
  // the victim, then force the crime.
  const crimeSetup = await page.evaluate(() => {
    const ps = window.__lr.people();
    const maxFood = Math.max(0, ...ps.map((p) => p.food ?? 0));
    for (const cand of ps) {
      if (cand.ageDays < 18 * 120) continue;
      const d = window.__lr.personDetail(cand.id);
      if ((d?.traits?.ambition ?? 99) > 70) continue;
      const victim = ps.find((q) => q.id !== cand.id && q.site === cand.site && (q.food ?? 0) > 0);
      if (!victim) continue;
      window.__lr.directPerson(cand.id, victim.x, victim.y);
      window.__lr.forceCrime(cand.id);
      return { cand: cand.id, victim: victim.id, site: cand.site, maxFood };
    }
    return { cand: null, victim: null, site: null, maxFood };
  });
  let crimeState = null;
  for (let i = 0; i < 6 && crimeSetup.cand !== null; i++) {
    await page.evaluate(() => { window.__lr.setTimeScale(0); window.__lr.advanceDays(30); });
    await sleep(600);
    crimeState = await page.evaluate((t) => {
      const ks2 = window.__lr.kingdom();
      const d = window.__lr.personDetail(t.cand);
      return { crimes: ks2.crimes.length, jailed: d?.jailedUntil ?? 0, day: window.__lr.society().day };
    }, crimeSetup);
    if ((crimeState?.crimes ?? 0) >= 1) break;
  }
  out('justice', crimeSetup.cand !== null && (crimeState?.crimes ?? 0) >= 1 && (crimeState?.jailed ?? 0) > 0,
    { crimeSetup, crimeState });

  // 5. REBELLION — re-apply grove faith EVERY day, not every 5.
  const rebelSite = await page.evaluate((k) => {
    const site = k.sites[0];
    window.__lr.setTaxRate(k.id, 0.5);
    window.__lr.forceFaith(k.leaderId, 'hearth');
    const ps = window.__lr.people().filter((p) => p.site === site && p.id !== k.leaderId);
    for (const p of ps) window.__lr.forceFaith(p.id, 'grove');
    return { kingdomId: k.id, site, residents: ps.length };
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
