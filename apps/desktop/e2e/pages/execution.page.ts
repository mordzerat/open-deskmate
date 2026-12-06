import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TEST_TIMEOUTS } from '../config';

export class ExecutionPage {
  constructor(private page: Page) {}

  get statusBadge() {
    // The old execution-status-badge testid no longer exists; the top-bar
    // status pill is the current completion indicator.
    return this.page.getByText(/^(Completed|Failed|Cancelled|Stopped)$/).first();
  }

  get cancelButton() {
    return this.page.getByTestId('execution-stop-button');
  }

  get thinkingIndicator() {
    return this.page.getByTestId('execution-thinking-indicator');
  }

  get followUpInput() {
    return this.page.getByTestId('execution-follow-up-input');
  }

  get stopButton() {
    return this.page.getByTestId('execution-stop-button');
  }

  get permissionModal() {
    return this.page.getByTestId('global-permission-modal');
  }

  get allowButton() {
    return this.page.getByTestId('permission-allow-button');
  }

  get denyButton() {
    return this.page.getByTestId('permission-deny-button');
  }

  async waitForComplete() {
    // Wait for status badge to show a completed state (not running)
    await expect(this.statusBadge).toHaveText(/completed|failed|stopped|cancelled/i, {
      timeout: TEST_TIMEOUTS.PERMISSION_MODAL,
    });
  }
}
