import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
          exclude: ['**/*.contract.test.ts', '**/node_modules/**'],
          environment: 'node',
          // A server test's first brief places a month of bundled radar interference: a few seconds, more with files run side by side.
          testTimeout: 20_000,
        },
      },
      {
        test: {
          name: 'contract',
          include: ['packages/sources/test/**/*.contract.test.ts'],
          environment: 'node',
          testTimeout: 60_000,
        },
      },
    ],
  },
});
