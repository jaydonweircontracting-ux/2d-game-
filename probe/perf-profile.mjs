// perf-profile — CDP CPU profile of the live game against the
// VITE DEV server (unminified modules, real function names).
// Prints top self-time functions AND the caller chains of the
// top leaf, so a hot function can be traced to who calls it.
// Run: node probe/perf-profile.mjs [devUrl] [scene] [seconds]
// scene: idle | 24x | pan | globe
import { chromium } from 'playwright-core';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = process.argv[2] || 'http://127.0.0.1:8904/';
const SCENE = process.argv[3] || 'idle';
const SECS = Number(process.argv[4] || '10');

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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(URL + '?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 30000 });
  await sleep(3000);
  const site0 = await page.evaluate(() => { const s = window.__lr.peopleSites()[0]; return s ? { x: s.x, y: s.y } : { x: 0, y: 0 }; });
  await page.evaluate(([x, y]) => { window.__lr.panTo(x, y); window.__lr.setZoom(1); window.__lr.setTimeScale(1); }, [site0.x, site0.y]);
  await sleep(2000);
  if (SCENE === '24x') await page.evaluate(() => window.__lr.setTimeScale(24));
  if (SCENE === 'globe') await page.evaluate(() => window.__lr.setZoom(0.005));

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.start');
  const t0 = Date.now();
  if (SCENE === 'pan') {
    while (Date.now() - t0 < SECS * 1000) {
      await drag(page, 300, 422, 90, 422);
      await sleep(150);
      await drag(page, 90, 422, 300, 422);
      await sleep(150);
    }
  } else if (SCENE === 'globe') {
    await drag(page, 300, 422, 90, 422, 12, 8);
    await sleep(SECS * 1000);
  } else {
    await sleep(SECS * 1000);
  }
  const { profile } = await cdp.send('Profiler.stop');
  await cdp.send('Profiler.disable');

  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parentOf = new Map();
  for (const node of profile.nodes) {
    for (const childId of node.children || []) parentOf.set(childId, node.id);
  }
  const label = (n) => `${n.callFrame.functionName || '(anon)'} @ ${(n.callFrame.url || '').split('/').pop().split('?')[0]}:${n.callFrame.lineNumber}`;
  // Self-time by function.
  const byFn = new Map();
  for (const node of profile.nodes) {
    const hits = node.hitCount || 0;
    if (!hits) continue;
    const k = label(node);
    byFn.set(k, (byFn.get(k) || 0) + hits);
  }
  const total = [...byFn.values()].reduce((a, b) => a + b, 0);
  console.log(`scene=${SCENE} secs=${SECS} totalSamples=${total}`);
  for (const [k, v] of [...byFn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
    console.log(`${(100 * v / total).toFixed(1)}%  ${v}  ${k}`);
  }
  // Caller chains: for the top leaf function, walk up parents
  // and aggregate the immediate caller + the full stack.
  const topLeaf = [...byFn.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const topName = topLeaf.split(' @ ')[0];
  const callers = new Map();
  const stacks = new Map();
  for (const node of profile.nodes) {
    const hits = node.hitCount || 0;
    if (!hits) continue;
    if ((node.callFrame.functionName || '(anon)') !== topName) continue;
    const chain = [];
    let cur = node;
    while (cur) {
      chain.push(label(cur));
      const pid = parentOf.get(cur.id);
      cur = pid !== undefined ? byId.get(pid) : undefined;
      if (chain.length > 8) break;
    }
    const caller = chain[1] || '(root)';
    callers.set(caller, (callers.get(caller) || 0) + hits);
    const stack = chain.slice(0, 5).join(' <- ');
    stacks.set(stack, (stacks.get(stack) || 0) + hits);
  }
  console.log(`\n--- callers of ${topName} (self samples) ---`);
  for (const [k, v] of [...callers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
    console.log(`${(100 * v / total).toFixed(1)}%  ${v}  ${k}`);
  }
  console.log(`\n--- top stacks through ${topName} ---`);
  for (const [k, v] of [...stacks.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
    console.log(`${(100 * v / total).toFixed(1)}%  ${v}  ${k}`);
  }
  await browser.close();
})().catch((e) => { console.error('PERF-PROFILE FAILED', e); process.exit(1); });
