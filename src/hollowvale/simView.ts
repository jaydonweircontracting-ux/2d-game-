// The Simulation view — the Long Run, watched live as a 2D world.
// Three render modes with hard cuts, like the video: an oblique
// ground close-up of Hopestrand (the settlement visibly grows from
// tents and a wreck to stone houses, a market square and castle
// towers), a flat top-down map of the six continents with the
// fire-chain arcing across the ocean, and a globe on a black
// starfield with town lights appearing as the people multiply.
// HUD: two parchment panels, PEOPLE in black / the Burning in red,
// and a huge YEAR with a cycle dial — plus a left parchment event
// panel, a Discoveries list, and the chronicle. No dragons here:
// the threat is the Burning. No player: it plays itself.
import { LongRunSim, CONTINENTS, mulberry32 } from './simulation';

type ViewMode = 'ground' | 'map' | 'globe';

let sim: LongRunSim | null = null;
let speed = 1; // years per tick; 0 = paused
let timer: number | null = null;
let viewMode: ViewMode = 'ground';
let renderedLog = 0;
let renderedDiscoveries = 0;
let lastBurnFlash = -1;
let lastEventYear = -1;

function el<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function randomSeed(): number {
  return Math.floor(Math.random() * 2147483647);
}

function fmt(n: number): string {
  return n.toLocaleString('en-US');
}

// — Settlement growth stages, driven by Hopestrand's people. —
// 0: tents + campfire + wreck · 1: timber houses · 2: stone houses
// + market square · 3: castle towers + pier + building site.
export function groundStageFor(pop: number): number {
  if (pop < 300) return 0;
  if (pop < 2000) return 1;
  if (pop < 15000) return 2;
  return 3;
}

const TUNICS = ['#c0392b', '#2e6fb0', '#e6c832', '#7a4a9e', '#6b4a2b', '#f0ead8', '#3f7a3a', '#d97b2b'];

interface GroundPerson {
  x: number; y: number; color: string; phase: number; queue: boolean;
}

interface GroundLayout {
  stage: number;
  seed: number;
  trees: { x: number; y: number; r: number }[];
  speckles: { x: number; y: number; c: string }[];
  tents: { x: number; y: number }[];
  timber: { x: number; y: number }[];
  stone: { x: number; y: number; red: boolean }[];
  stalls: { x: number; y: number; c: string }[];
  towers: { x: number; y: number }[];
  people: GroundPerson[];
}

let layout: GroundLayout | null = null;

function buildLayout(stage: number, seed: number): GroundLayout {
  const rng = mulberry32(seed * 31 + stage * 7919 + 13);
  const pick = <T>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];
  const trees: GroundLayout['trees'] = [];
  for (let i = 0; i < 16; i++) {
    trees.push({ x: 8 + rng() * 344, y: 6 + rng() * 40, r: 5 + rng() * 5 });
    trees.push({ x: 8 + rng() * 344, y: 200 + rng() * 32, r: 5 + rng() * 5 });
  }
  const speckles: GroundLayout['speckles'] = [];
  const greens = ['#4e8f36', '#79b657', '#8cc463', '#57a03e'];
  for (let i = 0; i < 420; i++) {
    speckles.push({ x: rng() * 360, y: rng() * 240, c: pick(greens) });
  }
  const spot = (cx: number, cy: number, spread: number) => ({ x: cx + (rng() * spread - spread / 2), y: cy + (rng() * spread - spread / 2) });
  const tents = stage === 0
    ? [spot(180, 120, 130), spot(180, 120, 130), spot(180, 120, 130), spot(180, 120, 130), spot(180, 120, 130)]
    : stage === 1 ? [spot(120, 90, 90), spot(250, 150, 90)] : [];
  const timber = stage === 1
    ? [spot(180, 120, 150), spot(180, 120, 150), spot(180, 120, 150), spot(180, 120, 150), spot(180, 120, 150), spot(180, 120, 150)]
    : stage === 2 ? [spot(90, 70, 80), spot(270, 170, 80), spot(90, 170, 80), spot(270, 70, 80)] : [spot(90, 60, 60), spot(280, 180, 60)];
  const stone = stage === 2
    ? Array.from({ length: 8 }, () => ({ ...spot(180, 120, 170), red: rng() < 0.5 }))
    : stage === 3
      ? Array.from({ length: 12 }, () => ({ ...spot(180, 120, 190), red: rng() < 0.5 }))
      : [];
  const stallCols = ['#c0392b', '#2e6fb0', '#d97b2b'];
  const stalls = stage >= 2
    ? Array.from({ length: stage === 2 ? 4 : 6 }, () => ({ ...spot(180, 125, 90), c: pick(stallCols) }))
    : [];
  const towers = stage === 3 ? [{ x: 52, y: 52 }, { x: 308, y: 52 }, { x: 52, y: 185 }] : [];
  const peopleCount = [30, 50, 90, 140][stage];
  const people: GroundPerson[] = [];
  for (let i = 0; i < peopleCount; i++) {
    if (stage === 3 && i < 22) {
      // The long snaking queue across the square, like the video.
      const t = i / 22;
      people.push({ x: 60 + t * 230 + Math.sin(t * 9) * 14, y: 150 + t * 55, color: pick(TUNICS), phase: rng() * 6, queue: true });
    } else {
      people.push({ x: 30 + rng() * 300, y: 40 + rng() * 170, color: pick(TUNICS), phase: rng() * 6, queue: false });
    }
  }
  return { stage, seed, trees, speckles, tents, timber, stone, stalls, towers, people };
}

function groundLayout(): GroundLayout | null {
  if (!sim) return null;
  const stage = groundStageFor(sim.towns[0]?.pop ?? 100);
  if (!layout || layout.stage !== stage || layout.seed !== sim.seed) {
    layout = buildLayout(stage, sim.seed);
  }
  return layout;
}

export function openSimView(): void {
  const view = el('sim-view');
  const menu = el('start-menu');
  if (!view || !menu) return;
  sim = new LongRunSim(randomSeed());
  layout = null;
  renderedLog = 0;
  renderedDiscoveries = 0;
  lastBurnFlash = -1;
  lastEventYear = -1;
  viewMode = 'ground';
  menu.hidden = true;
  view.hidden = false;
  setSpeed(1);
  syncViewButtons();
  render(true);
}

export function closeSimView(): void {
  stopTimer();
  const view = el('sim-view');
  const menu = el('start-menu');
  if (view) view.hidden = true;
  if (menu) menu.hidden = false;
  sim = null;
}

export function simIsOpen(): boolean {
  return !!sim && !(el('sim-view')?.hidden ?? true);
}

function stopTimer(): void {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
}

export function setSpeed(n: number): void {
  speed = n;
  stopTimer();
  if (n > 0 && sim) {
    timer = window.setInterval(() => {
      if (!sim) return;
      sim.tickYears(n);
      render(false);
    }, 120);
  }
  syncSpeedButtons();
}

export function setViewMode(m: ViewMode): void {
  viewMode = m;
  syncViewButtons();
  render(false);
}

function syncSpeedButtons(): void {
  const map: Record<number, string> = { 0: 'sim-pause', 1: 'sim-1x', 10: 'sim-10x', 100: 'sim-100x' };
  for (const [n, id] of Object.entries(map)) {
    el(id)?.classList.toggle('active', speed === Number(n));
  }
}

function syncViewButtons(): void {
  const map: Record<ViewMode, string> = { ground: 'sim-view-ground', map: 'sim-view-map', globe: 'sim-view-globe' };
  for (const [m, id] of Object.entries(map)) {
    el(id)?.classList.toggle('active', viewMode === m);
  }
}

function render(full: boolean): void {
  if (!sim) return;
  const peopleEl = el('sim-people');
  if (peopleEl) peopleEl.textContent = `${fmt(sim.people)} PEOPLE`;
  const burnEl = el('sim-burning');
  if (burnEl) {
    burnEl.textContent = sim.calendarKnown
      ? `NEXT BURNING: YEAR ${sim.nextBurning} — THE CALENDAR SAYS SO`
      : `NEXT BURNING: YEAR ${sim.nextBurning}`;
  }
  const yearEl = el('sim-year');
  if (yearEl) yearEl.textContent = `YEAR ${sim.year}`;
  const deadEl = el('sim-dead');
  if (deadEl) deadEl.textContent = `${fmt(sim.dead)} DEAD`;
  const hand = el('sim-dial-hand');
  if (hand) hand.style.transform = `rotate(${((sim.year % 60) / 60) * 360}deg)`;
  const techsEl = el('sim-techs');
  if (techsEl) {
    const known = sim.knownTechs.map((t) => t.name).join(' · ');
    const lost = sim.techs.filter((t) => t.lost).map((t) => t.name);
    techsEl.textContent = `Knowledge: ${known || 'nothing yet'}${lost.length > 0 ? ` — lost: ${lost.join(', ')}` : ''}`;
  }
  drawCanvas();
  renderLog(full);
  renderDiscoveries(full);
  renderEvent();
  const lastBurn = sim.burningYears[sim.burningYears.length - 1];
  if (lastBurn !== undefined && lastBurn === sim.year && lastBurn !== lastBurnFlash) {
    lastBurnFlash = lastBurn;
    const canvas = el<HTMLCanvasElement>('sim-canvas');
    if (canvas) {
      canvas.classList.add('burning');
      window.setTimeout(() => canvas.classList.remove('burning'), 900);
    }
  }
}

// — The canvas: three hard-cut render modes. —

function drawCanvas(): void {
  const canvas = el<HTMLCanvasElement>('sim-canvas');
  if (!canvas || !sim) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (viewMode === 'ground') drawGround(ctx, canvas.width, canvas.height);
  else if (viewMode === 'map') drawMap(ctx, canvas.width, canvas.height);
  else drawGlobe(ctx, canvas.width, canvas.height);
}

function shadow(ctx: CanvasRenderingContext2D, x: number, y: number, w: number): void {
  ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
  ctx.beginPath();
  ctx.ellipse(x + 3, y + w * 0.4, w * 0.55, w * 0.18, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawGround(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  const l = groundLayout();
  if (!l || !sim) return;
  const year = sim.year;
  const burningNow = sim.burningYears[sim.burningYears.length - 1] === year;
  // Mottled green grass, bright daylight.
  ctx.fillStyle = '#63a844';
  ctx.fillRect(0, 0, W, H);
  for (const s of l.speckles) {
    ctx.fillStyle = s.c;
    ctx.fillRect(s.x, s.y, 2, 2);
  }
  // Tan dirt clearing where the camp stands.
  ctx.fillStyle = '#c9a86a';
  ctx.beginPath();
  ctx.ellipse(180, 125, 130, 80, 0, 0, Math.PI * 2);
  ctx.fill();
  // Sea in the bottom-right corner, with a pale surf edge.
  ctx.fillStyle = '#123a6e';
  ctx.beginPath();
  ctx.moveTo(W, 165);
  ctx.quadraticCurveTo(300, 190, 275, H);
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#cfe4f2';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W, 165);
  ctx.quadraticCurveTo(300, 190, 275, H);
  ctx.stroke();
  // Trees along the top and bottom edges.
  for (const t of l.trees) {
    ctx.fillStyle = '#2f6b2a';
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#4e8f36';
    ctx.beginPath();
    ctx.arc(t.x - 2, t.y - 2, t.r * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  // Cobbled market square, once the town is stone.
  if (l.stage >= 2) {
    ctx.fillStyle = '#8d8d85';
    ctx.fillRect(130, 95, 100, 60);
    ctx.fillStyle = '#7a7a72';
    for (let i = 0; i < 40; i++) {
      ctx.fillRect(132 + ((i * 37) % 96), 97 + ((i * 23) % 56), 3, 2);
    }
  }
  // The beached wreck, Year 1 only: brown ribs in the shallows.
  if (l.stage === 0) {
    ctx.fillStyle = '#6e4a26';
    ctx.save();
    ctx.translate(300, 205);
    ctx.rotate(-0.35);
    ctx.fillRect(-42, -8, 84, 16);
    ctx.fillStyle = '#8a6136';
    for (let i = -3; i <= 3; i++) ctx.fillRect(i * 11, -14, 3, 26);
    ctx.restore();
  }
  // Stone pier into the sea, once the town is a city.
  if (l.stage === 3) {
    ctx.fillStyle = '#6b4a2b';
    ctx.fillRect(300, 185, 60, 10);
    for (let i = 0; i < 5; i++) ctx.fillRect(304 + i * 11, 185, 2, 10);
  }
  const house = (x: number, y: number, w: number, h: number, wall: string, roof: string) => {
    shadow(ctx, x + w / 2, y + h, w);
    ctx.fillStyle = wall;
    ctx.fillRect(x, y + h * 0.45, w, h * 0.55);
    ctx.fillStyle = roof;
    ctx.beginPath();
    ctx.moveTo(x - 3, y + h * 0.5);
    ctx.lineTo(x + w / 2, y);
    ctx.lineTo(x + w + 3, y + h * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#3a2a1a';
    ctx.fillRect(x + w / 2 - 3, y + h * 0.62, 6, h * 0.38);
  };
  for (const t of l.tents) {
    shadow(ctx, t.x, t.y + 16, 34);
    ctx.fillStyle = '#f3e5c0';
    ctx.beginPath();
    ctx.moveTo(t.x - 17, t.y + 14);
    ctx.lineTo(t.x, t.y - 12);
    ctx.lineTo(t.x + 17, t.y + 14);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#6b4a2b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(t.x - 17, t.y + 14);
    ctx.lineTo(t.x, t.y - 12);
    ctx.lineTo(t.x + 17, t.y + 14);
    ctx.stroke();
    ctx.fillStyle = '#3a2a1a';
    ctx.fillRect(t.x - 4, t.y + 4, 8, 10);
  }
  for (const h of l.timber) house(h.x - 16, h.y - 14, 32, 26, '#b98d5f', '#d9a441');
  for (const h of l.stone) {
    house(h.x - 18, h.y - 18, 36, 30, '#9a9a92', h.red ? '#b3402e' : '#4a6a8a');
    ctx.fillStyle = '#777';
    ctx.fillRect(h.x + 10, h.y - 22, 4, 8);
  }
  // Market stalls with striped awnings.
  for (const s of l.stalls) {
    shadow(ctx, s.x, s.y + 10, 26);
    ctx.fillStyle = s.c;
    ctx.fillRect(s.x - 13, s.y - 8, 26, 7);
    ctx.fillStyle = '#f5f0e0';
    for (let i = 0; i < 3; i++) ctx.fillRect(s.x - 13 + i * 9, s.y - 8, 4, 7);
    ctx.fillStyle = '#6b4a2b';
    ctx.fillRect(s.x - 12, s.y - 1, 2, 10);
    ctx.fillRect(s.x + 10, s.y - 1, 2, 10);
    ctx.fillStyle = '#c9a86a';
    ctx.fillRect(s.x - 11, s.y + 2, 22, 4);
  }
  // A house under construction: pale stone scaffold, wooden crane.
  if (l.stage >= 2) {
    const x = 285, y = 60;
    shadow(ctx, x, y + 30, 34);
    ctx.strokeStyle = '#cfc8b8';
    ctx.lineWidth = 3;
    ctx.strokeRect(x - 15, y, 30, 28);
    ctx.beginPath();
    ctx.moveTo(x - 15, y + 14);
    ctx.lineTo(x + 15, y + 14);
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + 28);
    ctx.stroke();
    ctx.strokeStyle = '#7a5a33';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + 22, y + 28);
    ctx.lineTo(x + 22, y - 14);
    ctx.lineTo(x + 38, y - 14);
    ctx.moveTo(x + 38, y - 14);
    ctx.lineTo(x + 38, y - 2);
    ctx.stroke();
  }
  // Castle towers with blue conical roofs and crenellations.
  for (const t of l.towers) {
    shadow(ctx, t.x, t.y + 62, 34);
    ctx.fillStyle = '#8a8a82';
    ctx.fillRect(t.x - 14, t.y, 28, 62);
    ctx.fillStyle = '#7a7a72';
    for (let i = 0; i < 3; i++) ctx.fillRect(t.x - 14 + i * 10, t.y - 6, 7, 6);
    ctx.fillStyle = '#33507a';
    ctx.beginPath();
    ctx.moveTo(t.x - 17, t.y);
    ctx.lineTo(t.x, t.y - 26);
    ctx.lineTo(t.x + 17, t.y);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#222';
    ctx.fillRect(t.x - 4, t.y + 40, 8, 22);
  }
  // The campfire: grey stones, orange flame, a thin smoke wisp.
  if (l.stage <= 1) {
    const fx = 180, fy = 128;
    ctx.fillStyle = '#777';
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(fx + Math.cos(a) * 9, fy + Math.sin(a) * 5, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    const flick = Math.sin(year * 2.1) * 2;
    ctx.fillStyle = '#ff7a1a';
    ctx.beginPath();
    ctx.moveTo(fx - 5, fy);
    ctx.quadraticCurveTo(fx - 2, fy - 12 - flick, fx, fy - 15 - flick);
    ctx.quadraticCurveTo(fx + 2, fy - 12 - flick, fx + 5, fy);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffd75e';
    ctx.beginPath();
    ctx.arc(fx, fy - 3, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(200, 200, 200, 0.5)';
    ctx.fillRect(fx + 2 + Math.sin(year) * 2, fy - 26, 2, 8);
  }
  // People: tiny blocky sprites, coloured tunics, drifting as the
  // years pass — milling around the fire and market, or standing
  // in the long queue.
  for (let i = 0; i < l.people.length; i++) {
    const p = l.people[i];
    const px = p.x + Math.sin(year * 0.25 + p.phase) * (p.queue ? 1 : 4);
    const py = p.y + Math.cos(year * 0.2 + p.phase * 1.3) * (p.queue ? 1 : 3);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.15)';
    ctx.beginPath();
    ctx.ellipse(px + 1, py + 8, 3, 1.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e8b98a';
    ctx.fillRect(px - 2, py - 1, 4, 4);
    ctx.fillStyle = p.color;
    ctx.fillRect(px - 3, py + 3, 6, 5);
    ctx.fillStyle = '#3a2a1a';
    ctx.fillRect(px - 2, py + 8, 2, 2);
    ctx.fillRect(px + 1, py + 8, 2, 2);
  }
  // The Burning, on the year itself: an orange glow over the camp.
  if (burningNow) {
    ctx.fillStyle = 'rgba(255, 90, 10, 0.22)';
    ctx.fillRect(0, 0, W, H);
  }
}

function drawMap(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  if (!sim) return;
  // Flat top-down map: navy ocean, mottled green landmasses.
  ctx.fillStyle = '#0f2f5e';
  ctx.fillRect(0, 0, W, H);
  const toX = (x: number) => (x / 100) * W;
  const toY = (y: number) => (y / 100) * H;
  const rng = mulberry32(sim.seed + 99);
  const continentLabels: { name: string; x: number; y: number }[] = [];
  for (const c of CONTINENTS) {
    const discovered = sim.discoveredContinents.has(c.id);
    const cx = toX(c.x), cy = toY(c.y);
    ctx.fillStyle = discovered ? '#3f7a3a' : '#2c4a34';
    ctx.beginPath();
    ctx.ellipse(cx, cy, 38, 24, (c.id * 0.7) % 1.2 - 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = discovered ? '#57a03e' : '#38573f';
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.arc(cx + (rng() * 52 - 26), cy + (rng() * 32 - 16), 5 + rng() * 6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = discovered ? '#c9a86a' : '#8a7a55';
    ctx.beginPath();
    ctx.ellipse(cx, cy + 18, 32, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    if (discovered) {
      // Labels are drawn in a second pass, after the towns, so
      // the town lights never sit on top of them. A continent
      // near the top gets its name underneath instead of clipped.
      const ly = cy < 40 ? cy + 32 : cy - 28;
      continentLabels.push({ name: c.name.toUpperCase(), x: cx - 30, y: ly });
    }
  }
  // Trade routes exist only between settlements that people have founded.
  ctx.strokeStyle = 'rgba(220, 190, 130, 0.5)';
  ctx.lineWidth = 1;
  const towns = sim.towns.filter((town) => town.name);
  const biggest = [...towns].sort((a, b) => b.pop - a.pop).slice(0, 7);
  for (const t of biggest) {
    if (t === towns[0]) continue;
    ctx.beginPath();
    ctx.moveTo(toX(towns[0].x), toY(towns[0].y));
    ctx.lineTo(toX(t.x), toY(t.y));
    ctx.stroke();
  }
  // The fire-chain: an orange dotted arc across the ocean.
  ctx.fillStyle = '#ff7a1a';
  for (let t = 0; t <= 1.0001; t += 0.04) {
    const x = W * (0.62 + 0.22 * Math.sin(t * Math.PI * 1.2));
    const y = H * t;
    ctx.beginPath();
    ctx.arc(x, y, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  // Towns as speckled patches, sized by people. Only the six
  // biggest get a name, and only when it will not sit on another
  // name — ninety labels is a pile, not a map.
  const labelled: { x: number; y: number }[] = [];
  const named = [...towns].sort((a, b) => b.pop - a.pop).slice(0, 6);
  for (const town of towns) {
    if (!town.name) continue;
    const x = toX(town.x), y = toY(town.y);
    const r = Math.max(2, Math.min(6, 1.5 + Math.sqrt(town.pop) / 40));
    ctx.fillStyle = town.nearChain ? '#ff9a3c' : '#ffd75e';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    if (named.includes(town) && !labelled.some((p) => Math.abs(p.x - x) < 64 && Math.abs(p.y - y) < 14)) {
      labelled.push({ x, y });
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.fillText(town.name, x + r + 3, y + 3);
    }
  }
  // Continent names last, on top of everything.
  ctx.fillStyle = '#ffd75e';
  ctx.font = 'bold 9px system-ui, sans-serif';
  for (const l of continentLabels) ctx.fillText(l.name, l.x, l.y);
}

function drawGlobe(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  if (!sim) return;
  // Black starfield.
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const rng = mulberry32(sim.seed + 7);
  ctx.fillStyle = '#fff';
  for (let i = 0; i < 90; i++) {
    ctx.globalAlpha = 0.35 + rng() * 0.65;
    ctx.fillRect(rng() * W, rng() * H, 1.4, 1.4);
  }
  ctx.globalAlpha = 1;
  const cx = W / 2, cy = H / 2, r = 96;
  // The sphere: navy ocean, lighter rim.
  const grad = ctx.createRadialGradient(cx - 30, cy - 35, 10, cx, cy, r);
  grad.addColorStop(0, '#1a4a8a');
  grad.addColorStop(0.75, '#0a2a5e');
  grad.addColorStop(1, '#061a3d');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(140, 190, 255, 0.5)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  // Slow rotation: the world turns as the years pass.
  const rot = (sim.year * 0.4 * Math.PI) / 180;
  const project = (lon: number, lat: number): { x: number; y: number; vis: number } | null => {
    const la = (lat * Math.PI) / 180;
    const lo = ((lon * Math.PI) / 180) + rot;
    const vis = Math.cos(la) * Math.cos(lo);
    if (vis <= 0.02) return null;
    return {
      x: cx + r * Math.cos(la) * Math.sin(lo),
      y: cy - r * Math.sin(la),
      vis,
    };
  };
  // White polar cap.
  const cap = project(0, 78);
  if (cap) {
    ctx.fillStyle = '#eef4fb';
    ctx.beginPath();
    ctx.ellipse(cap.x, cap.y, 26 * cap.vis + 8, 10, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Continents, mottled green and tan.
  for (const c of CONTINENTS) {
    const discovered = sim.discoveredContinents.has(c.id);
    const p = project(c.lon, c.lat);
    if (!p) continue;
    const s = 0.5 + p.vis * 0.5;
    ctx.fillStyle = discovered ? '#3f7a3a' : '#2c4a34';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, 26 * s, 15 * s, 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = discovered ? '#57a03e' : '#38573f';
    ctx.beginPath();
    ctx.ellipse(p.x - 6 * s, p.y - 3 * s, 10 * s, 6 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = discovered ? '#c9a86a' : '#8a7a55';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 9 * s, 18 * s, 4 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // The fire-chain: a thin orange dotted loop around the globe.
  ctx.fillStyle = '#ff7a1a';
  for (let a = 0; a < Math.PI * 2; a += 0.16) {
    const x = cx + Math.cos(a) * r * 0.98;
    const y = cy + Math.sin(a) * r * 0.32;
    ctx.beginPath();
    ctx.arc(x, y, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  // Town lights appear only after people establish named settlements.
  for (const town of sim.towns) {
    if (!town.name) continue;
    const c = CONTINENTS[town.continent];
    const lon = c.lon + ((town.x - c.x) / 100) * 36;
    const lat = c.lat + ((c.y - town.y) / 100) * 24;
    const p = project(lon, lat);
    if (!p) continue;
    const size = Math.max(1.2, Math.min(3.2, 1 + Math.sqrt(town.pop) / 220));
    ctx.fillStyle = town.nearChain ? '#ff9a3c' : '#ffd75e';
    ctx.beginPath();
    ctx.arc(p.x, p.y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  const firstSettlement = sim.towns.find((town) => town.name);
  if (firstSettlement) {
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 9px system-ui, sans-serif';
    ctx.fillText(firstSettlement.name.toUpperCase(), 12, H - 10);
  }
}

function renderLog(full: boolean): void {
  const list = el('sim-log');
  if (!list || !sim) return;
  if (full) {
    list.innerHTML = '';
    renderedLog = 0;
  }
  const entries = sim.log;
  for (let i = renderedLog; i < entries.length; i++) {
    const e = entries[i];
    const div = document.createElement('div');
    div.className = 'sim-entry';
    div.innerHTML = `<b>Year ${e.year}.</b> ${e.text}`;
    list.prepend(div);
  }
  renderedLog = entries.length;
  // Keep the chronicle bounded so a 100x rush does not grow the
  // DOM without end.
  while (list.children.length > 120) list.removeChild(list.lastChild!);
}

const DISCOVERY_TITLES: Record<string, string> = {
  land: 'A NEW CONTINENT',
  city: 'A RUINED CITY',
  calendar: 'THE CALENDAR',
  tech: 'NEW KNOWLEDGE',
  beast: 'A GREAT BEAST',
};

function renderDiscoveries(full: boolean): void {
  const list = el('sim-discoveries');
  if (!list || !sim) return;
  if (full) {
    list.innerHTML = '';
    renderedDiscoveries = 0;
  }
  for (let i = renderedDiscoveries; i < sim.discoveries.length; i++) {
    const d = sim.discoveries[i];
    const div = document.createElement('div');
    div.className = 'sim-discovery';
    div.innerHTML = `<b>Year ${d.year} — ${DISCOVERY_TITLES[d.kind] ?? 'DISCOVERY'}.</b> ${d.text}`;
    list.prepend(div);
  }
  renderedDiscoveries = sim.discoveries.length;
  while (list.children.length > 30) list.removeChild(list.lastChild!);
}

function renderEvent(): void {
  const panel = el('sim-event');
  if (!panel || !sim) return;
  const latest = sim.log[sim.log.length - 1];
  if (!latest || latest.year === lastEventYear) return;
  lastEventYear = latest.year;
  const recent = sim.discoveries[sim.discoveries.length - 1];
  const title = el('sim-event-title');
  const sub = el('sim-event-sub');
  if (!title || !sub) return;
  if (recent && sim.year - recent.year <= 30) {
    title.textContent = DISCOVERY_TITLES[recent.kind] ?? 'DISCOVERY';
    sub.textContent = `Year ${recent.year}. ${recent.text}`;
  } else {
    title.textContent = `YEAR ${latest.year}`;
    sub.textContent = latest.text;
  }
}

export function setupSimView(): void {
  el('start-sim')?.addEventListener('click', openSimView);
  el('sim-explore')?.addEventListener('click', () => {
    if (!sim) return;
    // Handoff the exact simulation seed so the playable adventure starts
    // from a reproducible seed selected by the world simulation.
    window.location.href = `./hollowvale.html?seed=${encodeURIComponent(String(sim.seed))}`;
  });
  el('sim-close')?.addEventListener('click', closeSimView);
  el('sim-new')?.addEventListener('click', () => {
    if (!simIsOpen()) return;
    openSimView();
  });
  el('sim-pause')?.addEventListener('click', () => setSpeed(0));
  el('sim-1x')?.addEventListener('click', () => setSpeed(1));
  el('sim-10x')?.addEventListener('click', () => setSpeed(10));
  el('sim-100x')?.addEventListener('click', () => setSpeed(100));
  el('sim-view-ground')?.addEventListener('click', () => setViewMode('ground'));
  el('sim-view-map')?.addEventListener('click', () => setViewMode('map'));
  el('sim-view-globe')?.addEventListener('click', () => setViewMode('globe'));

  (window as unknown as { __sim: unknown }).__sim = {
    open: () => openSimView(),
    close: () => closeSimView(),
    isOpen: () => simIsOpen(),
    year: () => sim?.year ?? 0,
    people: () => sim?.people ?? 0,
    dead: () => sim?.dead ?? 0,
    towns: () => (sim?.towns ?? []).map((t) => ({ name: t.name, pop: t.pop, realm: t.realm, nearChain: t.nearChain, continent: t.continent })),
    log: () => (sim?.log ?? []).map((e) => ({ year: e.year, text: e.text })),
    calendarKnown: () => sim?.calendarKnown ?? false,
    nextBurning: () => sim?.nextBurning ?? 23,
    burningYears: () => [...(sim?.burningYears ?? [])],
    techs: () => (sim?.techs ?? []).map((t) => ({ id: t.id, name: t.name, year: t.year, lost: t.lost })),
    discoveries: () => (sim?.discoveries ?? []).map((d) => ({ year: d.year, kind: d.kind, text: d.text })),
    continents: () => CONTINENTS.map((c) => ({ name: c.name, discovered: sim?.discoveredContinents.has(c.id) ?? false })),
    notables: () => (sim?.notables ?? []).filter((p) => p.alive).map((p) => ({ name: `${p.first} ${p.last}`, role: p.role, age: p.age, mood: Math.round(p.mood * 100) / 100, need: p.need, partner: p.partner })),
    view: () => viewMode,
    setView: (m: ViewMode) => setViewMode(m),
    groundStage: () => groundStageFor(sim?.towns[0]?.pop ?? 100),
    groundCounts: () => {
      const l = groundLayout();
      if (!l) return { tents: 0, timberHouses: 0, stoneHouses: 0, stalls: 0, towers: 0, people: 0, campfire: 0, wreck: 0, underConstruction: 0, pier: 0 };
      return {
        tents: l.tents.length,
        timberHouses: l.timber.length,
        stoneHouses: l.stone.length,
        stalls: l.stalls.length,
        towers: l.towers.length,
        people: l.people.length,
        campfire: l.stage <= 1 ? 1 : 0,
        wreck: l.stage === 0 ? 1 : 0,
        underConstruction: l.stage >= 2 ? 1 : 0,
        pier: l.stage === 3 ? 1 : 0,
      };
    },
    event: () => ({
      title: el('sim-event-title')?.textContent ?? '',
      sub: el('sim-event-sub')?.textContent ?? '',
    }),
    speed: () => speed,
    setSpeed: (n: number) => setSpeed(n),
    advance: (n: number) => { sim?.tickYears(n); render(false); return sim?.year ?? 0; },
    seed: () => sim?.seed ?? 0,
  };
}
