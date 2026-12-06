import { test, expect } from '../fixtures';
import { SettingsPage } from '../pages';
import { captureForAI } from '../utils';
import { TEST_TIMEOUTS } from '../config';

/**
 * Settings specs rewritten against the current section-based settings view:
 * open via the sidebar button, then open individual sections (Model & API
 * settings, Developer) instead of expecting a single flat dialog.
 */
test.describe('Settings Dialog', () => {
  test('should open settings view when clicking settings button', async ({ window }) => {
    const settingsPage = new SettingsPage(window);

    await window.waitForLoadState('domcontentloaded');
    await settingsPage.navigateToSettings();

    await expect(settingsPage.closeButton).toBeVisible();
  });

  test('should display model selection dropdown in Model & API settings', async ({ window }) => {
    const settingsPage = new SettingsPage(window);

    await window.waitForLoadState('domcontentloaded');
    await settingsPage.navigateToSettings();
    await settingsPage.openModelSettings();

    await expect(settingsPage.modelSelect).toBeVisible({ timeout: TEST_TIMEOUTS.NAVIGATION });
  });

  test('should display API key input', async ({ window }) => {
    const settingsPage = new SettingsPage(window);

    await window.waitForLoadState('domcontentloaded');
    await settingsPage.navigateToSettings();
    await settingsPage.openModelSettings();

    await settingsPage.apiKeyInput.scrollIntoViewIfNeeded();
    await expect(settingsPage.apiKeyInput).toBeVisible({ timeout: TEST_TIMEOUTS.NAVIGATION });
  });

  test('should allow typing in API key input', async ({ window }) => {
    const settingsPage = new SettingsPage(window);

    await window.waitForLoadState('domcontentloaded');
    await settingsPage.navigateToSettings();
    await settingsPage.openModelSettings();

    await settingsPage.apiKeyInput.scrollIntoViewIfNeeded();
    const testKey = 'e2e-test-key-12345';
    await settingsPage.apiKeyInput.fill(testKey);

    await expect(settingsPage.apiKeyInput).toHaveValue(testKey);
  });

  test('should display debug mode toggle', async ({ window }) => {
    const settingsPage = new SettingsPage(window);

    await window.waitForLoadState('domcontentloaded');
    await settingsPage.navigateToSettings();
    await settingsPage.openDeveloperSection();

    await expect(settingsPage.debugModeToggle).toBeVisible({ timeout: TEST_TIMEOUTS.NAVIGATION });
  });

  test('should allow toggling debug mode', async ({ window }) => {
    const settingsPage = new SettingsPage(window);

    await window.waitForLoadState('domcontentloaded');
    await settingsPage.navigateToSettings();
    await settingsPage.openDeveloperSection();

    await settingsPage.toggleDebugMode();

    await captureForAI(
      window,
      'settings-dialog',
      'debug-after-toggle',
      [
        'Debug toggle was clicked',
        'UI reflects new state'
      ]
    );
  });

  test('should close settings view when pressing Escape', async ({ window }) => {
    const settingsPage = new SettingsPage(window);

    await window.waitForLoadState('domcontentloaded');
    await settingsPage.navigateToSettings();
    await expect(settingsPage.closeButton).toBeVisible();

    await window.keyboard.press('Escape');

    await expect(settingsPage.closeButton).not.toBeVisible({ timeout: TEST_TIMEOUTS.NAVIGATION });
  });
});
