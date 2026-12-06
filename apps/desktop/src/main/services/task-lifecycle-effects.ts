import { buildTerminalManager } from './build-mode/terminal-manager';
import { buildDevProcessManager } from './build-mode/dev-process-manager';

/**
 * Task-lifecycle contract: dependent resources are bound to task terminal status
 * here, so a finished task never leaves its shells running. Called from the
 * single seam (store/taskHistory.updateTaskStatus) that every completion path
 * (real runtime, mock E2E flow, services) funnels through.
 *
 * Policy: on completion, close the agent's Build terminal sessions and stop the
 * agent's build runtime process. Best-effort: failures are logged, never thrown,
 * so a cleanup problem can never break task finalization.
 */
export function onTaskTerminalStatus(agentId: string, status: string): void {
  if (status !== 'completed' && status !== 'failed' && status !== 'interrupted') return;

  try {
    buildTerminalManager.closeSessionsForAgent(agentId);
  } catch (err) {
    console.warn('[TaskLifecycle] closing build terminals failed:', err);
  }

  void buildDevProcessManager.stopProcess(agentId).catch((err) => {
    console.warn('[TaskLifecycle] stopping build runtime failed:', err);
  });
}