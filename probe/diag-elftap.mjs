// Focused diag: reproduce the V2 elf-tap check and dump why the card stays hidden.
import { chromium } from 'playwright-core';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({
  executablePath: '/home/hatch/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  args: ['--no-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto('http://localhost:8903/?testmode=1');
await sleep(1500);
// Mirror the probe: enable people, speed 20, clock 24x, let the world run.
await page.evaluate(() => { window.__lr.setPeopleEnabled(true); window.__lr.setPeopleSpeed(20); window.__lr.setTimeScale(24); window.__lr.resume(); });
await sleep(2000);
await page.evaluate(() => { window.__lr.advanceDays(250); });
await sleep(500);

const before = await page.evaluate(() => {
  const elf = window.__lr.people().find((p) => p.race === 'elf');
  if (!elf) return { elf: null };
  window.__lr.setTimeScale(0);
  window.__lr.panTo(elf.x, elf.y);
  window.__lr.setZoom(2);
  return {
    elf: { id: elf.id, name: elf.name, surname: elf.surname, x: elf.x, y: elf.y },
    camera: window.__lr.camera(), zoom: window.__lr.zoom(),
    mapOpen: window.__lr.mapOpen(), globe: window.__lr.globe(),
    personAtTile: window.__lr.personAt(Math.floor(elf.x), Math.floor(elf.y)),
    nearby: window.__lr.people().filter((p) => Math.hypot(p.x - elf.x, p.y - elf.y) < 3).map((p) => ({ id: p.id, name: p.name, race: p.race, x: p.x, y: p.y, d: Math.hypot(p.x - elf.x, p.y - elf.y).toFixed(2) })),
    elAtCentre: (() => { const el = document.elementFromPoint(195, 422); return el ? (el.id || el.tagName + '.' + el.className) : 'none'; })(),
  };
});
console.log('BEFORE TAP:', JSON.stringify(before, null, 1));
await sleep(300);
// Re-read AFTER the sleep: where is the elf now, and who is at the tapped tile?
const atTapTime = await page.evaluate(() => {
  const elf = window.__lr.people().find((p) => p.race === 'elf');
  if (!elf) return { elf: null };
  return {
    elf: { id: elf.id, name: elf.name, x: elf.x, y: elf.y },
    camera: window.__lr.camera(), zoom: window.__lr.zoom(),
    peopleEnabled: window.__lr.peopleEnabled(), timeScale: window.__lr.timeScale(),
    personAtElfTile: window.__lr.personAt(Math.floor(elf.x), Math.floor(elf.y)),
    personAtCameraTile: window.__lr.personAt(Math.floor(window.__lr.camera().x), Math.floor(window.__lr.camera().y)),
  };
});
console.log('AT TAP TIME:', JSON.stringify(atTapTime, null, 1));
await page.touchscreen.tap(195, 422);
await sleep(400);
const after = await page.evaluate(() => ({
  card: {
    hidden: document.getElementById('person-info').hidden,
    name: document.getElementById('person-name').textContent,
    life: document.getElementById('person-life').textContent,
  },
  camera: window.__lr.camera(),
  elAtCentre: (() => { const el = document.elementFromPoint(195, 422); return el ? (el.id || el.tagName + '.' + el.className) : 'none'; })(),
}));
console.log('AFTER TAP:', JSON.stringify(after, null, 1));
// Control: tap a human the same way.
const human = await page.evaluate(() => {
  const h = window.__lr.people().find((p) => p.race === 'human');
  if (!h) return null;
  window.__lr.panTo(h.x, h.y);
  return { id: h.id, name: h.name, x: h.x, y: h.y };
});
console.log('HUMAN:', JSON.stringify(human));
await sleep(300);
await page.touchscreen.tap(195, 422);
await sleep(400);
const afterHuman = await page.evaluate(() => ({
  hidden: document.getElementById('person-info').hidden,
  name: document.getElementById('person-name').textContent,
}));
console.log('AFTER HUMAN TAP:', JSON.stringify(afterHuman));
console.log('ERRORS:', JSON.stringify(errors));
await browser.close();
