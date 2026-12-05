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

// Seasons: 0 spring, 1 summer, 2 autumn, 3 winter. The palette
// shifts with the season; the world data never changes.
const SEASON_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter'];
let season = 1;

const GRASS_SHADES: string[][] = [
  ['#5da33f', '#6fb84e', '#4c8f33'], // spring — fresh green
  ['#4e8f36', '#63a844', '#79b657'], // summer — deep green
  ['#a8873a', '#b89a4a', '#c2a95a'], // autumn — dry gold
  ['#a8b89a', '#b9c4a8', '#98a88a'], // winter — pale frost
];

const SNOW_SHADES = ['#eef2f5', '#e6ecf1', '#dde6ec'];

const FLAT_COLORS: Record<Terrain, string> = {
  grass: '#63a844',
  tree: '#2f6b2a',
  water: '#1c4e8a', // deep water
  shallow: '#3a7ab5', // shallow water / rivers
  sand: '#d9c27a',
  dirt: '#8a6a44',
  rock: '#8d8d94',
  snow: '#eef2f5',
  wetland: '#5d8a4a',
};

// Canopy colours per species per season (autumn oak/birch vary
// per tree by hash — picked in drawTree).
const CANOPY: Record<TreeSpecies, [string, string, string, string]> = {
  oak: ['#3a7a33', '#2f6b2a', '#c2702e', '#6b7a5a'],
  birch: ['#8fbf5a', '#7fb84a', '#d8b13a', '#7a8a6a'],
  pine: ['#27592e', '#1f5233', '#245029', '#2c4a38'],
  spruce: ['#2c5e36', '#27592e', '#2a5530', '#33493e'],
  palm: ['#4a8a35', '#3f7a2a', '#4a7a2a', '#4a6a3a'],
  willow: ['#9ab854', '#8fae4a', '#c2a13a', '#7a8a5a'],
};
const AUTUMN_OAK = ['#c2702e', '#b8542e', '#d8a03a'];

function hexRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** Elevation shading: higher ground reads lighter, valleys
 * darker. Kept inside [0.86, 1.14] so the base palette still
 * reads through. */
function shade(hex: string, f: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgb(${Math.min(255, Math.round(r * f))},${Math.min(255, Math.round(g * f))},${Math.min(255, Math.round(b * f))})`;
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
      season = (season + 1) % 4;
      showSeed();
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

let dragging = false;
let dragLast = { x: 0, y: 0 };
gameCanvas.addEventListener('pointerdown', (e) => {
  dragging = true;
  dragLast = { x: e.clientX, y: e.clientY };
  gameCanvas.setPointerCapture(e.pointerId);
});
gameCanvas.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  camera.x -= (e.clientX - dragLast.x) / TILE;
  camera.y -= (e.clientY - dragLast.y) / TILE;
  dragLast = { x: e.clientX, y: e.clientY };
});
gameCanvas.addEventListener('pointerup', () => (dragging = false));
gameCanvas.addEventListener('pointercancel', () => (dragging = false));

function stepKeys(dt: number): void {
  const speed = 26 * dt; // tiles per second
  if (keys.has('a') || keys.has('arrowleft')) camera.x -= speed;
  if (keys.has('d') || keys.has('arrowright')) camera.x += speed;
  if (keys.has('w') || keys.has('arrowup')) camera.y -= speed;
  if (keys.has('s') || keys.has('arrowdown')) camera.y += speed;
}

// — Main view: the visible tiles, drawn with elevation shading,
// species trees and ground decoration on top. —

function terrainColor(t: Terrain, x: number, y: number): string {
  if (t === 'grass') {
    const shades = GRASS_SHADES[season];
    const base = shades[Math.floor(grassShade(x, y, world.seed) * 3) % 3];
    return shade(base, 0.86 + world.elevation(x, y) * 0.28);
  }
  if (t === 'snow') {
    const base = SNOW_SHADES[Math.floor(grassShade(x, y, world.seed) * 3) % 3];
    return shade(base, 0.86 + world.elevation(x, y) * 0.28);
  }
  if (t === 'wetland') {
    return shade(season === 2 ? '#8a7a3a' : season === 3 ? '#7a8a72' : '#5d8a4a', 0.86 + world.elevation(x, y) * 0.28);
  }
  if (t === 'dirt' || t === 'sand' || t === 'rock') {
    return shade(FLAT_COLORS[t], 0.86 + world.elevation(x, y) * 0.28);
  }
  return FLAT_COLORS[t];
}

// Per-tile mottle: two deterministic speckles that break the flat
// square edge so the ground reads as texture, not a grid.
function mottle(px: number, py: number, tx: number, ty: number, baseHex: string, snow = false): void {
  const h = grassShade(tx, ty, world.seed);
  const h2 = grassShade(tx + 13, ty + 29, world.seed);
  if (snow) {
    // Pale blue-white flecks, never dark dirt on snow.
    gameCtx.fillStyle = 'rgba(190, 205, 220, 0.55)';
    if (h < 0.7) gameCtx.fillRect(px + 4 + Math.floor(h * 22), py + 5 + Math.floor(h2 * 20), 2, 2);
    gameCtx.fillStyle = 'rgba(255, 255, 255, 0.7)';
    if (h2 < 0.5) gameCtx.fillRect(px + 6 + Math.floor(h2 * 20), py + 8 + Math.floor(h * 18), 2, 2);
    return;
  }
  if (h < 0.6) {
    gameCtx.fillStyle = shade(baseHex, 0.82);
    gameCtx.fillRect(px + 4 + Math.floor(h * 24), py + 5 + Math.floor(h2 * 22), 2, 2);
  }
  if (h2 < 0.4) {
    gameCtx.fillStyle = shade(baseHex, 1.12);
    gameCtx.fillRect(px + 6 + Math.floor(h2 * 22), py + 8 + Math.floor(h * 20), 2, 2);
  }
}

// Wave glints on water: short pale dashes, hash-placed.
function waves(px: number, py: number, tx: number, ty: number): void {
  const h = grassShade(tx, ty, world.seed);
  gameCtx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  gameCtx.fillRect(px + 6 + Math.floor(h * 14), py + 10 + Math.floor(h * 12), 9, 2);
  if (h > 0.5) gameCtx.fillRect(px + 4 + Math.floor(h * 10), py + 20, 7, 2);
}

/** A tree at a growth stage: seed is a sprout, growing is a
 * small tree (same drawing, scaled down), mature is the full
 * tree, dead is a bare trunk with no canopy. */
function drawTree(px: number, py: number, species: TreeSpecies, tx: number, ty: number, stage: PlantStage = 'mature'): void {
  const cx = px + TILE / 2;
  const cy = py + TILE / 2;
  if (stage === 'seed') {
    // A sprout: two tiny leaves.
    gameCtx.strokeStyle = season === 3 ? '#7a8a7a' : '#4e9a3a';
    gameCtx.lineWidth = 2;
    gameCtx.beginPath();
    gameCtx.moveTo(cx, cy + 8);
    gameCtx.lineTo(cx, cy + 2);
    gameCtx.moveTo(cx, cy + 3);
    gameCtx.lineTo(cx - 4, cy - 1);
    gameCtx.moveTo(cx, cy + 3);
    gameCtx.lineTo(cx + 4, cy - 1);
    gameCtx.stroke();
    return;
  }
  if (stage === 'dead') {
    // Bare trunk: no canopy, a couple of dry branches.
    gameCtx.strokeStyle = '#5a4028';
    gameCtx.lineWidth = 3;
    gameCtx.beginPath();
    gameCtx.moveTo(cx, cy + 12);
    gameCtx.lineTo(cx, cy - 10);
    gameCtx.moveTo(cx, cy - 2);
    gameCtx.lineTo(cx - 6, cy - 9);
    gameCtx.moveTo(cx, cy - 5);
    gameCtx.lineTo(cx + 6, cy - 11);
    gameCtx.stroke();
    return;
  }
  // Growing trees draw exactly like mature ones, smaller.
  const scale = stage === 'growing' ? 0.55 : 1;
  gameCtx.save();
  if (scale !== 1) {
    gameCtx.translate(cx, cy + 12);
    gameCtx.scale(scale, scale);
    gameCtx.translate(-cx, -(cy + 12));
  }
  let canopy = CANOPY[species][season];
  if (season === 2 && species === 'oak') {
    canopy = AUTUMN_OAK[Math.floor(grassShade(tx, ty, world.seed) * 3) % 3];
  }
  if (species === 'pine' || species === 'spruce') {
    // Conifer: stacked triangles, dark green.
    gameCtx.fillStyle = '#5a3d24';
    gameCtx.fillRect(cx - 2, cy + 8, 4, 6);
    gameCtx.fillStyle = canopy;
    for (let i = 0; i < 3; i++) {
      const w = 13 - i * 3;
      const yTop = cy - 12 + i * 6;
      gameCtx.beginPath();
      gameCtx.moveTo(cx, yTop);
      gameCtx.lineTo(cx - w, yTop + 11);
      gameCtx.lineTo(cx + w, yTop + 11);
      gameCtx.closePath();
      gameCtx.fill();
    }
  } else if (species === 'palm') {
    // Palm: thin trunk, radiating fronds.
    gameCtx.strokeStyle = '#6b4a2b';
    gameCtx.lineWidth = 3;
    gameCtx.beginPath();
    gameCtx.moveTo(cx, cy + 12);
    gameCtx.quadraticCurveTo(cx + 3, cy, cx + 6, cy - 6);
    gameCtx.stroke();
    gameCtx.strokeStyle = canopy;
    gameCtx.lineWidth = 2;
    for (let i = 0; i < 5; i++) {
      const a = (Math.PI * (0.15 + i * 0.175));
      gameCtx.beginPath();
      gameCtx.moveTo(cx + 6, cy - 6);
      gameCtx.lineTo(cx + 6 + Math.cos(a) * 13, cy - 6 - Math.sin(a) * 9);
      gameCtx.stroke();
    }
  } else if (species === 'willow') {
    // Willow: trunk, wide drooping canopy.
    gameCtx.fillStyle = '#5a3d24';
    gameCtx.fillRect(cx - 2, cy + 2, 4, 10);
    gameCtx.fillStyle = canopy;
    gameCtx.beginPath();
    gameCtx.ellipse(cx, cy - 2, 14, 9, 0, 0, Math.PI * 2);
    gameCtx.fill();
    gameCtx.fillStyle = season === 2 ? '#b89a3a' : season === 3 ? '#8a9a7a' : '#a8c45e';
    for (let i = -2; i <= 2; i++) {
      gameCtx.fillRect(cx + i * 5 - 1, cy + 2, 2, 7);
    }
  } else {
    // Oak / birch: round canopy, pale trunk on birch. Radius varies
    // per tree so the forest is not a row of identical lollipops.
    const r = 11 + Math.floor(grassShade(tx, ty, world.seed) * 4);
    gameCtx.fillStyle = species === 'birch' ? '#e8e4da' : '#6b4a2b';
    gameCtx.fillRect(cx - 2, cy + 4, 4, 8);
    gameCtx.fillStyle = shade(canopy, 0.85);
    gameCtx.beginPath();
    gameCtx.arc(cx, cy - 2, r + 1, 0, Math.PI * 2);
    gameCtx.fill();
    gameCtx.fillStyle = canopy;
    gameCtx.beginPath();
    gameCtx.arc(cx, cy - 2, r, 0, Math.PI * 2);
    gameCtx.fill();
    gameCtx.fillStyle = season === 3 ? '#dfe8ee' : season === 1 ? '#4e8f36' : canopy;
    gameCtx.beginPath();
    gameCtx.arc(cx - 4, cy - 5, 7, 0, Math.PI * 2);
    gameCtx.fill();
  }
  if (season === 3 && species !== 'palm') {
    // Snow cap on the canopy.
    gameCtx.fillStyle = 'rgba(238, 242, 245, 0.9)';
    gameCtx.beginPath();
    gameCtx.arc(cx, cy - 9, 7, Math.PI, 0);
    gameCtx.fill();
  }
  gameCtx.restore();
}

/** Ground plants at a growth stage: seed is a sprout, growing is
 * small, mature is the full drawing, dead is dry and brown.
 * Crops are wild grain — green shoots growing, golden stalks
 * when mature. */
function drawDecoration(px: number, py: number, kind: 'tuft' | 'bush' | 'flower' | 'cactus' | 'crop', tx: number, ty: number, stage: PlantStage = 'mature'): void {
  const cx = px + TILE / 2;
  const cy = py + TILE / 2;
  const h = grassShade(tx, ty, world.seed);
  if (stage === 'seed') {
    gameCtx.strokeStyle = season === 3 ? '#7a8a7a' : '#4e9a3a';
    gameCtx.lineWidth = 2;
    gameCtx.beginPath();
    gameCtx.moveTo(cx, cy + 6);
    gameCtx.lineTo(cx, cy + 1);
    gameCtx.moveTo(cx, cy + 2);
    gameCtx.lineTo(cx - 3, cy - 1);
    gameCtx.moveTo(cx, cy + 2);
    gameCtx.lineTo(cx + 3, cy - 1);
    gameCtx.stroke();
    return;
  }
  if (stage === 'dead') {
    // Dry stalks, brown.
    gameCtx.strokeStyle = '#8a6a3a';
    gameCtx.lineWidth = 2;
    for (let i = -1; i <= 1; i++) {
      gameCtx.beginPath();
      gameCtx.moveTo(cx + i * 5, cy + 6);
      gameCtx.lineTo(cx + i * 5 + (i === 0 ? 0 : i * 2), cy - 4);
      gameCtx.stroke();
    }
    return;
  }
  const scale = stage === 'growing' ? 0.55 : 1;
  gameCtx.save();
  if (scale !== 1) {
    gameCtx.translate(cx, cy + 6);
    gameCtx.scale(scale, scale);
    gameCtx.translate(-cx, -(cy + 6));
  }
  if (kind === 'crop') {
    // Wild grain: green shoots while growing, golden when mature.
    const col = stage === 'mature' ? '#d8b13a' : '#5da33f';
    gameCtx.strokeStyle = col;
    gameCtx.lineWidth = 2;
    for (let i = -1; i <= 1; i++) {
      gameCtx.beginPath();
      gameCtx.moveTo(cx + i * 6, cy + 8);
      gameCtx.lineTo(cx + i * 6, cy - 8);
      gameCtx.stroke();
      if (stage === 'mature') {
        gameCtx.fillStyle = '#e8c84a';
        gameCtx.beginPath();
        gameCtx.arc(cx + i * 6, cy - 9, 2, 0, Math.PI * 2);
        gameCtx.fill();
      }
    }
  } else if (kind === 'tuft') {
    gameCtx.strokeStyle = season === 2 ? '#8a7a3a' : season === 3 ? '#8a9a80' : '#3f7a2e';
    gameCtx.lineWidth = 2;
    for (let i = -1; i <= 1; i++) {
      gameCtx.beginPath();
      gameCtx.moveTo(cx + i * 5, cy + 6);
      gameCtx.lineTo(cx + i * 5 + (h > 0.5 ? 2 : -2), cy - 3);
      gameCtx.stroke();
    }
  } else if (kind === 'bush') {
    gameCtx.fillStyle = season === 2 ? '#7a5a2a' : '#2a5a26';
    gameCtx.beginPath();
    gameCtx.arc(cx - 4, cy + 2, 5, 0, Math.PI * 2);
    gameCtx.arc(cx + 4, cy + 2, 5, 0, Math.PI * 2);
    gameCtx.fill();
  } else if (kind === 'flower') {
    const cols = ['#e86a8a', '#e8d44a', '#f2f2f2', '#a86ae8'];
    gameCtx.fillStyle = cols[Math.floor(h * 4) % 4];
    gameCtx.beginPath();
    gameCtx.arc(cx - 5, cy - 2, 2, 0, Math.PI * 2);
    gameCtx.arc(cx + 5, cy + 3, 2, 0, Math.PI * 2);
    gameCtx.fill();
  } else {
    // Cactus.
    gameCtx.fillStyle = '#3f7a3a';
    gameCtx.fillRect(cx - 3, cy - 8, 6, 18);
    gameCtx.fillRect(cx - 8, cy - 2, 5, 3);
    gameCtx.fillRect(cx + 3, cy - 4, 5, 3);
  }
  gameCtx.restore();
}

/** Tree shadows: one ellipse per tree, offset away from the
 * body that is up. Each shadow is its own path — never batched
 * into one big Path2D. Direction and length follow the clock. */
function drawTreeShadows(
  trees: { x: number; y: number; species: TreeSpecies; tx: number; ty: number; stage: PlantStage }[],
): void {
  const sh = shadowAt(minutesOfDay);
  gameCtx.fillStyle = `rgba(8, 18, 8, ${sh.strength.toFixed(3)})`;
  for (const tr of trees) {
    gameCtx.beginPath();
    gameCtx.ellipse(
      tr.x + TILE / 2 + sh.dx,
      tr.y + TILE / 2 + 10 + sh.dy,
      12,
      6,
      0,
      0,
      Math.PI * 2,
    );
    gameCtx.fill();
  }
}

/** Sun, moon and stars in screen space — real bodies whose
 * positions follow the clock, arcing across the top of the view. */
function drawSky(): void {
  const nf = nightFactor(minutesOfDay);
  if (nf > 0.05) {
    // Stars: deterministic positions, alpha by how night it is.
    for (let i = 0; i < 70; i++) {
      const s = starAt(i);
      gameCtx.fillStyle = `rgba(255, 255, 255, ${(nf * s.twinkle * 0.9).toFixed(3)})`;
      gameCtx.fillRect(s.x * viewW, s.y * viewH * 0.8, 2, 2);
    }
  }
  const sun = sunPosition(minutesOfDay);
  if (sun.visible) {
    const sx = sun.x * viewW;
    const sy = sun.y * viewH;
    const glow = gameCtx.createRadialGradient(sx, sy, 4, sx, sy, 52);
    glow.addColorStop(0, 'rgba(255, 214, 90, 0.9)');
    glow.addColorStop(0.35, 'rgba(255, 190, 80, 0.45)');
    glow.addColorStop(1, 'rgba(255, 190, 80, 0)');
    gameCtx.fillStyle = glow;
    gameCtx.beginPath();
    gameCtx.arc(sx, sy, 52, 0, Math.PI * 2);
    gameCtx.fill();
    gameCtx.fillStyle = '#ffd65a';
    gameCtx.beginPath();
    gameCtx.arc(sx, sy, 16, 0, Math.PI * 2);
    gameCtx.fill();
  }
  const moon = moonPosition(minutesOfDay);
  if (moon.visible) {
    const mx = moon.x * viewW;
    const my = moon.y * viewH;
    const glow = gameCtx.createRadialGradient(mx, my, 4, mx, my, 42);
    glow.addColorStop(0, 'rgba(220, 230, 245, 0.55)');
    glow.addColorStop(1, 'rgba(220, 230, 245, 0)');
    gameCtx.fillStyle = glow;
    gameCtx.beginPath();
    gameCtx.arc(mx, my, 42, 0, Math.PI * 2);
    gameCtx.fill();
    gameCtx.fillStyle = '#e9edf3';
    gameCtx.beginPath();
    gameCtx.arc(mx, my, 13, 0, Math.PI * 2);
    gameCtx.fill();
    // Craters.
    gameCtx.fillStyle = 'rgba(160, 170, 190, 0.7)';
    gameCtx.beginPath();
    gameCtx.arc(mx - 4, my - 3, 3, 0, Math.PI * 2);
    gameCtx.arc(mx + 5, my + 4, 2, 0, Math.PI * 2);
    gameCtx.arc(mx + 2, my - 6, 2, 0, Math.PI * 2);
    gameCtx.fill();
  }
}

function drawMain(): void {
  const x0 = Math.floor(camera.x - viewW / TILE / 2) - 1;
  const y0 = Math.floor(camera.y - viewH / TILE / 2) - 1;
  const x1 = Math.floor(camera.x + viewW / TILE / 2) + 1;
  const y1 = Math.floor(camera.y + viewH / TILE / 2) + 1;
  const ox = viewW / 2 - camera.x * TILE;
  const oy = viewH / 2 - camera.y * TILE;
  const trees: { x: number; y: number; species: TreeSpecies; tx: number; ty: number; stage: PlantStage }[] = [];
  const decor: { x: number; y: number; kind: 'tuft' | 'bush' | 'flower' | 'cactus' | 'crop'; tx: number; ty: number; stage: PlantStage }[] = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const t = world.tileAt(tx, ty);
      const px = ox + tx * TILE;
      const py = oy + ty * TILE;
      const baseHex = t === 'grass' ? GRASS_SHADES[season][Math.floor(grassShade(tx, ty, world.seed) * 3) % 3]
        : t === 'snow' ? SNOW_SHADES[Math.floor(grassShade(tx, ty, world.seed) * 3) % 3]
        : FLAT_COLORS[t];
      gameCtx.fillStyle = terrainColor(t, tx, ty);
      gameCtx.fillRect(px, py, TILE + 1, TILE + 1);
      if (t === 'grass' || t === 'sand' || t === 'dirt' || t === 'wetland' || t === 'rock') {
        mottle(px, py, tx, ty, baseHex);
      } else if (t === 'snow') {
        mottle(px, py, tx, ty, baseHex, true);
      } else if (t === 'water' || t === 'shallow') {
        waves(px, py, tx, ty);
      }
      // Plants come from the sim (growth stages, death, regrowth)
      // wherever its chunk is built; unbuilt chunks fall back to
      // the static world so the first frames still render.
      const ccx = Math.floor(tx / CHUNK_TILES);
      const ccy = Math.floor(ty / CHUNK_TILES);
      if (sim.chunkReady(ccx, ccy)) {
        const p = sim.plantAt(tx, ty);
        if (p) {
          if (p.kind === 'tree') {
            if (p.species) trees.push({ x: px, y: py, species: p.species, tx, ty, stage: p.stage });
          } else {
            const kind =
              p.kind === 'crop' ? 'crop'
              : p.kind === 'grass' ? 'tuft'
              : p.kind === 'flower' ? 'flower'
              : biomeAt(tx, ty, world.seed) === 'desert' ? 'cactus' : 'bush';
            decor.push({ x: px, y: py, kind, tx, ty, stage: p.stage });
          }
        }
      } else if (t === 'tree') {
        const sp = treeSpeciesAt(tx, ty, world.seed);
        if (sp) trees.push({ x: px, y: py, species: sp, tx, ty, stage: 'mature' });
      } else if (t === 'grass' || t === 'wetland' || t === 'sand') {
        const d = decorationAt(tx, ty, world.seed);
        if (d) decor.push({ x: px, y: py, kind: d, tx, ty, stage: 'mature' });
      }
    }
  }
  // Decorations, then tree canopies, on top of the ground.
  // Shadows land on the ground first, under the canopies — only
  // living trees with a canopy cast one.
  drawTreeShadows(trees.filter((tr) => tr.stage === 'mature' || tr.stage === 'growing'));
  for (const d of decor) drawDecoration(d.x, d.y, d.kind, d.tx, d.ty, d.stage);
  for (const tr of trees) drawTree(tr.x, tr.y, tr.species, tr.tx, tr.ty, tr.stage);
  // Darkness: a cool blue veil that deepens as the light falls,
  // plus a warm orange wash at dawn and dusk. Drawn over the
  // land, under the sky bodies so the sun and moon stay bright.
  const light = lightLevel(minutesOfDay);
  const dark = (1 - light) * 0.62;
  if (dark > 0.01) {
    gameCtx.fillStyle = `rgba(6, 10, 32, ${dark.toFixed(3)})`;
    gameCtx.fillRect(0, 0, viewW, viewH);
  }
  const warm = warmFactor(minutesOfDay);
  if (warm > 0.01) {
    gameCtx.fillStyle = `rgba(255, 140, 60, ${(warm * 0.1).toFixed(3)})`;
    gameCtx.fillRect(0, 0, viewW, viewH);
  }
  drawSky();
}

// — Minimap: a circle showing the land around the view centre. —

const MINI_R = 64; // minimap pixels == tiles sampled around the centre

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

/** Paint the world map: terrain, and — when the Elements
 * overlay is on — a coloured dot on every deposit tile
 * (colour = periodic-table category), plus a legend. */
function drawMap(): void {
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
elementsBtn?.addEventListener('click', () => setElementsOverlay(!showElements));
seasonBtn?.addEventListener('click', () => {
  season = (season + 1) % 4;
  showSeed();
});

let last = performance.now();
let frameCount = 0;
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  frameCount++;
  updateClock(dt);
  updateClockText();
  // The sim ticks one game-day at a time, budgeted so a big
  // catch-up never stalls a frame.
  sim.sync(day, camera.x, camera.y);
  stepKeys(dt);
  drawMain();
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
      season = (season + 1) % 4;
      showSeed();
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
    showSeed();
  },
  tileAt: (x: number, y: number): Terrain => world.tileAt(x, y),
  terrainAt: (x: number, y: number): Terrain => world.tileAt(x, y),
  baseTerrainAt: (x: number, y: number): Terrain => baseTerrainAt(x, y, world.seed),
  chunk: (cx: number, cy: number): string => world.chunkString(cx, cy),
  chunkCount: () => world.generatedChunks(),
  counts: () => world.counts(),
  elevation: (x: number, y: number): number => world.elevation(x, y),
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
    season = ((Math.floor(n) % 4) + 4) % 4;
    showSeed();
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
  startCenter: () => world.startCenter(),
  mapOpen: () => !mapPanel.hidden,
  openMap: () => openMap(),
  closeMap: () => closeMap(),
};
