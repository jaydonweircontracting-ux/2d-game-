import assert from 'node:assert/strict';
import { build } from 'esbuild';

await build({
  entryPoints: ['src/valdrin.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: '/tmp/lr-watercraft.mjs',
});
const { shipRoutes, beachedBoat } = await import('/tmp/lr-watercraft.mjs');
const world = {
  tileAt: () => 'water',
  startCenter: () => ({ x: 0, y: 0 }),
  riverPaths: () => [Array.from({ length: 16 }, (_, x) => [x, 0])],
};
const sites = [{ x: 0, y: 0 }];
assert.deepEqual(shipRoutes(world, sites), [], 'natural water must not spawn a free ship');
assert.equal(shipRoutes(world, sites, [0]).length, 1, 'a completed ship project may activate a route');
assert.equal(beachedBoat(world, sites), null, 'a new settlement must not receive a founding boat');
console.log('Watercraft progression tests passed.');
