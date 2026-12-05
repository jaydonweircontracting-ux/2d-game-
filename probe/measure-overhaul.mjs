// Measure the values for the 4 overhaul asserts on the CURRENT
// (fixed) build, so the probe thresholds are grounded in real
// numbers, not guesses. Run: node probe/measure-overhaul.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const PORT = 8903;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', 'dist'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1200));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://localhost:${PORT}/?testmode=1&seed=42`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(500);

  const out = {};

  // 1. Water transect across the pond (-16,72), zoom 1, noon.
  await page.evaluate(() => { window.__lr.setZoom(1); window.__lr.setTime(12 * 60); window.__lr.panTo(-16, 72); window.__lr.resume(); });
  await sleep(600);
  out.water = await page.evaluate(() => {
    const c = document.getElementById('game');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const W = c.width, H = c.height;
    const y = Math.floor(H * 0.5);
    const isWater = (i) => d[i + 2] > d[i] + 20 && d[i + 1] > 100;
    let maxJump = 0, waterN = 0, first = -1, last = -1;
    let edgeB = 0, edgeN = 0, centreB = 0, centreN = 0;
    for (let x = 0; x < W - 1; x++) {
      const i = (y * W + x) * 4;
      if (!isWater(i)) continue;
      waterN++;
      if (first < 0) first = x;
      last = x;
      const j = (y * W + x + 1) * 4;
      if (isWater(j)) {
        const jump = Math.max(Math.abs(d[i] - d[j]), Math.abs(d[i + 1] - d[j + 1]), Math.abs(d[i + 2] - d[j + 2]));
        if (jump > maxJump) maxJump = jump;
      }
    }
    // Edge vs centre brightness along the water run.
    const span = last - first;
    for (let x = first; x <= last; x++) {
      const i = (y * W + x) * 4;
      if (!isWater(i)) continue;
      const bright = (d[i] + d[i + 1] + d[i + 2]) / 3;
      const frac = (x - first) / Math.max(1, span);
      if (frac < 0.15 || frac > 0.85) { edgeB += bright; edgeN++; }
      else if (frac > 0.4 && frac < 0.6) { centreB += bright; centreN++; }
    }
    return { maxJump, waterN, edge: edgeN ? edgeB / edgeN : 0, centre: centreN ? centreB / centreN : 0 };
  });

  // 2. Canopy runs: zoom 5 in the forest, count colour runs
  // along the middle scanline through green canopy pixels.
  const forest = await page.evaluate(() => {
    const c = window.__lr.camera();
    for (let r = 0; r <= 200; r += 8) {
      for (let y = c.y - r; y <= c.y + r; y += 2) {
        for (let x = c.x - r; x <= c.x + r; x += 2) {
          if (window.__lr.terrainAt(x, y) === 'tree') return { x, y };
        }
      }
    }
    return null;
  });
  await page.evaluate((f) => { window.__lr.setZoom(5); window.__lr.panTo(f.x, f.y); }, forest);
  await sleep(600);
  out.canopy = await page.evaluate(() => {
    const c = document.getElementById('game');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const W = c.width, H = c.height;
    const isCanopy = (i) => d[i] < 130 && d[i + 1] > 60 && d[i + 1] < 200 && d[i + 2] < 110;
    let bestRuns = 0, bestN = 0;
    for (let y = Math.floor(H * 0.2); y < Math.floor(H * 0.8); y += 8) {
      let runs = 0, n = 0, prev = null;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (!isCanopy(i)) { prev = null; continue; }
        n++;
        const key = [d[i] >> 3, d[i + 1] >> 3, d[i + 2] >> 3].join(',');
        if (key !== prev) { runs++; prev = key; }
      }
      if (n > bestN) { bestN = n; bestRuns = runs; }
    }
    return { runs: bestRuns, canopyPx: bestN };
  });

  // 3. Willow strands: find a willow, zoom 2, count pixels of
  // the OLD strand colour shade(#92ae4e, 1.12) = (164,195,87).
  const willow = await page.evaluate(() => {
    for (let y = 40; y < 130; y++) {
      for (let x = -60; x < 80; x++) {
        if (window.__lr.treeSpecies(x, y) === 'willow') return { x, y };
      }
    }
    return null;
  });
  out.willowSpot = willow;
  if (willow) {
    await page.evaluate((w) => { window.__lr.setZoom(2); window.__lr.setTime(12 * 60); window.__lr.panTo(w.x, w.y); }, willow);
    await sleep(600);
    out.willow = await page.evaluate(() => {
      const c = document.getElementById('game');
      const ctx = c.getContext('2d');
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let old = 0, total = 0;
      for (let i = 0; i < d.length; i += 4) {
        const dr = Math.abs(d[i] - 164), dg = Math.abs(d[i + 1] - 195), db = Math.abs(d[i + 2] - 87);
        if (dr <= 10 && dg <= 10 && db <= 10) old++;
        total++;
      }
      return { oldStrandPx: old };
    });
  }

  // 4. Rim glow: canopy warmth at noon vs 17:00 in the forest.
  const rim = async (mins) => {
    await page.evaluate((m) => { window.__lr.setZoom(1); window.__lr.setTime(m); window.__lr.panTo(44, 108); }, mins);
    await sleep(600);
    return page.evaluate(() => {
      const c = document.getElementById('game');
      const ctx = c.getContext('2d');
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let warm = 0, n = 0, rSum = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (r < 130 && g > 60 && g < 200 && b < 110) {
          n++; rSum += r;
          if (r > g) warm++;
        }
      }
      return { n, meanR: n ? rSum / n : 0, warmFrac: n ? warm / n : 0 };
    });
  };
  out.rimNoon = await rim(12 * 60);
  out.rimDusk = await rim(17 * 60);

  // 5. Grass dither: zoom 5 on grassland, isolated blue flower
  // pixels (no blue neighbour) vs total blue flower pixels.
  await page.evaluate(() => { window.__lr.setZoom(5); window.__lr.setTime(12 * 60); window.__lr.panTo(0, 76); });
  await sleep(600);
  out.dither = await page.evaluate(() => {
    const c = document.getElementById('game');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const W = c.width, H = c.height;
    const isBlue = (x, y) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return false;
      const i = (y * W + x) * 4;
      return Math.abs(d[i] - 122) <= 12 && Math.abs(d[i + 1] - 152) <= 12 && Math.abs(d[i + 2] - 232) <= 12;
    };
    let total = 0, isolated = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!isBlue(x, y)) continue;
        total++;
        if (!isBlue(x + 1, y) && !isBlue(x - 1, y) && !isBlue(x, y + 1) && !isBlue(x, y - 1)) isolated++;
      }
    }
    return { total, isolated };
  });

  console.log(JSON.stringify(out, null, 2));
  writeFileSync('probe/measure-overhaul.json', JSON.stringify(out, null, 2));
  await browser.close();
} finally {
  server.kill();
}
