/**
 * Per-agent working folder, used by Build mode and, when Chat has no folder configured, by Chat.
 *
 * - Default: `<app data folder>/workspace/<agent>`, e.g. `.dev-data/workspace/main` in dev or
 *   `<install folder>/data/workspace/main` for a portable install. Computed at runtime, never stored,
 *   so moving the install or the data folder keeps working.
 * - A folder picked with Build mode's "Select folder" is stored per agent: relative to the data
 *   folder when it is inside it, otherwise absolute.
 * - Older versions always used C:\agent-workspaces\<agent> (Windows) or ~/agent-workspaces/<agent>.
 *   If that folder holds the user's own files, it is kept as the agent's folder so nothing is lost.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { app } from 'electron';
import { getConfiguredBuildWorkspaceRoot, setConfiguredBuildWorkspaceRoot } from '../store/buildWorkspaces';

export const DEFAULT_WORKSPACE_DIR_NAME = 'workspace';

/** Files and folders the app itself creates in a workspace (memory notes and session logs). */
const APP_CREATED_ENTRIES = new Set(['.opendeskmate', 'memory', 'MEMORY.md', 'USER.md']);

/** The app data folder (userData). Falls back to the home folder when Electron is not running (tests). */
export function getAppDataDir(): string {
  try {
    const dir = app?.getPath?.('userData');
    if (dir) return dir;
  } catch {
    // Electron app not available.
  }
  return path.join(os.homedir(), '.opendeskmate');
}

export function getDefaultAgentWorkspacesRoot(): string {
  return path.join(getAppDataDir(), DEFAULT_WORKSPACE_DIR_NAME);
}

export function getLegacyAgentWorkspacesRoot(): string {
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

/** Path as stored: relative to the data folder when inside it (forward slashes), otherwise absolute. */
export function toStoredWorkspacePath(folder: string): string {
  const absolute = path.resolve(folder);
  const relative = path.relative(getAppDataDir(), absolute);
  if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
    return relative.split(path.sep).join('/');
  }
  return absolute;
}

export function fromStoredWorkspacePath(stored: string): string {
  return path.isAbsolute(stored) ? path.resolve(stored) : path.resolve(getAppDataDir(), stored);
}

function hasUserContent(dir: string): boolean {
  try {
    return fs.readdirSync(dir).some((entry) => !APP_CREATED_ENTRIES.has(entry));
  } catch {
    return false;
  }
}

/**
 * The agent's working folder (chosen, legacy with user files, or default), without creating it.
 * legacyRoot defaults to the pre-portable location for this OS.
 */
export function getAgentWorkspaceRoot(agentId: string, options?: { legacyRoot?: string }): string {
  const id = normalizeAgentWorkspaceId(agentId);
  const stored = getConfiguredBuildWorkspaceRoot(id);
  if (stored) {
    return fromStoredWorkspacePath(stored);
  }

  const legacy = path.resolve(options?.legacyRoot ?? getLegacyAgentWorkspacesRoot(), id);
  if (hasUserContent(legacy)) {
    console.log(`[Workspace] Keeping existing folder for agent "${id}":`, legacy);
    setConfiguredBuildWorkspaceRoot(id, legacy);
    return legacy;
  }

  return getDefaultAgentWorkspacePath(id);
}

/** The agent's working folder, created if missing. */
export function ensureAgentWorkspace(agentId: string): string {
  const root = getAgentWorkspaceRoot(agentId);
  fs.mkdirSync(root, { recursive: true });
  return root;
}

/**
 * Use `folder` as the agent's working folder, or go back to the default with `null`.
 * Returns the folder now in use.
 */
export function setAgentWorkspaceRoot(agentId: string, folder: string | null): string {
  const id = normalizeAgentWorkspaceId(agentId);
  if (folder === null) {
    setConfiguredBuildWorkspaceRoot(id, null);
    return ensureAgentWorkspace(id);
  }
  if (!path.isAbsolute(folder)) {
    throw new Error('Choose a full folder path.');
  }
  const absolute = path.resolve(folder);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(absolute);
  } catch {
    throw new Error(`Folder not found: ${absolute}`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Not a folder: ${absolute}`);
  }
  const stored = toStoredWorkspacePath(absolute);
  setConfiguredBuildWorkspaceRoot(id, stored === toStoredWorkspacePath(getDefaultAgentWorkspacePath(id)) ? null : stored);
  return absolute;
}
