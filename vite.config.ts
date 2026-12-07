import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        world: 'index.html',
        hollowvale: 'hollowvale.html',
      },
    },
  },
});
