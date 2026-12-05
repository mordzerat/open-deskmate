import { test as base, _electron as electron, ElectronApplication, Page } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { TEST_TIMEOUTS } from '../config';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Custom fixtures for Electron E2E testing.
 */
type ElectronFixtures = {
  /** The Electron application instance */
  electronApp: ElectronApplication;
  /** The main renderer window (not DevTools) */
  window: Page;
};

/**
 * Extended Playwright test with Electron fixtures.
 * Each test gets a fresh app instance to ensure isolation.
 */
export const test = base.extend<ElectronFixtures>({
  electronApp: async ({}, use) => {
    const mainPath = resolve(__dirname, '../../dist-electron/main/index.js');
    // Fresh data folder per launch, so tests never read or write the developer's .dev-data.
    const userDataDir = mkdtempSync(join(tmpdir(), 'opendeskmate-e2e-'));

    const app = await electron.launch({
      args: [mainPath, `--user-data-dir=${userDataDir}`, '--e2e-skip-auth', '--e2e-mock-tasks'],
      env: {
        ...process.env,
        E2E_SKIP_AUTH: '1',
        E2E_MOCK_TASK_EVENTS: '1',
        NODE_ENV: 'test',
      },
    });

    await use(app);

    // Close app and wait for single-instance lock release
    await app.close();
    await new Promise(resolve => setTimeout(resolve, TEST_TIMEOUTS.APP_RESTART));
    rmSync(userDataDir, { recursive: true, force: true });
  },

  window: async ({ electronApp }, use) => {
    // Get the first window - DevTools is disabled in E2E mode
    const window = await electronApp.firstWindow();

    // Wait for page to be fully loaded
    await window.waitForLoadState('load');

    // Wait for React hydration by checking for a core UI element
    await window.waitForSelector('[data-testid="task-input-textarea"]', {
      state: 'visible',
      timeout: TEST_TIMEOUTS.NAVIGATION,
    });

    await use(window);
  },
});

export { expect } from '@playwright/test';
