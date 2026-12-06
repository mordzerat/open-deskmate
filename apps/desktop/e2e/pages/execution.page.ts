import type { Page } from '@playwright/test';
import { TEST_TIMEOUTS } from '../config';

export class ExecutionPage {
  constructor(private page: Page) {}

  get statusBadge() {
    // The old execution-status-badge testid no longer exists; the top-bar
    // status pill is the current completion indicator.
    return this.page.getByText(/^(Completed|Failed|Cancelled|Stopped)$/).first();
  }

  get cancelButton() {
    return this.page.getByTestId('execution-cancel-button');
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
    // The old execution-permission-modal testid no longer exists; the modal
    // heading is the stable anchor.
    return this.page.getByText(/Permission Required/).first();
  }

  get allowButton() {
    return this.page.getByTestId('permission-allow-button');
  }

  get denyButton() {
    return this.page.getByTestId('permission-deny-button');
  }

  async waitForComplete() {
    // Wait for the top-bar status pill to reach a terminal state.
    await this.statusBadge.waitFor({ state: 'visible', timeout: TEST_TIMEOUTS.PERMISSION_MODAL });
  }
}
