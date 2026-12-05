// The Long Run — the world only. A seeded, chunk-based 2D land
// on a canvas: elevation with hills, mountains and plateaus,
// rivers with tributaries flowing to sea and lake, biomes driven
// by temperature/rainfall/humidity, ore veins and rock layers
// under every tile, tree species per biome, and seasons that
// shift the palette — plus a living layer on top (src/sim.ts):
// plants that grow, spread and die, soil that wets and dries,
// rain, and deposits that hold ore and can be mined out. Drag
// (or WASD/arrows) to pan the view. The circular minimap shows
// the land around the view; the Map button opens the world map
// of every chunk generated so far. No character, no NPCs, no
// gameplay yet — this pass is the land, and getting it right.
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
  habitatAt,
  decorationAt,
  depthAt,
  elementAt,
  elementPresenceAt,
  geoRegionAt,
  depositAmountAt,
  hash2,
  SEA_LEVEL,
} from './world';
import type { Terrain, Biome, Ore, RockLayer, TreeSpecies, Habitat, WaterDepth, ElementDef, GeoRegion } from './world';
import { ELEMENTS, elementBySymbol, CATEGORY_COLOR } from './elements';
import { Sim } from './sim';
import type { PlantKind, PlantStage, PlantState, SoilState, SimStats } from './sim';
import { MATERIALS, materialInfo, materialForElement } from './materials';
import type { MaterialDef } from './materials';
import {
  MINUTES_PER_DAY,
  DAYS_PER_SEASON,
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
  GRASS_SHADES,
  SNOW_SHADES,
  FLAT_COLORS,
  CANOPY,
  AUTUMN_OAK,
  DEAD_BROWN,
  shade,
} from './sprites';
import type { Sprite, SpriteSet } from './sprites';
import { GroundCache } from './ground';
import { windAt, swayAt } from './wind';
import type { Wind, SwayKind } from './wind';

// Seasons: 0 spring, 1 summer, 2 autumn, 3 winter. The palette
// shifts with the season; the world data never changes.
const SEASON_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter'];
let season = 1;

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
// Sky anchor: the world point the sun and moon arc over —
// the world's start centre, so their position is
// deterministic from the time of day and the seed. The bodies
// are world objects (parallax 1.0): panning slides them
// exactly like the terrain, and they scroll off the screen
// like everything else; panning back brings them back. Reset
// whenever the world (and camera) resets.
let skyRef = world.startCenter();
// The daily arc, in world tiles: the sun rises in the east,
// crosses over the anchor at noon, and sets in the west —
// small enough that the sun is visible from the anchor
// through the day, big enough to read as an arc across
// the sky.
const SKY_ARC_W = 14; // tiles, east-west
const SKY_ARC_H = 20; // tiles, up-down

// — Zoom: 0.25x (whole landscape) to 5x (ground detail). The
// world is drawn at TILE * zoom screen pixels per tile; the
// chunk canvases blit with smoothing off, so zooming in shows
// chunky pixel art instead of a blur. 0.25x keeps the visible
// height (~106 tiles on a phone) inside the sim's 7x7-chunk
// window, so plants still come from the sim at max zoom-out. —
let zoom = 1;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 5;

/** Set the zoom, keeping the world point under the focus
 * (screen px) stable. */
function setZoom(z: number, focusX = viewW / 2, focusY = viewH / 2): void {
  const nz = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
  if (nz === zoom) return;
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
const TIME_SPEEDS = [1, 6, 24, 0]; // game-minutes per real second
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
}

function updateClockText(): void {
  const phase = phaseAt(minutesOfDay);
  const glyph = phase === 'night' ? '🌙' : phase === 'day' ? '☀️' : '🌅';
  const text = `${glyph} ${clockString(day, minutesOfDay)}`;
  if (text !== lastClockText) {
    lastClockText = text;
    clockLabel.textContent = text;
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
const globeBtn = document.getElementById('globe-btn') as HTMLButtonElement;
const mapTitle = document.getElementById('map-title') as HTMLHeadingElement;
const seedLabel = document.getElementById('seed-label') as HTMLDivElement;
const seasonBtn = document.getElementById('season-btn') as HTMLButtonElement;
const clockLabel = document.getElementById('clock-label') as HTMLDivElement;
const timeBtn = document.getElementById('time-btn') as HTMLButtonElement;

function cycleTimeSpeed(): void {
  timeSpeedIdx = (timeSpeedIdx + 1) % TIME_SPEEDS.length;
  const speed = TIME_SPEEDS[timeSpeedIdx];
  timeBtn.textContent = speed === 0 ? '⏸ Paused' : `⏱ ${speed}×`;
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
  seedLabel.textContent = `Seed ${world.seed} — ${SEASON_NAMES[season]} — drag to pan`;
  seasonBtn.textContent = `🍂 ${SEASON_NAMES[season]}`;
}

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
  camera.x -= (e.clientX - dragLast.x) / (TILE * zoom);
  camera.y -= (e.clientY - dragLast.y) / (TILE * zoom);
  dragLast = { x: e.clientX, y: e.clientY };
});
function endPointer(e: PointerEvent): void {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchDist = 0;
  if (pointers.size === 0) dragging = false;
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

/** Resolve the sprite for a plant at a tile, given its kind,
 * species and growth stage. */
function plantSprite(
  kind: 'tree' | 'tuft' | 'bush' | 'flower' | 'cactus' | 'crop',
  species: TreeSpecies | null,
  stage: PlantStage,
  tx: number,
  ty: number,
): { sprite: Sprite; scale: number; shadowRx: number } | null {
  const jitter = 0.9 + hash2(tx, ty, world.seed ^ 0x7ee8) * 0.25;
  if (kind === 'tree' && species) {
    if (stage === 'seed') return { sprite: sprites.trees[species].seed, scale: jitter, shadowRx: 0 };
    if (stage === 'dead') return { sprite: sprites.trees[species].dead, scale: jitter, shadowRx: 0 };
    const variant = Math.floor(hash2(tx, ty, world.seed ^ 0x7ee7) * 3) % 3;
    const sprite = sprites.trees[species].mature[variant];
    const scale = jitter * (stage === 'growing' ? 0.55 : 1);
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

// — The sky: sun, moon and stars. —
//
// The sun and moon are world objects, not glued to the
// viewport. Each has an arc position from the clock (time.ts:
// east at dawn, overhead at noon, west at dusk) hung from the
// sky anchor in world tiles: panning the camera slides them
// exactly like the terrain — 10 tiles of pan moves them 10
// tiles' worth of screen px, and an ordinary pan carries
// them off the screen entirely; panning back brings them
// back. Zooming moves them with the world too. The light
// level and shadows are driven by the same clock and do not
// move. Stars stay viewport-locked: they are at infinity, so
// the world sliding beneath them is correct.
/** Arc position (0..1 fractions) -> world tiles, hung from the sky anchor. */
function skyWorldPos(pos: { x: number; y: number }): { x: number; y: number } {
  return {
    x: skyRef.x + (pos.x - 0.5) * SKY_ARC_W,
    y: skyRef.y + (pos.y - 0.5) * SKY_ARC_H,
  };
}

/** Arc position (0..1 fractions) -> screen px, world-anchored:
 * the body moves exactly like the terrain when panning or zooming. */
function skyScreenPos(pos: { x: number; y: number }): { x: number; y: number } {
  const s = TILE * zoom;
  const w = skyWorldPos(pos);
  return {
    x: (w.x - camera.x) * s + viewW / 2,
    y: (w.y - camera.y) * s + viewH / 2,
  };
}

function drawSkyBodies(): void {
  const nf = nightFactor(minutesOfDay);
  if (nf > 0.05) {
    // Stars: deterministic positions, alpha by how night it is.
    for (let i = 0; i < 70; i++) {
      const s = starAt(i);
      gameCtx.fillStyle = `rgba(255, 255, 255, ${(nf * s.twinkle * 0.9).toFixed(3)})`;
      gameCtx.fillRect(s.x * viewW, s.y * viewH * 0.8, 2, 2);
    }
  }
  // Discs scale gently with zoom, like world objects. The
  // sun's glow swells when it hangs low — warm morning and
  // evening light spilling across the land.
  const rs = 0.5 + 0.5 * zoom;
  const sun = sunPosition(minutesOfDay);
  if (sun.visible) {
    const { x: sx, y: sy } = skyScreenPos(sun);
    const glowR = 52 * rs * (sun.elevation < 0.55 ? 1.6 - sun.elevation : 1);
    if (sx > -70 && sx < viewW + 70 && sy > -70 && sy < viewH + 70) {
      const glow = gameCtx.createRadialGradient(sx, sy, 4, sx, sy, glowR);
      glow.addColorStop(0, 'rgba(255, 214, 90, 0.9)');
      glow.addColorStop(0.35, 'rgba(255, 190, 80, 0.45)');
      glow.addColorStop(1, 'rgba(255, 190, 80, 0)');
      gameCtx.fillStyle = glow;
      gameCtx.beginPath();
      gameCtx.arc(sx, sy, glowR, 0, Math.PI * 2);
      gameCtx.fill();
      gameCtx.fillStyle = '#ffd65a';
      gameCtx.beginPath();
      gameCtx.arc(sx, sy, 16 * rs, 0, Math.PI * 2);
      gameCtx.fill();
    }
  }
  const moon = moonPosition(minutesOfDay);
  if (moon.visible) {
    const { x: mx, y: my } = skyScreenPos(moon);
    if (mx > -60 && mx < viewW + 60 && my > -60 && my < viewH + 60) {
      const glow = gameCtx.createRadialGradient(mx, my, 4, mx, my, 42 * rs);
      glow.addColorStop(0, 'rgba(220, 230, 245, 0.55)');
      glow.addColorStop(1, 'rgba(220, 230, 245, 0)');
      gameCtx.fillStyle = glow;
      gameCtx.beginPath();
      gameCtx.arc(mx, my, 42 * rs, 0, Math.PI * 2);
      gameCtx.fill();
      gameCtx.fillStyle = '#e9edf3';
      gameCtx.beginPath();
      gameCtx.arc(mx, my, 13 * rs, 0, Math.PI * 2);
      gameCtx.fill();
      // Craters.
      gameCtx.fillStyle = 'rgba(160, 170, 190, 0.7)';
      gameCtx.beginPath();
      gameCtx.arc(mx - 4 * rs, my - 3 * rs, 3 * rs, 0, Math.PI * 2);
      gameCtx.arc(mx + 5 * rs, my + 4 * rs, 2 * rs, 0, Math.PI * 2);
      gameCtx.arc(mx + 2 * rs, my - 6 * rs, 2 * rs, 0, Math.PI * 2);
      gameCtx.fill();
    }
  }
}

function drawMain(): void {
  const s = TILE * zoom;
  const x0 = Math.floor(camera.x - viewW / s / 2) - 1;
  const y0 = Math.floor(camera.y - viewH / s / 2) - 1;
  const x1 = Math.floor(camera.x + viewW / s / 2) + 1;
  const y1 = Math.floor(camera.y + viewH / s / 2) + 1;
  const ox = viewW / 2 - camera.x * s;
  const oy = viewH / 2 - camera.y * s;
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

  // Plants: from the sim where its chunk is built, from the
  // static world where it is not (first frames). Water tiles
  // are collected for the glints below.
  const plants: DrawPlant[] = [];
  const waterTiles: Array<{ tx: number; ty: number; px: number; py: number }> = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const px = ox + tx * s;
      const py = oy + ty * s;
      const t = world.tileAt(tx, ty);
      if (t === 'water' || t === 'shallow') {
        waterTiles.push({ tx, ty, px, py });
      }
      const ccx = Math.floor(tx / CHUNK_TILES);
      const ccy = Math.floor(ty / CHUNK_TILES);
      let kind: 'tree' | 'tuft' | 'bush' | 'flower' | 'cactus' | 'crop' | null = null;
      let species: TreeSpecies | null = null;
      let stage: PlantStage = 'mature';
      if (sim.chunkReady(ccx, ccy)) {
        const plant = sim.plantAt(tx, ty);
        if (plant) {
          species = plant.species;
          stage = plant.stage;
          if (plant.kind === 'tree') kind = 'tree';
          else if (plant.kind === 'grass') kind = 'tuft';
          else if (plant.kind === 'flower') kind = 'flower';
          else if (plant.kind === 'crop') kind = 'crop';
          else kind = biomeAt(tx, ty, world.seed) === 'desert' ? 'cactus' : 'bush';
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
        baseX: px + s / 2,
        baseY: kind === 'tree' ? py + s - 4 * zoom : py + s * 0.72,
        sprite: resolved.sprite,
        scale: resolved.scale,
        shadowRx: resolved.shadowRx,
        tx,
        ty,
        kind,
        stage,
      });
    }
  }

  // Water glints: pale dashes drifting with the animation clock.
  gameCtx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  for (const w of waterTiles) {
    const h = hash2(w.tx, w.ty, world.seed);
    const drift = ((animTime * 5 + h * 40) % 26 - 13) * zoom;
    gameCtx.fillRect(w.px + (4 + h * 12) * zoom + drift, w.py + (10 + h * 12) * zoom, 9 * zoom, 2 * zoom);
  }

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
  }
  plants.sort((a, b) => a.baseY - b.baseY);
  // Wind: the live plants bend — canopies sway and trunks flex
  // in the shared wind direction, each plant out of step with
  // its neighbours by its tile phase. The shear pivots at the
  // base (translate first), so the trunk flexes and the canopy
  // moves most: a bend, not a rigid rotation. The baked ground
  // canvases never move — only this live pass sways, so the
  // cost is a few dozen transforms a frame.
  const wind = windNow();
  for (const p of plants) {
    const w = p.sprite.w * p.scale * zoom;
    const h = p.sprite.h * p.scale * zoom;
    const sway = swayAt(world.seed, p.tx, p.ty, animTime, wind, p.kind, p.stage);
    if (sway.dx === 0 && sway.dy === 0 && sway.lean === 0) {
      gameCtx.drawImage(p.sprite.c, p.baseX - p.sprite.ax * p.scale * zoom, p.baseY - p.sprite.ay * p.scale * zoom, w, h);
      continue;
    }
    gameCtx.save();
    gameCtx.translate(p.baseX, p.baseY);
    // Shear (lean, 1): a point (x, y) -> (x + lean*y, y); the
    // sprite hangs above the base (y < 0), so a negative lean
    // shifts the canopy +x — swayAt signs lean for that.
    gameCtx.transform(1, 0, sway.lean, 1, sway.dx * zoom, sway.dy * zoom);
    gameCtx.drawImage(p.sprite.c, -p.sprite.ax * p.scale * zoom, -p.sprite.ay * p.scale * zoom, w, h);
    gameCtx.restore();
  }

  // Darkness: a cool blue veil that deepens as the light falls,
  // deeper at true night so the pines read as near-silhouettes.
  // Drawn over the land, under the sky bodies so the sun and
  // moon stay bright.
  const light = lightLevel(minutesOfDay);
  const warm = warmFactor(minutesOfDay);
  const night = nightFactor(minutesOfDay);
  const dark = Math.min(0.88, (1 - light) * 0.62 + night * 0.55);
  if (dark > 0.01) {
    gameCtx.fillStyle = `rgba(6, 10, 32, ${dark.toFixed(3)})`;
    gameCtx.fillRect(0, 0, viewW, viewH);
  }
  // Golden hour: the warm wash deepens so grass turns
  // yellow-gold, and long diagonal sunbeams cut across from
  // the upper right. Trees get orange rims on the sun-facing
  // canopy edge (below).
  if (warm > 0.01) {
    gameCtx.fillStyle = `rgba(255, 140, 60, ${(warm * (warm > 0.6 ? 0.16 : 0.1)).toFixed(3)})`;
    gameCtx.fillRect(0, 0, viewW, viewH);
  }
  if (warm > 0.35) {
    const sun = sunPosition(minutesOfDay);
    const side = sun.x > 0.5 ? 1 : -1; // morning sun east, evening west
    gameCtx.strokeStyle = `rgba(255, 170, 80, ${(warm * 0.55).toFixed(3)})`;
    gameCtx.lineWidth = Math.max(1.5, 2 * zoom);
    gameCtx.lineCap = 'round';
    for (const p of plants) {
      if (p.kind !== 'tree') continue;
      const w = p.sprite.w * p.scale * zoom;
      const h = p.sprite.h * p.scale * zoom;
      gameCtx.beginPath();
      gameCtx.moveTo(p.baseX + side * w * 0.26, p.baseY - h * 0.78);
      gameCtx.lineTo(p.baseX + side * w * 0.3, p.baseY - h * 0.42);
      gameCtx.stroke();
    }
  }
  if (warm > 0.3) drawBeams(warm);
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
  // Heavy vignette at night: the edges go near-black.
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
  if (night > 0.35) drawFireflies(night);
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

// — Minimap: a circle showing the land around the view centre. —

const MINI_R = 64; // minimap pixels == tiles sampled around the centre

function hexToRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function flatColor(t: Terrain, x: number, y: number): string {
  if (t === 'grass') {
    const shades = GRASS_SHADES[season];
    return shades[Math.floor(grassShade(x, y, world.seed) * 3) % 3];
  }
  if (t === 'tree') {
    const sp = treeSpeciesAt(x, y, world.seed);
    return sp ? CANOPY[sp][season] : FLAT_COLORS.tree;
  }
  return FLAT_COLORS[t];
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
  // Night dims the world map, same as the land.
  const mapDark = (1 - lightLevel(minutesOfDay)) * 0.55;
  if (mapDark > 0.01) {
    mapCtx.fillStyle = `rgba(6, 10, 32, ${mapDark.toFixed(3)})`;
    mapCtx.fillRect(0, 0, tiles * scale, tiles * scale);
  }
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
/** The rendered planet, cached by seed + season + centre. */
let globeCache: { key: string; canvas: HTMLCanvasElement } | null = null;

function globeKey(): string {
  const cx = Math.round(mapGeom.ox + mapGeom.tiles / 2);
  const cy = Math.round(mapGeom.oy + mapGeom.tiles / 2);
  return `${world.seed}:${season}:${cx}:${cy}`;
}

/** Render the planet once into an offscreen canvas. */
function renderGlobe(): HTMLCanvasElement {
  const S = 220; // offscreen px; upscaled smoothly onto the map canvas
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(S, S);
  const d = img.data;
  const cx = mapGeom.ox + mapGeom.tiles / 2;
  const cy = mapGeom.oy + mapGeom.tiles / 2;
  const R = S / 2 - 4;
  const cc = S / 2;
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const dx = px - cc;
      const dy = py - cc;
      const i = (py * S + px) * 4;
      const r2 = dx * dx + dy * dy;
      if (r2 > R * R) {
        // Starfield on black, deterministic per seed.
        const h = hash2(px, py, world.seed ^ 0x57a2);
        if (h > 0.995) {
          d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = 255;
        } else if (h > 0.985) {
          d[i] = 200; d[i + 1] = 200; d[i + 2] = 220; d[i + 3] = 255;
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
      let [r, gg, b] = hexToRgb(flatColor(t, wx, wy));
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
  }
  g.putImageData(img, 0, 0);
  return cv;
}

/** Paint the map panel in globe mode: the cached planet, the
 * night dim, and the view-centre marker projected onto the
 * sphere. */
function drawGlobeMap(): void {
  const key = globeKey();
  if (!globeCache || globeCache.key !== key) {
    globeCache = { key, canvas: renderGlobe() };
  }
  mapCtx.imageSmoothingEnabled = true;
  mapCtx.drawImage(globeCache.canvas, 0, 0, mapCanvas.width, mapCanvas.height);
  if (!mapInfoTouched) mapInfo.textContent = 'The world as a planet — same seed, same continents.';
  // Night dims the globe, same as the land.
  const mapDark = (1 - lightLevel(minutesOfDay)) * 0.55;
  if (mapDark > 0.01) {
    mapCtx.fillStyle = `rgba(6, 10, 32, ${mapDark.toFixed(3)})`;
    mapCtx.fillRect(0, 0, mapCanvas.width, mapCanvas.height);
  }
  // View centre marker, projected onto the sphere.
  const cx = mapGeom.ox + mapGeom.tiles / 2;
  const cy = mapGeom.oy + mapGeom.tiles / 2;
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
  if (el) {
    const def = elementBySymbol(el)!;
    const left = sim.depositRemainingAt(tx, ty);
    mapInfo.textContent =
      `${def.symbol} · ${def.name} — ${def.category} · Z ${def.z} · ` +
      `${def.ppm >= 1 ? `${def.ppm.toLocaleString()} ppm` : `${def.ppm} ppm`} in crust · vein in ${layer} (${biome}), ${left} left. ${simBits}`;
  } else {
    const minedOut = elementAt(tx, ty, world.seed) !== null;
    mapInfo.textContent = `${layer} · ${biome} — ${minedOut ? 'deposit mined out. ' : 'no concentrated deposit here. '}${simBits}`;
  }
});

document.getElementById('map-btn')?.addEventListener('click', openMap);
document.getElementById('map-close')?.addEventListener('click', closeMap);
document.getElementById('globe-btn')?.addEventListener('click', () => setGlobeMode(!showGlobe));
elementsBtn?.addEventListener('click', () => setElementsOverlay(!showElements));
seasonBtn?.addEventListener('click', () => {
  setSeasonValue(season + 1);
});

let last = performance.now();
let frameCount = 0;
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  frameCount++;
  animTime += dt;
  updateClock(dt);
  updateClockText();
  // The sim ticks one game-day at a time, budgeted so a big
  // catch-up never stalls a frame.
  sim.sync(day, camera.x, camera.y);
  stepKeys(dt);
  drawMain();
  // The sky is its own layer, drawn after the terrain and its
  // overlays — never inside the terrain pass.
  drawSkyBodies();
  drawMinimap();
  // While the world map is open, repaint it now and then so its
  // light level follows the clock instead of freezing at open.
  if (!mapPanel.hidden && frameCount % 30 === 0) drawMap();
  requestAnimationFrame(frame);
}
showSeed();
requestAnimationFrame(frame);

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
  sim.advanceToDay(day, camera.x, camera.y);
  updateClockText();
}

// — Test hooks (window.__lr). The probe drives the world through
// these; the game itself never calls them. —
(window as unknown as { __lr: unknown }).__lr = {
  seed: () => world.seed,
  setSeed: (n: number) => {
    world = new World(n);
    sim = new Sim(n);
    camera = world.startCenter();
    skyRef = world.startCenter();
    showSeed();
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
  rockLayer: (x: number, y: number): RockLayer => rockLayerAt(x, y, world.seed),
  treeSpecies: (x: number, y: number): TreeSpecies | null => treeSpeciesAt(x, y, world.seed),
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
  setTime: (m: number) => {
    minutesOfDay = ((Math.floor(m) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    updateClockText();
  },
  setDay: (n: number) => {
    day = Math.max(1, Math.floor(n));
    updateClockText();
  },
  timeScale: (): number => TIME_SPEEDS[timeSpeedIdx],
  setTimeScale: (n: number) => {
    const idx = TIME_SPEEDS.indexOf(n);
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
  sunScreen: () => {
    const s = sunPosition(minutesOfDay);
    const p = skyScreenPos(s);
    return { x: +p.x.toFixed(1), y: +p.y.toFixed(1), visible: s.visible };
  },
  sunWorld: () => {
    const s = sunPosition(minutesOfDay);
    const w = skyWorldPos(s);
    return { x: +w.x.toFixed(2), y: +w.y.toFixed(2), visible: s.visible };
  },
  moonScreen: () => {
    const m = moonPosition(minutesOfDay);
    const p = skyScreenPos(m);
    return { x: +p.x.toFixed(1), y: +p.y.toFixed(1), visible: m.visible };
  },
  moonWorld: () => {
    const m = moonPosition(minutesOfDay);
    const w = skyWorldPos(m);
    return { x: +w.x.toFixed(2), y: +w.y.toFixed(2), visible: m.visible };
  },
  // Sky effects (golden-hour beams, night fireflies/vignette).
  skyFx: () => skyFxNow(),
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
};
