// The Long Run — a seeded 2D living-world civilization sandbox.
// Procedural terrain, rivers, biomes, geology, elements, seasons,
// plants, soil, weather and disasters form the natural world.
// Named people have needs, traits, knowledge, jobs, tools, farms,
// families, children and ageing. Wildlife has individual needs and
// food-web behaviour. Settlements can develop into kingdoms with
// leaders, territory and diplomacy. The simulation is day-stepped;
// the map and minimap show the world as it changes.
import {
  World,
  TILE,
  CHUNK_TILES,
  baseTerrainAt,
  grassShade,
  elevationAt,
  mountainStrength,
  biomeAt,
  temperatureAt,
  rainfallAt,
  humidityAt,
  oreAt,
  rockLayerAt,
  treeSpeciesAt,
  TREE_INFO,
  habitatAt,
  decorationAt,
  depthAt,
  elementAt,
  elementPresenceAt,
  geoRegionAt,
  depositAmountAt,
  isFruitSpecies,
  hash2,
  mulberry32,
  SEA_LEVEL,
} from './world';
import type { Terrain, Biome, Ore, RockLayer, TreeSpecies, Habitat, WaterDepth, ElementDef, GeoRegion } from './world';
import { ELEMENTS, elementBySymbol, CATEGORY_COLOR } from './elements';
import { Sim, seasonOfDay, FRUIT_SEASON, FRUIT_YIELD_WILD, FRUIT_YIELD_CULTIVATED } from './sim';
import type { PlantKind, PlantStage, PlantState, SoilState, SimStats } from './sim';
import {
  HEX_SQUASH, hexSize, hexTileToScreen, hexScreenToTile, hexScreenDeltaToTile,
  hexCorners, hexColumnHeight, hexLayerColor, globeHexCells, globeHexCorners,
  globeProject, axialToPlane, planeToAxial, HEX_LAYERS, HEX_LAYER_LABEL, type HexLayer, type HexView,
} from './hex';
import { MATERIALS, materialInfo, materialForElement } from './materials';
import type { MaterialDef } from './materials';
import {
  MINUTES_PER_DAY,
  DAYS_PER_SEASON,
  DAYS_PER_YEAR,
  yearOfDay,
  dayOfYear,
  seasonDay,
  phaseAt,
  lightLevel,
  warmFactor,
  nightFactor,
  sunPosition,
  moonPosition,
  shadowAt,
  clockString,
  starAt,
} from './time';
import type { Phase } from './time';
import {
  makeSprites,
  houseKindFor,
  houseVariantFor,
  GRASS_SHADES,
  SNOW_SHADES,
  FLAT_COLORS,
  CANOPY,
  AUTUMN_OAK,
  DEAD_BROWN,
  TREE_DRAW_SCALE,
  shade,
} from './sprites';
import type { Sprite, SpriteSet, HouseKind } from './sprites';
import { GroundCache } from './ground';
import { windAt, swayAt } from './wind';
import { Names } from './names';
import type { Wind, SwayKind } from './wind';
import { People, lifeScaleFor } from './people';
import type { PersonState, Race, LifeRecord, DecreeKind, Trade, InfrastructureProject } from './people';
import {
  shipRoutes,
  shipAt,
  bridgeSites,
  pierSites,
  windmillSites,
  stallSites,
  torchSites,
  beachedBoat,
} from './valdrin';
import type { ShipRoute, Bridge, BeachedBoat } from './valdrin';
import { Civilization } from './civilization';
import { SocialHistory, type SocialSave } from './social';
import { Society, COURTSHIP_DAYS, PREGNANCY_DAYS } from './society';
import type { SocietyCitizen, SocietySave, SocietyNotify, SocietyEvent, SocietySettlement } from './society';
import { KingdomSystems } from './kingdom';
import type { KingdomCitizen, KingdomSave, KingdomEnv, KingdomHooks, BurialKind } from './kingdom';
import type { FaithId } from './people';
import { SPECIAL_TRAITS, SPECIAL_TRAIT_IDS } from './specialTraits';
import type { SpecialTraitId } from './specialTraits';
import { Disasters, scheduleForDay, disasterWindDir } from './disasters';
import { coastFlips, bridgeAndRiftEvents, asteroidsInRange, climateShift } from './deeptime';
import { Wildlife, ANIMAL_SPECIES, gestationDays, animalScale } from './animals';
import type { AnimalSpecies } from './animals';
import type { DisasterEnv, DisasterKind, StormCell } from './disasters';

// Seasons: 0 spring, 1 summer, 2 autumn, 3 winter. The palette
// shifts with the season; the world data never changes.
const SEASON_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter'];
/** One icon per season for the top bar (distinct from the
 * day/night glyph, so the time and the season never read
 * as the same thing). */
const SEASON_ICONS = ['🌱', '🌻', '🍂', '❄️'];
let season = 1;

/** Fruit dot colour per species, for the canopy dots. */
const FRUIT_COLOR: Record<string, string> = { apple: '#d13a2c', pear: '#c8c23a', cherry: '#a02030', plum: '#7a3a8a' };

// The sprite set and ground cache for the current season —
// rebuilt whenever the season changes.
let sprites: SpriteSet = makeSprites(season as 0 | 1 | 2 | 3);
const ground = new GroundCache();

/** Change season and rebuild the art that depends on it. */
function setSeasonValue(n: number): void {
  season = ((Math.floor(n) % 4) + 4) % 4;
  sprites = makeSprites(season as 0 | 1 | 2 | 3);
  ground.clear();
  showSeed();
}

function seedFromUrl(): number | null {
  const raw = new URLSearchParams(location.search).get('seed');
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : null;
}

let world = new World(seedFromUrl() ?? Math.floor(Math.random() * 2147483647));
// The living layer on top of the static world: plants, soil,
// water and deposits, ticked one game-day at a time.
let sim = new Sim(world.seed);
let camera = world.startCenter();
function makeWildlife(): Wildlife {
  return new Wildlife(world.seed, {
    terrainAt: (x, y) => world.tileAt(x, y),
    biomeAt: (x, y) => biomeAt(x, y, world.seed),
    temperatureAt: (x, y) => temperatureAt(x, y, world.seed),
    plantAt: (x, y) => sim.plantAt(x, y),
  }, camera.x, camera.y);
}
const animalSprites = (() => {
  const species: AnimalSpecies[] = ['rabbit', 'deer', 'boar', 'fox', 'wolf', 'bear', 'bird', 'fish', 'insect'];
  const sprites = {} as Record<AnimalSpecies, HTMLImageElement>;
  for (const name of species) {
    const image = new Image();
    image.src = `./assets/animals/${name}.svg`;
    sprites[name] = image;
  }
  return sprites;
})();

let wildlife = makeWildlife();
let wildlifeVisible = true;
let activeAnimalSpawn: AnimalSpecies | null = null;
const wildlifeCountsEl = document.getElementById('wildlife-counts') as HTMLDivElement | null;
// Place-names: seeded, deterministic — continents, areas and
// chunks, from the same seed as the world.
let names = new Names(world.seed, camera.x, camera.y);
// People: the first NPCs. They spawn near wood + water, chop
// real sim trees, carry the wood home and build huts — and the
// paths they walk wear into dirt. Paused in testmode so the
// probe's world stays still until it turns them on.
const testMode = new URLSearchParams(location.search).get('testmode') === '1';
wildlifeVisible = !testMode;
function makePeople(): People {
  const start = world.startCenter();
  const pp = new People(world.seed, {
    terrainAt: (x: number, y: number): Terrain => world.tileAt(x, y),
    plantAt: (x: number, y: number) => sim.plantAt(x, y),
    harvestAt: (x: number, y: number) => sim.harvestAt(x, y),
    sowAt: (x: number, y: number, kind, opts) => sim.sowAt(x, y, kind, opts),
    pickFruitAt: (x: number, y: number) => sim.pickFruitAt(x, y),
    // Mining (Milestone 6): the deposit under a tile (null
    // once mined out — the map overlay reads it gone), and
    // taking ore out of it.
    depositAt: (x: number, y: number) => {
      const el = sim.simElementAt(x, y);
      if (!el) return null;
      return { element: el, remaining: sim.depositRemainingAt(x, y) ?? 0 };
    },
    mineAt: (x: number, y: number, amount: number) => sim.extractAt(x, y, amount),
    temperatureAt: (x: number, y: number) => temperatureAt(x, y, world.seed),
    animalsNear: (x, y, radius) => wildlife.nearby(x, y, radius),
    huntAnimal: (id, x, y) => wildlife.hunt(id, x, y),
    captureAnimal: (id, x, y, site, homeX, homeY) => wildlife.capture(id, x, y, site, homeX, homeY),
    slaughterAnimal: (id, x, y, site) => wildlife.slaughter(id, x, y, site),
    // Danger (NPC mind wiring): a live tornado, fire,
    // lava or erupting volcano near a tile — the brain
    // flees it. `disasters` is declared below; this
    // closure only runs during play, long after it exists.
    dangerAt: (x: number, y: number): { kind: string; x: number; y: number } | null => {
      for (const t of disasters.tornadoesNow(day, minutesOfDay)) {
        if (Math.max(Math.abs(t.x - x), Math.abs(t.y - y)) <= 8) {
          return { kind: 'tornado', x: Math.round(t.x), y: Math.round(t.y) };
        }
      }
      const burning = disasters.burningIn(x - 4, y - 4, x + 4, y + 4);
      if (burning.length > 0) return { kind: 'fire', x: burning[0].x, y: burning[0].y };
      const lava = disasters.lavaIn(x - 4, y - 4, x + 4, y + 4);
      if (lava.length > 0) return { kind: 'lava', x: lava[0].x, y: lava[0].y };
      for (const e of disasters.eruptionsNow(day)) {
        if (Math.max(Math.abs(e.x - x), Math.abs(e.y - y)) <= 10) return { kind: 'volcano', x: e.x, y: e.y };
      }
      return null;
    },
  }, start.x, start.y, !testMode, true);
  // People create the place-names (settling, travelling,
  // gossip) — the registry belongs to this seed's Names.
  pp.setNames(names);
  return pp;
}
let people = makePeople();
// Settlement-scale census, civic milestones and chronological history.
// People/Farm/Industry remain the authoritative simulation systems.
const civilization = new Civilization();
let socialHistory = new SocialHistory();
let society = new Society(world.seed);
// Valdrin V3 kingdom systems: governance, markets, coin,
// faith, raids/plague/rot, burial, justice, conquest — a
// daily layer over Society, like Civilization.
let kingdom = new KingdomSystems(world.seed);
/** Unrest from the last kingdom update: Society's
 * stability line reads it one day late (the kingdom
 * layer runs after Society each day). */
let lastKingdomUnrest = new Map<number, number>();
let civilizationDay = -1;
// Breeding write-back: Society decides courtships and
// pregnancies; People renders and moves the people
// involved. One object, used by the daily update and by
// save restore (a reloaded pregnancy still shows).
const societyNotify: SocietyNotify = {
  courtshipStart: (a, b, day) => { people.setCourtship(a, b, day); },
  courtshipEnd: (a, b) => { people.clearCourtship(a, b); },
  pregnancyStart: (motherId, dueDay, conceivedDay) => { people.setPregnancy(motherId, dueDay, conceivedDay); },
  pregnancyEnd: (motherId) => { people.clearPregnancy(motherId); },
};

// — Disasters: rain, tornadoes, volcanoes, tsunamis, fires,
// mudslides and quakes, on a deterministic schedule from the
// seed. The env closures give the engine the world, the sim
// and the people — it never touches them directly. Paused in
// testmode (the frame loop skips update there) unless forced
// through the hooks. —
let eventToastUntil = 0;
const eventToastEl = document.getElementById('event-toast') as HTMLDivElement | null;
function showEventToast(text: string): void {
  if (!eventToastEl) return;
  eventToastEl.textContent = text;
  eventToastEl.style.opacity = '1';
  eventToastUntil = performance.now() + 6000;
}
function makeDisasters(): Disasters {
  return new Disasters(world.seed, {
    seed: world.seed,
    elevation: (x, y) => world.elevation(x, y),
    isWater: (x, y) => {
      const t = world.tileAt(x, y);
      return t === 'water' || t === 'shallow';
    },
    temperature: (x, y) => world.temperature(x, y),
    plantAt: (x, y) => sim.plantAt(x, y),
    killPlant: (x, y) => sim.killPlantAt(x, y),
    soilAt: (x, y) => sim.soilAt(x, y),
    adjustSoil: (x, y, dm, df) => sim.adjustSoilAt(x, y, dm, df),
    setTerrain: (x, y, patch) => world.setTileOverride(x, y, patch),
    clearTerrain: (x, y) => world.clearTileOverride(x, y),
    lavaAt: (x, y) => world.lavaAt(x, y),
    removeHutAt: (x, y) => people.removeHutAt(x, y),
    huts: () => people.hutsList().map((h) => ({ x: h.x, y: h.y })),
    onEvent: (kind, text) => {
      showEventToast(text);
      socialHistory.recordEvent(day, 0, `Natural event: ${kind}`, text, people.peopleList().slice(0, 5).map(p => ({ id: p.id, name: p.name })));
    },
    invalidateGround: (x, y) =>
      ground.invalidateChunk(Math.floor(x / CHUNK_TILES), Math.floor(y / CHUNK_TILES)),
  });
}
let disasters = makeDisasters();
let activeGodPower: 'rain' | 'fire' | 'tornado' | 'volcano' | 'tsunami' | 'quake' | 'mudslide' | null = null;
let activeCompanyOrderId: number | null = null;
const godToolsPanel = document.getElementById('god-tools-panel') as HTMLDivElement | null;
const societyPanel = document.getElementById('society-panel') as HTMLElement | null;
const societyReadout = document.getElementById('society-readout') as HTMLPreElement | null;
const militaryCompanySelect = document.getElementById('military-company-select') as HTMLSelectElement | null;
const libraryPanel = document.getElementById('library-panel') as HTMLElement | null;
const libraryCulture = document.getElementById('library-culture') as HTMLParagraphElement | null;
const libraryBookSelect = document.getElementById('library-book-select') as HTMLSelectElement | null;
const libraryBookPages = document.getElementById('library-book-pages') as HTMLPreElement | null;
const libraryDiscoveries = document.getElementById('library-discoveries') as HTMLPreElement | null;
const libraryRumours = document.getElementById('library-rumours') as HTMLPreElement | null;
const libraryChronicle = document.getElementById('library-chronicle') as HTMLPreElement | null;
const libraryReaderSelect = document.getElementById('library-reader-select') as HTMLSelectElement | null;
const libraryKnowledgeSelect = document.getElementById('library-knowledge-select') as HTMLSelectElement | null;
const libraryStudyStatus = document.getElementById('library-study-status') as HTMLParagraphElement | null;
const libraryStudyButton = document.getElementById('library-study-btn') as HTMLButtonElement | null;
const menuButton = document.getElementById('menu-btn') as HTMLButtonElement | null;
const mainMenuPanel = document.getElementById('main-menu-panel') as HTMLElement | null;
const titleScreen = document.getElementById('title-screen') as HTMLElement | null;
const continueGameButton = document.getElementById('continue-game-btn') as HTMLButtonElement | null;
const optionsPanel = document.getElementById('options-panel') as HTMLElement | null;
const saveStatus = document.getElementById('save-status') as HTMLElement | null;
const LAST_SAVE_KEY = 'longrun-last-save-v1';
menuButton?.addEventListener('click', () => {
  if (!mainMenuPanel) return;
  mainMenuPanel.hidden = !mainMenuPanel.hidden;
  menuButton.setAttribute('aria-expanded', String(!mainMenuPanel.hidden));
});
mainMenuPanel?.addEventListener('click', (event) => {
  if ((event.target as HTMLElement).closest('button')) {
    mainMenuPanel.hidden = true;
    menuButton?.setAttribute('aria-expanded', 'false');
  }
});

 // Main menu and manual save slot. The seed recreates the procedural
 // world; society and clock are persisted by the existing save systems.
 function readLastSave(): { seed:number; savedAt:number } | null {
   try {
     const raw=localStorage.getItem(LAST_SAVE_KEY);
     if(!raw)return null;
     const data=JSON.parse(raw) as {seed:number;savedAt:number};
     return Number.isFinite(data.seed)&&Number.isFinite(data.savedAt)?data:null;
   } catch { return null; }
 }
 function startWorld(seed:number):void {
   const url=new URL(location.href);
   url.searchParams.set('seed',String(Math.floor(seed)));
   url.searchParams.set('play','1');
   url.searchParams.delete('testmode');
   // Use an explicit Pages-safe path so the game reloads beneath the
   // repository subdirectory rather than navigating to the domain root.
   location.assign(url.pathname + url.search + url.hash);
 }
 if(titleScreen) titleScreen.hidden=new URLSearchParams(location.search).get('play')==='1';
 if(continueGameButton) continueGameButton.disabled=!readLastSave();
 document.getElementById('new-game-btn')?.addEventListener('click',(event)=>{
   event.preventDefault();
   const freshSeed = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
   startWorld(freshSeed || 1);
 });
 continueGameButton?.addEventListener('click',()=>{
   const saved=readLastSave();
   if(saved) startWorld(saved.seed);
 });
 document.getElementById('options-btn')?.addEventListener('click',()=>{
   if(optionsPanel) optionsPanel.hidden=false;
 });
 document.getElementById('options-close')?.addEventListener('click',()=>{
   if(optionsPanel) optionsPanel.hidden=true;
 });
 document.getElementById('save-game-btn')?.addEventListener('click',()=>{
   try {
     saveSocietyState();
     saveClockState();
     localStorage.setItem(LAST_SAVE_KEY,JSON.stringify({seed:world.seed,savedAt:Date.now(),version:1}));
     if(saveStatus) saveStatus.textContent='Saved seed, clock, life records, settlement history and construction. Live needs, plants and wildlife are not fully snapshotted yet.';
     if(continueGameButton) continueGameButton.disabled=false;
   } catch {
     if(saveStatus) saveStatus.textContent='Save failed. Check available browser storage.';
   }
 });

document.getElementById('society-btn')?.addEventListener('click', () => {
  if (societyPanel) societyPanel.hidden = !societyPanel.hidden;
  renderSocietyPanel();
});
document.getElementById('society-close')?.addEventListener('click', () => {
  if (societyPanel) societyPanel.hidden = true;
});
document.getElementById('library-btn')?.addEventListener('click',()=>{
  if(libraryPanel)libraryPanel.hidden=!libraryPanel.hidden;
  renderLibraryPanel();
});
document.getElementById('library-close')?.addEventListener('click',()=>{
  if(libraryPanel)libraryPanel.hidden=true;
});
libraryBookSelect?.addEventListener('change',renderLibraryPanel);
document.getElementById('library-study-btn')?.addEventListener('click',()=>{
  const snapshot=socialHistory.snapshot();
  const book=snapshot.books.find(b=>b.id===Number(libraryBookSelect?.value));
  const readerValue=libraryReaderSelect?.value,readerId=Number(readerValue),discoveryId=libraryKnowledgeSelect?.value;
  if(!book||!readerValue||!discoveryId){if(libraryStudyStatus)libraryStudyStatus.textContent='Choose a book, a reader and a topic first.';return;}
  if(!book.knowledgeIds.includes(discoveryId)){if(libraryStudyStatus)libraryStudyStatus.textContent='This book does not contain that recorded topic.';return;}
  const result=people.studyFromBook(readerId,discoveryId,book.site);
  const reader=people.peopleList().find(p=>p.id===readerId);
  let message='Study could not be completed.';
  if(result){
    const topic=snapshot.discoveries.find(d=>d.id===discoveryId)?.name??discoveryId;
    switch(result.status){
      case 'observed':message=`${reader?.name} read about ${topic} and observed the idea. They must experiment to discover it.`;break;
      case 'experimented':message=`${reader?.name} experimented with ${topic}. More study and practice may be needed.`;break;
      case 'discovered':message=`${reader?.name} independently discovered ${topic} from the book.`;break;
      case 'practiced':message=`${reader?.name} practised ${topic}; knowledge is now level ${result.level}.`;break;
      case 'mastered':message=`${reader?.name} mastered ${topic} through study.`;break;
      case 'blocked':message=`Cannot study ${topic}: the reader needs the prerequisite knowledge and must be at the book's settlement.`;break;
      case 'busy':message=`${reader?.name} needs to handle urgent survival needs before studying.`;break;
      case 'already-known':message=`${reader?.name} already knows ${topic} as well as this book can teach it.`;break;
    }
  }
  renderLibraryPanel();
  if(libraryStudyStatus)libraryStudyStatus.textContent=message;
  showEventToast(message);
});
document.getElementById('military-order-btn')?.addEventListener('click', () => {
  const value=militaryCompanySelect?.value;
  if(!value){showEventToast('No military company is available yet');return;}
  const id=Number(value);
  activeCompanyOrderId=activeCompanyOrderId===id?null:id;
  showEventToast(activeCompanyOrderId===null?'Company order cancelled':'Tap the world to set the company rally point');
});
document.getElementById('military-recall-btn')?.addEventListener('click', () => {
  const value=militaryCompanySelect?.value;if(!value)return;
  const id=Number(value);
  const company=society.snapshot().kingdoms.flatMap(k=>k.companies).find(co=>co.id===id);
  if(!company||!society.recallCompany(id)){showEventToast('Company could not be recalled');return;}
  for(const memberId of company.memberIds)people.clearMilitaryPost(memberId);
  activeCompanyOrderId=null;renderSocietyPanel();showEventToast('Company recalled to civilian duties');
});
function renderLibraryPanel():void {
  if(!libraryPanel||libraryPanel.hidden)return;
  const snapshot=socialHistory.snapshot();
  const cultureName=snapshot.culture==='gesture'?'Gestures':snapshot.culture==='language'?'Language':snapshot.culture==='storytelling'?'Storytelling':snapshot.culture==='writing'?'Writing':'Bookmaking';
  if(libraryCulture)libraryCulture.textContent=`Culture: ${cultureName} · ${snapshot.books.length} books · ${snapshot.discoveries.length} discoveries · ${snapshot.rumours.length} oral records`;
  if(libraryBookSelect){
    const selected=libraryBookSelect.value;
    libraryBookSelect.replaceChildren();
    for(const book of snapshot.books){
      const option=document.createElement('option');option.value=String(book.id);
      option.textContent=`${book.title} — ${book.author} (Day ${book.day})`;
      libraryBookSelect.appendChild(option);
    }
    if(!snapshot.books.length){
      const option=document.createElement('option');option.value='';option.textContent='No books written yet';
      libraryBookSelect.appendChild(option);
    }else if(snapshot.books.some(book=>String(book.id)===selected))libraryBookSelect.value=selected;
    else libraryBookSelect.value=String(snapshot.books[snapshot.books.length-1].id);
  }
  const selectedId=Number(libraryBookSelect?.value);
  const book=snapshot.books.find(item=>item.id===selectedId)??snapshot.books[snapshot.books.length-1];
  if(libraryReaderSelect){
    const selectedReader=libraryReaderSelect.value;
    const readers=book?people.peopleList().filter(p=>p.site===book.site&&p.ageDays>=16*120):[];
    libraryReaderSelect.replaceChildren();
    for(const reader of readers){
      const option=document.createElement('option');option.value=String(reader.id);option.textContent=reader.name;
      libraryReaderSelect.appendChild(option);
    }
    if(!readers.length){const option=document.createElement('option');option.value='';option.textContent='No adult readers at this settlement';libraryReaderSelect.appendChild(option);}
    else if(readers.some(p=>String(p.id)===selectedReader))libraryReaderSelect.value=selectedReader;
  }
  if(libraryKnowledgeSelect){
    const selectedKnowledge=libraryKnowledgeSelect.value;
    const ids=book?.knowledgeIds??[];
    libraryKnowledgeSelect.replaceChildren();
    for(const id of ids){
      const option=document.createElement('option');option.value=id;
      option.textContent=snapshot.discoveries.find(d=>d.id===id)?.name??id;
      libraryKnowledgeSelect.appendChild(option);
    }
    if(!ids.length){const option=document.createElement('option');option.value='';option.textContent='No discoveries recorded in this book';libraryKnowledgeSelect.appendChild(option);}
    else if(ids.includes(selectedKnowledge))libraryKnowledgeSelect.value=selectedKnowledge;
  }
  if(libraryStudyButton)libraryStudyButton.disabled=!book||!book.knowledgeIds?.length||!libraryReaderSelect?.value;
  if(libraryStudyStatus&&!book)libraryStudyStatus.textContent='Write a book before studying its recorded topics.';
  if(libraryBookPages)libraryBookPages.textContent=book
    ? `${book.title}\nWritten by ${book.author} · Day ${book.day} · Settlement ${book.site+1}\n\n${book.pages.map((page,index)=>`Page ${index+1}\n${page}`).join('\n\n')}`
    : 'No books have been written yet. As discoveries and important events accumulate, people may develop writing and begin preserving their history here.';
  if(libraryDiscoveries)libraryDiscoveries.textContent=snapshot.discoveries.length
    ? snapshot.discoveries.slice(-14).reverse().map(d=>`• ${d.name} — ${d.stage}; first known by ${d.firstKnownBy} on day ${d.firstKnownDay}; known by ${d.populationKnowing}`).join('\n')
    : 'No discoveries recorded yet. Knowledge spreads as people experiment and teach one another.';
  if(libraryRumours)libraryRumours.textContent=snapshot.rumours.length
    ? snapshot.rumours.slice(-10).reverse().map(r=>`• Day ${r.day}: ${r.subject} — ${r.story} (told by ${r.teller}; accuracy estimate ${r.accuracy}%)`).join('\n')
    : 'No oral stories recorded yet.';
  if(libraryChronicle)libraryChronicle.textContent=snapshot.chronicle.length
    ? snapshot.chronicle.slice(-12).reverse().map(e=>`• Day ${e.day}: ${e.title}\n  ${e.detail}`).join('\n')
    : 'The world has not recorded any major events yet.';
}

function renderSocietyPanel(): void {
  if (!societyReadout) return;
  const snapshot = society.snapshot();
  const mindSnapshot = socialHistory.snapshot();
  const ks = kingdom.snapshot(day, snapshot.kingdoms, []);
  const lines = [
    `Day ${day} · ${snapshot.population} family members · ${snapshot.births} births · ${snapshot.deaths} deaths`,
    '',
    `FAMILIES (${snapshot.families.length})`,
    ...snapshot.families.slice(0, 12).map(f => {
      const living = f.members.filter(m => m.alive);
      const children = living.filter(m => m.role === 'child');
      return `• ${f.name} — ${living.length} living, ${children.length} children · Site ${f.site + 1}`;
    }),
    '',
    `RELATIONSHIPS (${snapshot.relationships.length})`,
    ...(snapshot.relationships.length ? snapshot.relationships.slice(-24).reverse().map(rel => {
      const a = people.peopleList().find(p => p.id === rel.a);
      const b = people.peopleList().find(p => p.id === rel.b);
      const nameA = a ? `${a.name} ${a.surname}` : `Person ${rel.a}`;
      const nameB = b ? `${b.name} ${b.surname}` : `Person ${rel.b}`;
      const status = rel.status === 'married' ? '💍 Married' : rel.status === 'courting' ? '💕 Courting' : rel.status === 'widowed' ? '🕯 Widowed' : 'Separated';
      return `• ${nameA} + ${nameB} — ${status} · affection ${Math.round(rel.affection)} · trust ${Math.round(rel.trust)}`;
    }) : ['No relationships recorded yet. Teenagers can build friendships first; adult courtship takes time.']),
    '',
    `FRIENDSHIPS (${mindSnapshot.friendships.length})`,
    ...(mindSnapshot.friendships.length ? mindSnapshot.friendships.slice(-12).reverse().map(friend => {
      const a=people.peopleList().find(p=>p.id===friend.a),b=people.peopleList().find(p=>p.id===friend.b);
      return `• ${a?.name??`Person ${friend.a}`} + ${b?.name??`Person ${friend.b}`} — ${friend.interactions} shared interactions · affection ${Math.round(friend.affection)} · trust ${Math.round(friend.trust)}`;
    }) : ['Friendships form gradually when people spend time together nearby.']),
    '',
    'HUMAN DEVELOPMENT — WHAT IS MISSING NEXT',
    ...(mindSnapshot.roadmap.length ? mindSnapshot.roadmap.map(step=>`${step.status==='complete'?'✓':step.status==='blocked'?'🔒':'→'} ${step.label} — ${step.status.toUpperCase()} · community level ${step.level} · ${step.detail}`) : ['The first daily thinking and discovery update is being prepared.']),
    '',
    'NPC THOUGHTS',
    ...(mindSnapshot.minds.length ? mindSnapshot.minds.slice(0,6).map(m=>`• ${m.name}: “${m.thought}” Next: ${m.nextStep}${m.blockedReason?` Blocked: ${m.blockedReason}`:''}`) : ['No thoughts recorded yet.']),
    '',
    `KINGDOMS (${snapshot.kingdoms.length})`,
    ...(snapshot.kingdoms.length ? snapshot.kingdoms.map(k =>
      `• ${k.name} — ${k.population} people · ${k.government} · Leader: ${k.leaderName} · ${k.sites.length} settlements · stability ${k.stability}%\n  Culture: ${k.culture} · Territory: ${k.territorySites.length} sites · Levy: ${k.army} · strength ${k.armyStrength.toFixed(1)}\n  Military: ${k.companies.length} companies · training ${k.training}% · readiness ${k.readiness}% · weapons ${k.weaponed}/${k.army} · armour ${k.armoured}/${k.army} · rations ${k.rations} · supply ${k.supply}%\n  Levy members: ${people.peopleList().filter(p=>k.levyIds.includes(p.id)).map(p=>{const d=people.personDetail(p.id);return p.name+' ['+(d?.weapon??'none')+', '+(d?.armor??'none')+']';}).join(', ')||'none'}\n  Companies: ${k.companies.map(co=>co.name+' — '+co.memberIds.map(id=>people.peopleList().find(p=>p.id===id)?.name||id).join(', ')+' · '+co.training+'% trained · morale '+co.morale+' · rations '+co.rations+' · supply '+co.supply+'% · '+co.status+(co.target?' → '+co.target.x+','+co.target.y:'')).join(' | ')||'not yet organised'}\n  Succession: ${k.succession.join(' → ')}`
      + (k.relations.length ? `\n  ${k.relations.map(r => `Realm ${r.kingdomId}: ${r.status} (${r.score})`).join(' · ')}` : '')
    ) : ['No kingdom has formed yet. Settlements need a stable population of at least 18.']),
    '',
    'SETTLEMENTS (Empty Island)',
    ...people.siteList().map((s, i) => {
      const w = people.wallAt(i);
      const castle = people.castleAt(i);
      const tier = people.siteTier(i, day);
      const tierName = tier === 3 ? 'castle town' : tier === 2 ? 'town' : tier === 1 ? 'timber village' : 'camp';
      const roads = people.roadsIn(s.x - 20, s.y - 20, s.x + 20, s.y + 20).length;
      return `• ${s.name ?? `Site ${i + 1}`} — ${tierName} · ${people.peopleList().filter((p) => p.site === i).length} people · wall ${w.built}/${w.total}${w.complete ? ' (complete)' : ''}${castle ? (castle.builtDay !== null ? ` · 🏰 castle (Day ${castle.builtDay})` : ` · 🏰 keep rising (${castle.stone} stone, ${castle.wood} wood delivered)`) : ''}${roads ? ` · ${roads} road tiles nearby` : ''}`;
    }),
    '',
    'CROWN, MARKET & FAITH (Valdrin V3)',
    ...(ks.treasuries.length ? ks.treasuries.map(t => {
      const law = ks.laws.find(l => l.kingdomId === t.kingdomId);
      const faith = ks.faiths.find(f => f.kingdomId === t.kingdomId);
      const unrestV = ks.unrest.find(u => u.kingdomId === t.kingdomId);
      return `• ${t.name} — treasury ${t.coin} coin · tithe ${Math.round((law?.taxRate ?? 0.1) * 100)}% · decree ${law?.decree ?? 'none'}${law && law.decree !== 'none' ? ` (until Day ${law.decreeUntil})` : ''} · burial ${law?.burial ?? 'burn'}\n  Wages: farming ${law?.wages.farming ?? 3} · mining ${law?.wages.mining ?? 1} · smithing ${law?.wages.smithing ?? 2} · wood ${law?.wages.wood ?? 1} · Faith: ${faith?.shares.map(s => `${s.faith} ${s.count}`).join(', ') || 'none yet'} · unrest ${Math.round(unrestV?.value ?? 0)}`;
    }) : ['No realm holds a treasury yet.']),
    ...(ks.markets.length ? [
      'MARKETS (price in coin)',
      ...ks.markets.slice(0, 6).map(m => `• Site ${m.site + 1}: ${m.prices.map(p => `${p.good} ${p.price}c`).join(' · ')}`),
    ] : []),
    ...(ks.plague.length || ks.raids.some(r => r.status !== 'done') || ks.rotSites.length || ks.crimes.length ? [
      'AFFLICTIONS',
      ...ks.plague.map(p => `• Plague: person #${p.id} sick since Day ${p.sinceDay} (Site ${p.site + 1})`),
      ...ks.raids.filter(r => r.status !== 'done').map(r => `• Raid at Site ${r.site + 1}: ${r.status}${r.status === 'marching' ? `, strikes Day ${r.untilDay}` : ''}`),
      ...ks.rotSites.map(r => `• Rot in the granary at Site ${r.site + 1} until Day ${r.untilDay}`),
      ...ks.crimes.slice(-3).map(c => `• ${c.kind} by person #${c.thiefId} — ${c.verdict} (Day ${c.day})`),
    ] : []),
    ...(ks.conquests.length ? [
      'CONQUESTS & REBELLIONS',
      ...ks.conquests.slice(-4).map(c => `• Day ${c.day}: Site ${c.site + 1} — ${c.kind === 'rebellion' ? 'broke away' : `taken by Realm ${c.toKingdom}`}`),
    ] : []),
    '',
    'RECENT FAMILY, KINGDOM & MILITARY HISTORY',
    ...snapshot.events.slice(-6).reverse().map(e => `Day ${e.day}: ${e.title} — ${e.detail}`),
  ];
  societyReadout.textContent = lines.join('\n');
  if(militaryCompanySelect){
    const selected=militaryCompanySelect.value;
    const companies=snapshot.kingdoms.flatMap(k=>k.companies.map(co=>({kingdom:k.name,company:co})));
    militaryCompanySelect.replaceChildren();
    for(const item of companies){
      const option=document.createElement('option');option.value=String(item.company.id);
      option.textContent=`${item.kingdom} — ${item.company.name} (${item.company.status})`;
      militaryCompanySelect.appendChild(option);
    }
    if(!companies.length){
      const option=document.createElement('option');option.value='';option.textContent='No companies formed yet';
      militaryCompanySelect.appendChild(option);
    }else if(companies.some(item=>String(item.company.id)===selected))militaryCompanySelect.value=selected;
  }
}

// — The Chronicle (Valdrin V2): the readable history —
// births, deaths, discoveries, foundings and wars from
// every record the game keeps, plus every life it remembers.
const chroniclePanel = document.getElementById('chronicle-panel') as HTMLElement | null;
const chronicleReadout = document.getElementById('chronicle-readout') as HTMLDivElement | null;
let chroniclePersonId: number | null = null;
document.getElementById('chronicle-btn')?.addEventListener('click', () => {
  if (chroniclePanel) chroniclePanel.hidden = !chroniclePanel.hidden;
  renderChroniclePanel();
});
document.getElementById('chronicle-close')?.addEventListener('click', () => {
  if (chroniclePanel) chroniclePanel.hidden = true;
});
chronicleReadout?.addEventListener('click', (ev) => {
  const target = (ev.target as HTMLElement).closest('[data-person]') as HTMLElement | null;
  if (target) {
    chroniclePersonId = Number(target.dataset.person);
    renderChroniclePanel();
    return;
  }
  const back = (ev.target as HTMLElement).closest('[data-back]') as HTMLElement | null;
  if (back) {
    chroniclePersonId = null;
    renderChroniclePanel();
  }
});

/** All chronicle entries from every record, newest first,
 * deduped — society events are also fed into the
 * civilization and social-history chronicles, so the same
 * event appears in three places; the merge keeps one copy
 * (society's detail wins, it is listed first). */
function mergedChronicle(): Array<{ day: number; title: string; detail: string }> {
  const seen = new Set<string>();
  const out: Array<{ day: number; title: string; detail: string }> = [];
  const push = (dayN: number, title: string, detail: string) => {
    const k = `${dayN}|${title}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ day: dayN, title, detail });
  };
  for (const e of society.snapshot().events) push(e.day, e.title, e.detail);
  for (const c of socialHistory.snapshot().chronicle) push(c.day, c.title, c.detail);
  for (const c of civilization.snapshot().chronicle) push(c.day, c.title, c.detail);
  return out.sort((a, b) => b.day - a.day);
}

/** The arc (Empty Island): the settlement's story as one
 * line — landing → fire → grave → leader → challenge →
 * camps → people → kingdoms → empire. Each stage is the
 * earliest chronicle event that marks it, in day order;
 * a stage that has not happened yet is absent. */
function arcEvents(): Array<{ stage: string; day: number; title: string; detail: string }> {
  const stages: Array<{ stage: string; day: number; title: string; detail: string }> = [];
  const societyEvents = society.snapshot().events;
  const merged = mergedChronicle().slice().sort((a, b) => a.day - b.day);
  const firstMerged = (pred: (e: { day: number; title: string; detail: string }) => boolean) => merged.find(pred);
  const firstSociety = (kind: string) => societyEvents.find((e) => e.kind === kind);
  const landing = firstSociety('landing');
  if (landing) stages.push({ stage: 'landing', day: landing.day, title: landing.title, detail: landing.detail });
  const fireDisc = firstMerged((e) => e.title === 'Discovery: Fire');
  const firstFire = people.firesList().slice().sort((a, b) => (a.day ?? 1) - (b.day ?? 1))[0];
  const fireDay = Math.min(
    fireDisc ? fireDisc.day : Infinity,
    firstFire ? (firstFire.day ?? 1) : Infinity,
  );
  if (fireDay !== Infinity) {
    stages.push({ stage: 'fire', day: fireDay,
      title: fireDisc ? fireDisc.title : 'The first fire',
      detail: fireDisc ? fireDisc.detail : 'The first campfire is built on the beach — warmth and light against the dark.' });
  }
  const grave = firstSociety('burial');
  if (grave) stages.push({ stage: 'grave', day: grave.day, title: grave.title, detail: grave.detail });
  const leader = firstSociety('kingdom');
  if (leader) stages.push({ stage: 'leader', day: leader.day, title: leader.title, detail: leader.detail });
  const challenge = firstSociety('challenge');
  if (challenge) stages.push({ stage: 'challenge', day: challenge.day, title: challenge.title, detail: challenge.detail });
  const camps = firstSociety('expansion');
  if (camps) stages.push({ stage: 'camps', day: camps.day, title: camps.title, detail: camps.detail });
  const firstBorn = firstSociety('birth');
  if (firstBorn) stages.push({ stage: 'people', day: firstBorn.day, title: firstBorn.title, detail: firstBorn.detail });
  const kingdoms = societyEvents.find((e) => e.kind === 'kingdom' && e.title.includes('becomes a kingdom'));
  if (kingdoms) stages.push({ stage: 'kingdoms', day: kingdoms.day, title: kingdoms.title, detail: kingdoms.detail });
  const empire = firstSociety('empire');
  if (empire) stages.push({ stage: 'empire', day: empire.day, title: empire.title, detail: empire.detail });
  return stages.sort((a, b) => a.day - b.day);
}

function renderChroniclePanel(): void {
  if (!chronicleReadout) return;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lives = people.lifeRecords();
  const aliveIds = new Set(people.peopleList().map((p) => p.id));
  const nameOf = (id: number) => {
    const r = lives.find((l) => l.id === id);
    return r ? `${r.name} ${r.surname}` : `#${id}`;
  };
  if (chroniclePersonId !== null) {
    const rec = lives.find((l) => l.id === chroniclePersonId);
    if (!rec) {
      chroniclePersonId = null;
      renderChroniclePanel();
      return;
    }
    const siteName = people.siteList()[rec.birthSite]?.name ?? `Site ${rec.birthSite + 1}`;
    const fate = rec.deathDay !== null
      ? `Died Day ${rec.deathDay} — ${esc(rec.deathCause ?? '')}`
      : aliveIds.has(rec.id)
        ? `Alive — ${Math.floor((people.personDetail(rec.id)?.ageDays ?? 0) / 120)} years old`
        : 'Fate unknown after the last session';
    chronicleReadout.innerHTML = [
      `<h4>${esc(rec.name)} ${esc(rec.surname)} — ${rec.race === 'elf' ? '🧝 Elf' : '🧑 Human'}</h4>`,
      `<p>Born Day ${rec.birthDay} at ${esc(siteName)}</p>`,
      `<p>Parents: ${rec.motherId !== null ? esc(nameOf(rec.motherId)) : '—'} &amp; ${rec.fatherId !== null ? esc(nameOf(rec.fatherId)) : '—'}</p>`,
      `<p>Partner: ${rec.partnerId !== null ? esc(nameOf(rec.partnerId)) : 'none'}</p>`,
      `<p>Children: ${rec.children.map((c) => esc(nameOf(c))).join(', ') || 'none'}</p>`,
      `<p>Jobs: ${rec.jobs.map((j) => `${esc(j.profession)} (Day ${j.day})`).join(', ') || 'no trade yet'}</p>`,
      `<p>Discoveries: ${rec.discoveries.map((k) => `${esc(k.name)} (Day ${k.day})`).join(', ') || 'none yet'}</p>`,
      `<p>Goals completed: ${rec.goals.map((g) => `${esc(g.kind)} (Day ${g.day})`).join(', ') || 'none yet'}</p>`,
      `<p>${fate}</p>`,
      `<button data-back>← Back to the chronicle</button>`,
    ].join('');
    return;
  }
  const entries = mergedChronicle();
  const arc = arcEvents();
  chronicleReadout.innerHTML = [
    `<p>Day ${day} · ${lives.length} lives remembered · ${entries.length} events recorded</p>`,
    // The arc (Empty Island): the settlement's story as
    // one line — landing → fire → grave → leader →
    // challenge → camps → people → kingdoms → empire.
    '<h4>The Story So Far</h4>',
    ...(arc.length
      ? arc.map((s) => `<p>Day ${s.day}: <b>${esc(s.title)}</b> — ${esc(s.detail)}</p>`)
      : ['<p>The story has only just begun — the landing is still being written.</p>']),
    '<h4>History</h4>',
    ...(entries.length
      ? entries.slice(0, 40).map((e) => `<p>Day ${e.day}: <b>${esc(e.title)}</b> — ${esc(e.detail)}</p>`)
      : ['<p>Nothing has happened yet — the first days are still being written.</p>']),
    '<h4>Lives</h4>',
    ...lives.map((r) => {
      const fate = r.deathDay !== null ? `d. Day ${r.deathDay} (${esc(r.deathCause ?? '')})`
        : aliveIds.has(r.id) ? 'alive' : 'remembered';
      return `<p><button data-person="${r.id}">${esc(r.name)} ${esc(r.surname)}</button> ${r.race === 'elf' ? '🧝' : '🧑'} · b. Day ${r.birthDay} · ${fate}</p>`;
    }),
  ].join('');
}

// — Evolution & Timeline (Specieon): the branching tree
// of plant variants, and the deep-time scrubber. —
const evolutionPanel = document.getElementById('evolution-panel') as HTMLElement | null;
const evolutionReadout = document.getElementById('evolution-readout') as HTMLDivElement | null;
document.getElementById('evolution-btn')?.addEventListener('click', () => {
  if (evolutionPanel) evolutionPanel.hidden = !evolutionPanel.hidden;
  renderEvolutionPanel();
});
document.getElementById('evolution-close')?.addEventListener('click', () => {
  if (evolutionPanel) evolutionPanel.hidden = true;
});
function renderEvolutionPanel(): void {
  if (!evolutionReadout) return;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const tree = sim.evolutionTree();
  const counts = sim.variantCounts();
  const total = Object.values(counts).reduce((n, c) => n + c, 0);
  if (tree.length === 0) {
    evolutionReadout.innerHTML = '<p>No plant has diverged yet.</p><p>When a tree is cut off from its own kind on a small island — colder than its species likes — it adapts over two years and seeds a new variant. The tree below grows here, branch by branch.</p>';
    return;
  }
  const lines: string[] = [
    `<p>${total} variant plant${total === 1 ? '' : 's'} growing across ${tree.length} species.</p>`,
  ];
  for (const { species, variants } of tree) {
    lines.push(`<h4>${esc(species)}</h4>`);
    const roots = variants.filter((v) => v.parentId === null);
    const renderNode = (v: (typeof variants)[number], depth: number): void => {
      const n = counts[v.id] ?? 0;
      const shifts: string[] = [];
      if (v.tempShift < -0.005) shifts.push(`cold floor ${v.tempShift.toFixed(3)}°C`);
      if (v.droughtShift > 0.005) shifts.push(`drought line −${v.droughtShift.toFixed(3)}`);
      lines.push(`<p>${'&nbsp;'.repeat(depth * 4)}${depth > 0 ? '↳ ' : ''}<b>${esc(v.label)}</b> — born Day ${v.bornDay} (Year ${Math.floor((v.bornDay - 1) / 120) + 1})${shifts.length ? ` · ${shifts.join(', ')}` : ''} · ${n} growing</p>`);
      // Children are linked by parentId on the flat list —
      // the tree renders to any depth.
      for (const child of variants.filter((c) => c.parentId === v.id)) renderNode(child, depth + 1);
    };
    for (const r of roots) renderNode(r, 0);
  }
  // Settlement divergence, in one line: the dialects the
  // cut-off settlements have grown (the Chronicle tells
  // the full story).
  const dialects = [...society.dialectsMap().entries()];
  if (dialects.length > 0) {
    lines.push('<h4>Settlements</h4>');
    for (const [site, name] of dialects) {
      const siteName = people.siteList()[site]?.name ?? `Settlement ${site + 1}`;
      lines.push(`<p>${esc(siteName)} now speaks ${esc(name)}.</p>`);
    }
  }
  evolutionReadout.innerHTML = lines.join('');
}

const timelinePanel = document.getElementById('timeline-panel') as HTMLElement | null;
const timelineReadout = document.getElementById('timeline-readout') as HTMLDivElement | null;
const timelineSlider = document.getElementById('timeline-slider') as HTMLInputElement | null;
const timelineNow = document.getElementById('timeline-now') as HTMLSpanElement | null;
document.getElementById('timeline-btn')?.addEventListener('click', () => {
  if (timelinePanel) timelinePanel.hidden = !timelinePanel.hidden;
  renderTimelinePanel();
});
document.getElementById('timeline-close')?.addEventListener('click', () => {
  if (timelinePanel) timelinePanel.hidden = true;
});
document.getElementById('timeline-return')?.addEventListener('click', () => {
  timelineReturn();
});
timelineSlider?.addEventListener('input', () => {
  timelineScrub(Number(timelineSlider.value));
});
function renderTimelinePanel(): void {
  const info = timelineInfo();
  if (timelineSlider) {
    timelineSlider.max = String(Math.max(1, info.liveYear));
    timelineSlider.value = String(info.year);
  }
  if (timelineNow) timelineNow.textContent = `Now: Year ${info.liveYear}`;
  if (timelineReadout) {
    timelineReadout.textContent = info.scrubYear === null
      ? `Year ${info.liveYear} — the present day.`
      : `Year ${info.scrubYear} — the land as it was, ${info.liveYear - info.scrubYear} year${info.liveYear - info.scrubYear === 1 ? '' : 's'} ago.`;
  }
}

// — Society save/load (Valdrin V2): families, kingdoms,
// life records and chronicle events persist per seed in
// localStorage, and come back when the same seed loads.
// Disabled in testmode so probes stay deterministic;
// the hooks below let the probe drive a round-trip explicitly.
const SOCIETY_SAVE_KEY = (seed: number) => `longrun-society-v1:${seed}`;
function societySavePayload(): { seed: number; day: number; society: SocietySave; lives: LifeRecord[]; construction?: InfrastructureProject[]; kingdom?: KingdomSave; social: SocialSave } {
  const perPerson = {
    faith: people.peopleList().filter((p) => p.faith !== null).map((p) => [p.id, p.faith!] as [number, NonNullable<typeof p.faith>]),
    coin: people.peopleList().filter((p) => p.coin > 0).map((p) => [p.id, p.coin] as [number, number]),
    jailed: people.peopleList().filter((p) => p.jailedUntil > 0).map((p) => [p.id, p.jailedUntil] as [number, number]),
    special: people.peopleList().filter((p) => p.special.length).map((p) => [p.id, [...p.special]] as [number, string[]]),
  };
  return { seed: world.seed, day, society: society.serialize(), lives: people.serializeLives(), construction: people.serializeConstruction(), kingdom: kingdom.serialize(perPerson), social: socialHistory.serialize() };
}
function saveSocietyState(): void {
  if (testMode) return;
  try {
    localStorage.setItem(SOCIETY_SAVE_KEY(world.seed), JSON.stringify(societySavePayload()));
  } catch { /* storage unavailable — play continues without persistence */ }
}
function restoreSocietyState(data: { seed: number; day: number; society: SocietySave; lives: LifeRecord[]; construction?: InfrastructureProject[]; kingdom?: KingdomSave; social?: SocialSave }): boolean {
  if (!data || data.seed !== world.seed || !data.society || !Array.isArray(data.lives)) return false;
  people.restoreLives(data.lives);
  if (Array.isArray(data.construction)) people.restoreConstruction(data.construction);
  society.restore(data.society, new Set(people.peopleList().map((p) => p.id)), day, societyNotify);
  // Books, the discovery register and rumours come back
  // with the world (NPC mind wiring). Saves written
  // before this layer was persisted have no `social`
  // field — restore() starts it fresh and empty.
  socialHistory.restore(data.social);
  // Kingdom state (Valdrin V3): treasuries, laws, plague,
  // raids, rot and the per-person faith/coin/jail state.
  // Saves written before V3 have no kingdom field — the
  // layer starts fresh and the people keep their lives.
  const kp = kingdom.restore(data.kingdom);
  for (const [id, faith] of kp.faith) people.setFaith(id, faith);
  for (const [id, coin] of kp.coin) people.addCoin(id, coin);
  for (const [id, untilDay] of kp.jailed) people.jailPerson(id, untilDay);
  // Special traits (WorldBox traits): carried traits come
  // back with the person — they follow the person, not
  // the site they lived in.
  for (const [id, special] of kp.special) people.setSpecial(id, special as SpecialTraitId[]);
  return true;
}
function loadSocietyState(): boolean {
  if (testMode) return false;
  try {
    const raw = localStorage.getItem(SOCIETY_SAVE_KEY(world.seed));
    if (!raw) return false;
    return restoreSocietyState(JSON.parse(raw));
  } catch { return false; }
}
// The clock is saved separately from the society ledger. At 1×,
// elapsed real time advances the world at exactly one in-game
// minute per real minute, including while the page is closed.
const CLOCK_SAVE_KEY = (seed:number) => `longrun-clock-v1:${seed}`;
function saveClockState():void {
  if(testMode)return;
  try{localStorage.setItem(CLOCK_SAVE_KEY(world.seed),JSON.stringify({day,minutes:minutesOfDay,savedAt:Date.now(),multiplier:TIME_MULTIPLIERS[timeSpeedIdx]}));}catch{/* storage unavailable */}
}
function restoreClockState():boolean {
  if(testMode)return false;
  try{
    const raw=localStorage.getItem(CLOCK_SAVE_KEY(world.seed));if(!raw)return false;
    const saved=JSON.parse(raw) as {day:number;minutes:number;savedAt:number;multiplier:number};
    if(!Number.isFinite(saved.day)||!Number.isFinite(saved.minutes)||!Number.isFinite(saved.savedAt))return false;
    const multiplier=TIME_MULTIPLIERS.includes(saved.multiplier)?saved.multiplier:1;
    const elapsedSeconds=Math.max(0,(Date.now()-saved.savedAt)/1000);
    const elapsedGameMinutes=elapsedSeconds*(multiplier/60);
    const total=(Math.max(1,Math.floor(saved.day))-1)*MINUTES_PER_DAY+Math.max(0,saved.minutes)+elapsedGameMinutes;
    day=Math.floor(total/MINUTES_PER_DAY)+1;minutesOfDay=total%MINUTES_PER_DAY;
    const idx=TIME_MULTIPLIERS.indexOf(multiplier);if(idx>=0)timeSpeedIdx=idx;
    setSeasonValue(seasonOfDay(day));world.setYears(yearOfDay(day));updateClockText();
    return true;
  }catch{return false;}
}
document.getElementById('god-tools-btn')?.addEventListener('click', () => {
  if (godToolsPanel) godToolsPanel.hidden = !godToolsPanel.hidden;
});
document.querySelectorAll<HTMLButtonElement>('[data-god-power]').forEach((button) => {
  button.addEventListener('click', () => {
    activeAnimalSpawn = null;
    document.querySelectorAll('[data-animal-spawn]').forEach((el) => el.classList.remove('active'));
    const power = button.dataset.godPower as typeof activeGodPower;
    activeGodPower = activeGodPower === power ? null : power;
    document.querySelectorAll('[data-god-power]').forEach((el) => el.classList.toggle('active', (el as HTMLButtonElement).dataset.godPower === activeGodPower));
    showEventToast(activeGodPower ? `Choose a place to use ${activeGodPower}` : 'God tool deselected');
  });
});
document.querySelectorAll<HTMLButtonElement>('[data-animal-spawn]').forEach((button) => {
  button.addEventListener('click', () => {
    activeGodPower = null;
    document.querySelectorAll('[data-god-power]').forEach((el) => el.classList.remove('active'));
    const species = button.dataset.animalSpawn as AnimalSpecies;
    activeAnimalSpawn = activeAnimalSpawn === species ? null : species;
    document.querySelectorAll('[data-animal-spawn]').forEach((el) => el.classList.toggle('active', (el as HTMLButtonElement).dataset.animalSpawn === activeAnimalSpawn));
    showEventToast(activeAnimalSpawn ? `Tap land or water to spawn ${activeAnimalSpawn}` : 'Creature placement cancelled');
  });
});
function orderCompanyAt(clientX:number,clientY:number):boolean {
  if(activeCompanyOrderId===null)return false;
  if(zoom<PLANET_ZOOM){showEventToast('Zoom in to place a company rally point');return true;}
  const rect=gameCanvas.getBoundingClientRect();
  const sx=(clientX-rect.left)*(viewW/rect.width),sy=(clientY-rect.top)*(viewH/rect.height);
  const x=Math.floor(camera.x+(sx-viewW/2)/(TILE*zoom));
  const y=Math.floor(camera.y+(sy-viewH/2)/(TILE*zoom));
  const id=activeCompanyOrderId;activeCompanyOrderId=null;
  const ok=society.orderCompany(id,x,y);
  if(ok)showEventToast(`Company ordered to rally at ${x}, ${y}`);
  else showEventToast('Company order failed — choose an existing company');
  renderSocietyPanel();return true;
}

function useGodPowerAt(clientX: number, clientY: number): boolean {
  if ((!activeGodPower && !activeAnimalSpawn) || zoom < PLANET_ZOOM) return false;
  const rect = gameCanvas.getBoundingClientRect();
  const sx = (clientX - rect.left) * (viewW / rect.width);
  const sy = (clientY - rect.top) * (viewH / rect.height);
  const x = Math.floor(camera.x + (sx - viewW / 2) / (TILE * zoom));
  const y = Math.floor(camera.y + (sy - viewH / 2) / (TILE * zoom));
  if (activeAnimalSpawn) {
    const created = wildlife.spawn(activeAnimalSpawn, x, y);
    showEventToast(created ? `Spawned ${activeAnimalSpawn} at ${x}, ${y}` : `${activeAnimalSpawn} cannot live on this terrain`);
    return true;
  }
  let result = true;
  switch (activeGodPower) {
    case 'rain': disasters.forceRain(x, y); break;
    case 'fire': result = disasters.forceFire(x, y) !== null; break;
    case 'tornado': disasters.forceTornado(x, y, minutesOfDay); break;
    case 'volcano': disasters.forceEruption(x, y); break;
    case 'tsunami': result = disasters.forceTsunami(x, y) !== null; break;
    case 'quake': disasters.forceQuake(x, y); break;
    case 'mudslide': result = disasters.forceMudslide(x, y) !== null; break;
  }
  if (!result) showEventToast(`No suitable terrain nearby for ${activeGodPower}`);
  else showEventToast(`${activeGodPower} unleashed at ${x}, ${y}`);
  return true;
}


// — Valdrin placements: ships use natural water routes. Civic
// infrastructure is not inferred from terrain or settlement size;
// bridges, docks, markets, mills and lights require completed NPC
// construction jobs and consumed materials. —
interface ValdrinPlacements {
  routes: ShipRoute[];
  bridges: Bridge[];
  piers: Array<{ x: number; y: number; dx: number; dy: number; len: number; site: number }>;
  windmills: Array<{ x: number; y: number; site: number }>;
  stalls: Array<{ x: number; y: number; site: number; awning: 'red' | 'blue' }>;
  torches: Array<{ x: number; y: number; site: number }>;
  /** The beached founding boat (Empty Island). */
  boat: BeachedBoat | null;
}
let valdrinCache: { key: string; placements: ValdrinPlacements } | null = null;
function valdrinPlacements(): ValdrinPlacements {
  const sites = people.siteList();
  const huts = people.hutsList();
  const fields = people.farmSummary().fields;
  const hutCounts = sites.map((_, i) => huts.filter((h) => h.site === i).length);
  const key = [
    world.seed,
    sites.map((s) => `${s.x},${s.y}`).join(';'),
    hutCounts.join(','),
    fields.map((f) => `${f.site}:${f.tiles.length}`).join(';'),
    people.infrastructureProjects().map(q=>`${q.id}:${q.phase}:${q.workDone}:${q.woodDelivered}:${q.stoneDelivered}`).join(';'),
  ].join('|');
  if (valdrinCache && valdrinCache.key === key) return valdrinCache.placements;
  const placements: ValdrinPlacements = {
    // A route becomes active only after a resident-led ship project
    // has completed. Natural water alone never creates a vessel.
    routes: shipRoutes(world, sites, [...new Set(people.infrastructureProjects().filter(q => q.kind === 'ship' && q.phase === 'completed').map(q => q.site))]),
    bridges: [...bridgeSites(world, sites), ...people.infrastructureProjects().filter(q=>q.kind==='bridge'&&q.phase==='completed').map(q=>({x:q.x,y:q.y,dx:q.dx,dy:q.dy,kind:'wood' as const,site:q.site}))],
    piers: [...pierSites(world, sites), ...people.infrastructureProjects().filter(q=>q.kind==='dock'&&q.phase==='completed').map(q=>({x:q.x,y:q.y,dx:q.dx,dy:q.dy,len:q.len,site:q.site}))],
    windmills: windmillSites(world, sites, fields),
    stalls: stallSites(sites, hutCounts),
    torches: torchSites(sites),
    boat: beachedBoat(world, sites),
  };
  valdrinCache = { key, placements };
  return placements;
}

// — Zoom: 0.02x (the planet) to 5x (ground detail). The
// world is drawn at TILE * zoom screen pixels per tile; the
// chunk canvases blit with smoothing off, so zooming in shows
// chunky pixel art instead of a blur. Below 0.25x the far view
// takes over (one coarse canvas, one pixel per tile) because
// the chunk cache cannot hold the screen at that scale, and
// below 0.1x the flat world curves away into the planet. —
let zoom = 1;
const ZOOM_MIN = 0.005;
const ZOOM_MAX = 5;
/** Below this zoom the flat world is replaced by the planet. */
const PLANET_ZOOM = 0.1;

/** Set the zoom, keeping the world point under the focus
 * (screen px) stable. */
function setZoom(z: number, focusX = viewW / 2, focusY = viewH / 2): void {
  const nz = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
  if (nz === zoom) return;
  if (hexMode && zoom >= PLANET_ZOOM) {
    // Keep the focus tile under the focus point through the
    // rotated, squashed hex projection: invert the projection
    // at the old zoom, then solve for the camera that puts
    // that tile under the same screen point at the new zoom.
    const t = hexScreenToTile(focusX, focusY, hexView());
    zoom = nz;
    const size = hexSize(zoom);
    const rot = (hexRotDeg * Math.PI) / 180;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const rx = focusX - viewW / 2;
    const ry = (focusY - viewH / 2) / HEX_SQUASH;
    const dx = rx * cos + ry * sin;
    const dy = -rx * sin + ry * cos;
    const tp = axialToPlane(t.x, t.y, size);
    const cp = planeToAxial(tp.x - dx, tp.y - dy, size);
    camera.x = cp.q;
    camera.y = cp.r;
    return;
  }
  const wx = camera.x + (focusX - viewW / 2) / (TILE * zoom);
  const wy = camera.y + (focusY - viewH / 2) / (TILE * zoom);
  zoom = nz;
  camera.x = wx - (focusX - viewW / 2) / (TILE * zoom);
  camera.y = wy - (focusY - viewH / 2) / (TILE * zoom);
}

// Animation clock (seconds) — water glints drift with it.
let animTime = 0;

// — Wind: one coherent field for the world, from src/wind.ts.
// A test override (setWind/clearWind) pins it for the probe;
// normal play never sets it, so the live wind is always the
// seeded field at the animation clock.
let windOverride: Wind | null = null;
function windNow(): Wind {
  return windOverride ?? windAt(world.seed, animTime);
}

// — Time: a 24-hour clock. Day 1 starts at noon so the world
// boots in full daylight. Time advances while the game runs;
// the time button cycles 1x / 6x / 24x / paused. Seasons advance
// automatically every 30 days; the season button stays a manual
// override. The clock never touches world data.
let day = 1;
let minutesOfDay = 12 * 60;
// One real hour is one in-game hour at 1×. Faster modes are
// explicit 6× / 24× accelerators; pause remains a true pause.
const TIME_MULTIPLIERS = [1, 6, 24, 0];
const TIME_SPEEDS = TIME_MULTIPLIERS.map(multiplier => multiplier / 60); // game-minutes per real second
let timeSpeedIdx = 0;
let lastClockText = '';

function updateClock(dt: number): void {
  const speed = TIME_SPEEDS[timeSpeedIdx];
  if (speed === 0) return;
  minutesOfDay += dt * speed;
  while (minutesOfDay >= MINUTES_PER_DAY) {
    minutesOfDay -= MINUTES_PER_DAY;
    day++;
    // A new season every 30 days.
    if (day > 1 && (day - 1) % DAYS_PER_SEASON === 0) {
      setSeasonValue(season + 1);
    }
  }
  // The plates drift with the years: a year boundary re-times
  // the elevation field (setYears is a no-op in between).
  world.setYears(yearOfDay(day));
  noteYearChange();
}

/** The top calendar bar — the one HUD readout for time, all
 * driven by the one world clock. Time (HH:MM with a sun/moon
 * glyph), date (day + year), season (name + icon, tap to
 * cycle), and the time-speed control read as one unit. The
 * date and year derive from the day count (see time.ts);
 * the season shown is the RENDERED season, which tracks the
 * day count until a manual tap — so bar and world can never
 * disagree. One combined string is cached so the DOM is only
 * touched when something actually changes. */
const calTimeEl = document.getElementById('cal-time') as HTMLSpanElement;
const calDateEl = document.getElementById('cal-date') as HTMLSpanElement;

function updateClockText(): void {
  const phase = phaseAt(minutesOfDay);
  const glyph = phase === 'night' ? '🌙' : phase === 'day' ? '☀️' : '🌅';
  const m = ((Math.floor(minutesOfDay) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const timeText = `${glyph} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const dateText = `Day ${day} · Year ${yearOfDay(day)}`;
  const seasonText = `${SEASON_ICONS[season]} ${SEASON_NAMES[season]}`;
  const text = `${timeText}|${dateText}|${seasonText}`;
  if (text !== lastClockText) {
    lastClockText = text;
    if (calTimeEl) calTimeEl.textContent = timeText;
    if (calDateEl) calDateEl.textContent = dateText;
    seasonBtn.textContent = seasonText;
  }
}

const gameCanvas = document.getElementById('game') as HTMLCanvasElement;
const gameCtx = gameCanvas.getContext('2d')!;
const miniCanvas = document.getElementById('minimap') as HTMLCanvasElement;
const miniCtx = miniCanvas.getContext('2d')!;
const mapPanel = document.getElementById('map-panel') as HTMLDivElement;
const mapCanvas = document.getElementById('map-canvas') as HTMLCanvasElement;
const mapCtx = mapCanvas.getContext('2d')!;
const mapLegend = document.getElementById('map-legend') as HTMLDivElement;
const mapInfo = document.getElementById('map-info') as HTMLParagraphElement;
const elementsBtn = document.getElementById('elements-btn') as HTMLButtonElement;
const elementsHudBtn = document.getElementById('elements-hud-btn') as HTMLButtonElement;
const globeBtn = document.getElementById('globe-btn') as HTMLButtonElement;
const mapTitle = document.getElementById('map-title') as HTMLHeadingElement;
const seedLabel = document.getElementById('seed-label') as HTMLDivElement;
const seasonBtn = document.getElementById('season-btn') as HTMLButtonElement;
const timeBtn = document.getElementById('time-btn') as HTMLButtonElement;

function cycleTimeSpeed(): void {
  timeSpeedIdx = (timeSpeedIdx + 1) % TIME_SPEEDS.length;
  const multiplier = TIME_MULTIPLIERS[timeSpeedIdx];
  timeBtn.textContent = multiplier === 0 ? '⏸ Paused' : `⏱ ${multiplier}×`;
}
timeBtn?.addEventListener('click', cycleTimeSpeed);
document.getElementById('zoom-in')?.addEventListener('click', () => setZoom(zoom * 1.25));
document.getElementById('zoom-out')?.addEventListener('click', () => setZoom(zoom / 1.25));

// The Elements overlay on the world map: deposits as coloured
// dots (colour = periodic-table category). Off by default.
let showElements = false;
let mapGeom = { ox: 0, oy: 0, scale: 2, tiles: 0 };

let viewW = 0;
let viewH = 0;
let dpr = 1;

function resize(): void {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  gameCanvas.width = Math.round(viewW * dpr);
  gameCanvas.height = Math.round(viewH * dpr);
  gameCanvas.style.width = `${viewW}px`;
  gameCanvas.style.height = `${viewH}px`;
  gameCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

function showSeed(): void {
  // Keep the world-generation readout neutral: geography is
  // unnamed until people establish and name real settlements.
  seedLabel.textContent = `Seed ${world.seed} — ${SEASON_NAMES[season]} — drag to pan`;
  // The season in the footer and the season in the top bar
  // both read the same `season` variable (the bar is updated
  // by updateClockText every frame), so they cannot disagree.
}
// Warm the place-name grid shortly after boot, off the first
// frame, so opening the map or crossing a chunk never pays
// the one-time build cost mid-interaction. Re-scheduled on
// every setSeed, since that builds a fresh Names.
function scheduleWarmup(): void {
  setTimeout(() => {
    names.warmup();
    showSeed();
  }, 300);
}
scheduleWarmup();

// — Camera: drag to pan, WASD/arrows held to pan. —

const keys = new Set<string>();
window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  keys.add(e.key.toLowerCase());
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

const pointers = new Map<number, { x: number; y: number }>();
let pinchDist = 0;
let dragging = false;
let dragLast = { x: 0, y: 0 };
// Recent camera samples while dragging, for the planet's
// flick inertia: the velocity at release is the camera's
// movement over the last ~250ms of the drag.
let dragSamples: Array<{ x: number; y: number; t: number }> = [];
// The drag's first sample, kept apart from the sliding
// window above: if event delivery is sparse (a slow device,
// a busy frame) the window can hold too little to measure,
// and the whole-drag average is the fallback.
let dragStartSample: { x: number; y: number; t: number } | null = null;
// Tap vs drag: a planet tap only counts if the pointer barely
// moved since pointerdown, so panning the planet never also
// jumps the camera to the release point.
let downPos = { x: 0, y: 0 };
let dragMoved = false;
gameCanvas.addEventListener('pointerdown', (e) => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  gameCanvas.setPointerCapture(e.pointerId);
  if (pointers.size === 2) {
    // Pinch starts: stop the drag, measure the span.
    dragging = false;
    const [a, b] = [...pointers.values()];
    pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
  } else if (pointers.size === 1) {
    dragging = true;
    dragLast = { x: e.clientX, y: e.clientY };
    downPos = { x: e.clientX, y: e.clientY };
    dragMoved = false;
    planetVel = { x: 0, y: 0 };
    dragSamples = [{ x: camera.x, y: camera.y, t: performance.now() }];
    dragStartSample = dragSamples[0];
  }
});
gameCanvas.addEventListener('pointermove', (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchDist > 0 && dist > 0) {
      setZoom(zoom * (dist / pinchDist), (a.x + b.x) / 2, (a.y + b.y) / 2);
    }
    pinchDist = dist;
    return;
  }
  if (!dragging) return;
  if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) dragMoved = true;
  if (hexMode && zoom >= PLANET_ZOOM) {
    const d = hexScreenDeltaToTile(e.clientX - dragLast.x, e.clientY - dragLast.y, hexView());
    camera.x -= d.x;
    camera.y -= d.y;
  } else {
    camera.x -= (e.clientX - dragLast.x) / (TILE * zoom);
    camera.y -= (e.clientY - dragLast.y) / (TILE * zoom);
  }
  dragLast = { x: e.clientX, y: e.clientY };
  // Sampled on the EVENT timestamp, not handler time: a
  // bake can block the main thread mid-drag and the queued
  // moves then fire in a burst — handler times would
  // compress the window and read the flick far too slow.
  const evMs = e.timeStamp;
  dragSamples.push({ x: camera.x, y: camera.y, t: evMs });
  while (dragSamples.length > 2 && evMs - dragSamples[0].t > 250) dragSamples.shift();
});
function endPointer(e: PointerEvent): void {
  const wasLast = pointers.size === 1;
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchDist = 0;
  if (pointers.size === 0) dragging = false;
  if (wasLast && !dragMoved) {
    if(activeCompanyOrderId!==null) orderCompanyAt(e.clientX,e.clientY);
    else if (!useGodPowerAt(e.clientX, e.clientY)) planetTap(e.clientX, e.clientY);
  }
  // A flick on the planet keeps it spinning: the release
  // velocity is the camera's movement over the drag's last
  // 250ms, capped so a wild flick stays sane. Flat view
  // keeps its old feel — no inertia there. If the window
  // holds too little to measure (sparse event delivery on a
  // slow device or a busy frame), fall back to the whole
  // drag's average — a real flick still reads as one.
  if (wasLast && dragMoved && zoom < PLANET_ZOOM) {
    let a: { x: number; y: number; t: number } | null = null;
    let b: { x: number; y: number; t: number } | null = null;
    if (dragSamples.length >= 2) {
      const dtS = (dragSamples[dragSamples.length - 1].t - dragSamples[0].t) / 1000;
      if (dtS > 0.05) { a = dragSamples[0]; b = dragSamples[dragSamples.length - 1]; }
    }
    if (!a && dragStartSample && dragSamples.length >= 1) {
      const last = dragSamples[dragSamples.length - 1];
      if ((last.t - dragStartSample.t) / 1000 > 0.05) { a = dragStartSample; b = last; }
    }
    if (a && b) {
      const dtS = (b.t - a.t) / 1000;
      let vx = (b.x - a.x) / dtS;
      let vy = (b.y - a.y) / dtS;
      const sp = Math.hypot(vx, vy);
      if (sp > 1500) {
        vx = (vx / sp) * 1500;
        vy = (vy / sp) * 1500;
      }
      planetVel = { x: vx, y: vy };
    }
  }
}
gameCanvas.addEventListener('pointerup', endPointer);
gameCanvas.addEventListener('pointercancel', endPointer);
// Wheel zooms toward the cursor (desktop).
gameCanvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    setZoom(zoom * Math.exp(-e.deltaY * 0.0012), e.clientX, e.clientY);
  },
  { passive: false },
);

function stepKeys(dt: number): void {
  const speed = 26 * dt; // tiles per second
  if (keys.has('a') || keys.has('arrowleft')) camera.x -= speed;
  if (keys.has('d') || keys.has('arrowright')) camera.x += speed;
  if (keys.has('w') || keys.has('arrowup')) camera.y -= speed;
  if (keys.has('s') || keys.has('arrowdown')) camera.y += speed;
}

// — Main view: pre-rendered chunk ground, sprite plants, sky. —
//
// The ground no longer draws per tile. Each 16x16 chunk is baked
// once into a 512x512 offscreen canvas (src/ground.ts) with
// sub-tile detail — elevation contours, winding rivers, sand
// rims, dirt patches, dithered grass — so the world reads as one
// continuous landscape at every zoom. Plants (trees, tufts,
// bushes, flowers) are drawn live from pixel-art sprites
// (src/sprites.ts) so sim growth stages stay visible, sorted by
// screen y so nearer plants draw over farther ones.

interface DrawPlant {
  baseX: number; // screen px of the anchor (trunk base / plant base)
  baseY: number;
  sprite: Sprite;
  scale: number;
  shadowRx: number; // 0 = no shadow (sprouts, dead plants, ground plants)
  tx: number; // tile, for the wind phase (per-plant sway)
  ty: number;
  kind: SwayKind;
  stage: PlantStage;
}

/** A hut or a person in the same depth pass as the plants —
 * drawn y-sorted with them, so a person walking past a tree
 * passes behind or in front of it by baseY, not by layer. */
interface DrawFigure {
  baseX: number;
  baseY: number;
  hut: boolean;
  tent?: boolean;
  /** A granary storehouse (Milestone 5): drawn like a hut,
   * golden roof, grain sacks by the door. */
  granary: boolean;
  /** Drawn mirrored when true (hut sprite is asymmetric). */
  flip: boolean;
  person: { facingX: number; tunic: string; bob: number; ageDays: number; race: Race; sex: 'female' | 'male'; pregnant: boolean; state: PersonState; carried: number } | null;
  /** Visible work-in-progress house frame, placed at the chosen site. */
  construction?: number;
  projectScaffold?: {kind:'bridge'|'dock'|'ship';dx:number;dy:number;len:number;progress:number};
  /** A campfire: drawn procedurally (stone ring, logs, a
   * flickering flame) so it can animate with the clock. */
  fire: { id: number; lit: boolean; fuel: number } | null;
  /** A stone furnace (Milestone 6): drawn from its sprite,
   * with a flame in the mouth when lit. */
  furnace: { id: number; lit: boolean } | null;
  /** A stone-and-timber house (Milestone 6): drawn with the
   * stone-house sprite instead of the log hut. */
  sturdy: boolean;
  /** Settlement tier of this hut's site (Valdrin V1): 0 hut,
   * 1 timber house, 2 half-timbered town house. */
  tier?: number;
  /** The hut's own tile — the house variant is picked from
   * it (Riteborn art direction), so the same house keeps
   * the same roof/walls/windows every frame. */
  hx?: number;
  hy?: number;
  /** A sailing ship (Valdrin V1): drawn from the ship sprite,
   * facing its heading. */
  ship?: { dirX: number; dirY: number } | null;
  /** A bridge over a river (Valdrin V1): planks across the
   * channel; a drawbridge has stone towers and a span that
   * raises for ships. */
  bridge?: { dx: number; dy: number; kind: 'wood' | 'drawbridge'; span: number } | null;
  /** A pier reaching into the water (Valdrin V1): planks and
   * posts, len tiles long in (dx, dy). */
  pier?: { dx: number; dy: number; len: number } | null;
  /** A windmill (Valdrin V1): stone tower, sails rotating
   * with the wind. */
  windmill?: boolean | null;
  /** A market stall (Valdrin V1): striped awning over goods. */
  stall?: { awning: 'red' | 'blue' } | null;
  /** A torch post (Valdrin V1): flame flickers, glows at night. */
  torch?: boolean | null;
  /** A volcano cone (disasters): drawn procedurally, smoking
   * while it is erupting. */
  volcano?: { erupting: boolean } | null;
  /** A palisade wall tile (Empty Island): log posts; a
   * corner tile is a stone tower instead. */
  wall?: { tower: boolean } | null;
  /** A gate in the palisade (Empty Island): two posts and
   * a lintel, the only way through the wall. */
  gate?: boolean | null;
  /** A castle keep (Empty Island): a stone tower with a
   * flag when built, a scaffolded stump while rising. */
  castle?: { built: boolean } | null;
  /** The beached founding boat (Empty Island): the ship
   * sprite, tilted on the sand. */
  beachedBoat?: { dirX: number; dirY: number } | null;
  shadowRx: number;
}

/** One person, drawn as a ~10px blocky figure (single-colour
 * tunic, like the video's people), feet at (baseX, baseY).
 * Elves (Valdrin V2) read taller and slimmer, with paler skin. */
function drawPersonFigure(baseX: number, baseY: number, person: { facingX: number; tunic: string; bob: number; ageDays: number; race: Race; sex: 'female' | 'male'; pregnant: boolean; state: PersonState; carried: number }, zoom: number): void {
  // Babies start small and grow smoothly to adult size
  // (Breeding: lifeScaleFor, one source of truth).
  const lifeScale = lifeScaleFor(person.ageDays);
  const elf = person.race === 'elf';
  const z = zoom * lifeScale * (elf ? 1.18 : 1);
  const w = elf ? 0.8 : 1;
  // Legs: two dark rects, swinging continuously with the
  // distance walked (one full swing per tile) — no discrete
  // flip, so the walk reads as a walk, not a flash.
  const swing = Math.sin(person.bob * Math.PI);
  const step = swing * 1.5 * z;
  gameCtx.fillStyle = '#3a2a18';
  gameCtx.fillRect(baseX - 3 * z * w + step, baseY - 4 * z, 2 * z * w, 4 * z);
  gameCtx.fillRect(baseX + z * w - step, baseY - 4 * z, 2 * z * w, 4 * z);
  // Sex-specific silhouettes are deliberately readable at the game's small scale.
  // Women wear a flared tunic/skirt and longer hair; men have a broader shoulder line
  // and close-cut hair. Clothing colours remain individually seeded.
  const female = person.sex === 'female';
  gameCtx.fillStyle = person.tunic;
  if (female) {
    gameCtx.fillRect(baseX - 2.6 * z * w, baseY - 10 * z, 5.2 * z * w, 3.5 * z);
    gameCtx.beginPath();
    gameCtx.moveTo(baseX - 2.6 * z * w, baseY - 7 * z);
    gameCtx.lineTo(baseX + 2.6 * z * w, baseY - 7 * z);
    gameCtx.lineTo(baseX + 3.8 * z * w, baseY - 4 * z);
    gameCtx.lineTo(baseX - 3.8 * z * w, baseY - 4 * z);
    gameCtx.closePath();
    gameCtx.fill();
    gameCtx.fillRect(baseX - 3.4 * z * w, baseY - 9 * z, z * w, 4 * z);
    gameCtx.fillRect(baseX + 2.4 * z * w, baseY - 9 * z, z * w, 4 * z);
  } else {
    gameCtx.fillRect(baseX - 3.5 * z * w, baseY - 10 * z, 7 * z * w, 6 * z);
    gameCtx.fillRect(baseX - 4.2 * z * w, baseY - 9 * z, z * w, 4 * z);
    gameCtx.fillRect(baseX + 3.2 * z * w, baseY - 9 * z, z * w, 4 * z);
  }
  // Visible work: a moving axe/hammer gives harvesting and
  // construction a readable action instead of a static pose.
  if (person.state === 'chop' || person.state === 'build') {
    const phase = Math.sin(animTime * 9 + person.bob * 2) * 0.55;
    gameCtx.save();
    gameCtx.translate(baseX + person.facingX * 4 * z, baseY - 8 * z);
    gameCtx.rotate(phase - 0.45);
    gameCtx.fillStyle = '#70451f';
    gameCtx.fillRect(-0.7 * z, -1 * z, 1.4 * z, 7 * z);
    gameCtx.fillStyle = '#b9bfc5';
    if (person.state === 'chop') gameCtx.fillRect(-2.5 * z, -2 * z, 5 * z, 2.5 * z);
    else gameCtx.fillRect(-2 * z, -2.5 * z, 4 * z, 2 * z);
    gameCtx.restore();
  }
  // Carried timber is visible on the return trip to the settlement.
  if (person.carried > 0) {
    gameCtx.fillStyle = '#76502e';
    gameCtx.fillRect(baseX - 5 * z * w, baseY - 8 * z, 4 * z * w, 1.5 * z);
    gameCtx.fillRect(baseX - 5 * z * w, baseY - 6 * z, 4 * z * w, 1.5 * z);
    if (person.carried >= 10) gameCtx.fillRect(baseX - 5 * z * w, baseY - 10 * z, 4 * z * w, 1.5 * z);
  }
  // Pregnancy (Breeding): a rounder midsection on the
  // facing side, so a pregnant mother reads as pregnant.
  if (person.pregnant) {
    gameCtx.fillStyle = person.tunic;
    gameCtx.fillRect(baseX - 3.5 * z * w, baseY - 8 * z, 7 * z * w, 4 * z);
  }
  // Head: skin, dark hair on top, shifted a pixel toward the
  // facing direction. Elves are paler.
  const hx = baseX + person.facingX * z;
  gameCtx.fillStyle = elf ? '#f2cba6' : '#e8b88a';
  gameCtx.fillRect(hx - 2 * z * w, baseY - 14 * z, 4 * z * w, 4 * z);
  gameCtx.fillStyle = '#3a2a18';
  if (female) {
    gameCtx.fillRect(hx - 2.5 * z * w, baseY - 14 * z, 5 * z * w, 2.5 * z);
    gameCtx.fillRect(hx - 2.5 * z * w, baseY - 12 * z, 1.2 * z * w, 3 * z);
    gameCtx.fillRect(hx + 1.3 * z * w, baseY - 12 * z, 1.2 * z * w, 3 * z);
  } else {
    gameCtx.fillRect(hx - 2 * z * w, baseY - 14 * z, 4 * z * w, 2 * z);
  }
}

/** One campfire, drawn procedurally (stone ring, crossed
 * logs, a flickering flame) with its base at (baseX, baseY).
 * The flame flickers with the animation clock, so a lit fire
 * reads as alive; an unlit fire is cold stones and logs. */
function drawFireFigure(baseX: number, baseY: number, fire: { id: number; lit: boolean }, zoom: number): void {
  const z = zoom;
  // Stone ring: seven varied grey stones around the fire
  // (Riteborn art direction) — a proper walled hearth,
  // not five identical dots.
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const shade = 122 + Math.floor(hash2(i, fire.id, world.seed ^ 0xf1e) * 48);
    gameCtx.fillStyle = `rgb(${shade}, ${shade}, ${shade + 6})`;
    const r = 6.5 + (i % 2) * 1.5;
    gameCtx.fillRect(baseX + Math.cos(a) * r * z - z, baseY - 2 * z + Math.sin(a) * r * 0.38 * z, 2 * z, 2 * z);
  }
  // Crossed logs.
  gameCtx.fillStyle = '#6b4423';
  gameCtx.fillRect(baseX - 5 * z, baseY - 3 * z, 10 * z, 2 * z);
  gameCtx.fillRect(baseX - 4 * z, baseY - 4 * z, 8 * z, 2 * z);
  if (!fire.lit) return;
  // Flame: three teardrops (outer orange, mid amber, core
  // yellow), flickering with the animation clock.
  const fl = 1 + 0.18 * Math.sin(animTime * 7 + baseX * 0.7);
  const flame = (w: number, h: number, y: number, color: string): void => {
    gameCtx.fillStyle = color;
    gameCtx.beginPath();
    gameCtx.moveTo(baseX, y - h * fl);
    gameCtx.quadraticCurveTo(baseX + w, y - h * 0.3, baseX + w * 0.5, y);
    gameCtx.quadraticCurveTo(baseX, y + h * 0.15, baseX - w * 0.5, y);
    gameCtx.quadraticCurveTo(baseX - w, y - h * 0.3, baseX, y - h * fl);
    gameCtx.fill();
  };
  flame(5 * z, 11 * z, baseY - 3 * z, '#e8480c');
  flame(3.5 * z, 8 * z, baseY - 3 * z, '#ff8c1a');
  flame(2 * z, 5 * z, baseY - 3 * z, '#ffd23e');
}

/** One stone furnace, drawn from its sprite with its base
 * at (baseX, baseY). When lit, a small flame burns in the
 * arched mouth (rows 10–13 of the sprite) and flickers with
 * the animation clock; cold, the mouth stays dark. */
function drawFurnaceFigure(baseX: number, baseY: number, furnace: { lit: boolean }, zoom: number): void {
  const z = zoom;
  const sp = sprites.furnace;
  gameCtx.drawImage(sp.c, baseX - sp.ax * z, baseY - sp.ay * z, sp.w * z, sp.h * z);
  if (!furnace.lit) return;
  const fl = 1 + 0.18 * Math.sin(animTime * 7 + baseX * 0.7);
  const flame = (w: number, h: number, y: number, color: string): void => {
    gameCtx.fillStyle = color;
    gameCtx.beginPath();
    gameCtx.moveTo(baseX, y - h * fl);
    gameCtx.quadraticCurveTo(baseX + w, y - h * 0.3, baseX + w * 0.5, y);
    gameCtx.quadraticCurveTo(baseX, y + h * 0.15, baseX - w * 0.5, y);
    gameCtx.quadraticCurveTo(baseX - w, y - h * 0.3, baseX, y - h * fl);
    gameCtx.fill();
  };
  flame(3 * z, 5 * z, baseY - 2 * z, '#e8480c');
  flame(2 * z, 3.5 * z, baseY - 2 * z, '#ff8c1a');
  flame(1.2 * z, 2 * z, baseY - 2 * z, '#ffd23e');
}

/** Resolve the sprite for a plant at a tile, given its kind,
 * species and growth stage. */
function plantSprite(
  kind: 'tree' | 'tuft' | 'bush' | 'flower' | 'cactus' | 'crop' | 'berry' | 'mushroom',
  species: TreeSpecies | null,
  stage: PlantStage,
  tx: number,
  ty: number,
): { sprite: Sprite; scale: number; shadowRx: number } | null {
  const jitter = 0.9 + hash2(tx, ty, world.seed ^ 0x7ee8) * 0.25;
  if (kind === 'tree' && species) {
    // Trees draw small (TREE_DRAW_SCALE) with per-species
    // height from TREE_INFO — a redwood still towers over
    // an oak, and a growing tree is a little over half its
    // mature height. Seed and dead keep the same scale so
    // a sapling never reads bigger than its parent.
    const treeScale = jitter * TREE_DRAW_SCALE * (TREE_INFO[species]?.height ?? 1);
    if (stage === 'seed') return { sprite: sprites.trees[species].seed, scale: treeScale, shadowRx: 0 };
    if (stage === 'dead') return { sprite: sprites.trees[species].dead, scale: treeScale, shadowRx: 0 };
    const variant = Math.floor(hash2(tx, ty, world.seed ^ 0x7ee7) * 3) % 3;
    const sprite = sprites.trees[species].mature[variant];
    const scale = treeScale * (stage === 'growing' ? 0.55 : 1);
    return { sprite, scale, shadowRx: sprite.w * scale * 0.34 };
  }
  // Ground plants.
  if (stage === 'seed') return { sprite: sprites.trees.oak.seed, scale: jitter, shadowRx: 0 };
  if (stage === 'dead') return { sprite: sprites.deadStalk, scale: jitter, shadowRx: 0 };
  const growScale = stage === 'growing' ? 0.6 : 1;
  switch (kind) {
    case 'crop':
      return { sprite: stage === 'growing' ? sprites.cropGrowing : sprites.crop, scale: jitter * growScale, shadowRx: 0 };
    case 'cactus':
      return { sprite: sprites.cactus, scale: jitter, shadowRx: 0 };
    case 'tuft':
      return { sprite: sprites.tuft[Math.floor(hash2(tx, ty, world.seed) * 3) % 3], scale: jitter, shadowRx: 0 };
    case 'bush':
      return { sprite: sprites.bush[Math.floor(hash2(tx, ty, world.seed) * 2) % 2], scale: jitter, shadowRx: 0 };
    case 'flower':
      return { sprite: sprites.flower[Math.floor(hash2(tx, ty, world.seed) * sprites.flower.length) % sprites.flower.length], scale: jitter, shadowRx: 0 };
  }
  return null;
}

// — The starfield: one precomputed catalogue per seed, shared
// by the ground sky and the planet view. —
//
// A real night sky is not 70 identical dots: most stars are
// faint, a few are bright, a handful are brilliant, and they
// come in warm and cool tints. The catalogue holds ~420 stars
// in two depth layers (far: fixed to the viewport, at infinity;
// near: a few bright ones that drift a few px as the globe
// spins, for parallax) plus a milky-way band — a denser run of
// faint stars along a diagonal, with a soft glow behind it.
// Precomputed once per seed (never per frame), so drawing it
// is a few hundred fillRects.
//
// The first 70 entries ARE starAt(i) — the probe's star check
// reads pixels at those positions, and the ground sky draws
// them at the same screen mapping, so the check keeps working.
interface StarDef {
  x: number;
  y: number;
  size: number;
  alpha: number;
  tint: string;
  layer: 0 | 1; // 0 far (fixed), 1 near (parallax drift)
  twPhase: number;
  twSpeed: number;
  band: boolean;
}
let starfield: StarDef[] | null = null;
let starfieldSeed = -1;
function getStarfield(): StarDef[] {
  if (starfield && starfieldSeed === world.seed) return starfield;
  const rng = mulberry32(world.seed ^ 0x5a7a);
  const stars: StarDef[] = [];
  // Milky-way band: a diagonal across the screen, angle -24°.
  const bandAngle = (-24 * Math.PI) / 180;
  const bandY = (x: number): number => 0.5 + (x - 0.5) * Math.tan(bandAngle);
  const gauss = (): number => (rng() + rng() + rng() - 1.5) / 1.5;
  for (let i = 0; i < 70; i++) {
    const s = starAt(i);
    stars.push({
      x: s.x,
      y: s.y,
      size: 2,
      alpha: Math.max(0.45, s.twinkle),
      tint: '#ffffff',
      layer: 0,
      twPhase: rng() * Math.PI * 2,
      twSpeed: 0.6 + rng() * 1.4,
      band: false,
    });
  }
  for (let i = 70; i < 420; i++) {
    const onBand = rng() < 0.3;
    let x = rng();
    let y = rng();
    if (onBand) {
      x = rng();
      y = bandY(x) + gauss() * 0.09;
      if (y < 0.02 || y > 0.98) { y = rng(); }
    }
    // Brightness distribution: many faint, few bright, a
    // handful brilliant.
    const r = rng();
    const alpha = r < 0.55 ? 0.22 + rng() * 0.2 : r < 0.85 ? 0.45 + rng() * 0.25 : r < 0.97 ? 0.7 + rng() * 0.2 : 0.95;
    const size = alpha > 0.9 ? 3 : alpha > 0.65 ? 2 : 1;
    const tr = rng();
    const tint = tr < 0.6 ? '#ffffff' : tr < 0.8 ? '#ffe0b3' : '#bcd2ff';
    stars.push({
      x,
      y,
      size,
      alpha,
      tint,
      layer: rng() < 0.3 && alpha > 0.5 ? 1 : 0,
      twPhase: rng() * Math.PI * 2,
      twSpeed: 0.6 + rng() * 1.8,
      band: onBand,
    });
  }
  starfield = stars;
  starfieldSeed = world.seed;
  return stars;
}

/** Subtle twinkle for one star at the animation clock: the
 * alpha breathes between 0.72x and 1x, never blinking out. */
function twinkleFactor(s: StarDef): number {
  return 0.72 + 0.28 * Math.sin(animTime * s.twSpeed + s.twPhase);
}

// — The sky: stars only. —
//
// The sun and moon are LIGHT, not discs: no sun or moon disc
// is drawn over the terrain, ever. The day/night light level,
// the warm dawn/dusk wash, golden-hour sunbeams, tree shadows
// and the night veil are all driven by the same clock
// (time.ts) and carry the sun and moon's presence. Stars stay
// viewport-locked: they are at infinity, so the world sliding
// beneath them is correct.
function drawSkyBodies(): void {
  const nf = nightFactor(minutesOfDay);
  if (nf <= 0.05) return;
  const stars = getStarfield();
  // The milky-way band: a faint diagonal glow behind the
  // stars, same angle as the band stars.
  gameCtx.save();
  gameCtx.translate(viewW / 2, viewH / 2);
  gameCtx.rotate((-24 * Math.PI) / 180);
  const band = gameCtx.createLinearGradient(0, -viewH * 0.14, 0, viewH * 0.14);
  band.addColorStop(0, 'rgba(170, 195, 255, 0)');
  band.addColorStop(0.5, `rgba(170, 195, 255, ${(0.05 * nf).toFixed(3)})`);
  band.addColorStop(1, 'rgba(170, 195, 255, 0)');
  gameCtx.fillStyle = band;
  gameCtx.fillRect(-viewW, -viewH * 0.14, viewW * 2, viewH * 0.28);
  gameCtx.restore();
  for (const s of stars) {
    const a = nf * s.alpha * twinkleFactor(s);
    if (a < 0.05) continue;
    gameCtx.fillStyle = s.tint === '#ffffff' ? `rgba(255, 255, 255, ${a.toFixed(3)})` : hexA(s.tint, a);
    gameCtx.fillRect(s.x * viewW, s.y * viewH * 0.8, s.size, s.size);
  }
}

/** '#rrggbb' + alpha -> rgba() string. */
function hexA(hex: string, a: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

/** The screen-space light overlays, shared by the flat view
 * and the far view: the cool blue night veil, the golden-hour
 * warm wash, and the diagonal sunbeams. The beams draw before
 * the tree rims in the flat path now — both are additive
 * ('lighter'), so the order between them changes nothing. */
function drawLightOverlays(): { warm: number; night: number } {
  const light = lightLevel(minutesOfDay);
  const warm = warmFactor(minutesOfDay);
  const night = nightFactor(minutesOfDay);
  const dark = Math.min(0.88, (1 - light) * 0.62 + night * 0.55);
  if (dark > 0.01) {
    gameCtx.fillStyle = `rgba(6, 10, 32, ${dark.toFixed(3)})`;
    gameCtx.fillRect(0, 0, viewW, viewH);
  }
  if (warm > 0.01) {
    gameCtx.fillStyle = `rgba(255, 140, 60, ${(warm * (warm > 0.6 ? 0.16 : 0.1)).toFixed(3)})`;
    gameCtx.fillRect(0, 0, viewW, viewH);
  }
  if (warm > 0.3) drawBeams(warm);
  return { warm, night };
}

/** Night clouds (Riteborn art direction): four large dark
 * cloud shadows drifting over the night sky. Positions are
 * tied to game-minutes — about 0.35 px per game-minute —
 * so they barely move between frames but visibly cross the
 * screen over an hour of game time. Pure from
 * (minutesOfDay, seed, viewport), so the probe hook and the
 * draw pass can never disagree. */
function nightCloudCircles(): Array<{ x: number; y: number; rx: number; ry: number }> {
  const out: Array<{ x: number; y: number; rx: number; ry: number }> = [];
  for (let i = 0; i < 4; i++) {
    const h1 = hash2(i, 7, world.seed ^ 0xc10d);
    const h2 = hash2(i, 13, world.seed ^ 0xc10d);
    const rx = 90 + h1 * 90;
    const span = viewW + rx * 2 + 200;
    const x = ((h1 * 1000 + minutesOfDay * 0.35 + i * 311) % span) - rx - 100;
    out.push({ x, y: 50 + h2 * Math.max(60, viewH - 220), rx, ry: rx * 0.45 });
  }
  return out;
}

function drawNightClouds(night: number): void {
  if (night <= 0.05) return;
  for (const c of nightCloudCircles()) {
    const g = gameCtx.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.rx);
    g.addColorStop(0, `rgba(2, 4, 12, ${(0.13 * night).toFixed(3)})`);
    g.addColorStop(0.7, `rgba(2, 4, 12, ${(0.08 * night).toFixed(3)})`);
    g.addColorStop(1, 'rgba(2, 4, 12, 0)');
    gameCtx.fillStyle = g;
    gameCtx.save();
    gameCtx.translate(c.x, c.y);
    gameCtx.scale(1, c.ry / c.rx);
    gameCtx.translate(-c.x, -c.y);
    gameCtx.beginPath();
    gameCtx.arc(c.x, c.y, c.rx, 0, Math.PI * 2);
    gameCtx.fill();
    gameCtx.restore();
  }
}

/** Heavy vignette at night: the edges go near-black. */
function drawVignette(night: number): void {
  if (night > 0.05) {
    const vg = gameCtx.createRadialGradient(
      viewW / 2, viewH / 2, Math.min(viewW, viewH) * 0.35,
      viewW / 2, viewH / 2, Math.hypot(viewW, viewH) * 0.62,
    );
    vg.addColorStop(0, 'rgba(2, 4, 12, 0)');
    vg.addColorStop(1, `rgba(2, 4, 12, ${(0.55 * night).toFixed(3)})`);
    gameCtx.fillStyle = vg;
    gameCtx.fillRect(0, 0, viewW, viewH);
  }
}

// — Far view: below 0.25x the chunk cache (48 canvases) cannot
// hold the ~100+ chunks on screen, and scanning every tile for
// live plants costs a frame by itself. So the far view paints
// the terrain once into a coarse offscreen canvas — one pixel
// per tile, coloured by the flat-map rule (a tree tile reads
// as its canopy colour, so forests still read as forest) —
// and blits it scaled up with smoothing off, so it reads as
// chunky pixel art. It re-paints only when the camera has
// moved more than 8 tiles, the size changed, or the season
// turned. —
const FAR_ZOOM = 0.25;
let farCanvas: HTMLCanvasElement | null = null;
let farCtx: CanvasRenderingContext2D | null = null;
let farOrigin = { x: 0, y: 0 };
let farW = 0;
let farH = 0;
let farCentre = { x: 0, y: 0 };
let farSeason = -1;
let farPeopleVersion = -1;

function renderFar(): void {
  const margin = 16;
  const tw = Math.ceil(viewW / (TILE * zoom)) + margin * 2;
  const th = Math.ceil(viewH / (TILE * zoom)) + margin * 2;
  if (!farCanvas) {
    farCanvas = document.createElement('canvas');
    farCtx = farCanvas.getContext('2d')!;
  }
  farCanvas.width = tw;
  farCanvas.height = th;
  farOrigin = {
    x: Math.floor(camera.x - viewW / (TILE * zoom) / 2) - margin,
    y: Math.floor(camera.y - viewH / (TILE * zoom) / 2) - margin,
  };
  farW = tw;
  farH = th;
  farCentre = { x: Math.floor(camera.x), y: Math.floor(camera.y) };
  farSeason = season;
  const img = farCtx!.createImageData(tw, th);
  const d = img.data;
  for (let ty = 0; ty < th; ty++) {
    for (let tx = 0; tx < tw; tx++) {
      const x = farOrigin.x + tx;
      const y = farOrigin.y + ty;
      const [r, g, b] = flatRgb(world.tileAt(x, y), x, y);
      const i = (ty * tw + tx) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  farCtx!.putImageData(img, 0, 0);
  // Huts and worn trails read at this scale too — a brown dot
  // per hut, a dirt dot per worn trail tile.
  for (const h of people.hutsList()) {
    const lx = h.x - farOrigin.x;
    const ly = h.y - farOrigin.y;
    if (lx < 0 || lx >= tw || ly < 0 || ly >= th) continue;
    farCtx!.fillStyle = '#6b4a2b';
    farCtx!.fillRect(lx, ly, 1, 1);
  }
  for (const tr of people.trailsIn(farOrigin.x, farOrigin.y, farOrigin.x + tw - 1, farOrigin.y + th - 1)) {
    farCtx!.fillStyle = '#8a6a44';
    farCtx!.fillRect(tr.x - farOrigin.x, tr.y - farOrigin.y, 1, 1);
  }
  // Maintained roads read darker than worn trails; walls
  // and castles read as dark brown and grey dots (Empty
  // Island).
  for (const r of people.roadsIn(farOrigin.x, farOrigin.y, farOrigin.x + tw - 1, farOrigin.y + th - 1)) {
    farCtx!.fillStyle = '#5a4028';
    farCtx!.fillRect(r.x - farOrigin.x, r.y - farOrigin.y, 1, 1);
  }
  for (let si = 0; si < people.siteList().length; si++) {
    for (const t of people.wallTilesList(si)) {
      const lx = t.x - farOrigin.x;
      const ly = t.y - farOrigin.y;
      if (lx < 0 || lx >= tw || ly < 0 || ly >= th) continue;
      farCtx!.fillStyle = '#4a3220';
      farCtx!.fillRect(lx, ly, 1, 1);
    }
    const castle = people.castleAt(si);
    if (castle && castle.builtDay !== null) {
      const lx = castle.x - farOrigin.x;
      const ly = castle.y - farOrigin.y;
      if (lx >= 0 && lx < tw && ly >= 0 && ly < th) {
        farCtx!.fillStyle = '#8d8d94';
        farCtx!.fillRect(lx, ly, 1, 1);
      }
    }
  }
  // Tilled fields read as dark brown patches, granaries as a
  // gold dot — the farm is visible from the far view too.
  for (const fld of people.farmSummary().fields) {
    for (const t of fld.tiles) {
      const lx = t.x - farOrigin.x;
      const ly = t.y - farOrigin.y;
      if (lx < 0 || lx >= tw || ly < 0 || ly >= th) continue;
      farCtx!.fillStyle = '#7a5834';
      farCtx!.fillRect(lx, ly, 1, 1);
    }
  }
  for (const g of people.farmSummary().granaries) {
    if (!g.spot) continue;
    const lx = g.spot.x - farOrigin.x;
    const ly = g.spot.y - farOrigin.y;
    if (lx < 0 || lx >= tw || ly < 0 || ly >= th) continue;
    farCtx!.fillStyle = '#e8c84a';
    farCtx!.fillRect(lx, ly, 1, 1);
  }
  // Furnaces read as a grey dot (orange when lit) — the
  // settlement's industry is visible from the far view too.
  for (const f of people.furnacesList()) {
    const lx = f.x - farOrigin.x;
    const ly = f.y - farOrigin.y;
    if (lx < 0 || lx >= tw || ly < 0 || ly >= th) continue;
    farCtx!.fillStyle = f.lit ? '#ff8c1a' : '#6e6e75';
    farCtx!.fillRect(lx, ly, 1, 1);
  }
  farPeopleVersion = people.version;
}

function drawFar(): void {
  const needW = Math.ceil(viewW / (TILE * zoom)) + 32;
  const needH = Math.ceil(viewH / (TILE * zoom)) + 32;
  if (
    !farCanvas ||
    farW !== needW ||
    farH !== needH ||
    farSeason !== season ||
    people.version !== farPeopleVersion ||
    Math.abs(Math.floor(camera.x) - farCentre.x) > 8 ||
    Math.abs(Math.floor(camera.y) - farCentre.y) > 8
  ) {
    renderFar();
  }
  const s = TILE * zoom;
  const cv = farCanvas!;
  gameCtx.imageSmoothingEnabled = false;
  gameCtx.drawImage(
    cv,
    viewW / 2 - (camera.x - farOrigin.x) * s,
    viewH / 2 - (camera.y - farOrigin.y) * s,
    farW * s,
    farH * s,
  );
}

/** Disaster weather, drawn over the ground view: rain streaks
 * under a storm cell, a tornado funnel where one is alive,
 * and the flicker + smoke of burning tiles. Screen-space,
 * driven by the disaster state and the animation clock — the
 * sim effects live in disasters.ts. */
function drawDisasterWeather(x0: number, y0: number, x1: number, y1: number, ox: number, oy: number, s: number): void {
  // Large storm shadows and dense precipitation make weather readable at a glance.
  for (const cell of disasters.stormsToday(day)) {
    const cx = ox + (cell.cx + 0.5) * s;
    const cy = oy + (cell.cy + 0.5) * s;
    const radius = cell.r * s;
    if (cx - radius > viewW || cx + radius < 0 || cy - radius > viewH || cy + radius < 0) continue;
    gameCtx.save();
    const cloud = gameCtx.createRadialGradient(cx, cy, radius * 0.08, cx, cy, radius);
    cloud.addColorStop(0, 'rgba(17, 27, 43, 0.38)');
    cloud.addColorStop(0.68, 'rgba(30, 43, 61, 0.24)');
    cloud.addColorStop(1, 'rgba(30, 43, 61, 0)');
    gameCtx.fillStyle = cloud;
    gameCtx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    gameCtx.fillStyle = 'rgba(25, 35, 51, 0.28)';
    for (let i = 0; i < 7; i++) {
      const h = hash2(i, cell.startDay, world.seed ^ 0x9a1);
      const h2 = hash2(i, cell.startDay + 1, world.seed ^ 0x9a1);
      gameCtx.beginPath();
      gameCtx.ellipse(cx + (h - 0.5) * radius * 1.45, cy + (h2 - 0.5) * radius * 1.15, radius * (0.22 + h * 0.12), radius * 0.12, 0, 0, Math.PI * 2);
      gameCtx.fill();
    }
    const snowing = world.temperature(cell.cx, cell.cy) < 0.28;
    gameCtx.strokeStyle = snowing ? 'rgba(245, 250, 255, 0.92)' : 'rgba(174, 207, 235, 0.88)';
    gameCtx.lineWidth = Math.max(1.2, zoom * (snowing ? 1.1 : 0.9));
    gameCtx.beginPath();
    const flakes = Math.max(100, Math.min(280, Math.round(cell.r * 6)));
    for (let i = 0; i < flakes; i++) {
      const h = hash2(i, cell.startDay, world.seed ^ 0x9a1);
      const h2 = hash2(i, cell.startDay + 1, world.seed ^ 0x9a1);
      const rx = cx + (h - 0.5) * radius * 1.8;
      const ry = cy + (((h2 * radius * 2.2 + animTime * (snowing ? 24 : 155)) % (radius * 2.2)) - radius * 1.1);
      gameCtx.moveTo(rx, ry);
      gameCtx.lineTo(rx - (snowing ? 0.5 : 3.5) * zoom, ry + (snowing ? 1.5 : 11) * zoom);
    }
    gameCtx.stroke();
    gameCtx.restore();
  }
  // Tornado funnels: stacked ellipses, wide at the top,
  // narrow at the base, swaying as they move.
  for (const t of disasters.tornadoesNow(day, minutesOfDay)) {
    const bx = ox + (t.x + 0.5) * s;
    const by = oy + (t.y + 1) * s;
    for (let i = 0; i < 6; i++) {
      const f = i / 5; // 0 top, 1 base
      const w = (16 - f * 12) * zoom;
      const yy = by - (52 - f * 52) * zoom;
      const sway = Math.sin(animTime * 3 + i) * 2 * zoom;
      gameCtx.fillStyle = `rgba(150, 150, 155, ${(0.5 - f * 0.15).toFixed(3)})`;
      gameCtx.beginPath();
      gameCtx.ellipse(bx + sway, yy, w, Math.max(2, 4 * zoom), 0, 0, Math.PI * 2);
      gameCtx.fill();
    }
    // Debris kicked up at the base.
    for (let i = 0; i < 5; i++) {
      const a = animTime * 5 + (i * Math.PI * 2) / 5;
      const dx = Math.cos(a) * 8 * zoom;
      const dy = Math.sin(a) * 3 * zoom;
      gameCtx.fillStyle = 'rgba(120, 95, 60, 0.8)';
      gameCtx.fillRect(bx + dx - 1 * zoom, by - 4 * zoom + dy, 2 * zoom, 2 * zoom);
    }
  }
  // Wildfire: flickering flames and rising smoke on every
  // burning tile in view.
  for (const b of disasters.burningIn(x0, y0, x1, y1)) {
    const fx = ox + (b.x + 0.5) * s;
    const fy = oy + (b.y + 0.5) * s;
    const flick = 0.7 + 0.3 * Math.sin(animTime * 7 + hash2(b.x, b.y, world.seed) * 9);
    gameCtx.fillStyle = `rgba(255, ${Math.round(120 * flick)}, 20, 0.85)`;
    gameCtx.fillRect(fx - 3 * zoom, fy - 12 * zoom * flick, 6 * zoom, 12 * zoom * flick);
    gameCtx.fillStyle = 'rgba(255, 200, 60, 0.85)';
    gameCtx.fillRect(fx - 1.5 * zoom, fy - 8 * zoom * flick, 3 * zoom, 8 * zoom * flick);
    for (let i = 0; i < 2; i++) {
      const rise = ((animTime * 5 + i * 11 + hash2(b.x, b.y, world.seed) * 10) % 22) * zoom;
      const a = 0.3 * (1 - rise / (22 * zoom));
      gameCtx.fillStyle = `rgba(110, 110, 110, ${a.toFixed(3)})`;
      gameCtx.beginPath();
      gameCtx.arc(fx + (i - 0.5) * 4 * zoom, fy - 14 * zoom - rise, 4 * zoom, 0, Math.PI * 2);
      gameCtx.fill();
    }
  }
}

// — Ground collection, shared by the square and hex
// renderers: the same plants, figures and y-sorted pass in
// both views, so the world can never read differently
// between them. `proj` maps a tile to its screen point
// (top-left) and its ground point (where a figure stands);
// `s` is TILE * zoom. —

function collectPlants(
  x0: number, y0: number, x1: number, y1: number,
  proj: (tx: number, ty: number) => { x: number; y: number; baseX: number; baseY: number },
  s: number, zoom: number,
): { plants: DrawPlant[]; fruitDots: Array<{ x: number; y: number; color: string }>; waterTiles: Array<{ tx: number; ty: number; px: number; py: number }> } {
  // Plants: from the sim where its chunk is built, from the
  // static world where it is not (first frames). Water tiles
  // are collected for the glints below.
  const plants: DrawPlant[] = [];
  const fruitDots: Array<{ x: number; y: number; color: string }> = [];
  const waterTiles: Array<{ tx: number; ty: number; px: number; py: number }> = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const pp = proj(tx, ty);
      const px = pp.x;
      const py = pp.y;
      const t = world.tileAt(tx, ty);
      if (t === 'water' || t === 'shallow') {
        waterTiles.push({ tx, ty, px, py });
      }
      const ccx = Math.floor(tx / CHUNK_TILES);
      const ccy = Math.floor(ty / CHUNK_TILES);
      let kind: 'tree' | 'tuft' | 'bush' | 'flower' | 'cactus' | 'crop' | 'berry' | 'mushroom' | null = null;
      let species: TreeSpecies | null = null;
      let stage: PlantStage = 'mature';
      let fruiting = false;
      if (sim.chunkReady(ccx, ccy)) {
        const plant = sim.plantAt(tx, ty);
        if (plant) {
          species = plant.species;
          stage = plant.stage;
          if (plant.kind === 'tree') kind = 'tree';
          else if (plant.kind === 'grass') kind = 'tuft';
          else if (plant.kind === 'flower') kind = 'flower';
          else if (plant.kind === 'crop') kind = 'crop';
          else if (plant.kind === 'berry') kind = 'berry';
          else if (plant.kind === 'mushroom') kind = 'mushroom';
          else kind = biomeAt(tx, ty, world.seed) === 'desert' ? 'cactus' : 'bush';
          // Fruit on a fruiting tree: dots on the canopy, so a
          // fruiting orchard reads at a glance. Only in its
          // fruiting season, and only once the last picking has
          // regrown (25 days). The dots are placed after the
          // sprite resolves, from its real drawn height.
          fruiting = !!(
            plant.kind === 'tree' && plant.stage === 'mature' && plant.species &&
            isFruitSpecies(plant.species) && FRUIT_SEASON[plant.species] === season &&
            ((plant.lastPickDay ?? 0) === 0 || sim.day - plant.lastPickDay >= 25));
        }
      } else if (t === 'tree') {
        species = treeSpeciesAt(tx, ty, world.seed);
        if (species) kind = 'tree';
      } else if (t === 'grass' || t === 'wetland' || t === 'sand') {
        const d = decorationAt(tx, ty, world.seed);
        if (d) kind = d;
      }
      if (!kind) continue;
      // Below 0.5x a ground plant is a couple of screen pixels:
      // it costs a sprite draw (and a wind transform) each and
      // adds nothing over the baked ground texture, which already
      // carries grass detail. Trees and cacti still read at this
      // scale, so they stay. This keeps max zoom-out near the
      // zoom-1 frame cost instead of ~4x the tile work.
      if (zoom < 0.5 && kind !== 'tree' && kind !== 'cactus') continue;
      const resolved = plantSprite(kind, species, stage, tx, ty);
      if (!resolved) continue;
      plants.push({
        baseX: pp.baseX,
        baseY: kind === 'tree' ? pp.baseY - 4 * zoom : pp.baseY - s * 0.28,
        sprite: resolved.sprite,
        scale: resolved.scale,
        shadowRx: resolved.shadowRx,
        tx,
        ty,
        kind,
        stage,
      });
      if (fruiting && species) {
        // Fruit dots on the canopy's centre, from the real
        // drawn height — they track the tree, not the tile.
        const rh = resolved.sprite.h * resolved.scale * zoom;
        fruitDots.push({
          x: pp.baseX,
          y: pp.baseY - 4 * zoom - rh * 0.55,
          color: FRUIT_COLOR[species],
        });
      }
    }
  }
  return { plants, fruitDots, waterTiles };
}

function collectFigures(
  x0: number, y0: number, x1: number, y1: number,
  base: (tx: number, ty: number) => { x: number; y: number },
): DrawFigure[] {
  // People and huts in view, for the same depth pass as the
  // plants (collected here so their shadows join the shadow
  // pass below). Paused people (testmode) do not render at
  // all — the probe's pixel checks were written on a
  // people-free world, and a person standing in a sampled
  // forest would occlude the canopy it counts.
  const figures: DrawFigure[] = [];
  if (people.enabled) {
    for (const h of people.hutsList()) {
      if (h.x < x0 || h.x > x1 || h.y < y0 || h.y > y1) continue;
      figures.push({ baseX: base(h.x, h.y).x, baseY: base(h.x, h.y).y, hut: true, granary: false, flip: h.flip, person: null, fire: null, furnace: null, sturdy: !!h.sturdy, tier: h.tier, hx: h.x, hy: h.y, shadowRx: 14 });
    }
    for (const t of people.tentsList()) if (t.x >= x0 && t.x <= x1 && t.y >= y0 && t.y <= y1) figures.push({ baseX: base(t.x, t.y).x, baseY: base(t.x, t.y).y, hut: false, tent: true, granary: false, flip: t.flip, person: null, fire: null, furnace: null, sturdy: false, shadowRx: 7 });
    // Granaries: the settlement's food store, golden-roofed.
    for (const g of people.farmSummary().granaries) {
      if (!g.spot) continue;
      if (g.spot.x < x0 || g.spot.x > x1 || g.spot.y < y0 || g.spot.y > y1) continue;
      figures.push({ baseX: base(g.spot.x, g.spot.y).x, baseY: base(g.spot.x, g.spot.y).y, hut: false, granary: true, flip: false, person: null, fire: null, furnace: null, sturdy: false, shadowRx: 14 });
    }
    for (const f of people.firesList()) {
      if (f.x < x0 || f.x > x1 || f.y < y0 || f.y > y1) continue;
      figures.push({ baseX: base(f.x, f.y).x, baseY: base(f.x, f.y).y, hut: false, granary: false, flip: false, person: null, fire: { id: f.id, lit: f.lit, fuel: f.fuel }, furnace: null, sturdy: false, shadowRx: 0 });
    }
    // Furnaces: stone kilns, glowing when a smelt is running.
    for (const f of people.furnacesList()) {
      if (f.x < x0 || f.x > x1 || f.y < y0 || f.y > y1) continue;
      figures.push({ baseX: base(f.x, f.y).x, baseY: base(f.x, f.y).y, hut: false, granary: false, flip: false, person: null, fire: null, furnace: { id: f.id, lit: f.lit }, sturdy: false, shadowRx: 14 });
    }
    for (const q of people.infrastructureProjects()) {
      if(q.phase==='completed'||q.phase==='rejected'||q.phase==='proposed'||q.x<x0-2||q.x>x1+2||q.y<y0-2||q.y>y1+2)continue;
      figures.push({baseX: base(q.x, q.y).x, baseY: base(q.x, q.y).y,hut:false,granary:false,flip:false,person:null,fire:null,furnace:null,sturdy:false,projectScaffold:{kind:q.kind,dx:q.dx,dy:q.dy,len:q.len,progress:Math.max(0,Math.min(1,q.workDone/q.workRequired))},shadowRx:8});
    }
    for (const r of people.renderList()) {
      if (r.x < x0 - 1 || r.x > x1 + 1 || r.y < y0 - 1 || r.y > y1 + 1) continue;
      if (r.state === 'build' && r.target && r.target.x >= x0 && r.target.x <= x1 && r.target.y >= y0 && r.target.y <= y1) {
        const total = r.target.tent ? 720 : 2880;
        const progress = Math.max(0, Math.min(1, 1 - r.buildLeft / total));
        figures.push({ baseX: base(r.target.x, r.target.y).x, baseY: base(r.target.x, r.target.y).y, hut: false, tent: !!r.target.tent, granary: false, flip: false, person: null, fire: null, furnace: null, sturdy: false, construction: progress, shadowRx: 8 });
      }
      figures.push({ baseX: base(r.x, r.y).x, baseY: base(r.x, r.y).y, hut: false, granary: false, flip: false, person: { facingX: r.facingX, tunic: r.tunic, bob: r.bob, ageDays: r.ageDays, race: r.race, sex: r.sex, pregnant: r.pregnant, state: r.state, carried: r.carried }, fire: null, furnace: null, sturdy: false, shadowRx: 4 });
    }
  }

  // Volcano cones: they are terrain, not people — they draw
  // even when people are paused, so the probe can see one.
  for (const v of world.volcanoes()) {
    if (v.x < x0 || v.x > x1 || v.y < y0 || v.y > y1) continue;
    const erupting = disasters.eruptionsNow(day).some((e) => e.x === v.x && e.y === v.y);
    figures.push({ baseX: base(v.x, v.y).x, baseY: base(v.x, v.y).y, hut: false, granary: false, flip: false, person: null, fire: null, furnace: null, sturdy: false, volcano: { erupting }, shadowRx: 16 });
  }

  // Valdrin V1 structures, in the same y-sorted pass. Ships,
  // bridges and piers are world features — they draw even
  // when people are paused. Windmills, stalls and torches
  // belong to settlements, so they follow the people flag.
  {
    const vp = valdrinPlacements();
    for (const route of vp.routes) {
      const pos = shipAt(route, day, minutesOfDay);
      if (pos.x < x0 - 1 || pos.x > x1 + 1 || pos.y < y0 - 1 || pos.y > y1 + 1) continue;
      figures.push({ baseX: base(pos.x, pos.y).x, baseY: base(pos.x, pos.y).y, hut: false, granary: false, flip: false, person: null, fire: null, furnace: null, sturdy: false, ship: { dirX: pos.dirX, dirY: pos.dirY }, shadowRx: 10 });
    }
    for (const b of vp.bridges) {
      if (b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) continue;
      // A drawbridge raises its span when a ship is near, so
      // the ship can pass under it — otherwise it lies flat.
      let span = 0;
      if (b.kind === 'drawbridge') {
        const near = vp.routes.some((r) => {
          const p = shipAt(r, day, minutesOfDay);
          return Math.max(Math.abs(p.x - b.x), Math.abs(p.y - b.y)) <= 8;
        });
        span = near ? 1 : 0;
      }
      figures.push({ baseX: base(b.x, b.y).x, baseY: base(b.x, b.y).y, hut: false, granary: false, flip: false, person: null, fire: null, furnace: null, sturdy: false, bridge: { dx: b.dx, dy: b.dy, kind: b.kind, span }, shadowRx: 8 });
    }
    for (const p of vp.piers) {
      if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
      figures.push({ baseX: base(p.x, p.y).x, baseY: base(p.x, p.y).y, hut: false, granary: false, flip: false, person: null, fire: null, furnace: null, sturdy: false, pier: { dx: p.dx, dy: p.dy, len: p.len }, shadowRx: 6 });
    }
    if (people.enabled) {
      // Palisades, gates and castles (Empty Island): the
      // settlement's real defences, drawn tile by tile so
      // a wall under construction reads as unfinished.
      for (let si = 0; si < people.siteList().length; si++) {
        const corners = new Set(people.wallCorners(si).map((c) => `${c.x},${c.y}`));
        for (const t of people.wallTilesList(si)) {
          if (t.x < x0 || t.x > x1 || t.y < y0 || t.y > y1) continue;
          figures.push({ baseX: base(t.x, t.y).x, baseY: base(t.x, t.y).y, hut: false, granary: false, flip: false, person: null, fire: null, furnace: null, sturdy: false, wall: { tower: corners.has(`${t.x},${t.y}`) }, shadowRx: 8 });
        }
        for (const g of people.wallGates(si)) {
          if (g.x < x0 || g.x > x1 || g.y < y0 || g.y > y1) continue;
          figures.push({ baseX: base(g.x, g.y).x, baseY: base(g.x, g.y).y, hut: false, granary: false, flip: false, person: null, fire: null, furnace: null, sturdy: false, gate: true, shadowRx: 8 });
        }
        const castle = people.castleAt(si);
        if (castle) {
          if (castle.x < x0 || castle.x > x1 || castle.y < y0 || castle.y > y1) continue;
          figures.push({ baseX: base(castle.x, castle.y).x, baseY: base(castle.x, castle.y).y, hut: false, granary: false, flip: false, person: null, fire: null, furnace: null, sturdy: false, castle: { built: castle.builtDay !== null }, shadowRx: 14 });
        }
      }
      for (const w of vp.windmills) {
        if (w.x < x0 || w.x > x1 || w.y < y0 || w.y > y1) continue;
        figures.push({ baseX: base(w.x, w.y).x, baseY: base(w.x, w.y).y, hut: false, granary: false, flip: false, person: null, fire: null, furnace: null, sturdy: false, windmill: true, shadowRx: 12 });
      }
      for (const st of vp.stalls) {
        if (st.x < x0 || st.x > x1 || st.y < y0 || st.y > y1) continue;
        figures.push({ baseX: base(st.x, st.y).x, baseY: base(st.x, st.y).y, hut: false, granary: false, flip: false, person: null, fire: null, furnace: null, sturdy: false, stall: { awning: st.awning }, shadowRx: 8 });
      }
      for (const t of vp.torches) {
        if (t.x < x0 || t.x > x1 || t.y < y0 || t.y > y1) continue;
        figures.push({ baseX: base(t.x, t.y).x, baseY: base(t.x, t.y).y, hut: false, granary: false, flip: false, person: null, fire: null, furnace: null, sturdy: false, torch: true, shadowRx: 0 });
      }
    }
  }
  return figures;
}

function drawGroundFigure(f: DrawFigure, s: number, zoom: number): void {

  if (f.volcano) {
    // A volcano cone: a wide grey-brown triangle with a
    // lit face and a dark crater. While it erupts the
    // crater glows orange and smoke puffs rise.
    const hw = 1.1 * s;
    const h = 1.7 * s;
    gameCtx.fillStyle = '#6e5a4a';
    gameCtx.beginPath();
    gameCtx.moveTo(f.baseX - hw, f.baseY);
    gameCtx.lineTo(f.baseX, f.baseY - h);
    gameCtx.lineTo(f.baseX + hw, f.baseY);
    gameCtx.closePath();
    gameCtx.fill();
    gameCtx.fillStyle = 'rgba(255, 220, 180, 0.18)';
    gameCtx.beginPath();
    gameCtx.moveTo(f.baseX - hw, f.baseY);
    gameCtx.lineTo(f.baseX, f.baseY - h);
    gameCtx.lineTo(f.baseX, f.baseY);
    gameCtx.closePath();
    gameCtx.fill();
    gameCtx.fillStyle = f.volcano.erupting ? '#ff5a00' : '#2a2118';
    gameCtx.beginPath();
    gameCtx.ellipse(f.baseX, f.baseY - h + 2 * zoom, hw * 0.32, Math.max(2, 3 * zoom), 0, 0, Math.PI * 2);
    gameCtx.fill();
    if (f.volcano.erupting) {
      for (let i = 0; i < 3; i++) {
        const rise = ((animTime * 6 + i * 9) % 27) * zoom;
        const a = 0.35 * (1 - rise / (27 * zoom));
        gameCtx.fillStyle = `rgba(120, 120, 120, ${a.toFixed(3)})`;
        gameCtx.beginPath();
        gameCtx.arc(f.baseX + (i - 1) * 4 * zoom + Math.sin(animTime + i) * 2 * zoom, f.baseY - h - rise, (5 + i * 2) * zoom, 0, Math.PI * 2);
        gameCtx.fill();
      }
    }
    return;
  }
  if (f.projectScaffold) {
    const q=f.projectScaffold,angle=Math.atan2(q.dy,q.dx),progress=Math.max(0.08,q.progress);
    gameCtx.save();gameCtx.translate(f.baseX,f.baseY);gameCtx.rotate(angle);gameCtx.fillStyle='#76502e';gameCtx.strokeStyle='#9a7447';gameCtx.lineWidth=Math.max(1.5,2*zoom);
    const length=(q.kind==='dock'?q.len:2.2)*s*progress;gameCtx.fillRect(0,-0.2*s,length,0.4*s);
    for(let i=0;i<=Math.max(1,Math.floor((q.kind==='dock'?q.len:2)*progress));i++)gameCtx.fillRect(i*s-1.5*zoom,-0.32*s,3*zoom,0.64*s);
    gameCtx.beginPath();gameCtx.moveTo(0,-0.34*s);gameCtx.lineTo(length,-0.34*s);gameCtx.moveTo(0,0.34*s);gameCtx.lineTo(length,0.34*s);gameCtx.stroke();gameCtx.restore();return;
  }
  if (f.construction !== undefined) {
    // A rough timber frame grows at the chosen house site while
    // the builder works; the finished sprite is added only when
    // the NPC completes the construction countdown.
    const progress = f.construction;
    const half = 0.38 * s;
    gameCtx.fillStyle = '#76502e';
    gameCtx.fillRect(f.baseX - half, f.baseY - 2 * zoom, half * 2, 3 * zoom);
    gameCtx.strokeStyle = '#9a7447';
    gameCtx.lineWidth = Math.max(1.5, 2.2 * zoom);
    gameCtx.beginPath();
    gameCtx.moveTo(f.baseX - half, f.baseY - 2 * zoom);
    gameCtx.lineTo(f.baseX - half, f.baseY - (0.45 + progress * 0.9) * s);
    gameCtx.moveTo(f.baseX + half, f.baseY - 2 * zoom);
    gameCtx.lineTo(f.baseX + half, f.baseY - (0.45 + progress * 0.9) * s);
    gameCtx.moveTo(f.baseX - half, f.baseY - (0.45 + progress * 0.9) * s);
    gameCtx.lineTo(f.baseX, f.baseY - (0.9 + progress * 0.9) * s);
    gameCtx.lineTo(f.baseX + half, f.baseY - (0.45 + progress * 0.9) * s);
    gameCtx.stroke();
    if (progress > 0.35) {
      gameCtx.beginPath();
      gameCtx.moveTo(f.baseX - half * 0.7, f.baseY - 0.38 * s);
      gameCtx.lineTo(f.baseX + half * 0.7, f.baseY - 0.38 * s);
      gameCtx.stroke();
    }
    return;
  }
  if (f.tent) {
    gameCtx.save(); gameCtx.translate(f.baseX,f.baseY); if(f.flip)gameCtx.scale(-1,1);
    gameCtx.fillStyle='#9a7548'; gameCtx.beginPath(); gameCtx.moveTo(-0.48*s,0); gameCtx.lineTo(0,-0.72*s); gameCtx.lineTo(0.48*s,0); gameCtx.closePath(); gameCtx.fill();
    gameCtx.fillStyle='#6f5032'; gameCtx.beginPath(); gameCtx.moveTo(-0.48*s,0); gameCtx.lineTo(0,-0.72*s); gameCtx.lineTo(0,0); gameCtx.closePath(); gameCtx.fill();
    gameCtx.fillStyle='#30261c'; gameCtx.beginPath(); gameCtx.moveTo(-0.12*s,0); gameCtx.lineTo(0,-0.27*s); gameCtx.lineTo(0.12*s,0); gameCtx.closePath(); gameCtx.fill(); gameCtx.restore(); return;
  }
  if (f.granary) {
    const sp = sprites.granary;
    gameCtx.drawImage(sp.c, f.baseX - sp.ax * zoom, f.baseY - sp.ay * zoom, sp.w * zoom, sp.h * zoom);
    return;
  }
  if (f.hut) {
    // A house reads as the settlement it belongs to
    // (Riteborn art direction, Valdrin V1 tiers): a new camp
    // is log huts, an established settlement timber houses,
    // a town half-timbered town houses — the tier IS the
    // house form, and the probe's town-house check is written
    // on it. The variant (roof/walls/windows/chimney) is
    // picked from the hut's own tile, so one house keeps
    // one face for its whole life.
    const kind: HouseKind = houseKindFor(f.tier ?? 0, f.sturdy);
    const arr = sprites[kind];
    const sp = arr[houseVariantFor(f.hx ?? 0, f.hy ?? 0, world.seed, arr.length)];
    if (f.flip) {
      // Mirror around the hut's centre: the chimney and
      // lit window swap sides, so flipped huts read as
      // different huts, not clones.
      gameCtx.save();
      gameCtx.translate(2 * f.baseX, 0);
      gameCtx.scale(-1, 1);
      gameCtx.drawImage(sp.c, f.baseX - sp.ax * zoom, f.baseY - sp.ay * zoom, sp.w * zoom, sp.h * zoom);
      gameCtx.restore();
    } else {
      gameCtx.drawImage(sp.c, f.baseX - sp.ax * zoom, f.baseY - sp.ay * zoom, sp.w * zoom, sp.h * zoom);
    }
    return;
  }
  if (f.ship) {
    // A sailing ship, mirrored when it sails west.
    const sp = sprites.ship;
    if (f.ship.dirX < 0) {
      gameCtx.save();
      gameCtx.translate(2 * f.baseX, 0);
      gameCtx.scale(-1, 1);
      gameCtx.drawImage(sp.c, f.baseX - sp.ax * zoom, f.baseY - sp.ay * zoom, sp.w * zoom, sp.h * zoom);
      gameCtx.restore();
    } else {
      gameCtx.drawImage(sp.c, f.baseX - sp.ax * zoom, f.baseY - sp.ay * zoom, sp.w * zoom, sp.h * zoom);
    }
    return;
  }
  if (f.bridge) {
    // A bridge across the river: planks along the span,
    // rails on the sides, posts at the ends. A drawbridge
    // adds two stone towers, and its span raises for ships.
    const b = f.bridge;
    const ang = Math.atan2(b.dy, b.dx);
    const half = 1.15 * s;
    gameCtx.save();
    gameCtx.translate(f.baseX, f.baseY);
    gameCtx.rotate(ang);
    // Deck planks.
    gameCtx.fillStyle = '#6b4a2b';
    gameCtx.fillRect(-half, -0.26 * s, half * 2, 0.52 * s);
    gameCtx.fillStyle = '#8a6a44';
    for (let i = -4; i <= 4; i++) {
      gameCtx.fillRect(i * half / 4 - 1 * zoom, -0.26 * s, 2 * zoom, 0.52 * s);
    }
    // Rails.
    gameCtx.fillStyle = '#3a2a18';
    gameCtx.fillRect(-half, -0.32 * s, half * 2, 2 * zoom);
    gameCtx.fillRect(-half, 0.32 * s - 2 * zoom, half * 2, 2 * zoom);
    if (b.kind === 'drawbridge') {
      // Stone towers at the banks.
      gameCtx.fillStyle = '#8d8d94';
      gameCtx.fillRect(-half - 0.14 * s, -0.42 * s, 0.28 * s, 0.84 * s);
      gameCtx.fillRect(half - 0.14 * s, -0.42 * s, 0.28 * s, 0.84 * s);
      gameCtx.fillStyle = '#6e6e75';
      gameCtx.fillRect(-half - 0.14 * s, -0.42 * s, 0.28 * s, 0.14 * s);
      gameCtx.fillRect(half - 0.14 * s, -0.42 * s, 0.28 * s, 0.14 * s);
      if (b.span > 0) {
        // Raised span: the deck lifts from the near tower,
        // so a ship can pass under it.
        gameCtx.save();
        gameCtx.translate(-half, 0);
        gameCtx.rotate(-1.1);
        gameCtx.fillStyle = '#6b4a2b';
        gameCtx.fillRect(0, -0.13 * s, half * 1.6, 0.26 * s);
        gameCtx.restore();
      }
    }
    gameCtx.restore();
    return;
  }
  if (f.pier) {
    // A pier: planks reaching into the water, posts at
    // intervals, a mooring post at the end.
    const p = f.pier;
    const ang = Math.atan2(p.dy, p.dx);
    const len = p.len * s;
    gameCtx.save();
    gameCtx.translate(f.baseX, f.baseY);
    gameCtx.rotate(ang);
    gameCtx.fillStyle = '#6b4a2b';
    gameCtx.fillRect(-0.2 * s, -0.22 * s, len + 0.4 * s, 0.44 * s);
    gameCtx.fillStyle = '#8a6a44';
    for (let i = 0; i <= p.len * 2; i++) {
      gameCtx.fillRect(-0.2 * s + (i * len) / (p.len * 2), -0.22 * s, 2 * zoom, 0.44 * s);
    }
    gameCtx.fillStyle = '#3a2a18';
    for (let i = 1; i <= p.len; i++) {
      gameCtx.fillRect(-0.2 * s + i * s - 1 * zoom, -0.3 * s, 2 * zoom, 0.16 * s);
      gameCtx.fillRect(-0.2 * s + i * s - 1 * zoom, 0.14 * s, 2 * zoom, 0.16 * s);
    }
    gameCtx.fillRect(len + 0.1 * s, -0.3 * s, 2 * zoom, 0.6 * s);
    gameCtx.restore();
    return;
  }
  if (f.wall) {
    // A palisade tile: upright log posts with pointed
    // tops, lashed together. A corner tile is a stone
    // tower instead — the castle's watchtowers.
    if (f.wall.tower) {
      gameCtx.fillStyle = '#8d8d94';
      gameCtx.fillRect(f.baseX - 0.34 * s, f.baseY - 1.05 * s, 0.68 * s, 1.05 * s);
      gameCtx.fillStyle = '#6e6e75';
      gameCtx.fillRect(f.baseX - 0.34 * s, f.baseY - 1.05 * s, 0.68 * s, 0.14 * s);
      gameCtx.fillStyle = '#5a5a61';
      gameCtx.fillRect(f.baseX - 0.1 * s, f.baseY - 0.7 * s, 0.2 * s, 0.28 * s);
    } else {
      gameCtx.fillStyle = '#6b4a2b';
      for (let i = -1; i <= 1; i++) {
        const px = f.baseX + i * 0.26 * s;
        gameCtx.fillRect(px - 0.1 * s, f.baseY - 0.72 * s, 0.2 * s, 0.72 * s);
        gameCtx.beginPath();
        gameCtx.moveTo(px - 0.1 * s, f.baseY - 0.72 * s);
        gameCtx.lineTo(px, f.baseY - 0.88 * s);
        gameCtx.lineTo(px + 0.1 * s, f.baseY - 0.72 * s);
        gameCtx.closePath();
        gameCtx.fill();
      }
      gameCtx.fillStyle = '#3a2a18';
      gameCtx.fillRect(f.baseX - 0.42 * s, f.baseY - 0.42 * s, 0.84 * s, 2 * zoom);
    }
    return;
  }
  if (f.gate) {
    // A gate: two heavy posts and a lintel beam across
    // the top — the only way through the palisade.
    gameCtx.fillStyle = '#4a3220';
    gameCtx.fillRect(f.baseX - 0.42 * s, f.baseY - 0.95 * s, 0.16 * s, 0.95 * s);
    gameCtx.fillRect(f.baseX + 0.26 * s, f.baseY - 0.95 * s, 0.16 * s, 0.95 * s);
    gameCtx.fillStyle = '#6b4a2b';
    gameCtx.fillRect(f.baseX - 0.48 * s, f.baseY - 1.02 * s, 0.96 * s, 0.14 * s);
    return;
  }
  if (f.castle) {
    // A castle keep: a stone tower with crenellations
    // and a pennant when built; a scaffolded stump
    // while the residents are still raising it.
    const h = f.castle.built ? 1.9 : 0.8;
    gameCtx.fillStyle = '#8d8d94';
    gameCtx.fillRect(f.baseX - 0.4 * s, f.baseY - h * s, 0.8 * s, h * s);
    gameCtx.fillStyle = '#6e6e75';
    gameCtx.fillRect(f.baseX - 0.4 * s, f.baseY - h * s, 0.8 * s, 0.12 * s);
    if (f.castle.built) {
      gameCtx.fillStyle = '#8d8d94';
      for (let i = 0; i < 3; i++) {
        gameCtx.fillRect(f.baseX - 0.4 * s + i * 0.28 * s, f.baseY - (h + 0.16) * s, 0.16 * s, 0.16 * s);
      }
      gameCtx.fillStyle = '#3a2a18';
      gameCtx.fillRect(f.baseX + 0.32 * s, f.baseY - 0.7 * s, 0.14 * s, 0.3 * s);
      gameCtx.fillStyle = '#5a5a61';
      gameCtx.fillRect(f.baseX - 0.08 * s, f.baseY - 1.35 * s, 0.16 * s, 0.24 * s);
      // Pennant.
      gameCtx.fillStyle = '#a33327';
      gameCtx.beginPath();
      gameCtx.moveTo(f.baseX, f.baseY - (h + 0.42) * s);
      gameCtx.lineTo(f.baseX + 0.42 * s, f.baseY - (h + 0.3) * s);
      gameCtx.lineTo(f.baseX, f.baseY - (h + 0.18) * s);
      gameCtx.closePath();
      gameCtx.fill();
      gameCtx.fillStyle = '#3a2a18';
      gameCtx.fillRect(f.baseX - 1 * zoom, f.baseY - (h + 0.42) * s, 2 * zoom, 0.42 * s);
      // Crimson runner at the keep door (Riteborn art
      // direction — the stone-dungeon red carpet, as an
      // entrance detail, not a dungeon): a deep-red carpet
      // runs from the door toward the viewer, edged darker.
      gameCtx.fillStyle = '#9a2a22';
      gameCtx.fillRect(f.baseX - 0.14 * s, f.baseY - 0.02 * s, 0.28 * s, 0.55 * s);
      gameCtx.fillStyle = '#6e1d18';
      gameCtx.fillRect(f.baseX - 0.14 * s, f.baseY - 0.02 * s, 0.03 * s, 0.55 * s);
      gameCtx.fillRect(f.baseX + 0.11 * s, f.baseY - 0.02 * s, 0.03 * s, 0.55 * s);
      gameCtx.fillStyle = '#c8a24a';
      gameCtx.fillRect(f.baseX - 0.14 * s, f.baseY + 0.5 * s, 0.28 * s, 0.05 * s);
    } else {
      // Scaffold: timber poles and a crossbeam.
      gameCtx.fillStyle = '#8a6a44';
      gameCtx.fillRect(f.baseX - 0.5 * s, f.baseY - 1.15 * s, 2 * zoom, 1.15 * s);
      gameCtx.fillRect(f.baseX + 0.5 * s - 2 * zoom, f.baseY - 1.15 * s, 2 * zoom, 1.15 * s);
      gameCtx.fillRect(f.baseX - 0.5 * s, f.baseY - 1.15 * s, 1.0 * s, 2 * zoom);
    }
    return;
  }
  if (f.beachedBoat) {
    // The founding boat, beached: the ship sprite,
    // tilted on the sand as the founders left it.
    const sp = sprites.ship;
    gameCtx.save();
    gameCtx.translate(f.baseX, f.baseY - 0.3 * s);
    gameCtx.rotate(f.beachedBoat.dirX < 0 ? -0.35 : 0.35);
    gameCtx.drawImage(sp.c, -sp.ax * zoom, -sp.ay * zoom, sp.w * zoom, sp.h * zoom);
    gameCtx.restore();
    return;
  }
  if (f.windmill) {
    // A windmill: tapered stone tower, thatched cap, four
    // sails turning with the wind.
    const hubX = f.baseX;
    const hubY = f.baseY - 1.5 * s;
    // Tower.
    gameCtx.fillStyle = '#8d8d94';
    gameCtx.beginPath();
    gameCtx.moveTo(f.baseX - 0.34 * s, f.baseY);
    gameCtx.lineTo(f.baseX - 0.2 * s, f.baseY - 1.35 * s);
    gameCtx.lineTo(f.baseX + 0.2 * s, f.baseY - 1.35 * s);
    gameCtx.lineTo(f.baseX + 0.34 * s, f.baseY);
    gameCtx.closePath();
    gameCtx.fill();
    gameCtx.fillStyle = 'rgba(0, 0, 0, 0.18)';
    gameCtx.beginPath();
    gameCtx.moveTo(f.baseX + 0.1 * s, f.baseY - 1.35 * s);
    gameCtx.lineTo(f.baseX + 0.2 * s, f.baseY - 1.35 * s);
    gameCtx.lineTo(f.baseX + 0.34 * s, f.baseY);
    gameCtx.lineTo(f.baseX + 0.1 * s, f.baseY);
    gameCtx.closePath();
    gameCtx.fill();
    // Thatched cap.
    gameCtx.fillStyle = '#a8823a';
    gameCtx.beginPath();
    gameCtx.moveTo(f.baseX - 0.26 * s, f.baseY - 1.35 * s);
    gameCtx.lineTo(f.baseX, f.baseY - 1.62 * s);
    gameCtx.lineTo(f.baseX + 0.26 * s, f.baseY - 1.35 * s);
    gameCtx.closePath();
    gameCtx.fill();
    // Sails: four blades, turning slowly with the wind.
    const sailAng = animTime * 0.55 + f.baseX * 0.01;
    for (let i = 0; i < 4; i++) {
      const a = sailAng + (i * Math.PI) / 2;
      const ex = hubX + Math.cos(a) * 0.95 * s;
      const ey = hubY + Math.sin(a) * 0.95 * s;
      gameCtx.strokeStyle = '#3a2a18';
      gameCtx.lineWidth = Math.max(1, 2 * zoom);
      gameCtx.beginPath();
      gameCtx.moveTo(hubX, hubY);
      gameCtx.lineTo(ex, ey);
      gameCtx.stroke();
      // Sail cloth: a pale blade beside the spar.
      const px2 = Math.cos(a + Math.PI / 2);
      const py2 = Math.sin(a + Math.PI / 2);
      gameCtx.fillStyle = '#e8dcc0';
      gameCtx.beginPath();
      gameCtx.moveTo(hubX + px2 * 0.08 * s, hubY + py2 * 0.08 * s);
      gameCtx.lineTo(ex + px2 * 0.08 * s, ey + py2 * 0.08 * s);
      gameCtx.lineTo(ex - px2 * 0.08 * s, ey - py2 * 0.08 * s);
      gameCtx.lineTo(hubX - px2 * 0.08 * s, hubY - py2 * 0.08 * s);
      gameCtx.closePath();
      gameCtx.fill();
    }
    gameCtx.fillStyle = '#3a2a18';
    gameCtx.beginPath();
    gameCtx.arc(hubX, hubY, Math.max(2, 3 * zoom), 0, Math.PI * 2);
    gameCtx.fill();
    return;
  }
  if (f.stall) {
    const sp = sprites.stall[f.stall.awning === 'blue' ? 1 : 0];
    gameCtx.drawImage(sp.c, f.baseX - sp.ax * zoom, f.baseY - sp.ay * zoom, sp.w * zoom, sp.h * zoom);
    return;
  }
  if (f.torch) {
    // A torch post: dark post, flickering flame.
    const fl = 1 + 0.18 * Math.sin(animTime * 7 + f.baseX * 0.7);
    gameCtx.fillStyle = '#3a2a18';
    gameCtx.fillRect(f.baseX - 1 * zoom, f.baseY - 0.55 * s, 2 * zoom, 0.55 * s);
    gameCtx.fillStyle = '#ff8c1a';
    gameCtx.beginPath();
    gameCtx.ellipse(f.baseX, f.baseY - 0.62 * s, 3.5 * zoom * fl, 6 * zoom * fl, 0, 0, Math.PI * 2);
    gameCtx.fill();
    gameCtx.fillStyle = '#ffd97a';
    gameCtx.beginPath();
    gameCtx.ellipse(f.baseX, f.baseY - 0.6 * s, 1.8 * zoom * fl, 3 * zoom * fl, 0, 0, Math.PI * 2);
    gameCtx.fill();
    return;
  }
  if (f.person) drawPersonFigure(f.baseX, f.baseY, f.person, zoom);
  if (f.fire) drawFireFigure(f.baseX, f.baseY, f.fire, zoom);
  if (f.furnace) drawFurnaceFigure(f.baseX, f.baseY, f.furnace, zoom);
}

function drawGroundPass(
  plants: DrawPlant[], figures: DrawFigure[],
  fruitDots: Array<{ x: number; y: number; color: string }>,
  base: (tx: number, ty: number) => { x: number; y: number },
  s: number, zoom: number, x0: number, y0: number, x1: number, y1: number,
): void {
  // Shadows first (they lie on the ground), then sprites
  // nearest-last so nearer plants overlap farther ones.
  const sh = shadowAt(minutesOfDay);
  if (sh.strength > 0.01) {
    gameCtx.fillStyle = `rgba(8, 18, 8, ${sh.strength.toFixed(3)})`;
    for (const p of plants) {
      if (p.shadowRx <= 0) continue;
      gameCtx.beginPath();
      gameCtx.ellipse(p.baseX + sh.dx * zoom, p.baseY + 4 * zoom + sh.dy * zoom, p.shadowRx * zoom, 6 * zoom, 0, 0, Math.PI * 2);
      gameCtx.fill();
    }
    for (const f of figures) {
      if (f.shadowRx <= 0) continue;
      gameCtx.beginPath();
      gameCtx.ellipse(f.baseX + sh.dx * zoom, f.baseY + 4 * zoom + sh.dy * zoom, f.shadowRx * zoom, 5 * zoom, 0, 0, Math.PI * 2);
      gameCtx.fill();
    }
  }
  plants.sort((a, b) => a.baseY - b.baseY);
  figures.sort((a, b) => a.baseY - b.baseY);
  // Wind: the live plants bend — canopies sway and trunks flex
  // in the shared wind direction, each plant out of step with
  // its neighbours by its tile phase. The shear pivots at the
  // base (translate first), so the trunk flexes and the canopy
  // moves most: a bend, not a rigid rotation. The baked ground
  // canvases never move — only this live pass sways, so the
  // cost is a few dozen transforms a frame.
  const wind = windNow();
  // Huts and people draw in the same y-sorted pass as the
  // plants, merged by baseY.
  let fi = 0;
  for (const p of plants) {
    while (fi < figures.length && figures[fi].baseY <= p.baseY) drawGroundFigure(figures[fi++], s, zoom);
    const w = p.sprite.w * p.scale * zoom;
    const h = p.sprite.h * p.scale * zoom;
    const sway = swayAt(world.seed, p.tx, p.ty, animTime, wind, p.kind, p.stage);
    if (sway.dx === 0 && sway.dy === 0 && sway.lean === 0) {
      if (p.kind === 'crop') {
        // Crop rows (Valdrin V1): three tufts across the tile,
        // so a field reads as planted rows growing through
        // the season — not one centred clump.
        for (const off of [-0.28, 0, 0.28]) {
          gameCtx.drawImage(p.sprite.c, p.baseX + off * s - p.sprite.ax * p.scale * zoom * 0.8, p.baseY - p.sprite.ay * p.scale * zoom * 0.8, w * 0.8, h * 0.8);
        }
      } else {
        gameCtx.drawImage(p.sprite.c, p.baseX - p.sprite.ax * p.scale * zoom, p.baseY - p.sprite.ay * p.scale * zoom, w, h);
      }
      continue;
    }
    gameCtx.save();
    gameCtx.translate(p.baseX, p.baseY);
    // Shear (lean, 1): a point (x, y) -> (x + lean*y, y); the
    // sprite hangs above the base (y < 0), so a negative lean
    // shifts the canopy +x — swayAt signs lean for that.
    gameCtx.transform(1, 0, sway.lean, 1, sway.dx * zoom, sway.dy * zoom);
    if (p.kind === 'crop') {
      for (const off of [-0.28, 0, 0.28]) {
        gameCtx.drawImage(p.sprite.c, off * s - p.sprite.ax * p.scale * zoom * 0.8, -p.sprite.ay * p.scale * zoom * 0.8, w * 0.8, h * 0.8);
      }
    } else {
      gameCtx.drawImage(p.sprite.c, -p.sprite.ax * p.scale * zoom, -p.sprite.ay * p.scale * zoom, w, h);
    }
    gameCtx.restore();
  }
  while (fi < figures.length) drawGroundFigure(figures[fi++], s, zoom);

  // Valdrin V3: a raid in progress is visible on the
  // ground — a red war banner over the settlement under
  // attack, until the battle is fought.
  {
    const sites = people.siteList();
    for (const raid of kingdom.raidsNow()) {
      const site = sites[raid.site];
      if (!site || site.x < x0 || site.x > x1 || site.y < y0 || site.y > y1) continue;
      const bp = base(site.x, site.y);
      const bx = bp.x;
      const by = bp.y - 2.2 * s;
      const r = Math.max(4, 7 * zoom);
      gameCtx.fillStyle = '#c81e1e';
      gameCtx.beginPath();
      gameCtx.arc(bx, by, r, 0, Math.PI * 2);
      gameCtx.fill();
      gameCtx.fillStyle = '#ffffff';
      gameCtx.font = `bold ${Math.max(8, 11 * zoom)}px sans-serif`;
      gameCtx.textAlign = 'center';
      gameCtx.textBaseline = 'middle';
      gameCtx.fillText('!', bx, by + 0.5);
    }
  }

  // Load and draw the individual transparent SVG animal art assets.
  // The browser caches each image; no emoji or placeholder glyphs are used.
  if (wildlifeVisible && zoom >= PLANET_ZOOM) {
    for (const a of wildlife.renderList()) {
      if (a.x < x0 || a.x > x1 || a.y < y0 || a.y > y1) continue;
      const sprite = animalSprites[a.species];
      const info = ANIMAL_SPECIES[a.species];
      const ap = base(a.x, a.y);
      const growScale = animalScale(a.age, info.maturity);
      const pregScale = a.pregnant ? 1.12 : 1;
      // Keep wildlife close to NPC scale, but never let it collapse
      // to a handful of pixels at the normal playing zoom.
      const isLadybug = a.species === 'insect';
      const size = isLadybug
        ? Math.max(2.4, Math.min(5.2, 3.8 * zoom * growScale))
        : Math.max(12, Math.min(30, 20 * zoom * growScale * pregScale));
      const bob = a.walking ? Math.abs(Math.sin(a.walkPhase)) * Math.max(0.25, size * 0.07) : 0;
      gameCtx.save();
      gameCtx.translate(ap.x, ap.y - 0.32 * s - bob);
      if (a.walking) gameCtx.rotate(Math.sin(a.walkPhase) * (isLadybug ? 0.02 : 0.055));
      gameCtx.shadowColor = 'rgba(0,0,0,.42)';
      gameCtx.shadowBlur = isLadybug ? 0.4 : Math.max(1.5, size * 0.1);
      gameCtx.shadowOffsetY = isLadybug ? 0 : Math.max(1, size * 0.04);
      if (sprite.complete && sprite.naturalWidth > 0) {
        const aspect = sprite.naturalWidth / sprite.naturalHeight;
        const w = size * Math.min(1.35, aspect);
        const h = size / Math.max(0.75, aspect);
        gameCtx.drawImage(sprite, -w / 2, -h / 2, w, h);
      } else {
        // Always show wildlife while the SVG loads, or if a host
        // blocks a particular asset. The species silhouette is a
        // visible fallback, never an invisible skipped animal.
        gameCtx.fillStyle = info.color;
        gameCtx.strokeStyle = 'rgba(28,22,17,.9)';
        gameCtx.lineWidth = Math.max(1, size * 0.07);
        gameCtx.beginPath();
        gameCtx.ellipse(0, size * 0.08, size * 0.34, size * 0.2, 0, 0, Math.PI * 2);
        gameCtx.fill(); gameCtx.stroke();
        gameCtx.beginPath();
        gameCtx.arc(size * 0.25, -size * 0.04, size * 0.13, 0, Math.PI * 2);
        gameCtx.fill(); gameCtx.stroke();
        if (a.species === 'rabbit' || a.species === 'deer' || a.species === 'wolf' || a.species === 'fox') {
          gameCtx.beginPath();
          gameCtx.moveTo(size * 0.2, -size * 0.13);
          gameCtx.lineTo(size * 0.16, -size * 0.42);
          gameCtx.lineTo(size * 0.3, -size * 0.15);
          gameCtx.closePath(); gameCtx.fill(); gameCtx.stroke();
        }
        gameCtx.fillStyle = '#17130f';
        gameCtx.beginPath(); gameCtx.arc(size * 0.3, -size * 0.07, Math.max(1, size * 0.025), 0, Math.PI * 2); gameCtx.fill();
      }
      gameCtx.restore();
    }
  }

  // Fruit on fruiting trees, drawn over the canopies.
  for (const d of fruitDots) {
    gameCtx.fillStyle = d.color;
    gameCtx.fillRect(d.x - 2 * zoom, d.y - 1 * zoom, 3 * zoom, 3 * zoom);
    gameCtx.fillRect(d.x + 2 * zoom, d.y + 2 * zoom, 3 * zoom, 3 * zoom);
    gameCtx.fillRect(d.x - 4 * zoom, d.y + 3 * zoom, 2 * zoom, 2 * zoom);
  }

  // Bunting (Valdrin V1): strings of little flags between
  // neighbouring houses at a settlement, sagging between
  // the roofs — a town celebrating, or just a market day.
  // One string per pair, drawn from the lower hut id.
  if (people.enabled) {
    const FLAG_COLS = ['#a83c2a', '#3a5a7a', '#d8b25e', '#5d8a4a'];
    const nearHuts = people.hutsList().filter((h) => h.x >= x0 && h.x <= x1 && h.y >= y0 && h.y <= y1);
    for (const h of nearHuts) {
      let best: { x: number; y: number; id: number } | null = null;
      let bestD = Infinity;
      for (const o of nearHuts) {
        if (o.id === h.id) continue;
        const d = Math.hypot(o.x - h.x, o.y - h.y);
        if (d < bestD && d <= 8 && d >= 2) {
          best = o;
          bestD = d;
        }
      }
      if (!best || best.id < h.id) continue;
      const hp = base(h.x, h.y);
      const ax = hp.x;
      const ay = hp.y - 1.05 * s;
      const bp2 = base(best.x, best.y);
      const bx = bp2.x;
      const by = bp2.y - 1.05 * s;
      const sag = 0.3 * s;
      gameCtx.strokeStyle = 'rgba(40, 30, 20, 0.7)';
      gameCtx.lineWidth = Math.max(1, zoom);
      gameCtx.beginPath();
      gameCtx.moveTo(ax, ay);
      gameCtx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 + sag, bx, by);
      gameCtx.stroke();
      for (let i = 0; i < 5; i++) {
        const t = 0.15 + i * 0.175;
        const qx = (1 - t) * (1 - t) * ax + 2 * (1 - t) * t * ((ax + bx) / 2) + t * t * bx;
        const qy = (1 - t) * (1 - t) * ay + 2 * (1 - t) * t * ((ay + by) / 2 + sag) + t * t * by;
        gameCtx.fillStyle = FLAG_COLS[(h.id + i) % FLAG_COLS.length];
        gameCtx.beginPath();
        gameCtx.moveTo(qx - 2.5 * zoom, qy);
        gameCtx.lineTo(qx + 2.5 * zoom, qy);
        gameCtx.lineTo(qx, qy + 5 * zoom);
        gameCtx.closePath();
        gameCtx.fill();
      }
    }
  }
}

// — Hexagonal isometric view (src/hex.ts). A VIEW over the
// same square world: the sim never sees a hex. —

const hexBtn = document.getElementById('hex-btn') as HTMLButtonElement | null;
const hexPanel = document.getElementById('hex-panel') as HTMLElement | null;
const hexCompass = document.getElementById('hex-compass') as HTMLDivElement | null;
const hexRotEl = document.getElementById('hex-rot') as HTMLSpanElement | null;
const hexLayerEl = document.getElementById('hex-layer') as HTMLSpanElement | null;
const hexTourEl = document.getElementById('hex-tour-label') as HTMLSpanElement | null;
const hexGridBtn = document.getElementById('hex-grid-btn') as HTMLButtonElement | null;
const hexRoutesBtn = document.getElementById('hex-routes-btn') as HTMLButtonElement | null;

/** The tile bounds the hex view covers (inverse-project the
 * four screen corners, plus a margin) — shared by the ground
 * renderer and the probe. */
function hexVisibleBounds(): { x0: number; y0: number; x1: number; y1: number } {
  const v = hexView();
  const c00 = hexScreenToTile(0, 0, v);
  const c10 = hexScreenToTile(viewW, 0, v);
  const c01 = hexScreenToTile(0, viewH, v);
  const c11 = hexScreenToTile(viewW, viewH, v);
  const M = 3;
  return {
    x0: Math.min(c00.x, c10.x, c01.x, c11.x) - M,
    x1: Math.max(c00.x, c10.x, c01.x, c11.x) + M,
    y0: Math.min(c00.y, c10.y, c01.y, c11.y) - M,
    y1: Math.max(c00.y, c10.y, c01.y, c11.y) + M,
  };
}

function hexView(): HexView {
  return { cam: { x: camera.x, y: camera.y }, zoom, rotRad: (hexRotDeg * Math.PI) / 180, viewW, viewH };
}

function hexColorDeps() {
  return {
    seed: world.seed,
    tSec: animTime,
    terrainRgb: (tx: number, ty: number): [number, number, number] => flatRgb(world.tileAt(tx, ty), tx, ty),
    riverAt: (tx: number, ty: number): boolean => world.riverAt(tx, ty),
  };
}

function updateHexPanel(): void {
  if (hexBtn) hexBtn.textContent = hexMode ? '⬡ Hex ✓' : '⬡ Hex';
  if (hexPanel) hexPanel.hidden = !hexMode;
  if (hexCompass) hexCompass.style.display = hexMode ? 'flex' : 'none';
  if (hexRotEl) hexRotEl.textContent = `${Math.round(((hexRotTarget % 360) + 360) % 360)}°`;
  if (hexLayerEl) hexLayerEl.textContent = HEX_LAYER_LABEL[hexLayer];
  if (hexTourEl) hexTourEl.textContent = tour?.active ? `Tour: ${lastTour.stop ?? ''} ✕` : '▶ Tour';
  if (hexGridBtn) hexGridBtn.textContent = hexGrid ? '▦ Grid ✓' : '▦ Grid ✕';
  if (hexRoutesBtn) hexRoutesBtn.textContent = hexRoutes ? '🛤️ Routes ✓' : '🛤️ Routes ✕';
}

// Hex panel wiring.
hexBtn?.addEventListener('click', () => setHexMode(!hexMode));
document.getElementById('hex-rotate-left')?.addEventListener('click', () => rotateHex(-1));
document.getElementById('hex-rotate-right')?.addEventListener('click', () => rotateHex(1));
hexGridBtn?.addEventListener('click', () => { hexGrid = !hexGrid; updateHexPanel(); });
document.getElementById('hex-layer-btn')?.addEventListener('click', () => {
  const i = HEX_LAYERS.indexOf(hexLayer);
  setHexLayer(HEX_LAYERS[(i + 1) % HEX_LAYERS.length]);
});
hexRoutesBtn?.addEventListener('click', () => { hexRoutes = !hexRoutes; updateHexPanel(); });
document.getElementById('hex-tour-btn')?.addEventListener('click', () => {
  if (tour?.active) tourStop();
  else tourStart();
});

function setHexMode(on: boolean): void {
  hexMode = on;
  if (on && zoom < FAR_ZOOM) setZoom(FAR_ZOOM);
  updateHexPanel();
}

function rotateHex(dir: 1 | -1): void {
  hexRotTarget = ((((hexRotTarget + dir * 90) % 360) + 360) % 360);
  updateHexPanel();
}

function setHexLayer(layer: HexLayer): void {
  hexLayer = layer;
  updateHexPanel();
}

/** Discoverable landmarks on the hex globe: OUR world's named
 * places, settlements and volcanoes — never real-world names. */
function hexLandmarks(): Array<{ name: string; x: number; y: number; kind: string; glyph: string }> {
  const out: Array<{ name: string; x: number; y: number; kind: string; glyph: string }> = [];
  for (const s of people.siteList()) {
    if (s.name) out.push({ name: s.name, x: s.x, y: s.y, kind: 'settlement', glyph: '🏡' });
  }
  for (const v of world.volcanoes()) {
    out.push({ name: 'Volcano', x: v.x, y: v.y, kind: 'volcano', glyph: '🌋' });
  }
  for (const p of names.snapshot()) {
    if (p.kind !== 'chunk' || p.known.length < 2) continue;
    const m = /^chunk:(-?\d+):(-?\d+)$/.exec(p.key);
    if (!m) continue;
    out.push({
      name: p.name,
      x: Number(m[1]) * CHUNK_TILES + CHUNK_TILES / 2,
      y: Number(m[2]) * CHUNK_TILES + CHUNK_TILES / 2,
      kind: 'place',
      glyph: '⭐',
    });
  }
  return out;
}

function hexTourStops(): Array<{ name: string; x: number; y: number; kind: string }> {
  return hexLandmarks().slice(0, 12).map((l) => ({ name: l.name, x: l.x, y: l.y, kind: l.kind }));
}

function tourStart(): boolean {
  const stops = hexTourStops();
  if (stops.length === 0) {
    showEventToast('No named places yet — the Tour starts once people name the land');
    return false;
  }
  if (zoom >= PLANET_ZOOM) setZoom(0.06);
  tour = { active: true, stops, index: 0, t: 0, from: { x: camera.x, y: camera.y }, to: { x: stops[0].x, y: stops[0].y }, dwell: 0 };
  lastTour = { active: true, stop: stops[0].name, index: 0, stops: stops.length };
  showEventToast(`Tour: ${stops[0].name}`);
  updateHexPanel();
  return true;
}

function tourStop(): void {
  tour = null;
  lastTour.active = false;
  updateHexPanel();
}

/** One Tour leg: 4 seconds of eased flight, then 2.5s dwelling
 * on the stop while its name shows. Loops until stopped. */
function tourAdvance(dt: number): void {
  if (!tour || !tour.active) return;
  if (tour.dwell > 0) {
    tour.dwell -= dt;
    if (tour.dwell > 0) return;
    tour.from = { x: tour.to.x, y: tour.to.y };
    tour.index = (tour.index + 1) % tour.stops.length;
    tour.to = { x: tour.stops[tour.index].x, y: tour.stops[tour.index].y };
    tour.t = 0;
    return;
  }
  tour.t += dt / 4;
  const k = Math.min(1, tour.t);
  const e = k * k * (3 - 2 * k);
  camera.x = tour.from.x + (tour.to.x - tour.from.x) * e;
  camera.y = tour.from.y + (tour.to.y - tour.from.y) * e;
  if (tour.t >= 1) {
    camera = { x: tour.to.x, y: tour.to.y };
    lastTour.stop = tour.stops[tour.index].name;
    lastTour.index = tour.index;
    showEventToast(`Tour: ${tour.stops[tour.index].name}`);
    tour.dwell = 2.5;
  }
}

function hexFill(tx: number, ty: number, v: HexView, liftPx: number, fill: string): void {
  const corners = hexCorners(tx, ty, v, liftPx);
  gameCtx.fillStyle = fill;
  gameCtx.beginPath();
  gameCtx.moveTo(corners[0].x, corners[0].y);
  for (let k = 1; k < 6; k++) gameCtx.lineTo(corners[k].x, corners[k].y);
  gameCtx.closePath();
  gameCtx.fill();
}

/** The hexagonal isometric ground view: one extruded hex per
 * tile (diorama columns, mountains raised, ocean sunk), the
 * same plants/people/huts as the square view through the
 * shared collection + y-sorted pass, then the same light. */
function drawHexGround(): void {
  const s = TILE * zoom;
  const v = hexView();
  const size = hexSize(zoom);
  const { x0, y0, x1, y1 } = hexVisibleBounds();
  // Earthquake shake, applied as one canvas translation so
  // the whole diorama trembles together.
  const shake = disasters.shakeAmp(day, minutesOfDay);
  const shx = shake > 0 ? (hash2(frameCount, 1, world.seed ^ 0x5a9) - 0.5) * 6 * shake * zoom : 0;
  const shy = shake > 0 ? (hash2(frameCount, 2, world.seed ^ 0x5a9) - 0.5) * 6 * shake * zoom : 0;
  gameCtx.save();
  gameCtx.translate(shx, shy);
  gameCtx.imageSmoothingEnabled = false;
  const deps = hexColorDeps();
  const detailed = zoom >= 0.5;
  const cells: Array<{ tx: number; ty: number; cx: number; cy: number; depth: number; h: number; fill: string; arrow?: number }> = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const c = hexTileToScreen(tx, ty, v);
      const elev = elevationAt(tx, ty, world.seed);
      const col = hexLayerColor(hexLayer, tx, ty, deps);
      cells.push({ tx, ty, cx: c.x, cy: c.y, depth: c.depth, h: hexColumnHeight(elev) * zoom, fill: col.fill, arrow: col.arrow });
    }
  }
  cells.sort((a, b) => a.depth - b.depth);
  lastHexGround = { hexes: cells.length, tiles: (x1 - x0 + 1) * (y1 - y0 + 1), rotation: Math.round(hexRotDeg), layer: hexLayer };
  for (const cell of cells) {
    const top = hexCorners(cell.tx, cell.ty, v, cell.h);
    // Side faces: only the edges on the viewer side of the
    // hex (midpoint below the centre in screen space), shaded
    // darker the more they face down-screen. Water has no
    // sides — it sits sunk, flat.
    if (detailed && cell.h > 0) {
      const base = hexCorners(cell.tx, cell.ty, v, 0);
      for (let k = 0; k < 6; k++) {
        const k2 = (k + 1) % 6;
        const midX = (top[k].x + top[k2].x) / 2;
        const midY = (top[k].y + top[k2].y) / 2;
        if (midY <= cell.cy) continue;
        const ex = top[k2].x - top[k].x;
        const ey = top[k2].y - top[k].y;
        let nx = ey;
        let ny = -ex;
        if (nx * (midX - cell.cx) + ny * (midY - cell.cy) < 0) { nx = -nx; ny = -ny; }
        const nl = Math.hypot(nx, ny) || 1;
        const shade = ny / nl > 0.3 ? 0.32 : 0.16;
        gameCtx.fillStyle = cell.fill;
        gameCtx.beginPath();
        gameCtx.moveTo(top[k].x, top[k].y);
        gameCtx.lineTo(top[k2].x, top[k2].y);
        gameCtx.lineTo(base[k2].x, base[k2].y);
        gameCtx.lineTo(base[k].x, base[k].y);
        gameCtx.closePath();
        gameCtx.fill();
        gameCtx.fillStyle = `rgba(0, 0, 0, ${shade})`;
        gameCtx.fill();
      }
    }
    gameCtx.fillStyle = cell.fill;
    gameCtx.beginPath();
    gameCtx.moveTo(top[0].x, top[0].y);
    for (let k = 1; k < 6; k++) gameCtx.lineTo(top[k].x, top[k].y);
    gameCtx.closePath();
    gameCtx.fill();
    if (hexGrid && detailed) {
      gameCtx.strokeStyle = 'rgba(15, 25, 15, 0.22)';
      gameCtx.lineWidth = 1;
      gameCtx.stroke();
    }
    if (hexLayer === 'wind' && cell.arrow !== undefined && detailed) {
      const ax = Math.cos(cell.arrow) * size * 0.35;
      const ay = Math.sin(cell.arrow) * size * 0.35 * HEX_SQUASH;
      gameCtx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
      gameCtx.lineWidth = Math.max(1, 1.5 * zoom);
      gameCtx.beginPath();
      gameCtx.moveTo(cell.cx - ax, cell.cy - ay);
      gameCtx.lineTo(cell.cx + ax, cell.cy + ay);
      gameCtx.stroke();
      gameCtx.fillStyle = 'rgba(255, 255, 255, 0.75)';
      gameCtx.beginPath();
      gameCtx.arc(cell.cx + ax, cell.cy + ay, Math.max(1.5, 2 * zoom), 0, Math.PI * 2);
      gameCtx.fill();
    }
  }
  // Ground overlays as hex fills: trails, scars, fields, bones.
  const liftAt = (tx: number, ty: number): number => hexColumnHeight(elevationAt(tx, ty, world.seed)) * zoom;
  for (const tr of people.trailsIn(x0, y0, x1, y1)) {
    const a = 0.25 + tr.wear * 0.45;
    hexFill(tr.x, tr.y, v, liftAt(tr.x, tr.y), `rgba(138, 106, 68, ${a.toFixed(3)})`);
    if (people.isRoad(tr.x, tr.y)) {
      hexFill(tr.x, tr.y, v, liftAt(tr.x, tr.y), `rgba(96, 74, 48, ${a.toFixed(3)})`);
    }
  }
  // Cobbled town square (Riteborn art direction): at a
  // tier-2+ town the ground around the site centre is
  // cobbled — grass/dirt tiles only, same grey as the
  // worn-trail cobbles, so the town reads as a town.
  if (people.enabled) {
    for (const site of people.siteList()) {
      if (site.tier < 2) continue;
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > 4) continue;
          const tx = site.x + dx;
          const ty = site.y + dy;
          if (tx < x0 || tx > x1 || ty < y0 || ty > y1) continue;
          const terr = world.tileAt(tx, ty);
          if (terr !== 'grass' && terr !== 'dirt') continue;
          hexFill(tx, ty, v, liftAt(tx, ty), 'rgba(140, 140, 148, 0.85)');
        }
      }
    }
  }
  for (const sc of people.scarsIn(x0, y0, x1, y1)) {
    hexFill(sc.x, sc.y, v, liftAt(sc.x, sc.y), `rgba(122, 94, 58, ${(0.55 * sc.strength).toFixed(3)})`);
  }
  if (people.enabled) {
    for (const fld of people.farmSummary().fields) {
      for (const t of fld.tiles) {
        if (t.x < x0 || t.x > x1 || t.y < y0 || t.y > y1) continue;
        hexFill(t.x, t.y, v, liftAt(t.x, t.y), 'rgba(122, 88, 52, 0.9)');
      }
    }
    for (const b of people.bonesList()) {
      if (b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) continue;
      const c = hexTileToScreen(b.x, b.y, v);
      const by = c.y - liftAt(b.x, b.y);
      gameCtx.fillStyle = 'rgba(240, 238, 225, 0.9)';
      gameCtx.fillRect(c.x - 4 * zoom, by - 1 * zoom, 8 * zoom, 1.5 * zoom);
      gameCtx.fillRect(c.x - 2 * zoom, by - 3 * zoom, 1.5 * zoom, 5 * zoom);
      gameCtx.fillRect(c.x + 2 * zoom, by - 2 * zoom, 1.5 * zoom, 4 * zoom);
    }
  }
  // The same plants and figures as the square view, standing
  // on the hex columns instead of flat tiles.
  const base = (tx: number, ty: number): { x: number; y: number } => {
    const c = hexTileToScreen(tx, ty, v);
    return { x: c.x, y: c.y - liftAt(tx, ty) };
  };
  const proj = (tx: number, ty: number): { x: number; y: number; baseX: number; baseY: number } => {
    const c = hexTileToScreen(tx, ty, v);
    const b = base(tx, ty);
    return { x: c.x - size, y: c.y - size * HEX_SQUASH, baseX: b.x, baseY: b.y };
  };
  const { plants, fruitDots, waterTiles } = collectPlants(x0, y0, x1, y1, proj, s, zoom);
  const figures = collectFigures(x0, y0, x1, y1, base);
  drawGroundPass(plants, figures, fruitDots, base, s, zoom, x0, y0, x1, y1);
  // Light, same as the square view: day/night veil, warm
  // rims, night glints, vignette, fireflies, fire glow.
  const { warm, night } = drawLightOverlays();
  drawNightClouds(night);
  if (warm > 0.35) {
    const sun = sunPosition(minutesOfDay);
    const side = sun.x > 0.5 ? 1 : -1;
    gameCtx.save();
    gameCtx.globalCompositeOperation = 'lighter';
    for (const p of plants) {
      if (p.kind !== 'tree') continue;
      const w = p.sprite.w * p.scale * zoom;
      const h = p.sprite.h * p.scale * zoom;
      const cxp = p.baseX + side * w * 0.28;
      const cyp = p.baseY - h * 0.62;
      const rr = w * 0.42;
      const g = gameCtx.createRadialGradient(cxp, cyp, 0, cxp, cyp, rr);
      g.addColorStop(0, `rgba(255, 190, 110, ${(warm * 0.3).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 190, 110, 0)');
      gameCtx.fillStyle = g;
      gameCtx.beginPath();
      gameCtx.arc(cxp, cyp, rr, 0, Math.PI * 2);
      gameCtx.fill();
    }
    gameCtx.restore();
  }
  if (night > 0.35) {
    // Moonlight rims (Riteborn art direction): the same
    // soft canopy glow as the golden-hour rim, but cool
    // silver-blue from the moon's side — a moonlit forest.
    const moon = moonPosition(minutesOfDay);
    const side = moon.x > 0.5 ? 1 : -1;
    gameCtx.save();
    gameCtx.globalCompositeOperation = 'lighter';
    for (const p of plants) {
      if (p.kind !== 'tree') continue;
      const w = p.sprite.w * p.scale * zoom;
      const h = p.sprite.h * p.scale * zoom;
      const cxp = p.baseX + side * w * 0.28;
      const cyp = p.baseY - h * 0.62;
      const rr = w * 0.42;
      const g = gameCtx.createRadialGradient(cxp, cyp, 0, cxp, cyp, rr);
      g.addColorStop(0, `rgba(165, 195, 255, ${(night * 0.15).toFixed(3)})`);
      g.addColorStop(1, 'rgba(165, 195, 255, 0)');
      gameCtx.fillStyle = g;
      gameCtx.beginPath();
      gameCtx.arc(cxp, cyp, rr, 0, Math.PI * 2);
      gameCtx.fill();
    }
    gameCtx.restore();
  }
  if (night > 0.4) {
    gameCtx.fillStyle = `rgba(190, 230, 225, ${(0.22 * night).toFixed(3)})`;
    for (const w of waterTiles) {
      const h = hash2(w.tx, w.ty, world.seed);
      const drift = ((animTime * 3 + h * 40) % 26 - 13) * zoom;
      gameCtx.fillRect(w.px + (4 + h * 12) * zoom + drift, w.py + (10 + h * 12) * zoom, 9 * zoom, 2 * zoom);
    }
  }
  drawVignette(night);
  if (night > 0.35) drawFireflies(night);
  if (night > 0.05) {
    gameCtx.save();
    gameCtx.globalCompositeOperation = 'lighter';
    const glow = (tx: number, ty: number, R: number, a0: number, a1: number): void => {
      const bp = base(tx, ty);
      const fx = bp.x;
      const fy = bp.y - 0.5 * s;
      if (fx < -200 || fx > viewW + 200 || fy < -200 || fy > viewH + 200) return;
      const g = gameCtx.createRadialGradient(fx, fy, 0, fx, fy, R);
      g.addColorStop(0, `rgba(255, 150, 40, ${a0.toFixed(3)})`);
      g.addColorStop(0.5, `rgba(255, 120, 30, ${a1.toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 110, 20, 0)');
      gameCtx.fillStyle = g;
      gameCtx.fillRect(fx - R, fy - R, R * 2, R * 2);
    };
    if (people.enabled) {
      for (const f of people.firesList()) if (f.lit) glow(f.x, f.y, 6 * s, 0.34 * night, 0.16 * night);
      for (const f of people.furnacesList()) if (f.lit) glow(f.x, f.y, 4 * s, 0.34 * night, 0.16 * night);
    }
    for (const l of disasters.lavaIn(x0, y0, x1, y1)) glow(l.x, l.y, 2.5 * s, 0.4 * night * l.heat, 0.2 * night * l.heat);
    for (const b of disasters.burningIn(x0, y0, x1, y1)) glow(b.x, b.y, 3 * s, 0.4 * night, 0.2 * night);
    gameCtx.restore();
  }
  gameCtx.restore();
  drawWorldLabels();
}

/** The hex globe: the planet itself as hexagonal tiles, over
 * the pixel globe surface. Cells are cached by bake centre +
 * disc size + layer + grid (they are fixed in world-tile
 * space, so they only move when the globe does); landmarks
 * and routes draw live each frame. */
let globeHexCache: { key: string; cells: Array<{ pts: Array<{ x: number; y: number }>; fill: string; facing: number }> } | null = null;
function drawHexGlobe(R: number): void {
  if (!hexMode) return;
  const baked = { x: planetBaked.x, y: planetBaked.y };
  const residual = { x: planetResidual.x, y: planetResidual.y };
  const key = `${baked.x}:${baked.y}:${Math.round(R)}:${hexLayer}:${hexGrid}`;
  if (!globeHexCache || globeHexCache.key !== key) {
    const deps = hexColorDeps();
    const cells: Array<{ pts: Array<{ x: number; y: number }>; fill: string; facing: number }> = [];
    for (const c of globeHexCells(baked.x, baked.y)) {
      const corners = globeHexCorners(c.x, c.y).map((pt) =>
        globeProject(pt.x, pt.y, baked, R, viewW, viewH, { x: 0, y: 0 }));
      if (corners.some((p) => p === null)) continue;
      const centre = globeProject(c.x, c.y, baked, R, viewW, viewH, { x: 0, y: 0 });
      if (!centre) continue;
      const col = hexLayerColor(hexLayer, c.x, c.y, deps);
      cells.push({ pts: (corners as Array<{ x: number; y: number }>), fill: col.fill, facing: centre.facing });
    }
    cells.sort((a, b) => a.facing - b.facing);
    globeHexCache = { key, cells };
  }
  const cached = globeHexCache.cells;
  for (const cell of cached) {
    gameCtx.globalAlpha = 0.82;
    gameCtx.fillStyle = cell.fill;
    gameCtx.beginPath();
    gameCtx.moveTo(cell.pts[0].x + residual.x, cell.pts[0].y + residual.y);
    for (let k = 1; k < 6; k++) gameCtx.lineTo(cell.pts[k].x + residual.x, cell.pts[k].y + residual.y);
    gameCtx.closePath();
    gameCtx.fill();
    gameCtx.globalAlpha = 1;
    if (hexGrid) {
      gameCtx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
      gameCtx.lineWidth = 1;
      gameCtx.stroke();
    }
  }
  // Landmarks: a glowing gold hex around each named place,
  // settlement and volcano on the near side — gone past the
  // limb, like the labels.
  let lm = 0;
  for (const l of hexLandmarks()) {
    const p = globeProject(l.x, l.y, baked, R, viewW, viewH, residual);
    if (!p) continue;
    lm++;
    const corners = globeHexCorners(l.x, l.y, 6).map((pt) =>
      globeProject(pt.x, pt.y, baked, R, viewW, viewH, residual));
    if (!corners.some((q) => q === null)) {
      const pts = corners as Array<{ x: number; y: number }>;
      gameCtx.strokeStyle = 'rgba(255, 215, 120, 0.35)';
      gameCtx.lineWidth = 5;
      gameCtx.beginPath();
      gameCtx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < 6; k++) gameCtx.lineTo(pts[k].x, pts[k].y);
      gameCtx.closePath();
      gameCtx.stroke();
      gameCtx.strokeStyle = '#ffd778';
      gameCtx.lineWidth = 1.5;
      gameCtx.stroke();
    }
    gameCtx.font = '13px sans-serif';
    gameCtx.textAlign = 'center';
    gameCtx.textBaseline = 'bottom';
    gameCtx.fillText(l.glyph, p.x, p.y - 4);
  }
  // Historical routes: the worn trails and roads, as dots on
  // the near side — the paths people actually walked.
  if (hexRoutes) {
    const rkey = `${baked.x}:${baked.y}:${day}`;
    if (!globeRoutesCache || globeRoutesCache.key !== rkey) {
      const dots = people
        .trailsIn(baked.x - GLOBE_HALF - 16, baked.y - GLOBE_HALF - 16, baked.x + GLOBE_HALF + 16, baked.y + GLOBE_HALF + 16)
        .filter((t) => t.wear >= 0.5)
        .map((t) => ({ x: t.x, y: t.y }))
        .slice(0, 1500);
      globeRoutesCache = { key: rkey, dots };
    }
    gameCtx.fillStyle = 'rgba(230, 200, 140, 0.85)';
    for (const d of globeRoutesCache.dots) {
      const p = globeProject(d.x, d.y, baked, R, viewW, viewH, residual);
      if (!p) continue;
      gameCtx.fillRect(p.x - 1, p.y - 1, 2, 2);
    }
  }
  lastHexGlobe = { hexes: cached.length, landmarks: lm, layer: hexLayer };
}

function drawMain(): void {
  // Planet view: below 0.1x the flat world curves away into
  // the planet sphere — the same globe the map panel shows,
  // now as a zoom level. Zoom back in and the flat world
  // returns at the same camera.
  if (zoom < PLANET_ZOOM) {
    drawPlanet();
    drawWorldLabels();
    return;
  }
  // Far view: below 0.25x the chunk canvases cannot hold the
  // screen and the per-tile plant scan costs a frame — paint
  // the coarse terrain canvas and the light overlays only.
  if (zoom < FAR_ZOOM) {
    drawFar();
    const { night } = drawLightOverlays();
    drawVignette(night);
    drawWorldLabels();
    return;
  }
  // Hexagonal isometric view: the same world as extruded
  // hexes, rotatable — the far view still takes over below
  // 0.25x, the planet below 0.1x.
  if (hexMode) {
    drawHexGround();
    return;
  }
  const s = TILE * zoom;
  const x0 = Math.floor(camera.x - viewW / s / 2) - 1;
  const y0 = Math.floor(camera.y - viewH / s / 2) - 1;
  const x1 = Math.floor(camera.x + viewW / s / 2) + 1;
  const y1 = Math.floor(camera.y + viewH / s / 2) + 1;
  let ox = viewW / 2 - camera.x * s;
  let oy = viewH / 2 - camera.y * s;
  // Earthquake shake: the whole ground view trembles for the
  // first six game-hours after a quake.
  const shake = disasters.shakeAmp(day, minutesOfDay);
  if (shake > 0) {
    ox += (hash2(frameCount, 1, world.seed ^ 0x5a9) - 0.5) * 6 * shake * zoom;
    oy += (hash2(frameCount, 2, world.seed ^ 0x5a9) - 0.5) * 6 * shake * zoom;
  }
  gameCtx.imageSmoothingEnabled = false;

  // Ground: blit the pre-rendered chunk canvases.
  const ccx0 = Math.floor(x0 / CHUNK_TILES);
  const ccx1 = Math.floor(x1 / CHUNK_TILES);
  const ccy0 = Math.floor(y0 / CHUNK_TILES);
  const ccy1 = Math.floor(y1 / CHUNK_TILES);
  for (let cy = ccy0; cy <= ccy1; cy++) {
    for (let cx = ccx0; cx <= ccx1; cx++) {
      const cv = ground.get(world, cx, cy, season as 0 | 1 | 2 | 3, sprites);
      gameCtx.drawImage(cv, ox + cx * CHUNK_TILES * s, oy + cy * CHUNK_TILES * s, CHUNK_TILES * s, CHUNK_TILES * s);
    }
  }

  const { plants, fruitDots, waterTiles } = collectPlants(x0, y0, x1, y1,
    (tx, ty) => ({ x: ox + tx * s, y: oy + ty * s, baseX: ox + (tx + 0.5) * s, baseY: oy + (ty + 1) * s }), s, zoom);

  // Water, Valdrin-level: drifting glints, foam lines along
  // the shore, twinkling sparkle and a slow shore wash. The
  // depth bands live in the baked ground (a smooth ramp);
  // this live pass is the moving surface on top of it.
  gameCtx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  for (const w of waterTiles) {
    const h = hash2(w.tx, w.ty, world.seed);
    const drift = ((animTime * 5 + h * 40) % 26 - 13) * zoom;
    gameCtx.fillRect(w.px + (4 + h * 12) * zoom + drift, w.py + (10 + h * 12) * zoom, 9 * zoom, 2 * zoom);
  }
  // Sparkle: a few tiles each frame catch the light and
  // blink — the twinkle is hash-gated by frame, so a sparkle
  // appears, holds a beat, and is gone.
  for (const w of waterTiles) {
    const h = hash2(w.tx, w.ty, world.seed ^ 0x5a9);
    const phase = (animTime * 1.4 + h * 7) % 3;
    if (phase > 0.5) continue;
    const a = 0.75 * (1 - phase / 0.5);
    gameCtx.fillStyle = `rgba(255, 255, 255, ${a.toFixed(3)})`;
    gameCtx.fillRect(w.px + (8 + h * 16) * zoom, w.py + (6 + h * 18) * zoom, 3 * zoom, 3 * zoom);
  }
  // Keep the water surface subtle. Tile-sized white foam edges and
  // pale full-cell wash patches created bright rectangular outlines
  // over neighbouring land at mobile zoom, making the overlay look
  // like debug grid boxes. Natural shore shape is already baked into
  // the terrain; drifting glints above provide the only live shimmer.

  // Worn trails: dirt patches where people walk, drawn on the
  // ground before the plants (a path is ground, not a plant).
  // A well-worn trail is cobbled: grey stones with eroded,
  // ragged edges — grass pokes through where stones are
  // missing (Valdrin V1, extending the trail-wear system).
  for (const tr of people.trailsIn(x0, y0, x1, y1)) {
    const a = 0.25 + tr.wear * 0.45;
    gameCtx.fillStyle = `rgba(138, 106, 68, ${a.toFixed(3)})`;
    gameCtx.fillRect(ox + tr.x * s + s * 0.08, oy + tr.y * s + s * 0.08, s * 0.84, s * 0.84);
    if (tr.wear > 0.55) {
      const bx = ox + tr.x * s;
      const by = oy + tr.y * s;
      const cell = s / 3;
      for (let cy = 0; cy < 3; cy++) {
        for (let cx = 0; cx < 3; cx++) {
          // Eroded edges: edge stones sometimes missing, so
          // the cobbles end ragged and grass shows through.
          const edge = cx === 0 || cy === 0 || cx === 2 || cy === 2;
          if (edge && hash2(tr.x * 3 + cx, tr.y * 3 + cy, world.seed ^ 0xc0b) < 0.35) continue;
          const shade = 120 + Math.floor(hash2(tr.x * 3 + cx, tr.y * 3 + cy, world.seed ^ 0xc0c) * 40);
          gameCtx.fillStyle = `rgba(${shade}, ${shade}, ${shade + 8}, ${a.toFixed(3)})`;
          gameCtx.fillRect(bx + cx * cell + cell * 0.14, by + cy * cell + cell * 0.14, cell * 0.72, cell * 0.72);
        }
      }
    }
    // A maintained road (Empty Island): packed dark earth
    // with a stone edge — it reads as a road, not a worn
    // path, and it never fades.
    if (people.isRoad(tr.x, tr.y)) {
      gameCtx.fillStyle = `rgba(96, 74, 48, ${a.toFixed(3)})`;
      gameCtx.fillRect(ox + tr.x * s + s * 0.04, oy + tr.y * s + s * 0.04, s * 0.92, s * 0.92);
      gameCtx.fillStyle = `rgba(140, 140, 148, ${a.toFixed(3)})`;
      gameCtx.fillRect(ox + tr.x * s + s * 0.04, oy + tr.y * s + s * 0.04, s * 0.92, 2 * zoom);
      gameCtx.fillRect(ox + tr.x * s + s * 0.04, oy + tr.y * s + s * 0.96 - 2 * zoom, s * 0.92, 2 * zoom);
    }
  }

  // Cobbled town square (Riteborn art direction): at a
  // tier-2+ town the ground around the site centre is
  // cobbled — grass/dirt tiles only, same grey as the
  // worn-trail cobbles, so the town reads as a town.
  if (people.enabled) {
    for (const site of people.siteList()) {
      if (site.tier < 2) continue;
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > 4) continue;
          const tx = site.x + dx;
          const ty = site.y + dy;
          if (tx < x0 || tx > x1 || ty < y0 || ty > y1) continue;
          const terr = world.tileAt(tx, ty);
          if (terr !== 'grass' && terr !== 'dirt') continue;
          gameCtx.fillStyle = 'rgba(140, 140, 148, 0.85)';
          gameCtx.fillRect(ox + tx * s + s * 0.08, oy + ty * s + s * 0.08, s * 0.84, s * 0.84);
        }
      }
    }
  }

  // Ground scars (Valdrin V1): a building wears the grass
  // under it to dirt as it stands, and the scar heals over
  // five days once the building is gone. Drawn live like the
  // trails — the baked ground never knows about buildings.
  for (const sc of people.scarsIn(x0, y0, x1, y1)) {
    const a = 0.55 * sc.strength;
    gameCtx.fillStyle = `rgba(122, 94, 58, ${a.toFixed(3)})`;
    gameCtx.fillRect(ox + sc.x * s + s * 0.05, oy + sc.y * s + s * 0.05, s * 0.9, s * 0.9);
  }

  // Tilled fields: dark brown soil with furrows, drawn on the
  // ground before the plants so the crop sprites stand in it.
  if (people.enabled) {
    for (const fld of people.farmSummary().fields) {
      for (const t of fld.tiles) {
        if (t.x < x0 || t.x > x1 || t.y < y0 || t.y > y1) continue;
        const fx = ox + t.x * s;
        const fy = oy + t.y * s;
        gameCtx.fillStyle = 'rgba(122, 88, 52, 0.9)';
        gameCtx.fillRect(fx + s * 0.06, fy + s * 0.06, s * 0.88, s * 0.88);
        gameCtx.fillStyle = 'rgba(88, 60, 34, 0.9)';
        for (let r = 0; r < 3; r++) {
          gameCtx.fillRect(fx + s * 0.06, fy + s * (0.22 + r * 0.26), s * 0.88, Math.max(1, s * 0.07));
        }
      }
    }
  }

  // Bones where people died: three small white marks, flat
  // on the ground like the trails.
  if (people.enabled) {
    for (const b of people.bonesList()) {
      if (b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) continue;
      const bx = ox + (b.x + 0.5) * s;
      const by = oy + (b.y + 0.7) * s;
      gameCtx.fillStyle = 'rgba(240, 238, 225, 0.9)';
      gameCtx.fillRect(bx - 4 * zoom, by - 1 * zoom, 8 * zoom, 1.5 * zoom);
      gameCtx.fillRect(bx - 2 * zoom, by - 3 * zoom, 1.5 * zoom, 5 * zoom);
      gameCtx.fillRect(bx + 2 * zoom, by - 2 * zoom, 1.5 * zoom, 4 * zoom);
    }
  }

  const figures = collectFigures(x0, y0, x1, y1,
    (tx, ty) => ({ x: ox + (tx + 0.5) * s, y: oy + (ty + 1) * s }));

  drawGroundPass(plants, figures, fruitDots,
    (tx, ty) => ({ x: ox + (tx + 0.5) * s, y: oy + (ty + 1) * s }), s, zoom, x0, y0, x1, y1);

  // Disaster weather over the ground: rain streaks, tornado
  // funnels, wildfire flames and smoke.
  drawDisasterWeather(x0, y0, x1, y1, ox, oy, s);

  const { warm, night } = drawLightOverlays();
  drawNightClouds(night);
  if (warm > 0.35) {
    // Orange rims on the sun-facing canopy edge: a soft
    // additive gradient glow hugging the canopy's sun side,
    // not a thin stroke — the old 2px line floated on the
    // canopy face and read as yellow rain/scratches.
    const sun = sunPosition(minutesOfDay);
    const side = sun.x > 0.5 ? 1 : -1; // morning sun east, evening west
    gameCtx.save();
    gameCtx.globalCompositeOperation = 'lighter';
    for (const p of plants) {
      if (p.kind !== 'tree') continue;
      const w = p.sprite.w * p.scale * zoom;
      const h = p.sprite.h * p.scale * zoom;
      const cxp = p.baseX + side * w * 0.28;
      const cyp = p.baseY - h * 0.62;
      const rr = w * 0.42;
      const g = gameCtx.createRadialGradient(cxp, cyp, 0, cxp, cyp, rr);
      g.addColorStop(0, `rgba(255, 190, 110, ${(warm * 0.3).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 190, 110, 0)');
      gameCtx.fillStyle = g;
      gameCtx.beginPath();
      gameCtx.arc(cxp, cyp, rr, 0, Math.PI * 2);
      gameCtx.fill();
    }
    gameCtx.restore();
  }
  if (night > 0.35) {
    // Moonlight rims (Riteborn art direction): the same
    // soft canopy glow as the golden-hour rim, but cool
    // silver-blue from the moon's side — a moonlit forest.
    const moon = moonPosition(minutesOfDay);
    const side = moon.x > 0.5 ? 1 : -1;
    gameCtx.save();
    gameCtx.globalCompositeOperation = 'lighter';
    for (const p of plants) {
      if (p.kind !== 'tree') continue;
      const w = p.sprite.w * p.scale * zoom;
      const h = p.sprite.h * p.scale * zoom;
      const cxp = p.baseX + side * w * 0.28;
      const cyp = p.baseY - h * 0.62;
      const rr = w * 0.42;
      const g = gameCtx.createRadialGradient(cxp, cyp, 0, cxp, cyp, rr);
      g.addColorStop(0, `rgba(165, 195, 255, ${(night * 0.15).toFixed(3)})`);
      g.addColorStop(1, 'rgba(165, 195, 255, 0)');
      gameCtx.fillStyle = g;
      gameCtx.beginPath();
      gameCtx.arc(cxp, cyp, rr, 0, Math.PI * 2);
      gameCtx.fill();
    }
    gameCtx.restore();
  }
  // Night water glints: pale dashes on the water, drawn over
  // the veil so they still read in the dark (dark teal water,
  // pale glints).
  if (night > 0.4) {
    gameCtx.fillStyle = `rgba(190, 230, 225, ${(0.22 * night).toFixed(3)})`;
    for (const w of waterTiles) {
      const h = hash2(w.tx, w.ty, world.seed);
      const drift = ((animTime * 3 + h * 40) % 26 - 13) * zoom;
      gameCtx.fillRect(w.px + (4 + h * 12) * zoom + drift, w.py + (10 + h * 12) * zoom, 9 * zoom, 2 * zoom);
    }
  }
  drawVignette(night);
  if (night > 0.35) drawFireflies(night);
  // Campfire glow: a warm pool of light around each lit fire
  // at night, drawn additively over the dim so the fire
  // lights the ground around it (and the people warming
  // there). Radius 6 tiles, stronger the darker it is.
  if (night > 0.05 && people.enabled) {
    gameCtx.save();
    gameCtx.globalCompositeOperation = 'lighter';
    for (const f of people.firesList()) {
      if (!f.lit) continue;
      const fx = ox + (f.x + 0.5) * s;
      const fy = oy + (f.y + 0.5) * s;
      if (fx < -200 || fx > viewW + 200 || fy < -200 || fy > viewH + 200) continue;
      const R = 6 * s;
      const g = gameCtx.createRadialGradient(fx, fy, 0, fx, fy, R);
      g.addColorStop(0, `rgba(255, 150, 40, ${(0.34 * night).toFixed(3)})`);
      g.addColorStop(0.5, `rgba(255, 120, 30, ${(0.16 * night).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 110, 20, 0)');
      gameCtx.fillStyle = g;
      gameCtx.fillRect(fx - R, fy - R, R * 2, R * 2);
    }
    // Furnace glow: the same warm pool, smaller (radius 4
    // tiles), around each lit furnace.
    for (const f of people.furnacesList()) {
      if (!f.lit) continue;
      const fx = ox + (f.x + 0.5) * s;
      const fy = oy + (f.y + 0.5) * s;
      if (fx < -200 || fx > viewW + 200 || fy < -200 || fy > viewH + 200) continue;
      const R = 4 * s;
      const g = gameCtx.createRadialGradient(fx, fy, 0, fx, fy, R);
      g.addColorStop(0, `rgba(255, 150, 40, ${(0.34 * night).toFixed(3)})`);
      g.addColorStop(0.5, `rgba(255, 120, 30, ${(0.16 * night).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 110, 20, 0)');
      gameCtx.fillStyle = g;
      gameCtx.fillRect(fx - R, fy - R, R * 2, R * 2);
    }
    // Lit windows and torches (Valdrin V1 + Riteborn art
    // direction): at night every house window and torch post
    // throws a small warm pool — a town that glows after
    // dark, not just a dark map with fires.
    const vp = valdrinPlacements();
    for (const h of people.hutsList()) {
      const hx = ox + (h.x + 0.5) * s;
      const hy = oy + (h.y + 1) * s - 0.55 * s;
      if (hx < -200 || hx > viewW + 200 || hy < -200 || hy > viewH + 200) continue;
      const R = 1.6 * s;
      const g = gameCtx.createRadialGradient(hx, hy, 0, hx, hy, R);
      g.addColorStop(0, `rgba(255, 200, 110, ${(0.22 * night).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 180, 80, 0)');
      gameCtx.fillStyle = g;
      gameCtx.fillRect(hx - R, hy - R, R * 2, R * 2);
    }
    for (const t of vp.torches) {
      const tx = ox + (t.x + 0.5) * s;
      const ty = oy + (t.y + 1) * s - 0.62 * s;
      if (tx < -200 || tx > viewW + 200 || ty < -200 || ty > viewH + 200) continue;
      const R = 2.2 * s;
      const g = gameCtx.createRadialGradient(tx, ty, 0, tx, ty, R);
      g.addColorStop(0, `rgba(255, 160, 50, ${(0.3 * night).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 140, 30, 0)');
      gameCtx.fillStyle = g;
      gameCtx.fillRect(tx - R, ty - R, R * 2, R * 2);
    }
    gameCtx.restore();
  }
  // Lava and wildfire glow: warm pools of light around live
  // lava and burning tiles at night, like the campfire glow
  // above — but they burn whether or not people are around.
  if (night > 0.05) {
    gameCtx.save();
    gameCtx.globalCompositeOperation = 'lighter';
    for (const l of disasters.lavaIn(x0, y0, x1, y1)) {
      const fx = ox + (l.x + 0.5) * s;
      const fy = oy + (l.y + 0.5) * s;
      if (fx < -200 || fx > viewW + 200 || fy < -200 || fy > viewH + 200) continue;
      const R = 2.5 * s;
      const g = gameCtx.createRadialGradient(fx, fy, 0, fx, fy, R);
      g.addColorStop(0, `rgba(255, 90, 0, ${(0.4 * night * l.heat).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 90, 0, 0)');
      gameCtx.fillStyle = g;
      gameCtx.fillRect(fx - R, fy - R, R * 2, R * 2);
    }
    for (const b of disasters.burningIn(x0, y0, x1, y1)) {
      const fx = ox + (b.x + 0.5) * s;
      const fy = oy + (b.y + 0.5) * s;
      if (fx < -200 || fx > viewW + 200 || fy < -200 || fy > viewH + 200) continue;
      const R = 3 * s;
      const g = gameCtx.createRadialGradient(fx, fy, 0, fx, fy, R);
      g.addColorStop(0, `rgba(255, 140, 30, ${(0.3 * night).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 140, 30, 0)');
      gameCtx.fillStyle = g;
      gameCtx.fillRect(fx - R, fy - R, R * 2, R * 2);
    }
    gameCtx.restore();
  }
  // Place-names on the ground view, zoom-dependent — last,
  // after the night dim, so they stay readable in the dark.
  drawWorldLabels();
}

/** Long diagonal sunbeams from the upper right: wide
 * translucent orange-white bands, soft-edged, rotated so
 * they cut diagonally across the screen. Additive ('lighter')
 * so they genuinely brighten the ground like sun through
 * cloud gaps — a normal alpha overlay over green grass is
 * nearly invisible. Screen-space light, one rotated fill
 * per beam. */
function drawBeams(warm: number): void {
  const a = 0.22 * warm;
  const span = Math.hypot(viewW, viewH);
  gameCtx.save();
  gameCtx.globalCompositeOperation = 'lighter';
  gameCtx.translate(viewW / 2, viewH / 2);
  gameCtx.rotate(-0.6); // diagonal from upper right
  const bands: Array<[number, number]> = [[-0.32, 0.1], [-0.08, 0.06], [0.16, 0.13], [0.38, 0.07]];
  for (const [off, wdt] of bands) {
    const y0 = off * span - (wdt * span) / 2;
    const y1 = off * span + (wdt * span) / 2;
    const g = gameCtx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, 'rgba(255, 200, 130, 0)');
    g.addColorStop(0.5, `rgba(255, 200, 130, ${a.toFixed(3)})`);
    g.addColorStop(1, 'rgba(255, 200, 130, 0)');
    gameCtx.fillStyle = g;
    gameCtx.fillRect(-span / 2, y0, span, y1 - y0);
  }
  gameCtx.restore();
}

/** Fireflies: warm-yellow motes drifting and flickering in
 * the dark. Cell-anchored to absolute 32-tile cells, so each
 * mote sits at a fixed world tile and pans with the world;
 * the drift and flicker run on the animation clock. */
function drawFireflies(night: number): void {
  const cell = 32;
  const ccx = Math.floor(camera.x / cell);
  const ccy = Math.floor(camera.y / cell);
  const s = TILE * zoom;
  const ox = viewW / 2 - camera.x * s;
  const oy = viewH / 2 - camera.y * s;
  for (let i = 0; i < 48; i++) {
    const hx = hash2(ccx * 7 + i, ccy * 3 + i, world.seed ^ 0xf19e);
    const hy = hash2(ccx * 5 + i * 2, ccy * 11 + i, world.seed ^ 0xf19f);
    const tx = ccx * cell + hx * cell;
    const ty = ccy * cell + hy * cell;
    const dx = Math.sin(animTime * 0.3 + i * 1.7) * 8 * zoom;
    const dy = Math.cos(animTime * 0.23 + i * 2.3) * 6 * zoom;
    const px = ox + tx * s + dx;
    const py = oy + ty * s + dy;
    if (px < -10 || px > viewW + 10 || py < -10 || py > viewH + 10) continue;
    const flick = 0.35 + 0.65 * Math.abs(Math.sin(animTime * 1.3 + i * 3.1));
    const a = flick * night;
    const glow = gameCtx.createRadialGradient(px, py, 0, px, py, 7 * zoom);
    glow.addColorStop(0, `rgba(255, 205, 90, ${(a * 0.5).toFixed(3)})`);
    glow.addColorStop(1, 'rgba(255, 205, 90, 0)');
    gameCtx.fillStyle = glow;
    gameCtx.beginPath();
    gameCtx.arc(px, py, 7 * zoom, 0, Math.PI * 2);
    gameCtx.fill();
    gameCtx.fillStyle = `rgba(255, 214, 110, ${a.toFixed(3)})`;
    gameCtx.beginPath();
    gameCtx.arc(px, py, Math.max(1.5, 1.6 * zoom), 0, Math.PI * 2);
    gameCtx.fill();
  }
}

/** The sky effects the renderer is drawing right now, for
 * tests: beam alpha, fireflies per cell, vignette alpha, and
 * the warm/night factors behind them. Same values the draw
 * code uses, so the hook and the picture cannot disagree. */
function skyFxNow(): { beams: number; fireflies: number; vignette: number; warm: number; night: number } {
  const warm = warmFactor(minutesOfDay);
  const night = nightFactor(minutesOfDay);
  return {
    beams: warm > 0.3 ? 0.22 * warm : 0,
    fireflies: night > 0.35 ? 48 : 0,
    vignette: 0.55 * night,
    warm,
    night,
  };
}

// — Place-names on the ground view, zoom-dependent. —
//
// The map panel already labels continents and areas; the
// ground view now does the same, so the world reads as a
// named place when you zoom out — no map button needed.
// Bands: planet + far view (zoom < 0.25) show CONTINENT
// names, 0.25–0.5 shows AREA names, 0.5–1 shows CHUNK
// names, and at close ground zoom (>= 1) the labels are
// gone — no clutter over the trees and huts. Same parchment
// chip + deep-blue ink as the flat map (gold on dark on the
// planet, like the globe map). De-overlap: a chip that would
// collide with one already placed is skipped, so names never
// pile into mush. Labels draw last, after the night dim, so
// they stay readable in the dark — like the map's.

type WorldLabelTier = 'continent' | 'area' | 'chunk' | 'none';

interface WorldLabel {
  tier: 'continent' | 'area' | 'chunk';
  name: string;
  wx: number; // world tile
  wy: number;
  x: number; // screen px (chip centre)
  y: number;
  w: number; // chip px
  h: number;
}

/** The labels placed on the last frame — what the
 * worldLabels() hook reports, so the hook and the picture
 * cannot disagree. */
let lastWorldLabels: { tier: WorldLabelTier; labels: WorldLabel[] } = { tier: 'none', labels: [] };

/** How many place-name chips can show at once: a handful,
 * never a dozen. */
const MAX_WORLD_LABELS = 6;

function worldLabelTier(): WorldLabelTier {
  if (zoom < PLANET_ZOOM) {
    // On the planet: areas while the disc is large,
    // continents when it shrinks to a dot in the stars.
    if (zoom < 0.04) return 'continent';
    return 'area';
  }
  // Hex view: chunk names read on the diorama while zoomed
  // out, where the hexes are small enough to carry them.
  if (hexMode && zoom < 0.5) return 'chunk';
  // Flat ground: chunk names only at far zoom-out, in the
  // far view — never in the detailed ground view.
  if (zoom < 0.15) return 'chunk';
  return 'none';
}

/** The planet's labels, baked into a screen-sized layer at
 * the same centre the globe surface was baked at — so the
 * labels and the land can never move apart. Re-rendered
 * only when the bake centre / zoom / tier changes; every
 * frame the layer is drawn translated by the same residual
 * as the surface and clipped to the disc. Between bakes
 * the label set is frozen, so labels never pop or jump
 * while the globe spins. `labels` are screen px at bake
 * time (residual 0); the live positions are those plus the
 * current residual. */
let planetLabelLayer: {
  key: string;
  canvas: HTMLCanvasElement;
  labels: WorldLabel[];
} | null = null;

function drawWorldLabels(): void {
  // Geographic labels stay hidden; only actual settlement names
  // are rendered by the simulation-backed map layer.
  lastWorldLabels = { tier: 'none', labels: [] };
}

/** Planet labels, baked into the label layer at the bake
 * centre and drawn translated with the surface. The
 * anchors are FIXED world tiles — an area's seed, a
 * continent's first area seed (real land nearest its
 * centroid) — never the centroid of the land currently in
 * view, which moves as the view moves and made the labels
 * slide across the terrain when the globe spun. The layer
 * is re-rendered only when the bake centre / zoom / tier
 * changes, so the label set cannot pop or jump mid-drag;
 * each frame it is drawn with the same residual translation
 * as the globe surface and clipped to the disc, so a label
 * can never sit over the starfield. */
function drawPlanetLabels(
  tier: 'continent' | 'area',
  font: string,
  fontPx: number,
  chipFill: string,
  ink: string,
  R: number,
): void {
  const key = `${world.seed}:${planetBaked.x}:${planetBaked.y}:${zoom.toFixed(4)}:${tier}:${viewW}x${viewH}`;
  if (!planetLabelLayer || planetLabelLayer.key !== key) {
    // Candidates: fixed anchors inside the baked hemisphere.
    const bx0 = planetBaked.x - GLOBE_HALF;
    const by0 = planetBaked.y - GLOBE_HALF;
    const bx1 = planetBaked.x + GLOBE_HALF;
    const by1 = planetBaked.y + GLOBE_HALF;
    const cands: Array<{ name: string; wx: number; wy: number }> = [];
    if (tier === 'continent') {
      for (const c of names.continentsFixed(bx0, by0, bx1, by1)) cands.push({ name: c.name, wx: c.cx, wy: c.cy });
    } else {
      for (const a of names.areasIn(bx0, by0, bx1, by1)) cands.push({ name: a.name, wx: a.cx, wy: a.cy });
    }
    // Forward orthographic projection — the mirror of
    // planetTileAt's inverse — relative to the BAKED centre,
    // with NO residual: the layer is translated by the
    // residual when it is drawn, exactly like the surface.
    // Latitude sign matters: the terrain bake puts a tile
    // with wy above the centre ABOVE the disc centre
    // (renderGlobe: lat = -asin(dy/R), wy = cy + lat...),
    // so the forward lat here is +((wy - by)/GLOBE_HALF)
    // — the minus that used to be here mirrored every label
    // in y, landing it on the wrong latitude's terrain.
    // Skipped near the limb, where the projection squeezes
    // labels off the sphere — and tighter in latitude than
    // the old 1.2, so a label never sits on the white polar
    // cap (which starts at |lat| 1.13).
    const projected: Array<{ name: string; wx: number; wy: number; sx: number; sy: number }> = [];
    for (const c of cands) {
      const lon = ((c.wx - planetBaked.x) / GLOBE_HALF) * (Math.PI / 2);
      const lat = ((c.wy - planetBaked.y) / GLOBE_HALF) * (Math.PI / 2);
      if (Math.abs(lon) > 1.2 || Math.abs(lat) > 1.05) continue;
      const sx = viewW / 2 + R * Math.sin(lon) * Math.cos(lat);
      const sy = viewH / 2 - R * Math.sin(lat);
      // Past 92% of the disc radius the point is off the
      // visible surface (or floating over the starfield).
      if (Math.hypot(sx - viewW / 2, sy - viewH / 2) > R * 0.92) continue;
      projected.push({ name: c.name, wx: c.wx, wy: c.wy, sx, sy });
    }
    // Most relevant first: nearest the screen centre.
    projected.sort(
      (a, b) =>
        Math.hypot(a.sx - viewW / 2, a.sy - viewH / 2) - Math.hypot(b.sx - viewW / 2, b.sy - viewH / 2),
    );
    let layer = planetLabelLayer?.canvas ?? null;
    if (!layer || layer.width !== viewW || layer.height !== viewH) {
      layer = document.createElement('canvas');
      layer.width = viewW;
      layer.height = viewH;
    }
    const lctx = layer.getContext('2d')!;
    lctx.clearRect(0, 0, viewW, viewH);
    lctx.textAlign = 'center';
    lctx.textBaseline = 'middle';
    lctx.font = font;
    const placed: WorldLabel[] = [];
    for (const c of projected) {
      if (placed.length >= MAX_WORLD_LABELS) break;
      const w = Math.ceil(lctx.measureText(c.name).width) + 8;
      const h = fontPx + 6;
      // The layer slides up to ~40px with the residual
      // between bakes, so a chip is only placed if it stays
      // fully on-screen through the whole slide — it is
      // never clamped to the edge, so it can never follow
      // the camera.
      if (c.sx - w / 2 < 42 || c.sx + w / 2 > viewW - 42 || c.sy - h / 2 < 42 || c.sy + h / 2 > viewH - 42) continue;
      // De-overlap: skip a chip that would collide with one
      // already placed (8px margin).
      let clash = false;
      for (const p of placed) {
        if (Math.abs(c.sx - p.x) < (w + p.w) / 2 + 8 && Math.abs(c.sy - p.y) < (h + p.h) / 2 + 8) {
          clash = true;
          break;
        }
      }
      if (clash) continue;
      // Integer-aligned, opaque, no stroke — same reason as
      // the map's chips: no anti-aliased blend pixels
      // against the terrain underneath.
      const x0 = Math.round(c.sx - w / 2);
      const y0 = Math.round(c.sy - h / 2);
      lctx.fillStyle = chipFill;
      lctx.fillRect(x0, y0, w, h);
      lctx.fillStyle = ink;
      lctx.fillText(c.name, x0 + w / 2, y0 + h / 2);
      placed.push({ tier, name: c.name, wx: c.wx, wy: c.wy, x: c.sx, y: c.sy, w, h });
    }
    planetLabelLayer = { key, canvas: layer, labels: placed };
  }
  // Draw the layer with the same residual translation as the
  // globe surface, clipped to the disc — labels and land
  // move as one, and nothing can float over the starfield.
  // Smoothing off keeps the text crisp (integer snapping is
  // ≤1px against the smoothly-shifted surface).
  gameCtx.save();
  gameCtx.beginPath();
  gameCtx.arc(viewW / 2, viewH / 2, R, 0, Math.PI * 2);
  gameCtx.clip();
  gameCtx.imageSmoothingEnabled = false;
  gameCtx.drawImage(planetLabelLayer.canvas, planetResidual.x, planetResidual.y);
  gameCtx.restore();
  // The hook reports live screen positions: baked positions
  // plus the current residual, so hook and picture agree.
  lastWorldLabels = {
    tier,
    labels: planetLabelLayer.labels.map((l) => ({ ...l, x: l.x + planetResidual.x, y: l.y + planetResidual.y })),
  };
}

// — Minimap: a circle showing the land around the view centre. —

const MINI_R = 64; // minimap pixels == tiles sampled around the centre

function hexToRgb(hex: string): [number, number, number] {
  // flatColor's water is a blended rgb() string, everything
  // else a #hex — accept both, or the globe's ocean parses
  // to NaN and renders black.
  if (hex.startsWith('rgb(')) {
    const parts = hex.slice(4, -1).split(',').map((s) => parseInt(s.trim(), 10));
    return [parts[0], parts[1], parts[2]];
  }
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** Hex palette parsed once, so the far-view painter (one
 * colour per tile, tens of thousands of tiles a frame) never
 * pays parseInt per pixel. */
const rgbCache = new Map<string, [number, number, number]>();
function rgbOf(hex: string): [number, number, number] {
  let c = rgbCache.get(hex);
  if (!c) {
    c = hexToRgb(hex);
    rgbCache.set(hex, c);
  }
  return c;
}

/** The flat-map colour of a tile as numbers — the same rule
 * as flatColor, but numeric so the far-view painter and the
 * globe can use it without string round-trips. A tree tile
 * reads as its canopy colour, so forests still read as forest
 * at far zoom where no live tree sprite draws. */
function flatRgb(t: Terrain, x: number, y: number): [number, number, number] {
  if (t === 'grass') {
    const shades = GRASS_SHADES[season];
    return rgbOf(shades[Math.floor(grassShade(x, y, world.seed) * 3) % 3]);
  }
  if (t === 'tree') {
    const sp = treeSpeciesAt(x, y, world.seed);
    return rgbOf(sp ? CANOPY[sp][season] : FLAT_COLORS.tree);
  }
  if (t === 'water' || t === 'shallow') {
    // Water depth as a smooth ramp, same rule as the ground
    // renderer: shallow turquoise at the shore blending to
    // deep teal, darkening gently offshore.
    const d = SEA_LEVEL - elevationAt(x, y, world.seed);
    const tt = Math.max(0, Math.min(1, (d - 0.02) / 0.08));
    const [sr, sg, sb] = rgbOf(FLAT_COLORS.shallow);
    const [dr, dg, db] = rgbOf(FLAT_COLORS.water);
    const dark = 1 - 0.2 * Math.max(0, Math.min(1, (d - 0.12) / 0.18));
    return [
      Math.round((sr + (dr - sr) * tt) * dark),
      Math.round((sg + (dg - sg) * tt) * dark),
      Math.round((sb + (db - sb) * tt) * dark),
    ];
  }
  return rgbOf(FLAT_COLORS[t]);
}

function flatColor(t: Terrain, x: number, y: number): string {
  const [r, g, b] = flatRgb(t, x, y);
  return `rgb(${r},${g},${b})`;
}

function drawMinimap(): void {
  const S = miniCanvas.width;
  miniCtx.clearRect(0, 0, S, S);
  miniCtx.save();
  miniCtx.beginPath();
  miniCtx.arc(S / 2, S / 2, S / 2 - 1, 0, Math.PI * 2);
  miniCtx.clip();
  const cx = Math.floor(camera.x);
  const cy = Math.floor(camera.y);
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const tx = cx - MINI_R + px;
      const ty = cy - MINI_R + py;
      miniCtx.fillStyle = flatColor(world.tileAt(tx, ty), tx, ty);
      miniCtx.fillRect(px, py, 1, 1);
    }
  }
  // Night dims the minimap too, inside the circular clip.
  const miniDark = (1 - lightLevel(minutesOfDay)) * 0.6;
  if (miniDark > 0.01) {
    miniCtx.fillStyle = `rgba(6, 10, 32, ${miniDark.toFixed(3)})`;
    miniCtx.fillRect(0, 0, S, S);
  }
  // Worn trails, huts and people, on top of the dim so they
  // still read at night. Paused people (testmode) do not
  // render — their dots would pollute the minimap checks.
  if (people.enabled) {
    for (const tr of people.trailsIn(cx - MINI_R, cy - MINI_R, cx + MINI_R, cy + MINI_R)) {
      miniCtx.fillStyle = '#8a6a44';
      miniCtx.fillRect(tr.x - (cx - MINI_R), tr.y - (cy - MINI_R), 1, 1);
    }
    for (const h of people.hutsList()) {
      const hx = h.x - (cx - MINI_R);
      const hy = h.y - (cy - MINI_R);
      if (hx < 0 || hx >= S || hy < 0 || hy >= S) continue;
      miniCtx.fillStyle = '#6b4a2b';
      miniCtx.fillRect(hx - 1, hy - 1, 2, 2);
    }
    for (const r of people.renderList()) {
      const px = Math.round(r.x) - (cx - MINI_R);
      const py = Math.round(r.y) - (cy - MINI_R);
      if (px < 0 || px >= S || py < 0 || py >= S) continue;
      miniCtx.fillStyle = r.tunic;
      miniCtx.fillRect(px, py, 1, 1);
    }
  }
  // View centre marker.
  miniCtx.fillStyle = '#fff';
  miniCtx.beginPath();
  miniCtx.arc(S / 2, S / 2, 3, 0, Math.PI * 2);
  miniCtx.fill();
  miniCtx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
  miniCtx.lineWidth = 1;
  miniCtx.beginPath();
  miniCtx.arc(S / 2, S / 2, 3, 0, Math.PI * 2);
  miniCtx.stroke();
  miniCtx.restore();
}

// — World map: every chunk generated so far, at a glance. —

/** Paint the world map: terrain (mountains render as the
 * elevation terrain itself — rock, snow and hillshade, no
 * drawn glyphs), and — when the Elements overlay is on — a
 * coloured dot on every deposit tile
 * (colour = periodic-table category), plus a legend. */
function drawMap(): void {
  if (showGlobe) {
    drawGlobeMap();
    return;
  }
  const { ox, oy, scale, tiles } = mapGeom;
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const x = ox + tx;
      const y = oy + ty;
      mapCtx.fillStyle = flatColor(world.tileAt(x, y), x, y);
      mapCtx.fillRect(tx * scale, ty * scale, scale, scale);
    }
  }
  if (showElements) {
    const deps = world.depositsIn(ox, oy, ox + tiles - 1, oy + tiles - 1);
    const byCat = new Map<string, number>();
    for (const d of deps) {
      if (sim.depositRemainingAt(d.x, d.y) === 0) continue; // mined out
      const def = elementBySymbol(d.element);
      if (!def) continue;
      byCat.set(def.category, (byCat.get(def.category) ?? 0) + 1);
      mapCtx.fillStyle = CATEGORY_COLOR[def.category];
      const s = Math.max(2, scale - 1);
      mapCtx.fillRect(
        (d.x - ox) * scale + (scale - s) / 2,
        (d.y - oy) * scale + (scale - s) / 2,
        s,
        s,
      );
    }
    // Legend: category chips with counts, most common first.
    const chips = [...byCat.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(
        ([cat, n]) =>
          `<span style="color:${CATEGORY_COLOR[cat as keyof typeof CATEGORY_COLOR]}">●</span> ${cat} ${n}`,
      )
      .join(' · ');
    mapLegend.innerHTML = `<b>${deps.length} deposits in view.</b><br>${chips}`;
    // The hint text is only a default: a redraw (e.g. the light
    // level changing) must never wipe an inspection result.
    if (!mapInfoTouched) mapInfo.textContent = 'Tap a marker to inspect a deposit.';
  } else {
    mapLegend.textContent = '';
    if (!mapInfoTouched) mapInfo.textContent = 'Turn on Elements to see every deposit in view.';
  }
  mapCtx.textAlign = 'center';
  mapCtx.textBaseline = 'middle';
  const chip = (name: string, px: number, py: number, font: string): void => {
    mapCtx.font = font;
    const w = Math.ceil(mapCtx.measureText(name).width) + 8;
    const h = parseInt(font.match(/(\d+)px/)?.[1] ?? '10', 10) + 6;
    // Clamp the chip inside the canvas — a seed near the edge
    // must not push its label half off the map.
    px = Math.max(w / 2 + 1, Math.min(tiles * scale - w / 2 - 1, px));
    py = Math.max(h / 2 + 1, Math.min(tiles * scale - h / 2 - 1, py));
    // Integer-aligned, opaque, no stroke: a semi-transparent
    // chip on fractional coordinates anti-aliases its edges
    // against the terrain underneath, and those blend pixels
    // read as rock grey / glyph brown to the strict 0-count
    // map checks. Sharp opaque edges have no blends at all.
    const x0 = Math.round(px - w / 2);
    const y0 = Math.round(py - h / 2);
    mapCtx.fillStyle = '#f7ead0';
    mapCtx.fillRect(x0, y0, w, h);
    // Deep blue ink, not brown or black: a brown text's
    // anti-aliased edge blends through the warm mid-browns
    // the no-peak-glyph check counts, and a black text's edge
    // blends through neutral greys the rock check counts.
    // Blue ink on parchment avoids both — and reads like a
    // hand-inked map label.
    mapCtx.fillStyle = '#1e40af';
    mapCtx.fillText(name, x0 + w / 2, y0 + h / 2);
  };
  // Night dims the world map, same as the land.
  const mapDark = (1 - lightLevel(minutesOfDay)) * 0.55;
  if (mapDark > 0.01) {
    mapCtx.fillStyle = `rgba(6, 10, 32, ${mapDark.toFixed(3)})`;
    mapCtx.fillRect(0, 0, tiles * scale, tiles * scale);
  }
  // Political territory: translucent owned land with crisp borders.
  // Ownership is a nearest-settlement influence field, constrained by each
  // kingdom's current territory radius. This is a real tile overlay, not only
  // decorative rings around settlement centres.
  const territoryColors = ['#ffd166','#7bdff2','#b2f7ef','#f7aef8','#caffbf','#ffadad'];
  const societySnapshot = society.snapshot();
  const knownSites = people.siteList();
  const territoryOwners = new Int32Array(tiles * tiles);
  territoryOwners.fill(-1);
  mapCtx.save();
  mapCtx.globalAlpha = 0.18;
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const kingdomId = society.territoryAt(ox + tx + 0.5, oy + ty + 0.5, knownSites);
      if (kingdomId === null) continue;
      const ownerIndex = societySnapshot.kingdoms.findIndex(k => k.id === kingdomId);
      if (ownerIndex < 0) continue;
      territoryOwners[ty * tiles + tx] = ownerIndex;
      mapCtx.fillStyle = territoryColors[ownerIndex % territoryColors.length];
      mapCtx.fillRect(tx * scale, ty * scale, scale, scale);
    }
  }
  mapCtx.restore();
  // Draw the actual border where an owned tile meets another realm or
  // unclaimed land. The dashed settlement rings remain as local influence cues.
  mapCtx.save();
  mapCtx.lineWidth = Math.max(1, scale * 0.7);
  mapCtx.setLineDash([]);
  for (let ownerIndex = 0; ownerIndex < societySnapshot.kingdoms.length; ownerIndex++) {
    mapCtx.strokeStyle = territoryColors[ownerIndex % territoryColors.length];
    mapCtx.beginPath();
    for (let ty = 0; ty < tiles; ty++) {
      for (let tx = 0; tx < tiles; tx++) {
        if (territoryOwners[ty * tiles + tx] !== ownerIndex) continue;
        const left = tx > 0 ? territoryOwners[ty * tiles + tx - 1] : -1;
        const right = tx + 1 < tiles ? territoryOwners[ty * tiles + tx + 1] : -1;
        const up = ty > 0 ? territoryOwners[(ty - 1) * tiles + tx] : -1;
        const down = ty + 1 < tiles ? territoryOwners[(ty + 1) * tiles + tx] : -1;
        if (left !== ownerIndex) { mapCtx.moveTo(tx * scale, ty * scale); mapCtx.lineTo(tx * scale, (ty + 1) * scale); }
        if (right !== ownerIndex) { mapCtx.moveTo((tx + 1) * scale, ty * scale); mapCtx.lineTo((tx + 1) * scale, (ty + 1) * scale); }
        if (up !== ownerIndex) { mapCtx.moveTo(tx * scale, ty * scale); mapCtx.lineTo((tx + 1) * scale, ty * scale); }
        if (down !== ownerIndex) { mapCtx.moveTo(tx * scale, (ty + 1) * scale); mapCtx.lineTo((tx + 1) * scale, (ty + 1) * scale); }
      }
    }
    mapCtx.stroke();
  }
  mapCtx.restore();
  for (const kingdom of societySnapshot.kingdoms) {
    mapCtx.save();
    mapCtx.strokeStyle = territoryColors[(kingdom.id - 1) % territoryColors.length];
    mapCtx.lineWidth = Math.max(1.5, scale * 0.55);
    mapCtx.setLineDash([Math.max(3, scale * 2), Math.max(2, scale * 1.2)]);
    for (const siteId of kingdom.sites) {
      const site = knownSites[siteId];
      if (!site) continue;
      const cx = (site.x - ox + 0.5) * scale;
      const cy = (site.y - oy + 0.5) * scale;
      mapCtx.beginPath();
      mapCtx.arc(cx, cy, kingdom.territoryRadius * scale, 0, Math.PI * 2);
      mapCtx.stroke();
    }
    mapCtx.restore();
    const capital = knownSites[kingdom.capitalSite];
    if (capital) chip(kingdom.name, (capital.x - ox) * scale, (capital.y - oy - 5) * scale, 'bold 10px Georgia, serif');
  }
  // Settlements that have been named show their name too —
  // drawn BEFORE the huts, so a hut dot never hides under
  // the settlement's own name chip.
  for (const s of people.siteList()) {
    // Hide names for camps and early settlements. A place label
    // becomes visible only once the simulation has produced a
    // town (tier 2) or a more developed city/castle settlement.
    if (!s.name || s.tier < 2) continue;
    if (s.x < ox || s.x > ox + tiles - 1 || s.y < oy || s.y > oy + tiles - 1) continue;
    chip(s.name, (s.x - ox) * scale, (s.y - oy) * scale, 'bold 11px Georgia, serif');
  }
  // Huts and worn trails, on top of the dim so they read at
  // night: brown dots for huts, dirt dots for worn paths.
  // (Paused people draw nothing — see drawMain.)
  if (people.enabled) {
    for (const tr of people.trailsIn(ox, oy, ox + tiles - 1, oy + tiles - 1)) {
      mapCtx.fillStyle = '#8a6a44';
      mapCtx.fillRect((tr.x - ox) * scale, (tr.y - oy) * scale, scale, scale);
    }
    // Maintained roads (Empty Island): darker dots than
    // worn trails. Walls: dark brown dots in a ring;
    // castles: grey squares; gates: gold dots.
    for (const r of people.roadsIn(ox, oy, ox + tiles - 1, oy + tiles - 1)) {
      mapCtx.fillStyle = '#5a4028';
      mapCtx.fillRect((r.x - ox) * scale, (r.y - oy) * scale, scale, scale);
    }
    for (let si = 0; si < people.siteList().length; si++) {
      for (const t of people.wallTilesList(si)) {
        mapCtx.fillStyle = '#4a3220';
        mapCtx.fillRect((t.x - ox) * scale, (t.y - oy) * scale, scale, scale);
      }
      for (const g of people.wallGates(si)) {
        mapCtx.fillStyle = '#e8c84a';
        mapCtx.fillRect((g.x - ox) * scale, (g.y - oy) * scale, scale, scale);
      }
      const castle = people.castleAt(si);
      if (castle && castle.builtDay !== null) {
        mapCtx.fillStyle = '#8d8d94';
        mapCtx.fillRect((castle.x - ox) * scale - 1, (castle.y - oy) * scale - 1, scale + 2, scale + 2);
      }
    }
    for (const t of people.tentsList()) {
      const tx=(t.x-ox)*scale,ty=(t.y-oy)*scale;
      if(tx>=0&&tx<tiles*scale&&ty>=0&&ty<tiles*scale){mapCtx.fillStyle='#b99a68';mapCtx.fillRect(tx-1,ty-1,scale+2,scale+2);}
    }
    for (const h of people.hutsList()) {
      const hx = (h.x - ox) * scale;
      const hy = (h.y - oy) * scale;
      if (hx < 0 || hx >= tiles * scale || hy < 0 || hy >= tiles * scale) continue;
      mapCtx.fillStyle = '#6b4a2b';
      mapCtx.fillRect(hx - 1, hy - 1, scale + 2, scale + 2);
    }
    // Campfires: orange dots (lit) or dark dots (out, embers).
    for (const f of people.firesList()) {
      const fx = (f.x - ox) * scale;
      const fy = (f.y - oy) * scale;
      if (fx < 0 || fx >= tiles * scale || fy < 0 || fy >= tiles * scale) continue;
      mapCtx.fillStyle = f.lit ? '#ff8c1a' : '#5a4632';
      mapCtx.fillRect(fx - 1, fy - 1, scale + 2, scale + 2);
    }
    // Furnaces: grey dots, orange when a smelt is running.
    for (const f of people.furnacesList()) {
      const fx = (f.x - ox) * scale;
      const fy = (f.y - oy) * scale;
      if (fx < 0 || fx >= tiles * scale || fy < 0 || fy >= tiles * scale) continue;
      mapCtx.fillStyle = f.lit ? '#ff8c1a' : '#6e6e75';
      mapCtx.fillRect(fx - 1, fy - 1, scale + 2, scale + 2);
    }
    // Bones: white dots where people died.
    for (const b of people.bonesList()) {
      const bx = (b.x - ox) * scale;
      const by = (b.y - oy) * scale;
      if (bx < 0 || bx >= tiles * scale || by < 0 || by >= tiles * scale) continue;
      mapCtx.fillStyle = '#f0eee1';
      mapCtx.fillRect(bx - 1, by - 1, scale + 2, scale + 2);
    }
    // Fields: dark brown dots for tilled soil; granaries: a
    // gold dot where the food is stored.
    for (const fld of people.farmSummary().fields) {
      for (const t of fld.tiles) {
        mapCtx.fillStyle = '#7a5834';
        mapCtx.fillRect((t.x - ox) * scale, (t.y - oy) * scale, scale, scale);
      }
    }
    for (const g of people.farmSummary().granaries) {
      if (!g.spot) continue;
      const gx = (g.spot.x - ox) * scale;
      const gy = (g.spot.y - oy) * scale;
      if (gx < 0 || gx >= tiles * scale || gy < 0 || gy >= tiles * scale) continue;
      mapCtx.fillStyle = '#e8c84a';
      mapCtx.fillRect(gx - 1, gy - 1, scale + 2, scale + 2);
    }
  }
  // Volcano cones: red triangles, so a volcano reads on the map.
  for (const v of world.volcanoes()) {
    if (v.x < ox || v.x > ox + tiles - 1 || v.y < oy || v.y > oy + tiles - 1) continue;
    const px = (v.x - ox) * scale;
    const py = (v.y - oy) * scale;
    mapCtx.fillStyle = '#ff5a2a';
    mapCtx.beginPath();
    mapCtx.moveTo(px + scale / 2, py);
    mapCtx.lineTo(px + scale, py + scale);
    mapCtx.lineTo(px, py + scale);
    mapCtx.closePath();
    mapCtx.fill();
  }
  // Place-names: continents large at their centroid, areas
  // smaller at their region seed. Each sits on a solid
  // parchment chip — the text's anti-aliased edge then blends
  // dark-on-cream (warm) instead of against the terrain,
  // where it could read as a rock-grey pixel on the map.
  // Geographic regions remain unnamed on the map. Actual
  // settlement and kingdom labels are drawn from simulation state above.
  // View centre marker, on top.
  const mx = (camera.x - ox) * scale;
  const my = (camera.y - oy) * scale;
  mapCtx.fillStyle = '#fff';
  mapCtx.beginPath();
  mapCtx.arc(mx, my, 5, 0, Math.PI * 2);
  mapCtx.fill();
  mapCtx.strokeStyle = '#000';
  mapCtx.lineWidth = 2;
  mapCtx.beginPath();
  mapCtx.arc(mx, my, 5, 0, Math.PI * 2);
  mapCtx.stroke();
}

// — Planet/globe view: the same world as a sphere. —
//
// A presentation of the same procedural world (same seed, same
// continents), not a new world: the visible face maps
// longitude/latitude onto the tiles around the flat map's
// centre, coloured with the flat map's own palette — dark navy
// ocean, green/tan continents, white polar caps — on a black
// starfield, like the reference globe. The flat map keeps
// working; the globe is an added view, toggled from the panel.

let showGlobe = false;
/** Tiles from the globe's centre to its limb. */
const GLOBE_HALF = 256;

// — Hexagonal isometric view (src/hex.ts): a VIEW over the
// same square-grid world, never a second sim. One hex per
// tile, rotatable camera, data layers, a hex globe and a Tour
// that flies between named places. The sim, seed determinism
// and every square-tile system are untouched. —
let hexMode = false;
/** Camera rotation in degrees (the HUD steps it in 90s). */
let hexRotDeg = 0;
/** The rotation the camera is easing toward. */
let hexRotTarget = 0;
let hexGrid = true;
let hexLayer: HexLayer = 'terrain';
let hexRoutes = true;
let lastHexGround: { hexes: number; tiles: number; rotation: number; layer: HexLayer } = { hexes: 0, tiles: 0, rotation: 0, layer: 'terrain' };
let lastHexGlobe: { hexes: number; landmarks: number; layer: HexLayer } = { hexes: 0, landmarks: 0, layer: 'terrain' };
/** The Tour: an animated camera flight between real named
 * places, settlements, volcanoes and landmarks. */
let tour: { active: boolean; stops: Array<{ name: string; x: number; y: number; kind: string }>; index: number; t: number; from: { x: number; y: number }; to: { x: number; y: number }; dwell: number } | null = null;
let lastTour: { active: boolean; stop: string | null; index: number; stops: number } = { active: false, stop: null, index: 0, stops: 0 };
/** Trail dots on the hex globe, cached per bake centre + day. */
let globeRoutesCache: { key: string; dots: Array<{ x: number; y: number }> } | null = null;
/** The rendered planet, cached by seed + season + centre. */
let globeCache: { key: string; canvas: HTMLCanvasElement } | null = null;

function globeKey(cx: number, cy: number): string {
  return `${world.seed}:${season}:${Math.round(cx)}:${Math.round(cy)}`;
}

/** Paint one row of a globe bake into an ImageData buffer.
 * Shared by the map panel's synchronous renderGlobe and the
 * planet view's budgeted bake job, so both paint the same
 * pixels. */
/** Paint one row of the globe bake, from startPx to the row's
 * end — or stop early at the deadline (checked every 32 px)
 * and return the next px to paint, so a row over fresh
 * territory can never blow the frame budget: one row used to
 * cost 100ms+ there (a fresh chunk per few pixels), and the
 * old per-row check only caught it after the fact. Returns S
 * when the row is complete. */
function paintGlobeRow(d: Uint8ClampedArray, S: number, py: number, cx: number, cy: number, startPx: number, deadline: number): number {
  const R = S / 2 - 4;
  const cc = S / 2;
  for (let px = startPx; px < S; px++) {
    if ((px & 31) === 0 && px > startPx && performance.now() >= deadline) return px;
    const dx = px - cc;
    const dy = py - cc;
    const i = (py * S + px) * 4;
    const r2 = dx * dx + dy * dy;
    if (r2 > R * R) {
      // Starfield on black, deterministic per seed: three
      // brightness tiers (a few bright, more mid, many dim)
      // instead of one flat white — the same sky as the
      // planet view, baked into the globe.
      const h = hash2(px, py, world.seed ^ 0x57a2);
      if (h > 0.9985) {
        d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = 255;
      } else if (h > 0.992) {
        d[i] = 215; d[i + 1] = 222; d[i + 2] = 255; d[i + 3] = 255;
      } else if (h > 0.978) {
        d[i] = 140; d[i + 1] = 152; d[i + 2] = 190; d[i + 3] = 255;
      } else {
        d[i] = 4; d[i + 1] = 6; d[i + 2] = 14; d[i + 3] = 255;
      }
      continue;
    }
    // Orthographic projection: longitude/latitude of this point
    // on the visible face, mapped onto the world around the centre.
    const nz = Math.sqrt(1 - r2 / (R * R)); // 1 centre, 0 limb
    const lon = Math.atan2(dx, Math.sqrt(R * R - r2)); // -PI/2..PI/2
    const lat = -Math.asin(dy / R); // north up
    const wx = Math.floor(cx + (lon / (Math.PI / 2)) * GLOBE_HALF);
    const wy = Math.floor(cy + (lat / (Math.PI / 2)) * GLOBE_HALF);
    const t = world.tileAt(wx, wy);
    let [r, gg, b] = flatRgb(t, wx, wy);
    // Dark navy ocean, like the reference globe.
    if (t === 'water' || t === 'shallow') {
      r *= 0.62; gg *= 0.62; b *= 0.62;
    }
    // Limb shading: depth at the edge of the sphere.
    const shadeF = 0.55 + 0.45 * nz;
    r *= shadeF; gg *= shadeF; b *= shadeF;
    // White polar caps, blended AFTER the limb shading so
    // the cap stays bright white at the top of the sphere
    // instead of being darkened grey at the limb.
    const cap = Math.abs(lat) > 1.13 ? Math.min(1, (Math.abs(lat) - 1.13) / 0.12) : 0;
    if (cap > 0) {
      r += (238 - r) * cap;
      gg += (242 - gg) * cap;
      b += (245 - b) * cap;
    }
    d[i] = Math.round(r);
    d[i + 1] = Math.round(gg);
    d[i + 2] = Math.round(b);
    d[i + 3] = 255;
  }
  return S;
}

/** Render the planet once into an offscreen canvas, centred
 * on the given world tile. */
function renderGlobe(cx: number, cy: number): HTMLCanvasElement {
  const S = 220; // offscreen px; upscaled smoothly onto the map canvas
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(S, S);
  for (let py = 0; py < S; py++) paintGlobeRow(img.data, S, py, cx, cy, 0, Infinity);
  g.putImageData(img, 0, 0);
  return cv;
}

/** The cached planet for a centre, re-rendering only when
 * the centre (rounded) changes. */
function globeCanvas(cx: number, cy: number): HTMLCanvasElement {
  const key = globeKey(cx, cy);
  if (!globeCache || globeCache.key !== key) {
    globeCache = { key, canvas: renderGlobe(cx, cy) };
  }
  return globeCache.canvas;
}

/** Paint the map panel in globe mode: the cached planet, the
 * night dim, and the view-centre marker projected onto the
 * sphere. */
function drawGlobeMap(): void {
  const cx = mapGeom.ox + mapGeom.tiles / 2;
  const cy = mapGeom.oy + mapGeom.tiles / 2;
  mapCtx.imageSmoothingEnabled = true;
  mapCtx.drawImage(globeCanvas(cx, cy), 0, 0, mapCanvas.width, mapCanvas.height);
  if (!mapInfoTouched) mapInfo.textContent = 'The world as a planet — same seed, same continents.';
  // Night dims the globe, same as the land.
  const mapDark = (1 - lightLevel(minutesOfDay)) * 0.55;
  if (mapDark > 0.01) {
    mapCtx.fillStyle = `rgba(6, 10, 32, ${mapDark.toFixed(3)})`;
    mapCtx.fillRect(0, 0, mapCanvas.width, mapCanvas.height);
  }
  // No continent or region labels on the globe at world start.
  // The planet stays a natural, unclaimed landscape until the
  // simulation creates named settlements.
  const globeR = Math.min(mapCanvas.width, mapCanvas.height) / 2 - 6;
  // Volcano cones on the visible face: small red dots, same
  // orthographic projection as the continent names above.
  for (const v of world.volcanoes()) {
    const clon = ((v.x - cx) / GLOBE_HALF) * (Math.PI / 2);
    const clat = -((v.y - cy) / GLOBE_HALF) * (Math.PI / 2);
    if (Math.abs(clon) > 1.2 || Math.abs(clat) > 1.05) continue;
    const mx = mapCanvas.width / 2 + globeR * Math.sin(clon) * Math.cos(clat);
    const my = mapCanvas.height / 2 - globeR * Math.sin(clat);
    if (Math.hypot(mx - mapCanvas.width / 2, my - mapCanvas.height / 2) > globeR * 0.92) continue;
    mapCtx.fillStyle = '#ff5a2a';
    mapCtx.beginPath();
    mapCtx.arc(mx, my, 3, 0, Math.PI * 2);
    mapCtx.fill();
  }
  // View centre marker, projected onto the sphere.
  const lon = ((camera.x - cx) / GLOBE_HALF) * (Math.PI / 2);
  const lat = -((camera.y - cy) / GLOBE_HALF) * (Math.PI / 2);
  const R = Math.min(mapCanvas.width, mapCanvas.height) / 2 - 6;
  const mx = mapCanvas.width / 2 + R * Math.sin(lon) * Math.cos(lat);
  const my = mapCanvas.height / 2 - R * Math.sin(lat);
  mapCtx.fillStyle = '#fff';
  mapCtx.beginPath();
  mapCtx.arc(mx, my, 5, 0, Math.PI * 2);
  mapCtx.fill();
  mapCtx.strokeStyle = '#000';
  mapCtx.lineWidth = 2;
  mapCtx.beginPath();
  mapCtx.arc(mx, my, 5, 0, Math.PI * 2);
  mapCtx.stroke();
}

// — Planet-level zoom: the globe as a zoom level, not just
// a map-panel button. —
//
// Below 0.1x the flat world curves away into the planet
// sphere: the same globe render the map panel shows, centred
// on the camera, filling the screen height at the 0.1x switch
// and shrinking into the starfield as you zoom further out.
//
// The spin is smooth, not stepped: the globe is baked at a
// centre rounded to 32 tiles, but the drawn surface is the
// cached bake TRANSLATED by the residual (camera − baked
// centre), so it follows the camera continuously between
// bakes instead of jumping 32 tiles at a time. The bake is
// throttled while dragging, and a residual over 12 tiles
// forces an immediate re-bake (beyond that the translation's
// limb error would show). A flick keeps the globe spinning
// briefly and eases to a stop (planetVel, decayed per frame).

/** The globe's bake centre: the camera rounded to 32 tiles. */
function planetBakeCentre(): { x: number; y: number } {
  // Longitude can tolerate a wider bake interval because its
  // horizontal residual is a small, stable screen translation.
  // Latitude cannot: sliding a spherical texture vertically
  // stretches it at the limb. Re-centre latitude in short steps
  // so vertical drags rotate the sphere without white gaps.
  return {
    x: Math.floor(camera.x / 32) * 32,
    y: Math.round(camera.y / 8) * 8,
  };
}

/** The centre the planet's cached canvas was baked at. */
let planetBaked = { x: 0, y: 0 };
/** The residual translation applied to the baked surface
 * (screen px) — the in-world planet labels use the same
 * offset so they stick to the surface, not the disc. */
let planetResidual = { x: 0, y: 0 };
/** The planet's own cached canvas (separate from the map
 * panel's globeCache, so opening the map never swaps the
 * planet's surface mid-drag). */
let planetCache: { key: string; canvas: HTMLCanvasElement } | null = null;
let planetBakeAt = 0;
const PLANET_BAKE_MS = 90;
const PLANET_MAX_RESIDUAL = 12;

/** A globe bake in progress: the 220x220 surface is painted
 * row by row, a few ms per frame, so scrolling the globe
 * never blocks the main thread. A full synchronous bake cost
 * 2.6-3.4s at a fresh centre (measured 2026-12-05) — a freeze
 * that reads as a white/dead globe on the phone, where the
 * tab can be killed for unresponsiveness mid-scroll. While a
 * bake runs, the previous surface keeps drawing, translated
 * by the residual, exactly as the old throttle did. */
const GLOBE_S = 220;
interface GlobeBakeJob {
  cx: number;
  cy: number;
  key: string;
  canvas: HTMLCanvasElement;
  g: CanvasRenderingContext2D;
  img: ImageData;
  nextRow: number;
  /** Pixel within nextRow to resume from (mid-row deadline). */
  nextPx: number;
}
let planetBakeJob: GlobeBakeJob | null = null;
/** Max ms a bake may spend in one frame. */
const PLANET_BAKE_BUDGET_MS = 12;

function startPlanetBake(cx: number, cy: number): GlobeBakeJob {
  const cv = document.createElement('canvas');
  cv.width = GLOBE_S;
  cv.height = GLOBE_S;
  const g = cv.getContext('2d')!;
  const job: GlobeBakeJob = {
    cx,
    cy,
    key: globeKey(cx, cy),
    canvas: cv,
    g,
    img: g.createImageData(GLOBE_S, GLOBE_S),
    nextRow: 0,
    nextPx: 0,
  };
  planetBakeJob = job;
  return job;
}

/** Paint rows of the bake job until the frame budget is spent.
 * Returns true when the surface is complete and installed as
 * the planet cache. The deadline is checked INSIDE each row
 * (every 32 px) and the row resumes mid-row next frame — a
 * row over fresh territory used to cost 100ms+ in one go
 * (a fresh chunk per few pixels) and the old per-row check
 * only caught it after the fact. */
function stepPlanetBake(job: GlobeBakeJob): boolean {
  const deadline = performance.now() + PLANET_BAKE_BUDGET_MS;
  while (job.nextRow < GLOBE_S) {
    job.nextPx = paintGlobeRow(job.img.data, GLOBE_S, job.nextRow, job.cx, job.cy, job.nextPx, deadline);
    if (job.nextPx < GLOBE_S) break; // row unfinished: budget spent
    job.nextRow++;
    job.nextPx = 0;
    if (performance.now() >= deadline) break;
  }
  if (job.nextRow >= GLOBE_S) {
    job.g.putImageData(job.img, 0, 0);
    planetCache = { key: job.key, canvas: job.canvas };
    planetBaked = { x: job.cx, y: job.cy };
    if (planetBakeJob === job) planetBakeJob = null;
    return true;
  }
  return false;
}

/** Inertia after a flick on the planet, tiles per second. */
let planetVel = { x: 0, y: 0 };

function drawPlanet(): void {
  const stars = getStarfield();
  // Black space, the milky-way band, then the stars: the far
  // layer stays fixed to the viewport (at infinity); the near
  // layer drifts a few px as the globe spins, for parallax.
  gameCtx.fillStyle = '#04060e';
  gameCtx.fillRect(0, 0, viewW, viewH);
  gameCtx.save();
  gameCtx.translate(viewW / 2, viewH / 2);
  gameCtx.rotate((-24 * Math.PI) / 180);
  const band = gameCtx.createLinearGradient(0, -viewH * 0.16, 0, viewH * 0.16);
  band.addColorStop(0, 'rgba(170, 195, 255, 0)');
  band.addColorStop(0.5, 'rgba(170, 195, 255, 0.07)');
  band.addColorStop(1, 'rgba(170, 195, 255, 0)');
  gameCtx.fillStyle = band;
  gameCtx.fillRect(-viewW, -viewH * 0.16, viewW * 2, viewH * 0.32);
  gameCtx.restore();
  // Bounded sinusoidal drift: continuous, never jumps, and it
  // moves as the globe spins.
  const driftX = 7 * Math.sin((camera.x * Math.PI * 2) / 512);
  const driftY = 7 * Math.sin((camera.y * Math.PI * 2) / 512);
  for (const s of stars) {
    const a = s.alpha * twinkleFactor(s);
    if (a < 0.05) continue;
    const px = s.x * viewW + (s.layer === 1 ? driftX : 0);
    const py = s.y * viewH + (s.layer === 1 ? driftY : 0);
    gameCtx.fillStyle = s.tint === '#ffffff' ? `rgba(255, 255, 255, ${a.toFixed(3)})` : hexA(s.tint, a);
    gameCtx.fillRect(px, py, s.size, s.size);
    // The brightest stars get a cross sparkle.
    if (s.size >= 3) {
      gameCtx.fillRect(px - 2, py + 1, 7, 1);
      gameCtx.fillRect(px + 1, py - 2, 1, 7);
    }
  }
  const bc = planetBakeCentre();
  const key = globeKey(bc.x, bc.y);
  const residual = Math.max(Math.abs(camera.x - planetBaked.x), Math.abs(camera.y - planetBaked.y));
  // A bake over new territory generates chunks and used to take
  // seconds — during an active drag it would stall the pointer,
  // so drags throttle bake STARTS harder (400ms) and let the
  // surface slide further (24 tiles) before forcing one; the
  // translation below keeps the motion continuous and the bake
  // catches up when the drag slows or ends. The bake itself is
  // budgeted a few ms per frame (stepPlanetBake), so it can
  // never freeze the game mid-scroll the way the old
  // synchronous bake did.
  const bakeMs = dragging ? 180 : PLANET_BAKE_MS;
  // Vertical globe motion changes latitude, not a flat screen
  // translation. Re-bake at smaller vertical offsets and keep the
  // previous complete sphere centred while the new projection is
  // prepared; this avoids the globe shearing, clipping, or exposing
  // the white/blank backing during up/down drags.
  const residCap = 8;
  // The finished surface for this centre, if one exists.
  let cv: HTMLCanvasElement | null = planetCache && planetCache.key === key ? planetCache.canvas : null;
  if (cv) {
    planetBaked = bc;
    planetBakeJob = null;
  } else {
    // Never cancel a partially painted globe just because the
    // camera crossed another bake centre. On a fast vertical drag
    // that repeatedly restarted the 220px bake, the surface could
    // never finish and the stale image slid off the planet.
    // Finish the current bake, keep drawing the last complete one,
    // then immediately queue the newest centre.
    if (!planetBakeJob) {
      const throttleOk = !planetCache || performance.now() - planetBakeAt >= bakeMs || residual > residCap;
      if (throttleOk) {
        planetBakeAt = performance.now();
        startPlanetBake(bc.x, bc.y);
      }
    }
    if (planetBakeJob) stepPlanetBake(planetBakeJob);
    if (planetCache && planetCache.key === key) {
      cv = planetCache.canvas;
      planetBaked = bc;
    }
    // No finished surface yet (first planet view, or a bake
    // still running): fall back to the stale surface, which the
    // translation below keeps glued to the camera — or nothing
    // at all, and the disc area shows starfield until the bake
    // lands a few frames later.
    if (!cv) cv = planetCache?.canvas ?? null;
  }
  const D = (zoom / PLANET_ZOOM) * viewH;
  // Screen px per tile at the disc centre (orthographic
  // projection, linear near the centre): the residual
  // translation that keeps the surface glued to the camera
  // between bakes. x flips (centre +x moves the surface −x);
  // y does not (the projection's latitude sign).
  const pxPerTile = (D / 2) * (106 / 110) * (Math.PI / 2) / 256;
  const ox = -(camera.x - planetBaked.x) * pxPerTile;
  // Do not linearly slide a spherical texture north/south: that
  // is the source of the vertical stretch and white gaps at the
  // limb. Latitude is applied by the next orthographic bake.
  const oy = 0;
  planetResidual = { x: ox, y: oy };
  const R = (D / 2) * (106 / 110);
  // The disc stays centred; only the surface inside it slides.
  // No finished surface yet: the disc area shows starfield
  // until the budgeted bake lands a few frames later.
  if (cv) {
    gameCtx.save();
    gameCtx.beginPath();
    gameCtx.arc(viewW / 2, viewH / 2, R, 0, Math.PI * 2);
    gameCtx.clip();
    gameCtx.imageSmoothingEnabled = true;
    gameCtx.drawImage(cv, viewW / 2 - D / 2 + ox, viewH / 2 - D / 2 + oy, D, D);
    gameCtx.restore();
  }
  // Night dims the planet, same as the land.
  const mapDark = (1 - lightLevel(minutesOfDay)) * 0.55;
  if (mapDark > 0.01) {
    gameCtx.fillStyle = `rgba(6, 10, 32, ${mapDark.toFixed(3)})`;
    gameCtx.fillRect(0, 0, viewW, viewH);
  }
  // Volcano cones on the visible face: red dots, same
  // orthographic projection as the planet labels (plus the
  // residual translation, so they stick to the surface).
  for (const v of world.volcanoes()) {
    const lon = ((v.x - planetBaked.x) / GLOBE_HALF) * (Math.PI / 2);
    const lat = ((v.y - planetBaked.y) / GLOBE_HALF) * (Math.PI / 2);
    if (Math.abs(lon) > 1.2 || Math.abs(lat) > 1.05) continue;
    const mx = viewW / 2 + R * Math.sin(lon) * Math.cos(lat) + planetResidual.x;
    const my = viewH / 2 - R * Math.sin(lat) + planetResidual.y;
    if (Math.hypot(mx - viewW / 2, my - viewH / 2) > R * 0.92) continue;
    gameCtx.fillStyle = '#ff5a2a';
    gameCtx.beginPath();
    gameCtx.arc(mx, my, 3, 0, Math.PI * 2);
    gameCtx.fill();
  }
  // Hex globe: hexagonal tiles, landmarks and routes over
  // the planet (a no-op unless hex mode is on).
  drawHexGlobe(R);
}

/** The world tile under a screen point on the planet — the
 * inverse of the globe's orthographic projection. Null when
 * the tap is off the sphere (on the starfield). It inverts
 * the DISPLAYED picture, not an ideal sphere at the camera:
 * the baked surface is drawn translated by planetResidual,
 * so the screen point is first un-shifted by the residual
 * and then inverted against the BAKED centre — the same
 * centre the terrain and the labels were baked at. Inverting
 * against the camera instead was wrong by the projection's
 * nonlinearity whenever the bake was stale (up to 8 tiles
 * after a spin), even though labels and land were glued. */
function planetTileAt(sx: number, sy: number, centre?: { x: number; y: number }): { x: number; y: number } | null {
  const D = (zoom / PLANET_ZOOM) * viewH;
  const Rp = D / 2;
  let dx = sx - planetResidual.x - viewW / 2;
  let dy = sy - planetResidual.y - viewH / 2;
  const dist = Math.hypot(dx, dy);
  // A tap just past the limb — e.g. the baked surface stepped
  // under the finger mid-tap while the budgeted bake catches
  // up after a big pan — lands on the nearest limb tile
  // instead of doing nothing. A tap far from the disc (empty
  // starfield) still misses.
  if (dist > Rp) {
    if (dist > Rp * 1.15) return null;
    dx = (dx / dist) * Rp;
    dy = (dy / dist) * Rp;
  }
  // Offscreen globe canvas coords: S=220, R=106, centre 110.
  const px = (dx / D) * 220 + 110;
  const py = (dy / D) * 220 + 110;
  const R = 106;
  let ox = px - 110;
  let oy = py - 110;
  const r2 = ox * ox + oy * oy;
  if (r2 > R * R) {
    const r = Math.sqrt(r2);
    ox = (ox / r) * R;
    oy = (oy / r) * R;
  }
  const lon = Math.atan2(ox, Math.sqrt(R * R - r2));
  const lat = -Math.asin(oy / R);
  // The baked surface is centred on the bake centre, so the
  // inverse uses it — never the live camera.
  const c = centre ?? { x: planetBaked.x, y: planetBaked.y };
  return {
    x: Math.floor(c.x + (lon / (Math.PI / 2)) * GLOBE_HALF),
    y: Math.floor(c.y + (lat / (Math.PI / 2)) * GLOBE_HALF),
  };
}

/** A tap on the planet pans the camera to that tile — zoom
 * back in and you land where you tapped. */
function planetTap(sx: number, sy: number): void {
  if (zoom >= PLANET_ZOOM) {
    groundTap(sx, sy);
    return;
  }
  // Against the baked centre first (exact while the bake is
  // settled). If the tap falls off the disc there — the bake
  // is mid-flight after a big pan — fall back to the live
  // camera centre: landing a few tiles off beats a dead tap.
  const t = planetTileAt(sx, sy) ?? planetTileAt(sx, sy, camera);
  if (!t) return;
  camera = { x: t.x, y: t.y };
}

// Tap a person on the ground view to see who they are. A tap
// on empty ground hides the card.
const personCard = document.getElementById('person-info') as HTMLDivElement;
const personNameEl = document.getElementById('person-name') as HTMLHeadingElement;
const personStateEl = document.getElementById('person-state') as HTMLDivElement;
const personNeedsEl = document.getElementById('person-needs') as HTMLDivElement;
const personTraitsEl = document.getElementById('person-traits') as HTMLDivElement;
const personMindEl = document.getElementById('person-mind') as HTMLDivElement;
const personKnowEl = document.getElementById('person-know') as HTMLDivElement;
const personLifeEl = document.getElementById('person-life') as HTMLDivElement;
const personSpecialEl = document.getElementById('person-special') as HTMLDivElement;
const peoplePanel = document.getElementById('people-panel') as HTMLElement | null;
const peopleListEl = document.getElementById('people-list') as HTMLDivElement | null;
const peopleCountEl = document.getElementById('people-count') as HTMLDivElement | null;
function renderPeoplePanel(): void {
  if (!peopleListEl || !peopleCountEl) return;
  const citizens = people.peopleList().slice().sort((a,b) => a.id-b.id);
  peopleCountEl.textContent = `${citizens.length} living people · Select anyone to inspect their life`;
  peopleListEl.innerHTML = '';
  for (const citizen of citizens) {
    const mind = socialHistory.person(citizen.id);
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'people-row';
    row.dataset.personId = String(citizen.id);
    const mood = mind?.mood ?? 'forming';
    const age = Math.floor(citizen.ageDays / 120);
    const site = people.siteList()[citizen.site]?.name ?? `Settlement ${citizen.site + 1}`;
    const actionLabels: Record<string,string> = {
      toTree:'walking to trees',chop:'harvesting wood',toHome:'carrying resources home',toBuild:'walking to the house site',build:'building a house',
      toFood:'walking to food',gather:'gathering food',toWater:'walking to water',drink:'drinking',
      toRest:'going to rest',rest:'resting',toFire:'going to the fire',warm:'warming up',
      toField:'walking to a field',sow:'planting crops',toCrop:'walking to crops',toFruit:'walking to fruit',
      pickFruit:'picking fruit',mine:'mining',toDeposit:'walking to a mine',toRock:'walking to stone',
      gatherStone:'gathering stone',travel:'travelling',visit:'visiting',sail:'sailing',
      buildWall:'building a wall',buildCastle:'building a keep',toProject:'walking to a civic work site',buildProject:'constructing a bridge or dock',idle:'idle / choosing a task',
      walk:'walking',guard:'on guard',eat:'eating',mill:'milling grain',bake:'baking bread',
      smelt:'smelting',makeTool:'making a tool',buildFurnace:'building a furnace',plantTree:'planting a tree',
      toOrchard:'walking to plant a tree'
    };
    row.innerHTML = '';
    const identity = document.createElement('span');
    identity.className = 'people-row-name';
    identity.textContent = `${citizen.sex === 'female' ? '♀' : '♂'} ${citizen.name} ${citizen.surname}`;
    const detail = document.createElement('span');
    detail.className = 'people-row-detail';
    detail.textContent = `${age}y · ${citizen.profession} · ${actionLabels[citizen.state] ?? citizen.state} · ${mood} · ${site}`;
    row.append(identity, detail);
    peopleListEl.appendChild(row);
  }
}
document.getElementById('people-btn')?.addEventListener('click', () => {
  if (peoplePanel) peoplePanel.hidden = !peoplePanel.hidden;
  renderPeoplePanel();
});
document.getElementById('people-close')?.addEventListener('click', () => {
  if (peoplePanel) peoplePanel.hidden = true;
});
peopleListEl?.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const row = target.closest<HTMLButtonElement>('[data-person-id]');
  if (!row) return;
  const id = Number(row.dataset.personId);
  if (Number.isFinite(id)) {
    const citizen = people.peopleList().find(p => p.id === id);
    if (citizen) camera = { x: citizen.x, y: citizen.y };
    if (peoplePanel) peoplePanel.hidden = true;
    showPersonCard(id);
  }
});
/** The person the card is showing — the trait buttons act
 * on this id (WorldBox traits: give / remove from the card). */
let cardPersonId: number | null = null;
document.getElementById('person-close')?.addEventListener('click', () => {
  personCard.hidden = true;
  cardPersonId = null;
});

function showPersonCard(id: number): void {
  const d = people.personDetail(id);
  if (!d) {
    personCard.hidden = true;
    cardPersonId = null;
    return;
  }
  cardPersonId = id;
  const toolName =
    d.tool === 'none' ? 'bare hands' : d.tool === 'stone' ? 'stone flakes' : d.tool === 'wood' ? 'wooden axe' : `${d.tool} axe`;
  const pickName = d.pick === 'none' ? 'no pick' : `${d.pick} pick`;
  const weaponName = d.weapon === 'none' ? 'unarmed' : d.weapon;
  const armourName = d.armor === 'none' ? 'no armour' : d.armor;
  const oreBits = [`Cu ${d.ore.copper}`, `Sn ${d.ore.tin}`, `Fe ${d.ore.iron}`, `C ${d.ore.coal}`].filter((b) => !b.endsWith(' 0')).join(' ');
  personNameEl.textContent = `${d.name} ${d.surname} — ${d.race === 'elf' ? '🧝 Elf' : '🧑 Human'} · ${d.state} · 👷 ${d.profession}`;
  const ageYears = Math.floor(d.ageDays / 120);
  const lifeStage = ageYears < 2 ? 'infant' : ageYears < 13 ? 'child' : ageYears < 18 ? 'teenager' : ageYears < 60 ? 'adult' : 'elder';
  const family = society.familyOf(id);
  const parentNames = people.peopleList().filter(p => p.id === d.motherId || p.id === d.fatherId).map(p => `${p.name} ${p.surname}`);
  // Breeding: courtship and pregnancy read on the card —
  // who they are courting (and since when), and when the
  // child is due.
  const partnerName = d.courtship ? (people.peopleList().find(p => p.id === d.courtship!.partnerId)?.name ?? 'someone') : null;
  const courtshipBit = d.courtship ? ` · 💕 Courting ${partnerName} since Day ${d.courtship.startedDay}` : '';
  const pregnancyBit = d.pregnant ? ` · 🤰 Pregnant, due Day ${d.pregnant.dueDay}` : '';
  // Valdrin V3: coin, faith, jail and plague state read on
  // the card — the crown's reach is visible per person.
  const faithBit = d.faith ? ` · 🙏 ${d.faith}` : '';
  const coinBit = d.coin > 0 ? ` · 🪙 ${d.coin} coin` : '';
  // The settlement's market prices, so a tap on any
  // resident shows what grain, wood and iron cost here.
  const sitePrices = kingdom.marketPrices().get(d.site);
  const siteMarketBit = sitePrices
    ? ` · 📈 Market: grain ${sitePrices.find((p) => p.good === 'grain')?.price ?? '?'}c · wood ${sitePrices.find((p) => p.good === 'wood')?.price ?? '?'}c · iron ${sitePrices.find((p) => p.good === 'iron')?.price ?? '?'}c`
    : '';
  const jailBit = d.jailedUntil > day ? ` · ⛓️ Jailed until Day ${d.jailedUntil}` : '';
  const plagueBit = kingdom.infectedIds().includes(d.id) ? ' · 🤒 Plague' : '';
  // Life goal + journey (Empty Island): what this person
  // is aiming at, and where they are travelling to.
  const goalBit = d.goal ? ` · 🎯 Goal: ${d.goal.label}${d.goal.kind === 'learn-craft' ? ` (${d.goal.detail})` : ''}` : '';
  const journeyBit = d.journey
    ? ` · 🧭 ${d.journey.phase === 'visit' ? `Visiting Site ${d.journey.destSite + 1}` : d.journey.bySea ? `Sailing to Site ${d.journey.destSite + 1}` : `Travelling to Site ${d.journey.destSite + 1}`}${d.journey.cargoGrain > 0 ? ` (${d.journey.cargoGrain} grain)` : ''}`
    : '';
  const goalsDoneBit = d.goalsDone.length ? ` · ✅ ${d.goalsDone.map((g) => g.kind).join(', ')}` : '';
  // Special traits (WorldBox traits): carried traits read
  // on the card, and the player gives or removes them
  // from the buttons below.
  const specialBit = d.special.length
    ? ` · ✨ ${d.special.map((t) => `${SPECIAL_TRAITS[t].icon} ${SPECIAL_TRAITS[t].name}`).join(', ')}`
    : '';
  personStateEl.textContent = `👤 ${ageYears}-year-old ${lifeStage} · ${d.sex} · ${d.race} · 👪 ${family?.name ?? 'No family record'}${parentNames.length ? ` · Parents: ${parentNames.join(' & ')}` : ''}${courtshipBit}${pregnancyBit}${faithBit}${coinBit}${jailBit}${plagueBit}${goalBit}${journeyBit}${goalsDoneBit}${specialBit} · 🏡 ${d.siteName ?? `Site ${d.site + 1}`} · 🪵 ${d.carried} wood · 🍎 ${d.food} food · 🌾 ${d.grain} grain · 🍞 ${d.bread} bread · 🌱 ${d.seeds.wheat + d.seeds.barley} seeds · 🔧 ${toolName} · ⛏️ ${pickName} · ⚔️ ${weaponName} · 🛡️ ${armourName}${d.stone > 0 ? ` · 🪨 ${d.stone} stone` : ''}${oreBits ? ` · ⛏️ ${oreBits}` : ''}${siteMarketBit}`;
  const n = d.needs;
  personNeedsEl.textContent =
    `🍗 ${Math.round(n.hunger)} · 💧 ${Math.round(n.thirst)} · ⚡ ${Math.round(n.energy)} · 🌡️ ${Math.round(n.warmth)} · ❤️ ${Math.round(n.health)}`;
  const t = d.traits;
  personTraitsEl.textContent =
    `Curious ${t.curiosity} · Smart ${t.intelligence} · Creative ${t.creativity} · Memory ${t.memory} · Strong ${t.strength} · Social ${t.sociability} · Cooperative ${t.cooperation} · Cautious ${t.caution} · Ambitious ${t.ambition}`;
  const know = d.knowledge.map((k) => `${k.name}: ${k.levelName}`).join(' · ') || 'Knows nothing yet.';
  const skills = d.skills.map((s) => `${s.id} Lv${s.level}`).join(' · ');
  const mind = socialHistory.person(id);
  const focusLabels: Record<string, string> = {
    toTree:'walking to harvest a tree', chop:'harvesting wood', toHome:'carrying resources home',
    toBuild:'walking to the house site', build:'building a house', toFood:'walking to gather food', gather:'gathering food',
    toWater:'walking to water', drink:'drinking', toRest:'going home to rest', rest:'resting',
    toFire:'going to the fire', warm:'warming by the fire', toField:'going to a field',
    sow:'planting crops', toCrop:'walking to harvest crops', toFruit:'walking to fruit',
    pickFruit:'picking fruit', mine:'mining ore', toDeposit:'walking to a mine',
    toRock:'walking to gather stone', gatherStone:'gathering stone', travel:'travelling',
    visit:'visiting another settlement', sail:'sailing', buildWall:'building a wall',
    buildCastle:'building a keep', idle:'resting or deciding what to do next', walk:'walking',
    guard:'standing guard', eat:'eating', mill:'milling grain', bake:'baking bread',
    smelt:'smelting metal', makeTool:'making a tool', buildFurnace:'building a furnace',
    plantTree:'planting a tree', toOrchard:'walking to plant an orchard',
  };
  const strongestWant = mind?.wants[0];
  personMindEl.textContent = mind
    ? `🧠 Thought: ${mind.thought} Next: ${mind.nextStep}${mind.blockedReason?` Blocked: ${mind.blockedReason}`:''} Friends: ${mind.friends.join(', ')||'none yet'}. Mood: ${mind.mood}. Current focus: ${focusLabels[d.state] ?? d.state}. ${d.goal ? `Long-term goal: ${d.goal.label} — ${d.goal.detail}. ` : ''}${strongestWant ? `Strongest want: ${strongestWant.reason} (${Math.round(strongestWant.urgency)}%). ` : ''}Other wants: ${mind.wants.slice(1, 5).map(w => `${w.name}: ${w.reason} (${Math.round(w.urgency)}%)`).join(' · ')}. Stress ${mind.stress}/100 · Daily attitude: ${mind.attitude}. Feelings: ${mind.emotions.slice(0, 5).map(e => `${e.name} ${e.strength}%`).join(' · ')}. Stories heard: ${mind.knownStories}.`
    : `Current focus: ${focusLabels[d.state] ?? d.state}. Their emotional profile is forming.`;
  personKnowEl.textContent = `${know} — ${skills} · Learning growth ${Math.round(d.learningXp)}/100 toward greater intelligence`;
  // Life summary (Valdrin V2): born, jobs, discoveries,
  // partner and children, death — the record the chronicle
  // keeps even after the person is gone.
  if (personLifeEl) {
    const life = d.life;
    if (life) {
      const names = new Map(people.lifeRecords().map((r) => [r.id, `${r.name} ${r.surname}`]));
      const siteName = people.siteList()[life.birthSite]?.name ?? `Site ${life.birthSite + 1}`;
      const jobs = life.jobs.map((j) => `${j.profession} (Day ${j.day})`).join(', ') || 'no trade yet';
      const discs = life.discoveries.map((k) => `${k.name} (Day ${k.day})`).join(', ') || 'none yet';
      const partner = life.partnerId !== null ? (names.get(life.partnerId) ?? 'unknown') : 'none';
      const kids = life.children.map((c) => names.get(c) ?? `#${c}`).join(', ') || 'none';
      const fate = life.deathDay !== null
        ? `Died Day ${life.deathDay} (${life.deathCause})${life.burial ? ` · ${life.burial === 'burn' ? 'Burned on the pyre' : 'Laid in the grove'}` : ''}`
        : `Alive, ${ageYears} years old`;
      const specialLine = life.special.length
        ? ` · ✨ Traits: ${life.special.map((t) => SPECIAL_TRAITS[t].name).join(', ')}`
        : '';
      personLifeEl.textContent = `📖 Born Day ${life.birthDay} at ${siteName} · Jobs: ${jobs} · Discoveries: ${discs} · Partner: ${partner} · Children: ${kids} · ${fate}${specialLine}`;
    } else {
      personLifeEl.textContent = '';
    }
  }
  // Special-trait buttons (WorldBox traits): one per trait,
  // tap to give, tap again to take away — the unlocked
  // mechanic. Rebuilt on every card render so the state
  // always matches the person.
  if (personSpecialEl) {
    personSpecialEl.innerHTML = '';
    for (const tid of SPECIAL_TRAIT_IDS) {
      const def = SPECIAL_TRAITS[tid];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'special-btn' + (d.special.includes(tid) ? ' given' : '');
      btn.dataset.trait = tid;
      btn.textContent = `${def.icon} ${def.name}`;
      btn.title = def.blurb;
      btn.addEventListener('click', () => {
        if (cardPersonId === null) return;
        if (people.personDetail(cardPersonId)?.special.includes(tid)) people.removeSpecial(cardPersonId, tid);
        else people.giveSpecial(cardPersonId, tid);
        showPersonCard(cardPersonId);
      });
      personSpecialEl.appendChild(btn);
    }
  }
  personCard.hidden = false;
}

function groundTap(sx: number, sy: number): void {
  if (!people.enabled) return;
  let tx: number;
  let ty: number;
  if (hexMode) {
    const t = hexScreenToTile(sx, sy, hexView());
    tx = t.x;
    ty = t.y;
  } else {
    const s = TILE * zoom;
    tx = Math.floor(camera.x + (sx - viewW / 2) / s);
    ty = Math.floor(camera.y + (sy - viewH / 2) / s);
  }
  const id = people.personAt(tx, ty);
  if (id === null) {
    personCard.hidden = true;
    return;
  }
  showPersonCard(id);
}

function setGlobeMode(on: boolean): void {
  showGlobe = on;
  globeBtn.textContent = on ? '🗺️ Flat Map' : '🌍 Globe';
  mapTitle.textContent = on ? 'PLANET' : 'WORLD MAP';
  elementsBtn.style.display = on ? 'none' : '';
  mapLegend.textContent = '';
  mapInfoTouched = false;
  if (!mapPanel.hidden) drawMap();
}

function openMap(): void {
  // Generate a neighbourhood around the view so the map is a
  // real map, not one lonely chunk.
  const ccx = Math.floor(camera.x / CHUNK_TILES);
  const ccy = Math.floor(camera.y / CHUNK_TILES);
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) world.chunk(ccx + dx, ccy + dy);
  }
  const tiles = CHUNK_TILES * 7;
  const scale = Math.max(2, Math.floor(340 / tiles));
  mapCanvas.width = tiles * scale;
  mapCanvas.height = tiles * scale;
  mapCanvas.style.width = `${Math.min(340, tiles * scale)}px`;
  mapCanvas.style.height = `${Math.min(340, tiles * scale)}px`;
  mapGeom = { ox: (ccx - 3) * CHUNK_TILES, oy: (ccy - 3) * CHUNK_TILES, scale, tiles };
  mapInfoTouched = false;
  drawMap();
  mapPanel.hidden = false;
}

function closeMap(): void {
  mapPanel.hidden = true;
}

function setElementsOverlay(on: boolean): void {
  showElements = on;
  elementsBtn.textContent = on ? '⛏️ Elements: On' : '⛏️ Elements: Off';
  elementsHudBtn?.classList.toggle('active', on);
  mapInfoTouched = false;
  if (!mapPanel.hidden) drawMap();
}

// Whether the map info line currently shows an inspection
// result (set by tapping a tile) rather than the default hint.
let mapInfoTouched = false;

// Tap a map tile to inspect what is under it — terrain, the
// living layer (plant stage, soil moisture and fertility, rain
// today) and any deposit with ore left in it.
mapCanvas.addEventListener('click', (e) => {
  // The globe is a presentation: inspection stays on the flat map.
  if (showGlobe) return;
  const rect = mapCanvas.getBoundingClientRect();
  const px = (e.clientX - rect.left) * (mapCanvas.width / rect.width);
  const py = (e.clientY - rect.top) * (mapCanvas.height / rect.height);
  const tx = mapGeom.ox + Math.floor(px / mapGeom.scale);
  const ty = mapGeom.oy + Math.floor(py / mapGeom.scale);
  const el = sim.simElementAt(tx, ty);
  const layer = rockLayerAt(tx, ty, world.seed);
  const biome = biomeAt(tx, ty, world.seed);
  const soil = sim.soilAt(tx, ty);
  const plant = sim.plantAt(tx, ty);
  const rain = sim.rainOn(sim.day, Math.floor(tx / CHUNK_TILES), Math.floor(ty / CHUNK_TILES));
  const simBits = [
    plant ? `🌱 ${plant.kind}${plant.species ? ` ${plant.species}` : ''} · ${plant.stage}` : '🌱 bare ground',
    `💧 ${Math.round(soil.moisture * 100)}%`,
    `🌿 ${Math.round(soil.fertility * 100)}%`,
    rain ? '🌧 rain today' : 'dry today',
  ].join(' · ');
  mapInfoTouched = true;
  const place = names.placeAt(tx, ty);
  const placeBits = [place.chunk, place.area, place.continent].filter(Boolean).length > 0
    ? `📍 ${[place.chunk, place.area, place.continent].filter(Boolean).join(', ')}`
    : '📍 Unnamed land — no one has named this place yet';
  // A settlement beside the tapped tile reports its name.
  const nearSite = people.siteList().find((s) => s.name && Math.max(Math.abs(s.x - tx), Math.abs(s.y - ty)) <= 2);
  const siteBits = nearSite ? `🏡 ${nearSite.name}` : '';
  // Farm bits: a field tile reports its variety and crop,
  // a granary reports what is stored.
  const field = people.fieldAt(tx, ty);
  const fieldBits = field
    ? `🌾 field · ${field.variety}${plant && plant.kind === 'crop' ? ` · crop ${plant.stage}` : ' · unsown'}`
    : '';
  let granaryBits = '';
  for (const g of people.farmSummary().granaries) {
    if (g.spot && g.spot.x === tx && g.spot.y === ty) {
      granaryBits = `🏚️ granary · grain ${g.grain} · flour ${g.flour} · bread ${g.bread} · fruit ${g.fruit}`;
      break;
    }
  }
  const farmBits = [fieldBits, granaryBits].filter(Boolean).join(' · ');
  // Industry bits: a furnace reports its job and fuel.
  let furnaceBits = '';
  for (const f of people.furnacesList()) {
    if (f.x === tx && f.y === ty) {
      furnaceBits = `🔥 furnace${f.lit ? ' · lit' : ' · cold'} · fuel ${f.fuel} · hot ${f.hotFuel}${f.job ? ` · smelting ${f.job.kind} (${f.job.stepsLeft}h left)` : ' · idle'}`;
      break;
    }
  }
  const allBits = [farmBits, furnaceBits, siteBits].filter(Boolean).join(' · ');
  if (el) {
    const def = elementBySymbol(el)!;
    const left = sim.depositRemainingAt(tx, ty);
    mapInfo.textContent =
      `${def.symbol} · ${def.name} — ${def.category} · Z ${def.z} · ` +
      `${def.ppm >= 1 ? `${def.ppm.toLocaleString()} ppm` : `${def.ppm} ppm`} in crust · vein in ${layer} (${biome}), ${left} left. ${simBits} ${placeBits}${allBits ? ` · ${allBits}` : ''}`;
  } else {
    const minedOut = elementAt(tx, ty, world.seed) !== null;
    mapInfo.textContent = `${layer} · ${biome} — ${minedOut ? 'deposit mined out. ' : 'no concentrated deposit here. '}${simBits} ${placeBits}${allBits ? ` · ${allBits}` : ''}`;
  }
});

document.getElementById('skip-1y')?.addEventListener('click', () => advanceYears(1));
document.getElementById('skip-100y')?.addEventListener('click', () => advanceYears(100));
document.getElementById('skip-1000y')?.addEventListener('click', () => advanceYears(1000));
document.getElementById('map-btn')?.addEventListener('click', openMap);
document.getElementById('map-close')?.addEventListener('click', closeMap);
document.getElementById('globe-btn')?.addEventListener('click', () => setGlobeMode(!showGlobe));
elementsBtn?.addEventListener('click', () => setElementsOverlay(!showElements));
// The Elements toggle on the main HUD (the Map button is
// hidden, so this is how the overlay stays reachable): with
// the map closed it opens the map with the overlay on; with
// the map open it just toggles the overlay.
elementsHudBtn?.addEventListener('click', () => {
  if (mapPanel.hidden) {
    openMap();
    setElementsOverlay(true);
  } else {
    setElementsOverlay(!showElements);
  }
});
seasonBtn?.addEventListener('click', () => {
  setSeasonValue(season + 1);
});

let last = performance.now();
let frameCount = 0;
// The footer names the chunk under the camera — refresh it
// when the camera crosses into another chunk.
let lastPlaceChunk = '';
// And when the place-name grid finishes warming (e.g. after
// a setSeed), so the footer gains its chunk name without
// waiting for the camera to move.
let lastNamesReady = false;
/** One frame of the game. The rAF re-schedule lives in a
 * finally so a single throw can never kill the loop for
 * good: before this, any exception in drawMain (or the sim)
 * stopped every future frame and left the canvas frozen. */
function frame(now: number): void {
  try {
    frameBody(now);
  } catch (err) {
    console.error('frame error', err);
  } finally {
    requestAnimationFrame(frame);
  }
}

function frameBody(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  frameCount++;
  animTime += dt;
  updateClock(dt);
  updateClockText();
  // Hex view: the camera rotation eases toward its target
  // (180°/s) and the Tour advances its flight.
  if (hexMode) {
    const d = (((hexRotTarget - hexRotDeg) % 360) + 540) % 360 - 180;
    if (Math.abs(d) < 0.5) hexRotDeg = hexRotTarget;
    else hexRotDeg += Math.sign(d) * Math.min(Math.abs(d), 180 * dt);
    if (hexCompass) hexCompass.style.transform = `rotate(${-hexRotDeg}deg)`;
    tourAdvance(dt);
  }
  if(!testMode&&frameCount%3600===0)saveClockState();
  // The sim ticks one game-day at a time, budgeted so a big
  // catch-up never stalls a frame.
  sim.sync(day, camera.x, camera.y);
  wildlife.ensureRegion(camera.x, camera.y);
  wildlife.advanceToDay(day);
  wildlife.updateVisuals(dt);
  if (wildlifeCountsEl && frameCount % 30 === 0) {
    const w = wildlife.stats();
    wildlifeCountsEl.textContent = `Alive: ${w.total} · Rabbits ${w.bySpecies.rabbit} · Deer ${w.bySpecies.deer} · Predators ${w.bySpecies.fox + w.bySpecies.wolf + w.bySpecies.bear}`;
  }
  if (societyPanel && !societyPanel.hidden && frameCount % 30 === 0) renderSocietyPanel();
  if (peoplePanel && !peoplePanel.hidden && frameCount % 30 === 0) renderPeoplePanel();
  if (!personCard.hidden && cardPersonId !== null && frameCount % 30 === 0) showPersonCard(cardPersonId);
  if (chroniclePanel && !chroniclePanel.hidden && frameCount % 30 === 0) renderChroniclePanel();
  // People step on game time: the clock speed drives them,
  // and a paused clock pauses them.
  people.update(dt, TIME_SPEEDS[timeSpeedIdx], day, minutesOfDay);
  if (day !== civilizationDay) {
    civilizationDay = day;
    const citizenList = people.peopleList().map((p) => {
      const detail = people.personDetail(p.id);
      return { ...p, skills: Object.fromEntries((detail?.skills ?? []).map((s) => [s.id, s.xp])), knowledge: (detail?.knowledge ?? []).map((k) => k.id) };
    });
    civilization.update(day, citizenList, people.siteList());
    const socialSnapshot = socialHistory.update(day, people.peopleList().map((p) => {
      const detail = people.personDetail(p.id);
      return {
        id: p.id, name: p.name, x: p.x, y: p.y, site: p.site, siteName: detail?.siteName,
        state: p.state, needs: p.needs, race: p.race,
        traits: detail?.traits ?? { curiosity:50, intelligence:50, creativity:50, memory:50, sociability:50, cooperation:50, caution:50, ambition:50 },
        knowledge: detail?.knowledge ?? [], tool: detail?.tool,
      };
    }));
    for(const mind of socialSnapshot.minds) people.setPersonPsychology(mind.id,mind.stress,mind.attitude,mind.wants[0]);
    const societyCitizens: SocietyCitizen[] = people.peopleList().map((p) => {
      const detail = people.personDetail(p.id);
      const traits = detail?.traits ?? { ambition:50, cooperation:50, sociability:50, intelligence:50, memory:50 };
      return { id:p.id,name:p.name,site:p.site,x:p.x,y:p.y,ageDays:p.ageDays,sex:p.sex,motherId:p.motherId,fatherId:p.fatherId,
        state:p.state,needs:p.needs,race:p.race,surname:p.surname,traits:{ambition:traits.ambition,cooperation:traits.cooperation,sociability:traits.sociability,intelligence:traits.intelligence,memory:traits.memory},
        knowledge:(detail?.knowledge??[]).map(k=>({id:k.id,level:k.level})),tool:detail?.tool,
        weapon:detail?.weapon,armor:detail?.armor,rations:p.food+p.bread,
        skills:(detail?.skills??[]).map(s=>({id:s.id,level:s.level})) };
    });
    const societySites = people.siteList().map((site, index) => ({
      ...site, population:societyCitizens.filter(p => p.site === index).length,
    }));
    const previousSocietyEventCount = society.snapshot().events.length;
    // Settlement contact (Specieon): travellers who
    // arrived since yesterday reset the isolation clock
    // between their home and the settlement they reached.
    for (const a of people.drainJourneyArrivals()) society.noteContact(a.fromSite, a.toSite, a.day);
    // Wounds from battles, raids and plague: one shared
    // callback — Society and the kingdom layer both use it.
    const damageCitizenCb = (id: number, damage: number): 'fallen' | 'wounded' | null => {
      const citizen = people.peopleList().find(p => p.id === id);
      if (!citizen) return null;
      const health = Math.max(0, citizen.needs.health - damage);
      people.setPersonNeeds(id, { health });
      return health <= 0 ? 'fallen' : 'wounded';
    };
    society.update(day,societyCitizens,societySites,(motherId,fatherId,birthDay) => {
      const child = people.birthChild(motherId,fatherId,birthDay);
      if (!child) return null;
      const societyChild: SocietyCitizen = { id:child.id,name:child.name,site:child.site,x:child.x,y:child.y,ageDays:child.ageDays,sex:child.sex,
        motherId:child.motherId,fatherId:child.fatherId,state:child.state,needs:child.needs,race:child.race,surname:child.surname,
        traits:{ambition:child.traits.ambition,cooperation:child.traits.cooperation,sociability:child.traits.sociability,intelligence:child.traits.intelligence,memory:child.traits.memory},
        knowledge:child.knowledge.summary().map(k=>({id:k.id,level:k.level})),tool:child.tool,weapon:child.weapon,armor:child.armor,rations:child.food+child.bread,
        skills:(Object.keys(child.skills) as Array<keyof typeof child.skills>).map(id=>({id,level:Math.floor(child.skills[id]/100)})) };
      societyCitizens.push(societyChild);
      return societyChild;
    },damageCitizenCb, societyNotify, lastKingdomUnrest);
    // Dialects (Specieon): what Society named this day
    // reaches the people, so cross-dialect teaching and
    // gossip slow between settlements that drifted apart.
    people.setDialects(society.dialectsMap());
    for(const item of people.drainConstructionEvents()){
      const q=item.project,siteName=societySites[q.site]?.name??`Settlement ${q.site+1}`;
      if(item.event==='approved') society.recordKingdomEvent(day,'kingdom',`${siteName} approves a ${q.kind}`,`Residents discussed the proposal: ${q.votesFor} votes for, ${q.votesAgainst} against. Reason: ${q.reason} Meeting participants: ${q.discussedBy.join(', ')}. Materials required: ${q.woodRequired} wood and ${q.stoneRequired} stone.`);
      else society.recordKingdomEvent(day,'kingdom',`${siteName} completes its ${q.kind}`,`Built by ${q.builderIds.map(id=>people.peopleList().find(p=>p.id===id)?.name??`Citizen ${id}`).join(', ')} on Day ${q.completedDay}. Materials consumed: ${q.woodRequired} wood and ${q.stoneRequired} stone. Reason: ${q.reason}`);
    }
    // Valdrin V3 kingdom systems: governance, markets,
    // coin, faith, raids/plague/rot, burial, justice and
    // conquest run once a day, after Society has formed
    // the day's realms — they read the realm snapshot and
    // steer the people through the same hooks Society uses.
    // Every coin comes from a real ingot or a real tax,
    // every wound from damageCitizen, every conquest
    // through an existing company's rally order.
    {
      const peopleById = new Map(people.peopleList().map((p) => [p.id, p]));
      const kingdomCitizens: KingdomCitizen[] = societyCitizens.map((c) => {
        const p = peopleById.get(c.id)!;
        return { ...c, food: p.food, carried: p.carried, stone: p.stone, coin: p.coin,
          faith: p.faith, workDone: { ...p.workDone }, profession: p.profession };
      });
      const kingdomEnv: KingdomEnv = {
        granary: (site) => {
          const g = people.granaryAt(site);
          return { grain: g.grain, flour: g.flour, bread: g.bread, fruit: g.fruit };
        },
        metalStock: (site) => people.industrySummary().stores.find((s) => s.site === site)?.stock
          ?? { oreCopper: 0, oreTin: 0, oreIron: 0, oreCoal: 0, copper: 0, tin: 0, bronze: 0, iron: 0, charcoal: 0 },
        furnaceSites: new Set(people.furnacesList().map((f) => f.site)),
        // Empty Island — walls and castles defend raids;
        // coastal sites (a pier or a ship route) can be
        // raided from the sea.
        walledSites: new Set(people.siteList().map((_, i) => i).filter((i) => people.wallAt(i).complete)),
        castleSites: new Set(people.castlesList().filter((c) => c.builtDay !== null).map((c) => c.site)),
        coastalSites: new Set([...valdrinPlacements().piers.map((p) => p.site), ...valdrinPlacements().routes.map((r) => r.site)]),
      };
      const kingdomHooks: KingdomHooks = {
        addCoin: (id, n) => { people.addCoin(id, n); },
        setFaith: (id, faith) => { people.setFaith(id, faith); },
        setPersonFood: (id, food) => {
          const p = people.peopleList().find((q) => q.id === id);
          if (p) people.setPersonCarried(id, p.carried, food);
        },
        damageCitizen: damageCitizenCb,
        killPerson: (id, cause) => people.killPerson(id, cause),
        jailPerson: (id, untilDay) => { people.jailPerson(id, untilDay); },
        exilePerson: (id, site) => { people.exilePerson(id, site); },
        takeGranary: (site, kind, n) => people.takeGranary(site, kind, n),
        addGranary: (site, kind, n) => { people.addGranary(site, kind, n); },
        takeMetal: (site, kind, n) => people.takeMetal(site, kind, n),
        addMetal: (site, kind, n) => { people.addMetal(site, kind, n); },
        enrichSoil: (x, y, n) => { sim.adjustSoilAt(x, y, 0, n); },
        orderCompany: (companyId, x, y) => society.orderCompany(companyId, x, y),
        transferSite: (site, fromKingdom, toKingdom) => society.transferSite(site, fromKingdom, toKingdom),
        recordEvent: (d, kind, title, detail) => { society.recordKingdomEvent(d, kind as SocietyEvent['kind'], title, detail); },
        recordBurial: (id, kind) => { people.recordBurial(id, kind); },
        toast: (t) => { showEventToast(t); },
        setGovernance: (map) => { people.setGovernance(map); },
      };
      kingdom.update(day, kingdomCitizens, societySites, society.snapshot().kingdoms, kingdomEnv, kingdomHooks);
      lastKingdomUnrest = kingdom.unrestByKingdom();
      // Empty Island — ship routes reach the people (so
      // journeys can ride them), trading voyages sail
      // once a month, and completed life goals are
      // chronicled as the settlement's story.
      {
        const vp = valdrinPlacements();
        people.setShipRoutes(vp.routes.map((r) => ({ homeSite: r.site, tiles: r.tiles })));
        if (day % 30 === 0) {
          for (const route of vp.routes) {
            const home = route.site;
            if (people.granaryAt(home).grain < 5) continue;
            const end = route.tiles[route.tiles.length - 1];
            if (!end) continue;
            let far = -1;
            let farD = Infinity;
            for (let i = 0; i < people.siteList().length; i++) {
              if (i === home) continue;
              const s = people.siteList()[i];
              const d = Math.hypot(s.x - end.x, s.y - end.y);
              if (d < farD) { farD = d; far = i; }
            }
            if (far < 0 || farD > 120) continue;
            people.takeGranary(home, 'grain', 5);
            people.addGranary(far, 'grain', 5);
            const homeName = societySites[home]?.name ?? `Site ${home + 1}`;
            const farName = societySites[far]?.name ?? `Site ${far + 1}`;
            society.recordKingdomEvent(day, 'voyage', `A trading ship sails from ${homeName} to ${farName}`,
              `The ship carries five grain across the water — goods move by sea where no road reaches.`);
          }
        }
        for (const g of people.drainGoalEvents()) {
          society.recordKingdomEvent(day, 'goal', `${g.name} completes a life goal`,
            `${g.name} ${g.kind === 'build-house' ? 'builds a house of their own' : g.kind === 'learn-craft' ? 'masters a craft' : g.kind === 'raise-family' ? 'starts a family' : g.kind === 'see-far-coast' ? 'sees the far coast' : g.kind === 'found-settlement' ? 'founds a new settlement' : 'masters a trade'}.`);
        }
      }
    }
    // Equip only actual levy members, consuming carried materials or
    // ingots from their settlement's metal store; no gear is spawned.
    const militaryState=society.snapshot();
    for(const kingdom of militaryState.kingdoms)for(const company of kingdom.companies){
      if(company.target){
        const formation=[[0,0],[1,0],[0,1],[1,1],[-1,0],[0,-1],[2,0],[0,2]];
        company.memberIds.forEach((id,index)=>{
          const member=people.peopleList().find(p=>p.id===id);
          // Load food only while the soldier is close enough to
          // their own settlement granary; the stock is consumed.
          if(member&&member.food+member.bread<2)people.issueMilitaryRations(id,2);
          const offset=formation[index%formation.length];
          people.orderPersonTo(id,company.target!.x+offset[0],company.target!.y+offset[1]);
        });
      }else{
        for(const id of company.memberIds)people.clearMilitaryPost(id);
      }
    }
    for(const kingdom of militaryState.kingdoms)for(const id of kingdom.levyIds)people.armCitizen(id);
    // Society save (Valdrin V2): families, kingdoms and life
    // records persist per seed — saveSocietyState is a no-op
    // in testmode, so probes stay deterministic.
    saveSocietyState();
    const newSocietyEvents = society.snapshot().events.slice(previousSocietyEventCount);
    for (const event of newSocietyEvents) {
      const historyKind = event.kind === 'birth' ? 'population' : event.kind === 'death' || event.kind === 'military' ? 'crisis' : event.kind === 'kingdom' ? 'milestone' : 'settlement';
      civilization.recordEvent(day,historyKind,event.title,event.detail);
      socialHistory.recordEvent(day,0,event.title,event.detail,people.peopleList().slice(0,5).map(p=>({id:p.id,name:p.name})));
    }
    if(libraryPanel&&!libraryPanel.hidden)renderLibraryPanel();
  }
  // Disasters tick on game time too — and stay paused in
  // testmode, so the probe's world stays still until it
  // forces an event through a hook.
  if (!testMode) disasters.update(day, minutesOfDay);
  // The event toast fades after a few seconds.
  if (eventToastEl && eventToastUntil > 0 && performance.now() > eventToastUntil) {
    eventToastEl.style.opacity = '0';
    eventToastUntil = 0;
  }
  stepKeys(dt);
  // Planet inertia: after a flick the globe keeps spinning
  // and eases to a stop. Frame-rate independent (exponential
  // decay on real dt); stops dead below a crawl so the globe
  // never drifts forever.
  if (zoom < PLANET_ZOOM && !dragging && (planetVel.x !== 0 || planetVel.y !== 0)) {
    camera.x += planetVel.x * dt;
    camera.y += planetVel.y * dt;
    const decay = Math.exp(-dt * 2.0);
    planetVel.x *= decay;
    planetVel.y *= decay;
    if (Math.hypot(planetVel.x, planetVel.y) < 3) planetVel = { x: 0, y: 0 };
  }
  const pcx = Math.floor(camera.x / CHUNK_TILES);
  const pcy = Math.floor(camera.y / CHUNK_TILES);
  const pkey = `${pcx},${pcy}`;
  if (pkey !== lastPlaceChunk || names.ready !== lastNamesReady) {
    lastPlaceChunk = pkey;
    lastNamesReady = names.ready;
    showSeed();
  }
  drawMain();
  // A globe bake started at boot (or superseded mid-scroll)
  // finishes here, budgeted, while the ground view is up —
  // so the planet is ready before the user zooms out. In the
  // planet view drawPlanet steps the job itself.
  if (planetBakeJob && zoom >= PLANET_ZOOM) stepPlanetBake(planetBakeJob);
  // The sky is its own layer, drawn after the terrain and its
  // overlays — never inside the terrain pass. The planet view
  // paints its own starfield, so the sky layer stays off there.
  if (zoom >= PLANET_ZOOM) drawSkyBodies();
  // The minimap is hidden (2026-12-05) — drawMinimap stays
  // in the code in case it comes back, but it is not called:
  // it is a 128x128 per-pixel loop every frame, and drawing
  // to a display:none canvas would be pure waste.
  // While the world map is open, repaint it now and then so its
  // light level follows the clock instead of freezing at open.
  if (!mapPanel.hidden && frameCount % 30 === 0) drawMap();
}
showSeed();
// Restore a saved society for this seed (Valdrin V2) —
// a returning player finds their families, kingdoms and
// remembered lives where they left them. No-op in testmode
// and when no save exists for the seed.
loadSocietyState();
restoreClockState();
// The landing (Empty Island): a fresh world opens with
// the first arrival. A loaded save already has its story.
if (society.snapshot().events.length === 0) {
  society.recordKingdomEvent(1, 'landing', 'The landing',
    `Twelve people drag their boats onto a beach no human has ever stood on. No tools to speak of, no map, no way home.`);
}
// Save again when the page goes away, so the latest day is
// the one that comes back.
window.addEventListener('pagehide', () => { saveSocietyState(); saveClockState(); });
// Warm the globe bake for the start centre, budgeted over
// the first frames — so the planet is already painted when
// the user first zooms out, instead of baking on demand.
{
  const bc = planetBakeCentre();
  startPlanetBake(bc.x, bc.y);
}
requestAnimationFrame(frame);

// — Specieon: deep time —
// The plates drift with the years, so a year boundary can
// raise a land bridge or open a sea. The scan runs once
// per year change (not per day): it compares the coastlines
// of the last scanned year with the new one, around the
// camera and every settlement, and chronicles at most 3
// events — the land's story, written as it happens.
let lastDriftScanYear = 1;
function scanDrift(fromYear: number, toYear: number): void {
  if (toYear <= fromYear) return;
  const regions: Array<[number, number, number, number]> = [
    [camera.x - 96, camera.y - 96, camera.x + 96, camera.y + 96],
  ];
  for (const s of people.siteList()) regions.push([s.x - 48, s.y - 48, s.x + 48, s.y + 48]);
  const seen = new Set<string>();
  let recorded = 0;
  for (const [x0, y0, x1, y1] of regions) {
    if (recorded >= 3) break;
    for (const ev of bridgeAndRiftEvents(world.seed, fromYear, toYear, x0, y0, x1, y1, 6)) {
      if (recorded >= 3) break;
      const k = `${ev.x},${ev.y}`;
      if (seen.has(k)) continue;
      seen.add(k);
      if (ev.kind === 'bridge') {
        society.recordKingdomEvent(day, 'bridge', 'A land bridge rises',
          `Where sea divided the land, the plates have pushed a bridge of new ground at (${ev.x}, ${ev.y}) — the continents are joining.`);
      } else {
        society.recordKingdomEvent(day, 'rift', 'The sea opens between lands',
          `The ground has split at (${ev.x}, ${ev.y}) — where land stood, the sea is opening a new strait.`);
      }
      recorded++;
    }
  }
}
/** After any real year change (frame clock, advanceDays,
 * setDay): scan the drift since the last scanned year.
 * Timeline scrubbing does NOT call this — looking back
 * must not rewrite the chronicle. */
function noteYearChange(): void {
  const y = yearOfDay(day);
  if (y === lastDriftScanYear) return;
  const from = lastDriftScanYear;
  lastDriftScanYear = y;
  scanDrift(from, y);
}

// — Specieon: timeline scrubbing —
// The scrub is a view, not time travel: it re-times the
// elevation field to a past year and re-bakes the ground,
// while the clock pauses — so no day ticks, no disaster
// and no sim step can write into the past. Returning
// restores the live year and the speed you had.
let timelineScrubYear: number | null = null;
let timelineSavedSpeedIdx = 0;
function timelineScrub(year: number): number {
  const liveYear = yearOfDay(day);
  const y = Math.max(1, Math.min(liveYear, Math.floor(year)));
  if (timelineScrubYear === null) {
    timelineSavedSpeedIdx = timeSpeedIdx;
    timeSpeedIdx = TIME_SPEEDS.indexOf(0);
    timeBtn.textContent = '⏸ Paused';
  }
  timelineScrubYear = y;
  world.setYears(y);
  ground.clear();
  planetCache = null;
  globeHexCache = null;
  renderTimelinePanel();
  return y;
}
function timelineReturn(): void {
  if (timelineScrubYear === null) return;
  timelineScrubYear = null;
  world.setYears(yearOfDay(day));
  ground.clear();
  planetCache = null;
  globeHexCache = null;
  timeSpeedIdx = timelineSavedSpeedIdx;
  const multiplier = TIME_MULTIPLIERS[timeSpeedIdx];
  timeBtn.textContent = multiplier === 0 ? '⏸ Paused' : `⏱ ${multiplier}×`;
  renderTimelinePanel();
}
function timelineInfo(): { liveYear: number; scrubYear: number | null; year: number } {
  const liveYear = yearOfDay(day);
  return { liveYear, scrubYear: timelineScrubYear, year: timelineScrubYear ?? liveYear };
}

// Advance the clock by whole days and bring the sim fully up
// to date, synchronously — for tests and the probe, which need
// the sim caught up before they read it. Seasons roll over the
// same way updateClock does them.
function advanceDays(n: number): void {
  const steps = Math.max(0, Math.floor(n));
  for (let i = 0; i < steps; i++) {
    day++;
    if (day > 1 && (day - 1) % DAYS_PER_SEASON === 0) {
      setSeasonValue(season + 1);
    }
  }
  world.setYears(yearOfDay(day));
  noteYearChange();
  sim.advanceToDay(day, camera.x, camera.y);
  // People track the day too: lastDay (scars, site tiers,
  // trail decay) only moves inside people.update, so a day
  // jump without a frame would leave scars unhealed and
  // trails undecayed. dt 0 / speed 0: just the day-change
  // bookkeeping, no steps.
  people.update(0, 0, day, minutesOfDay);
  wildlife.advanceToDay(day);
  disasters.update(day, minutesOfDay);
  // Settlement contact (Specieon): same drain as the
  // day-change block — a jump can complete journeys too.
  for (const a of people.drainJourneyArrivals()) society.noteContact(a.fromSite, a.toSite, a.day);
  // Catch up the family/relationship ledger once after a large jump.
  // People remains the sole owner of citizens; Society only records links.
  society.update(day, societyCitizensNow(), societySitesNow(), (motherId, fatherId, birthDay) => {
    const child = people.birthChild(motherId, fatherId, birthDay);
    if (!child) return null;
    return { id:child.id, name:child.name, site:child.site, x:child.x, y:child.y, ageDays:child.ageDays, sex:child.sex,
      motherId:child.motherId, fatherId:child.fatherId, state:child.state, needs:child.needs, race:child.race, surname:child.surname,
      traits:{ambition:child.traits.ambition,cooperation:child.traits.cooperation,sociability:child.traits.sociability,intelligence:child.traits.intelligence,memory:child.traits.memory},
      knowledge:child.knowledge.summary().map(k=>({id:k.id,level:k.level})), tool:child.tool, weapon:child.weapon, armor:child.armor,
      rations:child.food+child.bread, skills:(Object.keys(child.skills) as Array<keyof typeof child.skills>).map(id=>({id,level:Math.floor(child.skills[id]/100)})) };
  }, undefined, societyNotify, lastKingdomUnrest);
  // Dialects (Specieon): same push as the day-change block.
  people.setDialects(society.dialectsMap());
  updateClockText();
  if (societyPanel && !societyPanel.hidden) renderSocietyPanel();
}

function advanceYears(years: number): void {
  const count = Math.max(1, Math.floor(years));
  const previousSpeed = timeSpeedIdx;
  timeSpeedIdx = TIME_SPEEDS.indexOf(0);
  timeBtn.textContent = '⏸ Paused';
  advanceDays(count * DAYS_PER_YEAR);
  timeSpeedIdx = previousSpeed;
  const multiplier = TIME_MULTIPLIERS[timeSpeedIdx];
  timeBtn.textContent = multiplier === 0 ? '⏸ Paused' : `⏱ ${multiplier}×`;
  showEventToast(`Advanced ${count.toLocaleString()} year${count === 1 ? '' : 's'} — Year ${yearOfDay(day).toLocaleString()}`);
}

/** The live citizens in Society's shape (Breeding hooks):
 * the same mapping the daily frame loop uses. */
function societyCitizensNow(): SocietyCitizen[] {
  return people.peopleList().map((p) => {
    const detail = people.personDetail(p.id);
    const traits = detail?.traits ?? { ambition:50, cooperation:50, sociability:50, intelligence:50, memory:50 };
    return { id:p.id,name:p.name,site:p.site,x:p.x,y:p.y,ageDays:p.ageDays,sex:p.sex,motherId:p.motherId,fatherId:p.fatherId,
      state:p.state,needs:p.needs,race:p.race,surname:p.surname,traits:{ambition:traits.ambition,cooperation:traits.cooperation,sociability:traits.sociability,intelligence:traits.intelligence,memory:traits.memory},
      knowledge:(detail?.knowledge??[]).map(k=>({id:k.id,level:k.level})),tool:detail?.tool,
      weapon:detail?.weapon,armor:detail?.armor,rations:p.food+p.bread,
      skills:(detail?.skills??[]).map(s=>({id:s.id,level:s.level})) };
  });
}

/** The day's settlement list for the kingdom layer: site
 * positions plus their living population. */
function societySitesNow(): SocietySettlement[] {
  return people.siteList().map((site, index) => ({
    ...site, population: people.peopleList().filter((p) => p.site === index).length,
  }));
}

// — Test hooks (window.__lr). The probe drives the world through
// these; the game itself never calls them. —
(window as unknown as { __lr: unknown }).__lr = {
  seed: () => world.seed,
  setSeed: (n: number) => {
    world = new World(n);
    sim = new Sim(n);
    camera = world.startCenter();
    wildlife = makeWildlife();
    names = new Names(n, camera.x, camera.y);
    people = makePeople();
    socialHistory = new SocialHistory();
    society = new Society(n);
    kingdom = new KingdomSystems(n);
    lastKingdomUnrest = new Map();
    civilizationDay = -1;
    disasters = makeDisasters();
    scheduleWarmup();
    showSeed();
    // A save for the new seed comes back with it (Valdrin
    // V2) — no-op in testmode and when no save exists.
    loadSocietyState();
    // The landing (Empty Island): a fresh world opens with
    // the first arrival — the boats dragged onto a beach no
    // human has ever stood on. A loaded save already has
    // its own story, so this only fires on an empty one.
    if (society.snapshot().events.length === 0) {
      society.recordKingdomEvent(1, 'landing', 'The landing',
        `Twelve people drag their boats onto a beach no human has ever stood on. No tools to speak of, no map, no way home.`);
    }
  },
  tileAt: (x: number, y: number): Terrain => world.tileAt(x, y),
  terrainAt: (x: number, y: number): Terrain => world.tileAt(x, y),
  baseTerrainAt: (x: number, y: number): Terrain => baseTerrainAt(x, y, world.seed),
  chunk: (cx: number, cy: number): string => world.chunkString(cx, cy),
  chunkCount: () => world.generatedChunks(),
  counts: () => world.counts(),
  elevation: (x: number, y: number): number => world.elevation(x, y),
  mountainStrength: (x: number, y: number): number => mountainStrength(x, y, world.seed),
  biome: (x: number, y: number): Biome => biomeAt(x, y, world.seed),
  temperature: (x: number, y: number): number => temperatureAt(x, y, world.seed),
  rainfall: (x: number, y: number): number => rainfallAt(x, y, world.seed),
  humidity: (x: number, y: number): number => humidityAt(x, y, world.seed),
  ore: (x: number, y: number): Ore | null => oreAt(x, y, world.seed),
  elementDepositAt: (x: number, y: number): string | null => elementAt(x, y, world.seed),
  elementsAt: (x: number, y: number): string[] => elementPresenceAt(x, y, world.seed),
  elementInfo: (sym: string): ElementDef | null => elementBySymbol(sym) ?? null,
  elementsList: (): ElementDef[] => ELEMENTS,
  depositsIn: (x0: number, y0: number, x1: number, y1: number) => world.depositsIn(x0, y0, x1, y1),
  elementsOverlay: (): boolean => showElements,
  setElementsOverlay: (on: boolean) => setElementsOverlay(on),
  mapGeom: () => ({ ...mapGeom }),
  mapInfo: (): string => mapInfo.textContent ?? '',
  rockLayer: (x: number, y: number): RockLayer => world.rockLayer(x, y),
  treeSpecies: (x: number, y: number): TreeSpecies | null => treeSpeciesAt(x, y, world.seed),
  /** Every tree species with its shape/height/deciduous/wood
   * data, and the global draw scale — the probe reads the
   * real numbers the renderer uses. */
  treeSpeciesList: () => Object.entries(TREE_INFO).map(([species, info]) => ({ species, ...info })),
  treeDrawScale: (): number => TREE_DRAW_SCALE,
  /** What a tree tile actually draws at zoom 1: species,
   * stage, sprite canvas size, scale, and rendered height
   * in screen px — or null when the tile holds no tree. */
  treeDrawInfo: (x: number, y: number) => {
    const p = sim.plantAt(x, y);
    const species = p?.species ?? treeSpeciesAt(x, y, world.seed);
    if (!species) return null;
    const stage = p?.stage ?? 'mature';
    const resolved = plantSprite('tree', species, stage, x, y);
    if (!resolved) return null;
    return {
      species,
      stage,
      spriteW: resolved.sprite.w,
      spriteH: resolved.sprite.h,
      scale: +resolved.scale.toFixed(3),
      renderedW: +(resolved.sprite.w * resolved.scale).toFixed(1),
      renderedH: +(resolved.sprite.h * resolved.scale).toFixed(1),
      bare: season === 3 && (TREE_INFO[species]?.deciduous ?? false),
    };
  },
  habitat: (x: number, y: number): Habitat => habitatAt(x, y, world.seed),
  depth: (x: number, y: number): WaterDepth => depthAt(x, y, world.seed),
  riverAt: (x: number, y: number): boolean => world.riverAt(x, y),
  riversIn: (x0: number, y0: number, x1: number, y1: number): Array<[number, number]> =>
    [...world.riverTilesIn(x0, y0, x1, y1).keys()].map((k) => k.split(',').map(Number) as [number, number]),
  riverPaths: (x0: number, y0: number, x1: number, y1: number) => world.riverPaths(x0, y0, x1, y1),
  regionStats: (x0: number, y0: number, x1: number, y1: number) => world.regionStats(x0, y0, x1, y1),
  seaLevel: () => SEA_LEVEL,
  season: () => season,
  seasonName: () => SEASON_NAMES[season],
  setSeason: (n: number) => {
    setSeasonValue(n);
  },
  time: () => ({
    day,
    minutes: minutesOfDay,
    hour: Math.floor(minutesOfDay / 60),
    minute: Math.floor(minutesOfDay % 60),
    clock: clockString(day, minutesOfDay),
    phase: phaseAt(minutesOfDay),
  }),
  /** The calendar, derived from the one world clock: the day
   * count gives the year (120 days), the day of the year,
   * the day within the season, and total days elapsed; the
   * season shown is the rendered season, which tracks the
   * day count until the player taps it in the top bar. */
  calendar: () => ({
    day,
    year: yearOfDay(day),
    dayOfYear: dayOfYear(day),
    seasonDay: seasonDay(day),
    season,
    seasonName: SEASON_NAMES[season],
    totalDays: day - 1,
    hour: Math.floor(minutesOfDay / 60),
    minute: Math.floor(minutesOfDay % 60),
  }),
  setTime: (m: number) => {
    minutesOfDay = ((Math.floor(m) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    updateClockText();
  },
  setDay: (n: number) => {
    day = Math.max(1, Math.floor(n));
    // A day jump is time travel: re-sync the rendered season
    // to the day count, so the calendar stays correct across
    // every hook (a manual season tap does not survive a jump).
    setSeasonValue(seasonOfDay(day));
    world.setYears(yearOfDay(day));
    noteYearChange();
    wildlife.advanceToDay(day);
    disasters.update(day, minutesOfDay);
    updateClockText();
  },
  timeScale: (): number => TIME_MULTIPLIERS[timeSpeedIdx],
  setTimeScale: (n: number) => {
    const idx = TIME_MULTIPLIERS.indexOf(n);
    if (idx >= 0) {
      timeSpeedIdx = idx;
      timeBtn.textContent = n === 0 ? '⏸ Paused' : `⏱ ${n}×`;
    }
  },
  pause: () => {
    timeSpeedIdx = TIME_SPEEDS.indexOf(0);
    timeBtn.textContent = '⏸ Paused';
  },
  resume: () => {
    timeSpeedIdx = 0;
    timeBtn.textContent = '⏱ 1×';
  },
  lightLevel: (): number => lightLevel(minutesOfDay),
  sunPosition: () => sunPosition(minutesOfDay),
  moonPosition: () => moonPosition(minutesOfDay),
  starAt: (i: number) => starAt(i),
  shadow: () => shadowAt(minutesOfDay),
  phase: (): Phase => phaseAt(minutesOfDay),
  isNight: (): boolean => phaseAt(minutesOfDay) === 'night',
  // — World simulation: plants, soil, water, geology. —
  simDay: (): number => sim.day,
  advanceDays: (n: number) => advanceDays(n),
  plantAt: (x: number, y: number): PlantState | null => sim.plantAt(x, y),
  soilAt: (x: number, y: number): SoilState => sim.soilAt(x, y),
  rainOn: (d: number, cx: number, cy: number): boolean => sim.rainOn(d, cx, cy),
  rainToday: (x: number, y: number): boolean => sim.rainOn(sim.day, Math.floor(x / CHUNK_TILES), Math.floor(y / CHUNK_TILES)),
  depositRemaining: (x: number, y: number): number | null => sim.depositRemainingAt(x, y),
  simElementAt: (x: number, y: number): string | null => sim.simElementAt(x, y),
  extractAt: (x: number, y: number, amount: number) => sim.extractAt(x, y, amount),
  harvestAt: (x: number, y: number) => sim.harvestAt(x, y),
  simStats: (x0: number, y0: number, x1: number, y1: number): SimStats => sim.stats(x0, y0, x1, y1),
  pendingDays: (): number => sim.pendingDays(),
  geoRegion: (x: number, y: number): GeoRegion => geoRegionAt(x, y, world.seed),
  depositAmount: (x: number, y: number): number => depositAmountAt(x, y, world.seed),
  materialInfo: (id: string): MaterialDef | null => materialInfo(id),
  materialsList: (): MaterialDef[] => MATERIALS,
  materialForElement: (sym: string): MaterialDef | null => materialForElement(sym),
  simChunkReady: (cx: number, cy: number): boolean => sim.chunkReady(cx, cy),
  camera: () => ({ x: camera.x, y: camera.y }),
  panTo: (x: number, y: number) => {
    camera = { x, y };
  },
  panBy: (dx: number, dy: number) => {
    camera.x += dx;
    camera.y += dy;
  },
  zoom: () => zoom,
  setZoom: (z: number) => setZoom(z),
  zoomIn: () => setZoom(zoom * 1.25),
  zoomOut: () => setZoom(zoom / 1.25),
  startCenter: () => world.startCenter(),
  mapOpen: () => !mapPanel.hidden,
  openMap: () => openMap(),
  closeMap: () => closeMap(),
  globe: () => showGlobe,
  setGlobe: (on: boolean) => setGlobeMode(on),
  // Planet-level zoom: below 0.1x the flat world is the planet.
  planet: (): boolean => zoom < PLANET_ZOOM,
  planetTileAt: (sx: number, sy: number): { x: number; y: number } | null => planetTileAt(sx, sy),
  /** The planet's displayed centre (camera), the centre its
   * cached bake was rendered at, and the flick velocity. */
  planetView: () => ({
    cx: camera.x,
    cy: camera.y,
    bx: planetBaked.x,
    by: planetBaked.y,
    vx: planetVel.x,
    vy: planetVel.y,
    zoom,
  }),
  /** Terrain cache sizes (probe only): the globe fix caps
   * them, so they plateau while the globe scrolls instead of
   * growing without limit. */
  cacheSizes: () => world.cacheSizes(),
  /** Time a fresh globe bake in ms (probe only): forces the
   * shared cache clear so the number is a real bake, not a
   * cache hit. */
  planetBakeMs: (): number => {
    const t0 = performance.now();
    const c = planetBakeCentre();
    globeCache = null;
    planetCache = null;
    globeCanvas(c.x, c.y);
    return performance.now() - t0;
  },
  /** Set the planet's flick velocity directly (probe only):
   * the frame loop then glides and decays it, exactly as a
   * real drag flick would. A real Playwright drag dispatches
   * moves too slowly to build a big flick, so the inertia
   * travel/decay is measured through this seam while the
   * drag-to-velocity path is checked separately. */
  flickPlanet: (vx: number, vy: number): void => {
    if (zoom < PLANET_ZOOM) planetVel = { x: vx, y: vy };
  },
  /** The starfield catalogue (probe only): counts by layer
   * and brightness, for the star-variety checks. */
  starfield: () => {
    const stars = getStarfield();
    let bright = 0, mid = 0, dim = 0, near = 0, band = 0;
    const sizes = new Set<number>();
    for (const s of stars) {
      if (s.alpha >= 0.7) bright++;
      else if (s.alpha >= 0.45) mid++;
      else dim++;
      if (s.layer === 1) near++;
      if (s.band) band++;
      sizes.add(s.size);
    }
    return { count: stars.length, bright, mid, dim, near, band, sizes: [...sizes].sort() };
  },
  // Place-names: seeded, deterministic — continents, areas,
  // chunks. Same seed = same names; different seed = different.
  continentNameAt: (x: number, y: number): string | null => names.continentNameAt(x, y),
  areaNameAt: (x: number, y: number): string | null => names.areaNameAt(x, y),
  chunkNameAt: (x: number, y: number): string | null => names.chunkNameAt(x, y),
  placeNameAt: (x: number, y: number) => names.placeAt(x, y),
  // Emergent naming: the registry, who knows what, and the
  // settlements' names.
  namedPlaces: () => names.snapshot(),
  personKnows: (id: number) => names.knownPlaces(id),
  siteName: (site: number): string | null => names.siteName(site),
  mapLabels: () => ({
    continents: names.continentsIn(mapGeom.ox, mapGeom.oy, mapGeom.ox + mapGeom.tiles - 1, mapGeom.oy + mapGeom.tiles - 1),
    areas: names.areasIn(mapGeom.ox, mapGeom.oy, mapGeom.ox + mapGeom.tiles - 1, mapGeom.oy + mapGeom.tiles - 1),
    sites: people.siteList().filter((s) => s.name && s.x >= mapGeom.ox && s.x <= mapGeom.ox + mapGeom.tiles - 1 && s.y >= mapGeom.oy && s.y <= mapGeom.oy + mapGeom.tiles - 1),
  }),
  // In-world place-name labels on the ground view (zoom
  // bands: far zoom-out = chunks, planet = areas, smallest
  // planet = continents, anything closer = none; at most 6,
  // pinned to their place on the world). Same values the
  // draw code places, so the hook and the picture cannot
  // disagree.
  worldLabels: () => ({
    tier: lastWorldLabels.tier,
    labels: lastWorldLabels.labels.map((l) => ({ ...l })),
  }),
  // — People: the first NPCs. Paused in testmode so the probe's
  // world stays still until it turns them on; normal play has
  // them on from boot. —
  civilization: () => civilization.snapshot(),
  society: () => society.snapshot(),
  families: () => society.snapshot().families,
  kingdoms: () => society.snapshot().kingdoms,
  kingdomAt: (x:number,y:number) => society.territoryAt(x,y,people.siteList()),
  orderCompany: (companyId:number,x:number,y:number) => society.orderCompany(companyId,x,y),
  recallCompany: (companyId:number) => society.recallCompany(companyId),
  orderPersonTo: (id:number,x:number,y:number) => people.orderPersonTo(id,x,y),
  clearMilitaryPost: (id:number) => people.clearMilitaryPost(id),
  issueMilitaryRations: (id:number,amount=2) => people.issueMilitaryRations(id,amount),
  studyFromBook: (personId:number,discoveryId:string,bookSite:number) => people.studyFromBook(personId,discoveryId,bookSite),
  familyOf: (personId:number) => society.familyOf(personId),
  societyHistory: () => society.snapshot().events,
  // Emotional life, personal wants, cultural discoveries, oral rumours and books.
  socialHistory: () => socialHistory.snapshot(),
  personMind: (id: number) => socialHistory.person(id),
  // Lives and the chronicle (Valdrin V2): per-person life
  // records, the merged chronicle, and an explicit society
  // save/restore round-trip for the probe (auto save/load is
  // off in testmode).
  lifeRecord: (id: number) => people.lifeRecord(id),
  lifeRecords: () => people.lifeRecords(),
  chronicle: () => mergedChronicle(),
  societySave: () => JSON.stringify(societySavePayload()),
  societyRestore: (json: string): boolean => {
    try {
      return restoreSocietyState(JSON.parse(json));
    } catch {
      return false;
    }
  },
  discoveryList: () => socialHistory.snapshot().discoveries,
  rumours: () => socialHistory.snapshot().rumours,
  historyBooks: () => socialHistory.snapshot().books,
  recordStory: (title: string, detail: string, site = 0) => socialHistory.recordEvent(day, site, title, detail, people.peopleList().filter(p => p.site === site).slice(0, 5).map(p => ({ id: p.id, name: p.name }))),
  civilizationEras: () => civilization.eraDefinitions(),
  recordHistory: (kind: 'milestone' | 'population' | 'settlement' | 'crisis', title: string, detail: string) => civilization.recordEvent(day, kind, title, detail),
  peopleEnabled: (): boolean => people.enabled,
  setPeopleEnabled: (on: boolean) => {
    people.enabled = on;
  },
  setPeopleSpeed: (n: number) => {
    people.speedMul = Math.max(0.1, Math.min(100, n));
  },
  wildlife: () => wildlife.list(),
  wildlifeStats: () => wildlife.stats(),
  spawnAnimal: (species: AnimalSpecies, x: number, y: number) => wildlife.spawn(species, x, y),
  healAnimalAt: (x: number, y: number) => wildlife.healAt(x, y),
  setWildlifeVisible: (on: boolean) => { wildlifeVisible = on; },
  animalSpecies: () => Object.entries(ANIMAL_SPECIES).map(([id, info]) => ({ id, ...info, gestation: gestationDays(id as AnimalSpecies) })),
  // — Breeding: courtship, pregnancy, birth, genetics. —
  courtshipDays: () => COURTSHIP_DAYS,
  pregnancyDays: () => PREGNANCY_DAYS,
  forceCourtship: (aId: number, bId: number): boolean => society.forceCourtship(aId, bId, day, societyCitizensNow(), societyNotify),
  forcePregnancy: (motherId: number, fatherId: number) => society.forcePregnancy(motherId, fatherId, day, societyCitizensNow(), societyNotify),
  birthChild: (motherId: number, fatherId: number) => people.birthChild(motherId, fatherId, day),
  personScale: (ageDays: number): number => lifeScaleFor(ageDays),
  animalScale: (age: number, maturity: number): number => animalScale(age, maturity),
  animalGestation: (species: AnimalSpecies): number => gestationDays(species),
  forceAnimalPregnant: (id: number) => wildlife.forcePregnant(id),
  teleportAnimal: (id: number, x: number, y: number): boolean => wildlife.teleportAnimal(id, x, y),
  // — Valdrin V3 kingdom systems: governance, markets,
  // coin, faith, raids/plague/rot, burial, justice,
  // conquest and rebellion. The force hooks set up a state
  // and let the real systems run from there. —
  kingdom: () => kingdom.snapshot(day, society.snapshot().kingdoms, societySitesNow()),
  kingdomPrices: (site: number) => kingdom.marketPrices().get(site) ?? [],
  kingdomTreasury: (kingdomId: number) => kingdom.treasuryOf(kingdomId),
  kingdomLaw: (kingdomId: number) => kingdom.lawOf(kingdomId),
  kingdomInfected: () => kingdom.infectedIds(),
  kingdomRaids: () => kingdom.raidsNow(),
  forceDecree: (kingdomId: number, decree: DecreeKind): boolean => kingdom.forceDecree(kingdomId, decree),
  setTaxRate: (kingdomId: number, rate: number): boolean => kingdom.setTaxRate(kingdomId, rate),
  setBurial: (kingdomId: number, burial: BurialKind): boolean => kingdom.setBurial(kingdomId, burial),
  setWage: (kingdomId: number, trade: Trade, wage: number): boolean => kingdom.setWage(kingdomId, trade, wage),
  forcePlague: (site: number): number | null => {
    const id = kingdom.forcePlague(site, societyCitizensNow().map((c) => {
      const p = people.peopleList().find((q) => q.id === c.id)!;
      return { ...c, food: p.food, carried: p.carried, stone: p.stone, coin: p.coin,
        faith: p.faith, workDone: { ...p.workDone }, profession: p.profession };
    }));
    if (id !== null) {
      const victim = people.peopleList().find((p) => p.id === id);
      society.recordKingdomEvent(day, 'plague', `Plague breaks out at Site ${site + 1}`,
        `${victim?.name ?? `#${id}`} falls sick — the sickness spreads from person to person.`);
    }
    return id;
  },
  forceRaid: (site: number) => {
    const raid = kingdom.forceRaid(site, societySitesNow());
    if (raid) society.recordKingdomEvent(day, 'raid', `Raiders march on Site ${site + 1}`,
      `A war band of ${raid.strength} is two days out from the settlement edge.`);
    return raid;
  },
  /** Empty Island — a pirate raid from the sea (Black
   * Sails): the raid lands from black sails off a coastal
   * site and marches in from the beach. */
  forceSeaRaid: (site: number) => {
    const raid = kingdom.forceRaid(site, societySitesNow(), 'sea');
    if (raid) society.recordKingdomEvent(day, 'raid', `Black sails off Site ${site + 1}`,
      `Pirates land from the sea — a war band of ${raid.strength} is two days out from the beach.`);
    return raid;
  },
  // Empty Island — life goals, walls, castles, roads,
  // journeys, ships and the arc.
  goalOf: (id: number) => people.personDetail(id)?.goal ?? null,
  setGoal: (id: number, kind: string): boolean => people.setGoal(id, kind as import('./people').GoalKind),
  goalsDone: (id: number) => people.personDetail(id)?.goalsDone ?? [],
  wallAt: (site: number) => people.wallAt(site),
  infrastructureProjects: () => people.infrastructureProjects(),
  wallTiles: (site: number) => people.wallTilesList(site),
  wallGates: (site: number) => people.wallGates(site),
  forceWall: (site: number): boolean => people.forceWall(site),
  castleAt: (site: number) => people.castleAt(site),
  castles: () => people.castlesList(),
  forceCastle: (site: number): boolean => people.forceCastle(site),
  isRoad: (x: number, y: number): boolean => people.isRoad(x, y),
  roadsIn: (x0: number, y0: number, x1: number, y1: number) => people.roadsIn(x0, y0, x1, y1),
  journeys: () => people.journeys(),
  forceJourney: (id: number, destSite: number): boolean => people.forceJourney(id, destSite),
  setJourneyWait: (id: number, n: number): boolean => people.setJourneyWait(id, n),
  beachedBoat: () => valdrinPlacements().boat,
  arc: () => arcEvents(),
  /** Run one trading voyage now (probe only): grain sails
   * from a route's home site to the far settlement. */
  forceVoyage: (): boolean => {
    const vp = valdrinPlacements();
    for (const route of vp.routes) {
      const home = route.site;
      if (people.granaryAt(home).grain < 5) continue;
      const end = route.tiles[route.tiles.length - 1];
      if (!end) continue;
      let far = -1;
      let farD = Infinity;
      for (let i = 0; i < people.siteList().length; i++) {
        if (i === home) continue;
        const s = people.siteList()[i];
        const d = Math.hypot(s.x - end.x, s.y - end.y);
        if (d < farD) { farD = d; far = i; }
      }
      if (far < 0 || farD > 120) continue;
      people.takeGranary(home, 'grain', 5);
      people.addGranary(far, 'grain', 5);
      const homeName = societySitesNow()[home]?.name ?? `Site ${home + 1}`;
      const farName = societySitesNow()[far]?.name ?? `Site ${far + 1}`;
      society.recordKingdomEvent(day, 'voyage', `A trading ship sails from ${homeName} to ${farName}`,
        `The ship carries five grain across the water — goods move by sea where no road reaches.`);
      return true;
    }
    return false;
  },
  forceRot: (site: number): void => {
    kingdom.forceRot(site);
    society.recordKingdomEvent(day, 'plague', `Rot takes hold at Site ${site + 1}`,
      `The granary stores turn — food spoils faster than it can be eaten.`);
  },
  forceFaith: (personId: number, faith: FaithId): boolean => people.setFaith(personId, faith),
  forceCrime: (personId: number): boolean => {
    // A hungry, uncooperative person steals: the justice
    // system picks it up on the next kingdom update.
    const p = people.peopleList().find((q) => q.id === personId);
    if (!p) return false;
    people.setPersonNeeds(personId, { hunger: 10 });
    people.setPersonTraits(personId, { cooperation: 10 });
    return true;
  },
  jailPerson: (id: number, untilDay: number): boolean => people.jailPerson(id, untilDay),
  exilePerson: (id: number, site: number): boolean => people.exilePerson(id, site),
  killPerson: (id: number, cause: string): boolean => people.killPerson(id, cause),
  addCoin: (id: number, n: number): boolean => people.addCoin(id, n),
  // Probe-only conquest/rebellion: move a settlement between
  // realms (or break it away with toId null) and chronicle
  // it — the same transfer the kingdom layer makes when a
  // company arrives or a settlement rebels. The war march
  // itself is covered by the seed test; this proves the
  // transfer is visible in the live game.
  forceTransferSite: (site: number, fromId: number, toId: number | null): boolean => {
    const ok = society.transferSite(site, fromId, toId);
    if (!ok) return false;
    const sites = societySitesNow();
    const name = sites[site]?.name ?? `Site ${site + 1}`;
    if (toId === null) {
      society.recordKingdomEvent(day, 'rebellion', `${name} breaks away`, `${name} throws off its realm and stands independent.`);
    } else {
      const to = society.snapshot().kingdoms.find((k) => k.id === toId);
      society.recordKingdomEvent(day, 'conquest', `${to?.name ?? `Realm ${toId}`} takes ${name}`, `${name} now answers to ${to?.leaderName ?? `Realm ${toId}`}.`);
    }
    return true;
  },
  people: () => people.peopleList(),
  huts: () => people.hutsList(),
  peopleSites: () => people.siteList(),
  // Needs, knowledge, tools and fire (Milestones 2–4).
  personDetail: (id: number) => people.personDetail(id),
  personAt: (tx: number, ty: number): number | null => people.personAt(tx, ty),
  fires: () => people.firesList(),
  bones: () => people.bonesList(),
  findFoodNear: (x: number, y: number, r: number) => people.findFoodNear(x, y, r),
  setPersonNeeds: (id: number, patch: Partial<{ hunger: number; thirst: number; energy: number; warmth: number; health: number }>): boolean => people.setPersonNeeds(id, patch),
  /** NPC mind wiring (probe): hand a person a daily
   * psychology directly — stress, dominant attitude and
   * driving want — and let the real planner run from it. */
  setPersonPsychology: (id: number, stress: number, attitude: 'content' | 'curious' | 'afraid' | 'stressed' | 'lonely' | 'hopeful' | 'angry' | 'sad', want?: { name: string; urgency: number; reason: string }): boolean => people.setPersonPsychology(id, stress, attitude, want),
  setPersonKnowledge: (id: number, disc: string, level: number): boolean => people.setPersonKnowledge(id, disc, level),
  setPersonTraits: (id: number, patch: Partial<{ curiosity: number; intelligence: number; creativity: number; memory: number; strength: number; sociability: number; cooperation: number; caution: number; ambition: number }>): boolean => people.setPersonTraits(id, patch),
  setPersonCarried: (id: number, wood: number, food: number): boolean => people.setPersonCarried(id, wood, food),
  experimentPerson: (id: number, disc: string) => people.experimentPerson(id, disc),
  teachPerson: (teacherId: number, learnerId: number, disc: string) => people.teachPerson(teacherId, learnerId, disc),
  showPersonCard: (id: number): void => showPersonCard(id),
  // — Special traits (WorldBox traits): give / remove /
  // replace a person's traits; the same setters the card
  // buttons call. —
  giveSpecial: (id: number, trait: SpecialTraitId): boolean => people.giveSpecial(id, trait),
  removeSpecial: (id: number, trait: SpecialTraitId): boolean => people.removeSpecial(id, trait),
  setSpecial: (id: number, traits: SpecialTraitId[]): boolean => people.setSpecial(id, traits),
  stepIntervalFor: (id: number): number | null => people.stepIntervalFor(id),
  // — Farming (Milestone 5): fields, granaries, orchards,
  // sowing, fruit and the grain -> flour -> bread chain. —
  farm: () => people.farmSummary(),
  fieldAt: (x: number, y: number) => people.fieldAt(x, y),
  granaryAt: (site: number) => people.granaryAt(site),
  sowAt: (x: number, y: number, kind: 'crop' | 'tree', opts: { variety?: 'wheat' | 'barley'; species?: TreeSpecies; cultivated?: boolean }) => sim.sowAt(x, y, kind, opts),
  pickFruitAt: (x: number, y: number) => sim.pickFruitAt(x, y),
  setPersonSeeds: (id: number, wheat: number, barley: number): boolean => people.setPersonSeeds(id, wheat, barley),
  setPersonGrain: (id: number, grain: number, flour: number, bread: number): boolean => people.setPersonGrain(id, grain, flour, bread),
  setPersonFruitSeed: (id: number, species: string, n: number): boolean => people.setPersonFruitSeed(id, species, n),
  addGranary: (site: number, kind: 'grain' | 'flour' | 'bread' | 'fruit', n: number): boolean => people.addGranary(site, kind, n),
  millPerson: (id: number): boolean => people.millPerson(id),
  bakePerson: (id: number): boolean => people.bakePerson(id),
  // — Industry (Milestone 6): furnaces, smelting, metal
  // tools, mining and the site metal store. —
  industry: () => people.industrySummary(),
  furnaces: () => people.furnacesList(),
  advanceFurnaceHours: (n: number) => people.advanceFurnaceHours(n),
  addMetal: (site: number, kind: 'oreCopper' | 'oreTin' | 'oreIron' | 'oreCoal' | 'copper' | 'tin' | 'bronze' | 'iron' | 'charcoal', n: number): boolean => people.addMetal(site, kind, n),
  setPersonOre: (id: number, patch: Partial<{ copper: number; tin: number; iron: number; coal: number }>): boolean => people.setPersonOre(id, patch),
  setPersonStone: (id: number, n: number): boolean => people.setPersonStone(id, n),
  setPersonTool: (id: number, tool: 'none' | 'stone' | 'wood' | 'copper' | 'bronze' | 'iron', toolWear?: number, pick?: 'none' | 'copper' | 'bronze' | 'iron', pickWear?: number): boolean => people.setPersonTool(id, tool, toolWear, pick, pickWear),
  setPersonSkills: (id: number, patch: Partial<Record<string, number>>): boolean => people.setPersonSkills(id, patch),
  buildFurnacePerson: (id: number) => people.buildFurnacePerson(id),
  smeltPerson: (id: number, kind: 'copper' | 'tin' | 'iron' | 'bronze' | 'charcoal') => people.smeltPerson(id, kind),
  makeToolPerson: (id: number) => people.makeToolPerson(id),
  /** Gliding render positions (probe only). */
  peopleRender: () => people.peopleRender(),
  /** Send a person wandering now (probe only). */
  wanderPerson: (id: number): boolean => people.wanderPerson(id),
  trailWearAt: (x: number, y: number): number => people.trailWearAt(x, y),
  trailsIn: (x0: number, y0: number, x1: number, y1: number) => people.trailsIn(x0, y0, x1, y1),
  // — Valdrin V1: ships, bridges, piers, windmill, stalls,
  // torches, settlement tiers, ground scars. —
  ships: () => {
    const vp = valdrinPlacements();
    return vp.routes.map((r, i) => ({ route: i, site: r.site, ...shipAt(r, day, minutesOfDay), tiles: r.tiles }));
  },
  bridges: () => valdrinPlacements().bridges.map((b) => ({ ...b })),
  bridgeSpan: (x: number, y: number): number => {
    const b = valdrinPlacements().bridges.find((br) => br.x === x && br.y === y);
    if (!b || b.kind !== 'drawbridge') return 0;
    const near = valdrinPlacements().routes.some((r) => {
      const p = shipAt(r, day, minutesOfDay);
      return Math.max(Math.abs(p.x - b.x), Math.abs(p.y - b.y)) <= 8;
    });
    return near ? 1 : 0;
  },
  piers: () => valdrinPlacements().piers.map((p) => ({ ...p })),
  windmills: () => valdrinPlacements().windmills.map((w) => ({ ...w })),
  stalls: () => valdrinPlacements().stalls.map((s) => ({ ...s })),
  torches: () => valdrinPlacements().torches.map((t) => ({ ...t })),
  siteTier: (i: number): number => people.siteTier(i, day),
  siteTiers: () => people.siteList().map((s, i) => ({ site: i, tier: s.tier, x: s.x, y: s.y })),
  scars: (x0: number, y0: number, x1: number, y1: number) => people.scarsIn(x0, y0, x1, y1),
  /** Remove a hut (probe only — a tornado does this in play). */
  removeHutAt: (x: number, y: number): boolean => people.removeHutAt(x, y),
  /** Test setup: plant a field and sow it (probe only —
   * the farmer does this naturally in play). */
  addField: (site: number, tiles: Array<{ x: number; y: number }>, variety: 'wheat' | 'barley') => {
    people.farm.addField(site, tiles, variety);
    for (const t of tiles) sim.sowAt(t.x, t.y, 'crop', { variety });
    return true;
  },
  /** Test setup: set a trail's wear directly (probe only —
   * wear accumulates by walking in play). */
  setTrailWear: (x: number, y: number, wear: number): boolean => people.setTrailWear(x, y, wear),
  directPerson: (id: number, x: number, y: number): boolean => people.directPerson(id, x, y),
  sendPersonTo: (id: number, x: number, y: number): boolean => people.sendPersonTo(id, x, y),
  // Sky effects (golden-hour beams, night fireflies/vignette).
  skyFx: () => skyFxNow(),
  // Night clouds (Riteborn art direction): the current dark
  // cloud shadows, for the probe's drift check.
  nightClouds: () => nightCloudCircles(),
  // — Wind: the live field, the pure field at any moment, the
  // sway of one plant right now, and a test override that pins
  // the wind (probe only; normal play never sets it).
  wind: (): Wind => windNow(),
  windAt: (tSec: number): Wind => windAt(world.seed, tSec),
  plantSway: (x: number, y: number) => {
    const plant = sim.plantAt(x, y);
    const kind: SwayKind = plant
      ? plant.kind === 'tree' ? 'tree' : plant.kind === 'grass' ? 'tuft' : plant.kind === 'flower' ? 'flower' : plant.kind === 'crop' ? 'crop' : 'bush'
      : 'tree';
    const stage = plant ? plant.stage : 'mature';
    return swayAt(world.seed, x, y, animTime, windNow(), kind, stage);
  },
  setWind: (speed: number, dirDeg: number) => {
    windOverride = { dir: (dirDeg * Math.PI) / 180, speed, gust: speed };
  },
  clearWind: () => {
    windOverride = null;
  },
  // — Tectonic plates and volcanoes (src/plates.ts). —
  plateAt: (x: number, y: number): number => world.plateAt(x, y),
  boundaryAt: (x: number, y: number) => world.boundaryAt(x, y),
  volcanoes: () => world.volcanoes(),
  // — Hexagonal isometric view (src/hex.ts): a view, never a
  // sim change — the probe drives it through these. —
  hexMode: (): boolean => hexMode,
  setHexMode: (on: boolean) => setHexMode(on),
  hexRotation: (): number => Math.round(hexRotDeg),
  setHexRotation: (deg: number) => { hexRotTarget = (((deg % 360) + 360) % 360); hexRotDeg = hexRotTarget; updateHexPanel(); },
  rotateHex: (dir: number) => rotateHex(dir > 0 ? 1 : -1),
  hexLayer: (): string => hexLayer,
  setHexLayer: (l: string) => { if ((HEX_LAYERS as string[]).includes(l)) setHexLayer(l as HexLayer); },
  hexGrid: (): boolean => hexGrid,
  setHexGrid: (on: boolean) => { hexGrid = on; updateHexPanel(); },
  hexRoutes: (): boolean => hexRoutes,
  setHexRoutes: (on: boolean) => { hexRoutes = on; updateHexPanel(); },
  hexStats: () => ({ ...lastHexGround, globe: { ...lastHexGlobe } }),
  hexTileScreen: (x: number, y: number) => { const p = hexTileToScreen(x, y, hexView()); return { x: p.x, y: p.y, depth: p.depth }; },
  hexScreenTile: (sx: number, sy: number) => hexScreenToTile(sx, sy, hexView()),
  hexVisibleBounds: () => hexVisibleBounds(),
  hexLandmarks: () => hexLandmarks(),
  hexLayerColor: (layer: string, x: number, y: number) => hexLayerColor(layer as HexLayer, x, y, hexColorDeps()).fill,
  tourStart: () => tourStart(),
  tourStop: () => tourStop(),
  tourState: () => ({ ...lastTour }),
  volcanoAt: (x: number, y: number) => world.volcanoAt(x, y),
  plateYears: (): number => world.years,
  // — Disasters (src/disasters.ts): the schedule, the live
  // state, and the forced events the probe strikes with. —
  disasters: () => disasters.summary(),
  disasterLog: () => [...disasters.log],
  disasterSchedule: (d: number) => scheduleForDay(world.seed, d),
  disasterWindDir: (d: number) => disasterWindDir(world.seed, d),
  stormsToday: () => disasters.stormsToday(day),
  tornadoesNow: () => disasters.tornadoesNow(day, minutesOfDay),
  burningIn: (x0: number, y0: number, x1: number, y1: number) => disasters.burningIn(x0, y0, x1, y1),
  lavaIn: (x0: number, y0: number, x1: number, y1: number) => disasters.lavaIn(x0, y0, x1, y1),
  lavaAt: (x: number, y: number): number => world.lavaAt(x, y),
  floodsIn: (x0: number, y0: number, x1: number, y1: number) => disasters.floodsIn(x0, y0, x1, y1),
  shakeAmp: (m?: number): number => disasters.shakeAmp(day, m ?? minutesOfDay),
  forceRain: (x: number, y: number) => disasters.forceRain(x, y),
  forceTornado: (x: number, y: number) => disasters.forceTornado(x, y, minutesOfDay),
  forceEruption: (x: number, y: number) => disasters.forceEruption(x, y),
  forceTsunami: (x: number, y: number) => disasters.forceTsunami(x, y),
  forceFire: (x: number, y: number) => disasters.forceFire(x, y),
  forceMudslide: (x: number, y: number) => disasters.forceMudslide(x, y),
  forceQuake: (x: number, y: number) => disasters.forceQuake(x, y),
  // — Specieon: deep time, divergence, evolution, timeline. —
  evolutionTree: () => sim.evolutionTree(),
  variantCounts: () => sim.variantCounts(),
  findIsolatedTree: (x0: number, y0: number, x1: number, y1: number) => sim.findIsolatedTree(x0, y0, x1, y1, day),
  driftFlips: (fromYear: number, toYear: number, x0: number, y0: number, x1: number, y1: number) =>
    coastFlips(world.seed, fromYear, toYear, x0, y0, x1, y1),
  bridgeAndRiftEvents: (fromYear: number, toYear: number, x0: number, y0: number, x1: number, y1: number) =>
    bridgeAndRiftEvents(world.seed, fromYear, toYear, x0, y0, x1, y1),
  climateShift: (fromYear: number, toYear: number, x0: number, y0: number, x1: number, y1: number) =>
    climateShift(world.seed, fromYear, toYear, x0, y0, x1, y1),
  asteroidsInRange: (fromDay: number, toDay: number) => asteroidsInRange(world.seed, fromDay, toDay),
  asteroidImpacts: () => disasters.impacts(),
  forceAsteroid: (x: number, y: number) => disasters.forceAsteroid(x, y),
  timelineScrub: (year: number) => timelineScrub(year),
  timelineReturn: () => timelineReturn(),
  timelineInfo: () => timelineInfo(),
  settlementDivergence: () => {
    const sites = people.siteList();
    const pairs: Array<{ a: number; b: number; divergence: number; knowledgeDivergence: number }> = [];
    for (let a = 0; a < sites.length; a++) {
      for (let b = a + 1; b < sites.length; b++) {
        pairs.push({ a, b, divergence: society.divergence(a, b, day), knowledgeDivergence: society.knowledgeDivergence(a, b) });
      }
    }
    return { dialects: [...society.dialectsMap().entries()], pairs };
  },
};
