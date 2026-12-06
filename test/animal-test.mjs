// Wildlife simulation regression tests: deterministic populations, daily life,
// habitat restrictions, and the public creature-placement API.
import { build } from 'esbuild';
await build({ entryPoints: ['src/animals.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-animals-test.mjs', logLevel: 'silent' });
const { Wildlife, ANIMAL_SPECIES } = await import('/tmp/lr-animals-test.mjs');

const mockWorld = {
  terrainAt(x, y) {
    if (Math.abs(x) <= 5 && Math.abs(y) <= 5) return 'water';
    return 'grass';
  },
  biomeAt(x, y) {
    if (Math.abs(x) <= 5 && Math.abs(y) <= 5) return 'lake';
    return ((Math.floor(x / 10) + Math.floor(y / 10)) % 3 === 0) ? 'forest' : 'grassland';
  },
  temperatureAt() { return 0.55; },
  plantAt() { return { stage: 'mature', kind: 'grass' }; },
};

const a = new Wildlife(4201, mockWorld, 0, 0);
const b = new Wildlife(4201, mockWorld, 0, 0);
const initialA = a.list();
const initialB = b.list();
const originalIds = new Set(initialA.map(x => x.id));
if (initialA.length < 10) throw new Error('expected a living starting ecosystem');
if (JSON.stringify(initialA) !== JSON.stringify(initialB)) throw new Error('same seed must create identical wildlife');
if (!initialA.some(x => x.species === 'insect')) throw new Error('insects must seed the food web');
if (!initialA.some(x => x.species === 'fish')) throw new Error('fish must seed nearby freshwater');

a.advanceToDay(30);
b.advanceToDay(30);
if (a.stats().day !== 30) throw new Error('wildlife must advance with the world day');
if (JSON.stringify(a.list()) !== JSON.stringify(b.list())) throw new Error('same seed and day must replay identically');
if (!a.list().filter(x => originalIds.has(x.id)).every(x => x.age >= 30)) throw new Error('surviving original animals must age with each simulation day');

const placed = a.spawn('deer', 20, 20);
if (!placed || placed.species !== 'deer') throw new Error('valid habitat should accept creature placement');
if (a.spawn('fish', 20, 20) !== null) throw new Error('fish must not spawn on dry land');
if (!a.healAt(placed.x, placed.y)) throw new Error('healing tool should find a placed animal');
if (!Object.hasOwn(ANIMAL_SPECIES, 'bear') || !Object.hasOwn(ANIMAL_SPECIES, 'insect')) throw new Error('species registry incomplete');

console.log('PASS: wildlife seeding is deterministic');
console.log('PASS: wildlife ages and replays deterministically');
console.log('PASS: insects and freshwater fish populate their habitats');
console.log('PASS: creature placement respects habitat and healing works');
