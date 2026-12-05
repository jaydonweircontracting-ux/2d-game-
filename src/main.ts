// The Long Run — the world only. A seeded, chunk-based 2D land
// on a canvas: grass, clustered forests, a river running west
// into the sea, sand shores, dirt patches. Drag (or WASD/arrows)
// to pan the view. The circular minimap shows the land around the
// view; the Map button opens the world map of every chunk
// generated so far. No character, no sim, no gameplay yet — this
// pass is the land, and getting it right.
import { World, TILE, CHUNK_TILES, terrainAt, grassShade, coastXAt, riverYAt } from './world';
import type { Terrain } from './world';

const COLORS: Record<Terrain, string> = {
  grass: '#63a844',
  tree: '#2f6b2a',
  water: '#1c4e8a',
  sand: '#d9c27a',
  dirt: '#8a6a44',
};
const GRASS_SHADES = ['#4e8f36', '#63a844', '#79b657'];

function seedFromUrl(): number | null {
  const raw = new URLSearchParams(location.search).get('seed');
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : null;
}

let world = new World(seedFromUrl() ?? Math.floor(Math.random() * 2147483647));
let camera = world.startCenter();

const gameCanvas = document.getElementById('game') as HTMLCanvasElement;
const gameCtx = gameCanvas.getContext('2d')!;
const miniCanvas = document.getElementById('minimap') as HTMLCanvasElement;
const miniCtx = miniCanvas.getContext('2d')!;
const mapPanel = document.getElementById('map-panel') as HTMLDivElement;
const mapCanvas = document.getElementById('map-canvas') as HTMLCanvasElement;
const mapCtx = mapCanvas.getContext('2d')!;
const seedLabel = document.getElementById('seed-label') as HTMLDivElement;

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
  seedLabel.textContent = `Seed ${world.seed} — drag to pan`;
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

// — Main view: the visible tiles, drawn flat. —

function drawMain(): void {
  const x0 = Math.floor(camera.x - viewW / TILE / 2) - 1;
  const y0 = Math.floor(camera.y - viewH / TILE / 2) - 1;
  const x1 = Math.floor(camera.x + viewW / TILE / 2) + 1;
  const y1 = Math.floor(camera.y + viewH / TILE / 2) + 1;
  const ox = viewW / 2 - camera.x * TILE;
  const oy = viewH / 2 - camera.y * TILE;
  const trees: { x: number; y: number }[] = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const t = world.tileAt(tx, ty);
      const px = ox + tx * TILE;
      const py = oy + ty * TILE;
      if (t === 'grass') {
        gameCtx.fillStyle = GRASS_SHADES[Math.floor(grassShade(tx, ty, world.seed) * 3) % 3];
      } else {
        gameCtx.fillStyle = COLORS[t];
      }
      gameCtx.fillRect(px, py, TILE + 1, TILE + 1);
      if (t === 'tree') trees.push({ x: px, y: py });
    }
  }
  // Tree canopies sit on top of the grass, drawn second.
  for (const tr of trees) {
    const cx = tr.x + TILE / 2;
    const cy = tr.y + TILE / 2;
    gameCtx.fillStyle = '#6b4a2b';
    gameCtx.fillRect(cx - 2, cy + 4, 4, 8);
    gameCtx.fillStyle = '#2f6b2a';
    gameCtx.beginPath();
    gameCtx.arc(cx, cy - 2, 13, 0, Math.PI * 2);
    gameCtx.fill();
    gameCtx.fillStyle = '#4e8f36';
    gameCtx.beginPath();
    gameCtx.arc(cx - 4, cy - 5, 7, 0, Math.PI * 2);
    gameCtx.fill();
  }
}

// — Minimap: a circle showing the land around the view centre. —

const MINI_R = 64; // minimap pixels == tiles sampled around the centre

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
      const t = world.tileAt(cx - MINI_R + px, cy - MINI_R + py);
      miniCtx.fillStyle = t === 'grass' ? GRASS_SHADES[Math.floor(grassShade(cx - MINI_R + px, cy - MINI_R + py, world.seed) * 3) % 3] : COLORS[t];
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
  const ox = (ccx - 3) * CHUNK_TILES;
  const oy = (ccy - 3) * CHUNK_TILES;
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const t = world.tileAt(ox + tx, oy + ty);
      mapCtx.fillStyle = t === 'grass' ? GRASS_SHADES[Math.floor(grassShade(ox + tx, oy + ty, world.seed) * 3) % 3] : COLORS[t];
      mapCtx.fillRect(tx * scale, ty * scale, scale, scale);
    }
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
  mapPanel.hidden = false;
}

function closeMap(): void {
  mapPanel.hidden = true;
}

document.getElementById('map-btn')?.addEventListener('click', openMap);
document.getElementById('map-close')?.addEventListener('click', closeMap);

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  stepKeys(dt);
  drawMain();
  drawMinimap();
  requestAnimationFrame(frame);
}
showSeed();
requestAnimationFrame(frame);

// — Test hooks (window.__lr). The probe drives the world through
// these; the game itself never calls them. —
(window as unknown as { __lr: unknown }).__lr = {
  seed: () => world.seed,
  setSeed: (n: number) => {
    world = new World(n);
    camera = world.startCenter();
    showSeed();
  },
  tileAt: (x: number, y: number): Terrain => world.tileAt(x, y),
  chunk: (cx: number, cy: number): string => world.chunkString(cx, cy),
  chunkCount: () => world.generatedChunks(),
  counts: () => world.counts(),
  coastX: (y: number) => coastXAt(y, world.seed),
  riverY: (x: number) => riverYAt(x, world.seed),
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
  terrainAt: (x: number, y: number): Terrain => terrainAt(x, y, world.seed),
};
