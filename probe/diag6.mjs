// diag6 — direct palette measurement at the zoom-back state.
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = 'http://localhost:8903/';
(async () => {
  const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(URL + '?testmode=1&seed=42', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lr, { timeout: 15000 });
  await sleep(500);
  await page.evaluate(() => window.__lr.pause());
  await page.evaluate(() => { window.__lr.setZoom(0.05); window.__lr.setTime(12 * 60); window.__lr.panTo(4000, -3000); });
  await sleep(3000);
  await page.evaluate(() => { window.__lr.panTo(-20000, 20000); });
  await sleep(4000);
  await page.evaluate(() => { window.__lr.panTo(0, 84); });
  await sleep(500);
  await page.evaluate(() => { window.__lr.setZoom(0.2); });
  await sleep(3000);
  const m = await page.evaluate(() => {
    const c = document.getElementById('game');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const seen4 = new Set();
    const seen8 = new Set();
    const hist = {};
    for (let i = 0; i < d.length; i += 16) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      seen4.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
      seen8.add((r << 16) | (g << 8) | b);
      const k = `${r >> 5},${g >> 5},${b >> 5}`;
      hist[k] = (hist[k] || 0) + 1;
    }
    const top = Object.entries(hist).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return { w: c.width, h: c.height, cam: window.__lr.camera(), zoom: window.__lr.zoom(), distinct4: seen4.size, distinct8: seen8.size, top };
  });
  console.log('PALETTE:', JSON.stringify(m));
  await browser.close();
})().catch((e) => { console.error('DIAG6 ERROR', e); process.exit(1); });
