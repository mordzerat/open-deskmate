/**
 * Default per-agent working folder, used by Build mode and, when no folder is configured, by Chat.
 * Windows: C:\agent-workspaces\<agent id>; macOS/Linux: ~/agent-workspaces/<agent id>.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

export function getDefaultAgentWorkspacesRoot(): string {
  return process.platform === 'win32' ? 'C:/agent-workspaces' : path.join(os.homedir(), 'agent-workspaces');
}

export function normalizeAgentWorkspaceId(agentId: string): string {
  const normalized = String(agentId || 'main')
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || 'main';
}

/** The default folder for an agent, without touching the disk. */
export function getDefaultAgentWorkspacePath(agentId: string): string {
  return path.resolve(getDefaultAgentWorkspacesRoot(), normalizeAgentWorkspaceId(agentId));
}

/** The default folder for an agent, created if missing. */
export function ensureDefaultAgentWorkspace(agentId: string): string {
  const root = getDefaultAgentWorkspacePath(agentId);
  fs.mkdirSync(root, { recursive: true });
  return root;
}
