// Valdrin V3 kingdom systems: governance, markets, coin,
// faith, raids/plague/rot, burial, justice, conquest and
// rebellion — deterministic checks on the module alone,
// with synthetic citizens/kingdoms and hook spies.
import { build } from 'esbuild';
await build({ entryPoints: ['src/kingdom.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-kingdom-test.mjs', logLevel: 'silent' });
const { KingdomSystems } = await import('/tmp/lr-kingdom-test.mjs');
await build({ entryPoints: ['src/society.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-kingdom-society-test.mjs', logLevel: 'silent' });
const { Society } = await import('/tmp/lr-kingdom-society-test.mjs');

function check(cond, msg) { if (!cond) throw new Error(msg); }

function citizen(id, site, x, y, patch = {}) {
  return {
    id, name: `Citizen${id}`, site, x, y, ageDays: 25 * 120, sex: id % 2 === 0 ? 'female' : 'male',
    motherId: null, fatherId: null, state: 'idle',
    needs: { hunger: 80, thirst: 80, energy: 80, warmth: 80, health: 100 },
    race: 'human', surname: 'Test',
    traits: { ambition: 50, cooperation: 60, sociability: 60, intelligence: 50, memory: 50 },
    knowledge: [], tool: 'wood', weapon: 'none', armor: 'none', rations: 2, skills: [],
    food: 2, carried: 0, stone: 0, coin: 0, faith: null,
    workDone: { farming: 0, mining: 0, smithing: 0, wood: 0 },
    profession: 'Settler', jailedUntil: 0, ...patch,
  };
}
function realm(id, name, capitalSite, leaderId, sites, patch = {}) {
  return {
    id, name, foundedDay: 1, capitalSite, leaderId, leaderName: `Citizen${leaderId}`,
    sites: [...sites], population: sites.length * 6, families: 3, territoryRadius: 40, stability: 65,
    government: 'chiefdom', relations: [], culture: 'Harvest tradition',
    army: 10, armyStrength: 50, levyIds: [], territorySites: [...sites], succession: [leaderId],
    warsWon: 0, warsLost: 0, companies: [], training: 50, readiness: 50,
    weaponed: 0, armoured: 0, rations: 10, supply: 50, ...patch,
  };
}
const ZERO_METAL = () => ({ oreCopper: 0, oreTin: 0, oreIron: 0, oreCoal: 0, copper: 0, tin: 0, bronze: 0, iron: 0, charcoal: 0 });

function makeWorld(seed, opts = {}) {
  const kingdom = new KingdomSystems(seed);
  const citizens = [];
  const sites = opts.sites ?? [0, 1];
  for (const site of sites) {
    for (let i = 0; i < 6; i++) {
      citizens.push(citizen(site * 100 + i, site, site * 100 + i, 0, opts.personPatch?.(site * 100 + i, site) ?? {}));
    }
  }
  const settlements = sites.map((s) => ({ x: s * 100, y: 0, name: `Site ${s + 1}`, population: 6 }));
  const kingdoms = opts.kingdoms ?? [realm(1, 'First Realm', 0, 0, sites)];
  const granaries = new Map(sites.map((s) => [s, { grain: opts.grain ?? 10, flour: 0, bread: 0, fruit: 0 }]));
  const metals = new Map(sites.map((s) => [s, ZERO_METAL()]));
  if (opts.copper) metals.get(0).copper = opts.copper;
  const furnaceSites = new Set(opts.furnaces ?? []);
  const spies = {
    events: [], coins: [], faiths: [], foods: [], damage: [], kills: [], jails: [],
    exiles: [], takesG: [], addsG: [], takesM: [], addsM: [], soils: [],
    orders: [], transfers: [], burials: [], toasts: [], governance: null,
  };
  const env = {
    granary: (site) => granaries.get(site) ?? { grain: 0, flour: 0, bread: 0, fruit: 0 },
    metalStock: (site) => metals.get(site) ?? ZERO_METAL(),
    furnaceSites,
    // Empty Island: walled/castle/coastal sites (opts).
    walledSites: new Set(opts.walled ?? []),
    castleSites: new Set(opts.castles ?? []),
    coastalSites: new Set(opts.coastal ?? []),
  };
  const hooks = {
    addCoin: (id, n) => { const p = citizens.find((c) => c.id === id); if (p) p.coin += n; spies.coins.push({ id, n }); },
    setFaith: (id, faith) => { const p = citizens.find((c) => c.id === id); if (p) p.faith = faith; spies.faiths.push({ id, faith }); },
    setPersonFood: (id, food) => { const p = citizens.find((c) => c.id === id); if (p) p.food = Math.max(0, food); spies.foods.push({ id, food }); },
    damageCitizen: (id, dmg) => { const p = citizens.find((c) => c.id === id); if (!p) return null; p.needs.health = Math.max(0, p.needs.health - dmg); spies.damage.push({ id, dmg }); return p.needs.health <= 0 ? 'fallen' : 'wounded'; },
    killPerson: (id, cause) => { const p = citizens.find((c) => c.id === id); if (!p) return false; p.needs.health = 0; spies.kills.push({ id, cause }); return true; },
    jailPerson: (id, untilDay) => { const p = citizens.find((c) => c.id === id); if (p) p.jailedUntil = untilDay; spies.jails.push({ id, untilDay }); },
    exilePerson: (id, site) => { const p = citizens.find((c) => c.id === id); if (!p) return; p.site = site; spies.exiles.push({ id, site }); },
    takeGranary: (site, kind, n) => { const g = granaries.get(site); if (!g) return 0; const t = Math.min(n, g[kind]); g[kind] -= t; spies.takesG.push({ site, kind, n: t }); return t; },
    addGranary: (site, kind, n) => { const g = granaries.get(site); if (g) g[kind] += n; spies.addsG.push({ site, kind, n }); },
    takeMetal: (site, kind, n) => { const m = metals.get(site); if (!m) return 0; const t = Math.min(n, m[kind]); m[kind] -= t; spies.takesM.push({ site, kind, n: t }); return t; },
    addMetal: (site, kind, n) => { const m = metals.get(site); if (m) m[kind] += n; spies.addsM.push({ site, kind, n }); },
    enrichSoil: (x, y, n) => { spies.soils.push({ x, y, n }); },
    orderCompany: (companyId, x, y) => {
      spies.orders.push({ companyId, x, y });
      for (const k of kingdoms) for (const co of k.companies) if (co.id === companyId) { co.target = { x, y }; co.status = 'marching'; }
      return true;
    },
    transferSite: (site, from, to) => {
      spies.transfers.push({ site, from, to });
      for (const k of kingdoms) { k.sites = k.sites.filter((s) => s !== site); k.territorySites = k.territorySites.filter((s) => s !== site); }
      if (to !== null) { const k = kingdoms.find((x) => x.id === to); if (k) { k.sites.push(site); k.territorySites.push(site); } }
      return true;
    },
    recordEvent: (day, kind, title, detail) => { spies.events.push({ day, kind, title, detail }); },
    recordBurial: (id, kind) => { spies.burials.push({ id, kind }); },
    toast: (t) => { spies.toasts.push(t); },
    setGovernance: (map) => { spies.governance = map; },
  };
  let day = 0;
  function run(n, perDay) {
    for (let i = 0; i < n; i++) {
      day++;
      // The dead leave the live sim before the next day
      // (People.die), so burials detect them by absence.
      for (let j = citizens.length - 1; j >= 0; j--) if (citizens[j].needs.health <= 0) citizens.splice(j, 1);
      if (perDay) perDay(day);
      kingdom.update(day, citizens, settlements, kingdoms, env, hooks);
    }
    return day;
  }
  return { kingdom, citizens, settlements, kingdoms, granaries, metals, spies, env, hooks, run, get day() { return day; } };
}

// 1. Decree: empty granaries call a harvest drive, and the
// governance hook carries it to the people.
{
  const w = makeWorld(7, { grain: 0 });
  w.run(5);
  const snap = w.kingdom.snapshot(w.day, w.kingdoms, w.settlements);
  check(snap.laws[0].decree === 'harvest', `low granary should call a harvest decree, got ${snap.laws[0].decree}`);
  check(w.spies.governance?.get(0)?.decree === 'harvest', 'governance hook should carry the harvest decree to site 0');
  check(spiesHas(w, 'law', 'harvest'), 'a harvest decree should be chronicled');
  function spiesHas(w2, kind, text) { return w2.spies.events.some((e) => e.kind === kind && (e.title + e.detail).toLowerCase().includes(text)); }
}

// 2. Taxes, wages and minting: coin is real — taxed on day
// 30, paid as wages for work done, minted from ingots.
{
  const w = makeWorld(7, { grain: 10, copper: 5, furnaces: [0] });
  for (const p of w.citizens) p.coin = 10;
  let maxTreasury = 0;
  w.run(35, () => {
    for (const p of w.citizens) p.workDone.farming++;
    maxTreasury = Math.max(maxTreasury, w.kingdom.treasuryOf(1));
  });
  check(maxTreasury > 0, 'the treasury should hold coin after taxes and minting (before wages pay it out)');
  check(w.spies.coins.some((c) => c.n < 0), 'tax should take coin from holders on day 30');
  check(w.spies.coins.some((c) => c.n > 0), 'wages should pay coin to workers');
  check(w.spies.takesM.some((t) => t.kind === 'copper'), 'minting should consume a copper ingot at the capital furnace');
  check(w.spies.events.some((e) => e.kind === 'law' && e.title.includes('tithe')), 'the tithe should be chronicled');
}

// 3. Markets: a glut is cheap, a shortage is dear, and
// merchants move goods from the cheap market to the dear
// one — with a 1-coin tariff for the crown.
{
  const w = makeWorld(7, { grain: 0 });
  w.granaries.get(0).grain = 100;
  w.granaries.get(1).grain = 0;
  w.run(1);
  const prices = w.kingdom.marketPrices();
  const p0 = prices.get(0).find((p) => p.good === 'grain').price;
  const p1 = prices.get(1).find((p) => p.good === 'grain').price;
  check(p0 < p1, `glut grain (${p0}c) should be cheaper than shortage grain (${p1}c)`);
  check(w.granaries.get(0).grain < 100 && w.granaries.get(1).grain > 0, 'trade should move grain from the glut site to the shortage site');
  check(w.kingdom.treasuryOf(1) >= 1, 'the crown should take a 1-coin tariff on the trade');
}

// 4. Faith: a sociable believer converts neighbours within
// 6 tiles, deterministically — same seed, same day.
{
  const runFaith = () => {
    const w = makeWorld(7, { grain: 100 });
    w.citizens[0].faith = 'hearth';
    w.citizens[0].traits.sociability = 90;
    for (let i = 1; i < 6; i++) { w.citizens[i].x = i; w.citizens[i].y = 0; }
    w.run(60);
    return w.spies.faiths;
  };
  const a = runFaith();
  const b = runFaith();
  check(JSON.stringify(a) === JSON.stringify(b), 'faith spread must be deterministic per seed');
  check(a.filter((f) => f.faith === 'hearth').length >= 3, `the hearth should spread to neighbours, got ${a.length} conversions`);
}

// 5. Plague: the sick lose health daily through the battle
// damage path, and the sickness spreads to neighbours.
{
  const w = makeWorld(7, { grain: 100 });
  const victim = w.kingdom.forcePlague(0, w.citizens);
  check(victim !== null, 'forcePlague should infect someone at the site');
  // By day 8 the sickness has spread across the whole
  // site; by day 20 the first sick have died or
  // recovered, so the spread is checked early.
  w.run(8);
  check(w.kingdom.infectedIds().length >= 3, `plague should spread person to person, infected=${w.kingdom.infectedIds().length}`);
  w.run(12);
  check(w.spies.damage.some((d) => d.id === victim && d.dmg === 6), 'plague should damage the sick by 6 a day');
}

// 6. Rot: a forced rot spoils stored food day by day.
{
  const w = makeWorld(7, { grain: 0 });
  w.granaries.get(0).grain = 100;
  w.kingdom.forceRot(0);
  w.run(5);
  check(w.granaries.get(0).grain < 90, `rot should spoil the granary, grain=${w.granaries.get(0).grain}`);
  const snap = w.kingdom.snapshot(w.day, w.kingdoms, w.settlements);
  check(snap.rotSites.some((r) => r.site === 0), 'the rot should be listed until it clears');
}

// 7. Raid: a weak levy is looted — granary food leaves and
// people are wounded through the battle path.
{
  const w = makeWorld(7, { grain: 0 });
  w.granaries.get(0).grain = 50;
  const raid = w.kingdom.forceRaid(0, w.settlements);
  check(raid && raid.strength === 5, 'forceRaid should raise a 5-strong war band');
  w.run(3);
  check(w.kingdom.raidsNow().length === 0, 'the raid should be fought and done within 3 days');
  check(w.granaries.get(0).grain < 40, `a broken levy should be looted, grain=${w.granaries.get(0).grain}`);
  check(w.spies.damage.filter((d) => d.dmg === 30).length >= 1, 'raiders should wound defenders');
  check(w.spies.events.some((e) => e.kind === 'raid' && e.title.includes('raided')), 'the raid should be chronicled');
}

// 8. Burial: the grove feeds the soil where the dead lie;
// the pyre does not. Both are recorded on the life record.
{
  const grove = makeWorld(7, { grain: 100 });
  grove.run(1);
  grove.kingdom.setBurial(1, 'grove');
  const dead = grove.citizens[3];
  grove.hooks.killPerson(dead.id, 'test');
  grove.run(2);
  check(grove.spies.soils.some((s) => s.n === 0.15 && s.x === dead.x && s.y === dead.y), 'a grove burial should enrich the soil at the death tile');
  check(grove.spies.burials.some((b) => b.id === dead.id && b.kind === 'grove'), 'a grove burial should be recorded');
  const pyre = makeWorld(7, { grain: 100 });
  pyre.run(1);
  const dead2 = pyre.citizens[3];
  pyre.hooks.killPerson(dead2.id, 'test');
  pyre.run(2);
  check(!pyre.spies.soils.length, 'a pyre burial should not enrich the soil');
  check(pyre.spies.burials.some((b) => b.id === dead2.id && b.kind === 'burn'), 'a pyre burial should be recorded');
}

// 9. Justice: a hungry thief is jailed the first time,
// exiled the second, and a murderer is executed. Two
// criminals: the thief (low ambition — theft only) and
// the killer (high ambition — murder). Seed 13 is the
// one where all three verdicts fire within 200 days.
{
  const w = makeWorld(13, { grain: 100 });
  const thief = w.citizens[1];
  thief.traits.cooperation = 10;
  thief.traits.ambition = 50;
  thief.food = 0;
  const killer = w.citizens[2];
  killer.traits.cooperation = 10;
  killer.traits.ambition = 80;
  killer.food = 0;
  w.run(200, (day) => {
    for (const c of [thief, killer]) {
      const t = w.citizens.find((x) => x.id === c.id);
      if (t) { t.needs.hunger = 10; t.traits.cooperation = 10; t.food = 0; }
    }
    for (const p of w.citizens) if (p.id !== thief.id && p.id !== killer.id) p.food = 2;
  });
  check(w.spies.jails.length >= 1, 'a first theft should put the thief in irons');
  check(w.spies.jails[0].untilDay === w.spies.events.find((e) => e.title.includes('irons'))?.day + 30, 'irons should last 30 days');
  check(w.spies.exiles.length >= 1, 'a second theft should exile the thief');
  check(w.spies.kills.some((k) => k.cause === 'executed'), 'a murderer should be executed');
  check(w.spies.events.some((e) => e.kind === 'justice' && e.title.includes('steals')), 'theft should be chronicled');
}

// 10. Conquest: at war, the stronger realm marches a real
// company to the weaker's border settlement and takes it.
{
  const w = makeWorld(7, { grain: 100, sites: [0, 1, 2], kingdoms: [
    realm(1, 'First Realm', 0, 0, [0], { armyStrength: 100, companies: [{ id: 101, name: 'First Company', captainId: 0, memberIds: [0, 1], training: 50, morale: 60, weaponed: 0, armoured: 0, rations: 4, supply: 50, x: 0, y: 0, target: null, status: 'idle' }] }),
    realm(2, 'Second Realm', 1, 100, [1, 2], { armyStrength: 50 }),
  ] });
  w.kingdoms[0].relations = [{ kingdomId: 2, score: -80, status: 'war' }];
  w.kingdoms[1].relations = [{ kingdomId: 1, score: -80, status: 'war' }];
  w.run(1);
  check(w.spies.orders.some((o) => o.companyId === 101), 'the stronger realm should order its company to the border');
  const co = w.kingdoms[0].companies[0];
  co.x = co.target.x; co.y = co.target.y; co.status = 'garrison';
  w.run(1);
  check(w.spies.transfers.some((t) => t.site === 2 && t.from === 2 && t.to === 1), 'the arrived company should take the settlement');
  const snap = w.kingdom.snapshot(w.day, w.kingdoms, w.settlements);
  check(snap.conquests.some((c) => c.kind === 'conquest' && c.site === 2), 'the conquest should be recorded');
  check(w.spies.events.some((e) => e.kind === 'conquest' && e.title.includes('takes')), 'the conquest should be chronicled');
}

// 11. Rebellion: a heavily taxed, divided, shaky realm
// loses a settlement after 30 days over the line.
{
  const w = makeWorld(7, { grain: 100, personPatch: (id, site) => {
    if (id === 0) return { faith: 'hearth', x: 0, y: 0 };
    return { faith: 'grove', x: 10 + (id % 5), y: 0 };
  } });
  w.kingdoms[0].stability = 30;
  w.run(1);
  w.kingdom.setTaxRate(1, 0.5);
  // Unrest is over the line well before the 30-day
  // threshold — check it now, because after the
  // rebellion the realm holds no sites and unrest reads 0.
  w.run(14);
  check(w.kingdom.unrestByKingdom().get(1) > 55, `unrest should be over the line, got ${w.kingdom.unrestByKingdom().get(1)}`);
  w.run(26);
  check(w.spies.transfers.some((t) => t.to === null), 'a settlement over the line for 30 days should break away');
  const snap = w.kingdom.snapshot(w.day, w.kingdoms, w.settlements);
  check(snap.conquests.some((c) => c.kind === 'rebellion'), 'the rebellion should be recorded');
}

// 12. Determinism: the same seed plays the same history;
// a different seed plays a different one.
{
  const play = (seed) => {
    const w = makeWorld(seed, { grain: 20, copper: 3, furnaces: [0] });
    const thief = w.citizens[1];
    thief.traits.cooperation = 10; thief.traits.ambition = 80; thief.food = 0;
    w.citizens[0].faith = 'hearth'; w.citizens[0].traits.sociability = 90;
    w.run(120, () => {
      const t = w.citizens.find((c) => c.id === thief.id);
      if (t) { t.needs.hunger = 10; t.traits.cooperation = 10; }
      for (const p of w.citizens) p.workDone.farming++;
    });
    return JSON.stringify({ snap: w.kingdom.snapshot(w.day, w.kingdoms, w.settlements), events: w.spies.events });
  };
  check(play(7) === play(7), 'same seed must play the same history');
  check(play(7) !== play(8), 'a different seed must play a different history');
}

// 13. Save/restore: treasuries, laws, plague and the
// per-person faith/coin/jail state survive a round-trip.
{
  const w = makeWorld(7, { grain: 20, copper: 3, furnaces: [0] });
  w.citizens[0].faith = 'hearth';
  w.citizens[1].coin = 5;
  w.run(35, () => { for (const p of w.citizens) p.workDone.farming++; });
  const perPerson = {
    faith: w.citizens.filter((p) => p.faith !== null).map((p) => [p.id, p.faith]),
    coin: w.citizens.filter((p) => p.coin > 0).map((p) => [p.id, p.coin]),
    jailed: w.citizens.filter((p) => p.jailedUntil > 0).map((p) => [p.id, p.jailedUntil]),
    special: [[w.citizens[0].id, ['rat', 'boat']], [w.citizens[1].id, ['miracle_born']]],
  };
  const save = w.kingdom.serialize(perPerson);
  const k2 = new KingdomSystems(7);
  const back = k2.restore(save);
  check(back.faith.length === perPerson.faith.length, 'faith should survive the round-trip');
  check(back.coin.length === perPerson.coin.length, 'coin should survive the round-trip');
  check(JSON.stringify(back.special) === JSON.stringify(perPerson.special), 'special traits should survive the round-trip');
  check(k2.treasuryOf(1) === w.kingdom.treasuryOf(1), 'the treasury should survive the round-trip');
  check(JSON.stringify(k2.lawOf(1)) === JSON.stringify(w.kingdom.lawOf(1)), 'laws should survive the round-trip');
  const empty = new KingdomSystems(7);
  const backEmpty = empty.restore(undefined);
  check(backEmpty.faith.length === 0 && empty.treasuryOf(1) === 0, 'a missing save should restore cleanly');
}

// 14. Society transferSite: a conquered site stays with
// its new realm through the next daily grouping, and a
// rebelled site stands independent.
{
  const society = new Society(7);
  const people = [];
  for (let site = 0; site < 2; site++) {
    for (let i = 0; i < 20; i++) {
      people.push({ id: site * 100 + i, name: `Citizen${site * 100 + i}`, site, x: site * 1000, y: 0,
        ageDays: 25 * 120, sex: i % 2 === 0 ? 'female' : 'male', motherId: null, fatherId: null, state: 'idle',
        needs: { hunger: 75, thirst: 75, energy: 80, warmth: 80, health: 100 },
        traits: { ambition: 65, cooperation: 72, sociability: 78, intelligence: 66, memory: 70 },
        tool: 'stone', weapon: 'none', armor: 'none', rations: 2, knowledge: [] });
    }
  }
  const settlements = [{ x: 0, y: 0, name: 'First Vale', population: 20 }, { x: 1000, y: 0, name: 'Far Meadow', population: 20 }];
  for (let day = 1; day <= 60; day++) society.update(day, people, settlements, () => null);
  let snap = society.snapshot();
  check(snap.kingdoms.length === 2, `two distant settlements should form two kingdoms, got ${snap.kingdoms.length}`);
  const k1 = snap.kingdoms.find((k) => k.sites.includes(0));
  const k2 = snap.kingdoms.find((k) => k.sites.includes(1));
  check(k1 && k2 && k1.id !== k2.id, 'the two kingdoms should be distinct realms');
  check(society.transferSite(1, k2.id, k1.id), 'transferSite should move the site');
  snap = society.snapshot();
  check(snap.kingdoms.find((k) => k.id === k1.id).sites.includes(1), 'the conquered site should sit with its new realm');
  check(!snap.kingdoms.find((k) => k.id === k2.id).sites.includes(1), 'the old realm should lose the site');
  society.update(61, people, settlements, () => null);
  snap = society.snapshot();
  check(snap.kingdoms.find((k) => k.id === k1.id).sites.includes(1), 'the conquest should stick through the next daily grouping');
  check(society.transferSite(1, k1.id, null), 'a rebellion should break the site away');
  society.update(62, people, settlements, () => null);
  snap = society.snapshot();
  check(!snap.kingdoms.some((k) => k.sites.includes(1)), 'a rebelled site should stand independent');
  const save = society.serialize();
  check(Array.isArray(save.siteRealm) && save.siteRealm.some(([s, r]) => s === 1 && r === null), 'the override should persist in the save');
}

// 15. Empty Island — walls, castles and sea raids: a
// palisade doubles the defenders, a castle never falls,
// and a pirate raid from the sea is chronicled as one.
{
  // A weak unwalled settlement is looted: the granary
  // loses 30% of its grain.
  const open = makeWorld(7, { grain: 100 });
  const raidOpen = open.kingdom.forceRaid(0, open.settlements);
  check(raidOpen && raidOpen.origin === 'land', 'a forced land raid carries origin land');
  open.run(3);
  check(open.granaries.get(0).grain < 100, `an unwalled settlement is looted, grain ${open.granaries.get(0).grain}`);
  check(open.spies.events.some((e) => e.title.includes('is raided')), 'the looting is chronicled');

  // The same raid on a walled settlement is driven off:
  // defenders count double (6 people -> 2 base, 4
  // walled — still short of strength 5? 6 people * 0.35
  // = 2, doubled = 4 < 5, so use a bigger levy: 12
  // people at the site).
  const walled = makeWorld(7, { grain: 100, walled: [0], sites: [0] });
  for (let i = 6; i < 12; i++) walled.citizens.push(citizen(i, 0, i, 0));
  walled.settlements[0].population = 12;
  const raidWalled = walled.kingdom.forceRaid(0, walled.settlements);
  check(raidWalled && raidWalled.strength === 5, 'a forced raid has strength 5');
  walled.run(3);
  check(walled.granaries.get(0).grain === 100, `a walled settlement keeps its grain, grain ${walled.granaries.get(0).grain}`);
  check(walled.spies.events.some((e) => e.title.includes('driven off') && e.detail.includes('palisade')), 'the palisade hold is chronicled');

  // A castle never falls, even against a stronger raid.
  const castled = makeWorld(7, { grain: 100, castles: [0], sites: [0] });
  const raidCastle = castled.kingdom.forceRaid(0, castled.settlements);
  check(raidCastle && raidCastle.strength === 5, 'a forced raid on a castle has strength 5');
  castled.run(3);
  check(castled.granaries.get(0).grain === 100, `a castle keeps its grain, grain ${castled.granaries.get(0).grain}`);
  check(castled.spies.damage.length === 0, 'a castle raid wounds nobody');
  check(castled.spies.events.some((e) => e.title.includes('driven off') && e.detail.includes('castle')), 'the castle hold is chronicled');

  // A sea raid: forced with origin sea, chronicled as
  // black sails, and looting it names the pirates.
  const sea = makeWorld(7, { grain: 100, coastal: [0] });
  const raidSea = sea.kingdom.forceRaid(0, sea.settlements, 'sea');
  check(raidSea && raidSea.origin === 'sea', 'a forced sea raid carries origin sea');
  sea.run(3);
  check(sea.spies.events.some((e) => e.detail.includes('pirates') || e.detail.includes('Pirates')), 'a sea raid names the pirates in the chronicle');
  check(sea.granaries.get(0).grain < 100, `an unwalled coastal settlement is looted from the sea, grain ${sea.granaries.get(0).grain}`);

  // The same sea raid on a walled coastal settlement is
  // driven off back to its black sails.
  const seaWalled = makeWorld(7, { grain: 100, walled: [0], coastal: [0], sites: [0] });
  for (let i = 6; i < 12; i++) seaWalled.citizens.push(citizen(i, 0, i, 0));
  seaWalled.settlements[0].population = 12;
  seaWalled.kingdom.forceRaid(0, seaWalled.settlements, 'sea');
  seaWalled.run(3);
  check(seaWalled.granaries.get(0).grain === 100, `a walled coastal settlement keeps its grain, grain ${seaWalled.granaries.get(0).grain}`);
  check(seaWalled.spies.events.some((e) => e.title.includes('driven off') && e.detail.includes('black sails')), 'the sea raid is driven back to its black sails');
}

console.log('kingdom-test: all checks passed');
