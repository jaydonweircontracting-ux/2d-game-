import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The Long Run is the single game entry. Hollowvale's systems
    // are being absorbed into this application, not shipped as a
    // second HTML game.
    rollupOptions: { input: { world: 'index.html' } },
  },
});
