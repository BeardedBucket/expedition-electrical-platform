import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'apps/**/*.test.tsx'],
    environment: 'jsdom',
    // Engineering-core uses the Node backend and has no browser globals.
    environmentMatchGlobs: [['packages/engineering-core/tests/**', 'node']],
    coverage: {
      reporter: ['text'],
    },
  },
});
