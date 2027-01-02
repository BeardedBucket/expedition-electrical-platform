import { architectureReporter } from './scripts/architecture-reporter.js';
import { parseCLI } from 'vitest/node';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Both contributor and hosted unfiltered runs require every proof.
    reporters: [
      'default',
      architectureReporter(parseCLI(['vitest', ...process.argv.slice(2)]).filter.length > 0),
    ],
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'apps/**/*.test.tsx'],
    environment: 'jsdom',
    // Engineering-core uses the Node backend and has no browser globals.
    environmentMatchGlobs: [['packages/engineering-core/tests/**', 'node']],
    coverage: {
      reporter: ['text'],
    },
  },
});
