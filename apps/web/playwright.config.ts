import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

// Its own port for each part, when the suite is run in parts at the same time.
const PORT = Number(process.env.TESSERAE_E2E_PORT ?? 4620);
// One data directory for the run, about 340 MB: made by the first process to read this file, passed on to the rest, and deleted when that one ends.
const made = process.env.TESSERAE_E2E_DATA ? null : mkdtempSync(join(tmpdir(), 'tesserae-e2e-'));
if (made) {
  process.env.TESSERAE_E2E_DATA = made;
  process.on('exit', () => rmSync(made, { recursive: true, force: true }));
}
const dataDir = process.env.TESSERAE_E2E_DATA!;

export default defineConfig({
  testDir: 'e2e',
  outputDir: '../../test-results',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'off',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  ],
  webServer: {
    // The real server, offline: samples only, no gateway, nothing can leave the process.
    command: 'pnpm --filter @tesserae/server start',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      TESSERAE_OFFLINE: '1',
      TESSERAE_PORT: String(PORT),
      TESSERAE_DATA_DIR: dataDir,
      // Bundled samples only, so the tests and screenshots show what a fresh clone shows.
      TESSERAE_LOCAL_SAMPLES: join(dataDir, 'no-local-samples'),
      TESSERAE_WEB_DIST: resolve(import.meta.dirname, 'dist'),
    },
  },
});
