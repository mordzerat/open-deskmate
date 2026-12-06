import type { Page } from '@playwright/test';
import { TEST_TIMEOUTS } from '../config';

/**
 * Settings page object for the current section-based settings view.
 * The old single-dialog layout (model select visible on open) is gone;
 * sections are opened from the sidebar and accordion headings.
 */
export class SettingsPage {
  constructor(private page: Page) {}

  get closeButton() {
    return this.page.getByRole('button', { name: 'Close' });
  }

  get modelSelect() {
    return this.page.getByTestId('settings-model-select');
  }

  get apiKeyInput() {
    return this.page.getByTestId('settings-api-key-input');
  }

  get debugModeToggle() {
    return this.page.getByTestId('settings-debug-toggle');
  }

  get sidebarSettingsButton() {
    return this.page.getByTestId('sidebar-settings-button');
  }

  async navigateToSettings() {
    await this.sidebarSettingsButton.click();
    await this.closeButton.waitFor({ state: 'visible', timeout: TEST_TIMEOUTS.NAVIGATION });
  }

  /** Open the "Model & API settings" section and wait for the model select. */
  async openModelSettings() {
    if (!(await this.modelSelect.isVisible().catch(() => false))) {
      await this.page.getByText('Model & API settings').first().click();
    }
    await this.modelSelect.waitFor({ state: 'visible', timeout: TEST_TIMEOUTS.NAVIGATION });
  }

  /** Expand the Developer section and wait for the debug toggle. */
  async openDeveloperSection() {
    if (!(await this.debugModeToggle.isVisible().catch(() => false))) {
      // The right pane only renders the selected section; use the settings
      // search box to jump straight to the Developer section.
      const search = this.page.getByPlaceholder(/Search settings/i);
      if (await search.isVisible().catch(() => false)) {
        await search.fill('Developer');
      }
      await this.page.getByText('Developer', { exact: false }).first().click();
    }
    await this.debugModeToggle.waitFor({ state: 'visible', timeout: TEST_TIMEOUTS.NAVIGATION });
  }

  async toggleDebugMode() {
    await this.debugModeToggle.click();
  }
}
