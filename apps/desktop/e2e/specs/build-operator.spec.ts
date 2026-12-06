import { test, expect } from '../fixtures';
import { HomePage } from '../pages';
import { TEST_TIMEOUTS, TEST_SCENARIOS } from '../config';
import type { Page } from '@playwright/test';

/**
 * Build Operator characterization specs — migration Phase 0.
 *
 * These encode the DESIRED behaviour for the three reported defects:
 *   A. "Show tools" must reveal hidden build sections.
 *   B. Build terminal sessions must close when the task completes (policy: close).
 *   C. Task history must reflect a task run from the chat tab without reopening.
 *
 * They are EXPECTED TO FAIL against the current implementation where a defect
 * exists. They become the regression net once the strangler fixes land
 * (Phases 1-3). Do not weaken an assertion here to make a phase pass; fix the
 * code instead.
 *
 * Phase 0 findings baked into selectors:
 *  - The Run button's accessible name is "Run AI task" (aria-label), not "Run".
 *  - The old execution-status-badge testid no longer exists; tasks complete
 *    inline with a "Task completed successfully." message.
 *  - Chat Mode vs Build Mode is a top-bar pill; tasks complete in chat mode
 *    while staying on the chat surface.
 */

async function gotoHash(page: Page, hash: string): Promise<void> {
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
}

async function waitBuildPage(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: 'Sections' })
    .waitFor({ state: 'visible', timeout: TEST_TIMEOUTS.NAVIGATION });
}

/** First visit hides the lower sections; "Show tools" reveals them. */
async function revealSectionsIfHidden(page: Page): Promise<void> {
  const showTools = page.getByRole('button', { name: 'Show tools' });
  if (await showTools.isVisible().catch(() => false)) {
    await showTools.click();
  }
}

test.describe('Build Operator', () => {
  test('A: Show tools reveals hidden build sections', async ({ window }) => {
    await gotoHash(window, '#/build');
    await waitBuildPage(window);
    await revealSectionsIfHidden(window);

    // Sections are visible now; hide the terminal section explicitly.
    await expect(window.getByTestId('build-terminal-section')).toBeVisible();
    await window.getByTestId('build-hide-terminal').click();
    await expect(window.getByTestId('build-terminal-section')).toBeHidden();

    // Desired: "Show tools" brings the hidden sections back.
    await window.getByRole('button', { name: 'Show tools' }).click();
    await expect(window.getByTestId('build-terminal-section')).toBeVisible({
      timeout: TEST_TIMEOUTS.NAVIGATION,
    });
  });

  test('B: build terminal closes when the task completes', async ({ window }) => {
    test.setTimeout(120000);

    await gotoHash(window, '#/build');
    await waitBuildPage(window);
    await revealSectionsIfHidden(window);
    await expect(window.getByTestId('build-terminal-section')).toBeVisible();

    // A terminal session should exist (auto-ensured when the section is visible).
    const newTerminal = window.getByRole('button', { name: 'New terminal' });
    if (await newTerminal.isVisible().catch(() => false)) {
      await newTerminal.click();
    }

    // Run a task from the Build composer (accessible name: "Run AI task").
    const composer = window.getByPlaceholder(/describe what to build/i);
    await composer.fill('e2e success');
    await window.getByRole('button', { name: 'Run AI task' }).click();

    // Completion signal: the polled history list gains the new session.
    await window.getByTestId('build-history-button').click();
    await expect(window.getByTestId('build-history-session').first()).toBeVisible({
      timeout: 90000,
    });
    await window.getByTestId('build-history-button').click(); // close dropdown

    // Desired policy: the build terminal session is closed on task completion,
    // so the pane falls back to the empty "New terminal" state.
    await expect(
      window.getByRole('button', { name: 'New terminal', exact: true })
    ).toBeVisible({ timeout: 10000 });
  });

  test('C: history updates after a chat-tab task completes', async ({ window }) => {
    test.setTimeout(120000);

    const homePage = new HomePage(window);

    // Run a task from the chat surface (chat mode).
    await gotoHash(window, '#/');
    await homePage.enterTask(TEST_SCENARIOS.SUCCESS.keyword);
    await homePage.submitTask();

    // Wait for completion. Two signals exist on the real-API path: the success
    // message bubble (sometimes not rendered) and the top-bar status pill.
    await Promise.race([
      window
        .getByText(/task completed successfully/i)
        .first()
        .waitFor({ state: 'visible', timeout: 90000 }),
      window
        .getByText('Completed', { exact: true })
        .first()
        .waitFor({ state: 'visible', timeout: 90000 }),
    ]);

    // Switch to Build Mode and open history WITHOUT any remount workaround.
    await gotoHash(window, '#/build');
    await waitBuildPage(window);
    await window.getByTestId('build-history-button').click();
    await expect(window.getByTestId('build-history-dropdown')).toBeVisible();

    // Desired: the completed chat task appears in Build history.
    await expect(window.getByTestId('build-history-session').first()).toBeVisible({
      timeout: TEST_TIMEOUTS.NAVIGATION,
    });
  });
});