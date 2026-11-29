import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative base so the build works under a GitHub Pages project path.
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Plant tests simulate hours of operation; CI runners can be several times
    // slower than a workstation, so the 5 s default is far too tight.
    testTimeout: 60_000,
  },
});
