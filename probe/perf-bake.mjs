// perf-bake — cost of one fresh ground-chunk bake + one
// fresh world chunk, measured as the longest frame after a
// single big camera jump into unbaked territory.
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = process.argv[2] || 'http://localhost:8903/';
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(URL + '?seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(3000);
  // Warm the start area, then jump 600 tiles east (fresh).
  await page.evaluate(() => { window.__lr.setZoom(1); window.__lr.setTimeScale(0); });
  await sleep(1000);
  const deltas = await page.evaluate(async () => {
    const out = [];
    let last = 0;
    const tick = () => {
      const now = performance.now();
      if (last) out.push(now - last);
      last = now;
      if (out.length < 240) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // Jump mid-recording: fresh chunks bake on the next frame.
    await new Promise((r) => setTimeout(r, 500));
    window.__lr.panTo(window.__lr.camera().x + 600, window.__lr.camera().y);
    await new Promise((r) => setTimeout(r, 3500));
    return out;
  });
  const s = [...deltas].sort((a, b) => a - b);
  console.log('frames', s.length, 'median', s[Math.floor(s.length / 2)].toFixed(1),
    'p95', s[Math.floor(s.length * 0.95)].toFixed(1),
    'max', s[s.length - 1].toFixed(1));
  console.log('longest 8 frames:', s.slice(-8).map((d) => d.toFixed(0)).join(', '));
  console.log('frames >50ms:', s.filter((d) => d > 50).length, '>100ms:', s.filter((d) => d > 100).length);
  await browser.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
