import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/learn/',
  server: {
    proxy: { '/api/native': 'http://127.0.0.1:8001', '/media': 'http://127.0.0.1:8001' },
  },
  test: {
    environment: 'jsdom',
    clearMocks: true,
    setupFiles: ['./src/test-setup.ts'],
    // Some page tests take a few seconds on a loaded machine (GSAP, debounced saves): avoid false timeouts.
    testTimeout: 15000,
  },
});


