// perf-measure — frame-time measurement for the lag pass.
// Records rAF deltas with performance.now() (the rAF
// timestamp arg repeats when headless coalesces BeginFrames,
// which produced fake 0ms deltas). Reports full-window stats
// AND steady-state stats (first 2s dropped — chunk bakes at
// boot/pan are reported separately as warmup spikes).
// Run: node probe/perf-measure.mjs [url] [out.json]
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = process.argv[2] || 'http://localhost:8903/';
const OUT = process.argv[3] || '/tmp/perf-before.json';

function stats(deltas) {
  const s = [...deltas].sort((a, b) => a - b);
  if (!s.length) return { n: 0 };
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return {
    n: s.length, median: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2),
    max: +s[s.length - 1].toFixed(2), mean: +mean.toFixed(2),
    over50ms: s.filter((d) => d > 50).length, over100ms: s.filter((d) => d > 100).length,
  };
}

// deltas carry their wall time so steady-state can drop the
// first 2s (warmup bakes).
function splitStats(stamped) {
  const full = stats(stamped.map((d) => d.dt));
  const t0 = stamped.length ? stamped[0].t : 0;
  const steady = stats(stamped.filter((d) => d.t - t0 > 2000).map((d) => d.dt));
  return { full, steady };
}

async function recordFrames(page, ms) {
  await page.evaluate(() => {
    window.__perf = [];
    window.__perfLast = 0;
    window.__perfStop = false;
    const tick = () => {
      const now = performance.now();
      if (window.__perfLast) window.__perf.push({ dt: now - window.__perfLast, t: now });
      window.__perfLast = now;
      if (!window.__perfStop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await sleep(ms);
  const stamped = await page.evaluate(() => { window.__perfStop = true; return window.__perf; });
  return splitStats(stamped);
}

async function drag(page, x0, y0, x1, y1, steps = 24, stepMs = 20) {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps, { steps: 1 });
    await sleep(stepMs);
  }
  await page.mouse.up();
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const results = {};
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });

  // Live mode: people on, clock running — what the user plays.
  await page.goto(URL + '?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(3000);
  const ctx0 = await page.evaluate(() => ({
    people: window.__lr.people().length, sites: window.__lr.peopleSites().length,
    day: window.__lr.time().day, zoom: window.__lr.zoom(), peopleEnabled: window.__lr.peopleEnabled(),
  }));
  results.context = ctx0;
  console.log('context', JSON.stringify(ctx0));

  // A — ground idle, 1x, over the first settlement.
  const site0 = await page.evaluate(() => { const s = window.__lr.peopleSites()[0]; return s ? { x: s.x, y: s.y } : { x: 0, y: 0 }; });
  await page.evaluate(([x, y]) => { window.__lr.panTo(x, y); window.__lr.setZoom(1); window.__lr.setTimeScale(1); }, [site0.x, site0.y]);
  await sleep(2000);
  results.groundIdle1x = await recordFrames(page, 8000);
  console.log('A ground idle 1x', JSON.stringify(results.groundIdle1x));

  // B — pan across fresh territory, 10s of drags.
  await page.evaluate(() => {
    window.__perf = []; window.__perfLast = 0; window.__perfStop = false;
    const tick = () => { const now = performance.now(); if (window.__perfLast) window.__perf.push({ dt: now - window.__perfLast, t: now }); window.__perfLast = now; if (!window.__perfStop) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  for (let i = 0; i < 8; i++) {
    await drag(page, 300, 422, 90, 422);
    await sleep(150);
    await drag(page, 90, 422, 300, 422);
    await sleep(150);
  }
  results.panFresh = splitStats(await page.evaluate(() => { window.__perfStop = true; return window.__perf; }));
  console.log('B pan fresh', JSON.stringify(results.panFresh));

  // C — zoom out to the globe and hold.
  await page.evaluate(() => { window.__lr.setZoom(0.005); });
  await sleep(2000);
  results.globeIdle = await recordFrames(page, 8000);
  console.log('C globe idle', JSON.stringify(results.globeIdle));

  // D — spin the globe (flick, then inertia).
  await page.evaluate(() => {
    window.__perf = []; window.__perfLast = 0; window.__perfStop = false;
    const tick = () => { const now = performance.now(); if (window.__perfLast) window.__perf.push({ dt: now - window.__perfLast, t: now }); window.__perfLast = now; if (!window.__perfStop) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await drag(page, 300, 422, 90, 422, 12, 8);
  await sleep(8000);
  results.globeSpin = splitStats(await page.evaluate(() => { window.__perfStop = true; return window.__perf; }));
  console.log('D globe spin', JSON.stringify(results.globeSpin));

  // E — back to ground, 24x clock, over the settlement.
  await page.evaluate(([x, y]) => { window.__lr.panTo(x, y); window.__lr.setZoom(1); window.__lr.setTimeScale(24); }, [site0.x, site0.y]);
  await sleep(2000);
  results.ground24x = await recordFrames(page, 12000);
  console.log('E ground 24x', JSON.stringify(results.ground24x));

  // F — testmode idle, settled (people paused, wildlife off).
  // Close the live page first: it keeps running at 24x in the
  // background and would steal the shared CPU from this page.
  await page.close();
  const page2 = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page2.goto(URL + '?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
  await page2.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(3000);
  await page2.evaluate(() => { window.__lr.panTo(window.__lr.startCenter().x, window.__lr.startCenter().y); window.__lr.setZoom(1); });
  await sleep(3000);
  results.testmodeIdle1x = await recordFrames(page2, 8000);
  console.log('F testmode idle 1x', JSON.stringify(results.testmodeIdle1x));

  results.errors = errors;
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  console.log('wrote', OUT);
  await browser.close();
})().catch((e) => { console.error('PERF-MEASURE FAILED', e); process.exit(1); });
