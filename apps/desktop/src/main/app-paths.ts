/**
 * Single source of truth for every app-owned folder.
 *
 * Every path the app creates or reads for its own data is resolved here, rooted at the
 * Electron userData folder that `portable-data.ts` decides. No other module should build an
 * app-owned path from `os.homedir()`, `os.tmpdir()`, `app.getPath('temp')` or a path literal.
 *
 * Two groups of folders:
 *  - "Established" accessors keep the folder names already in use by previous versions
 *    (workspace, plugins, skills, tools, help, dev-browser, opencode, ...), so moving existing
 *    installs onto this module never orphans user data.
 *  - "Relocation target" accessors name the new subfolders that replace writes which previously
 *    escaped the data folder (canvas projects, screenshots, incognito session logs, attachment
 *    text, voice recordings, web-chat uploads, skill archives, OpenCode prompt temp files). These
 *    move INTO the data folder for the first time, so there is nothing to orphan.
 *
 * The OpenCode XDG folders (opencode-xdg*) keep their authority in `opencode/xdg-env.ts`; the
 * `opencodeXdgDir` helper here only resolves their paths for callers that need them (for example
 * the session-integrity check).
 *
 * Resolution is test-safe: when Electron is unavailable (unit tests with a partial mock) it falls
 * back to the throwaway profile set by `__tests__/global-setup.ts`, then a per-process temp folder.
 * It never falls back to the user's home folder.
 *
 * Import order: `index.ts` imports `./portable-data` as its first import, so by the time any
 * module below is used, the data location has already been applied (portable-data calls
 * `app.setPath('userData', ...)`). This module must NOT import portable-data itself: that would
 * run portable-data's module-level `applyDataLocation()` at import time, which throws against the
 * partial Electron mocks used in unit tests (`app.commandLine` undefined) and crashes the import.
 */
import { app } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * The app data folder. Reads Electron's userData, which portable-data has already set (index.ts
 * imports portable-data first). Test-safe fallback for when Electron is unavailable; never the
 * user's home folder.
 */
function userDataRoot(): string {
  try {
    const dir = app.getPath('userData');
    if (dir) return dir;
  } catch {
    // Electron app not available (unit tests). Fall through to the test-safe location.
  }
  return process.env.OPENDESKMATE_TEST_HOME || path.join(os.tmpdir(), `opendeskmate-${process.pid}`);
}

const sub = (...segments: string[]) => path.join(userDataRoot(), ...segments);

// ---------------------------------------------------------------------------
// Established folders - names preserved so existing installs keep their data.
// ---------------------------------------------------------------------------

/** The app data folder itself. */
export const appDataRoot = (): string => userDataRoot();

/** Root of the per-agent working folders (see services/agent-workspace-default.ts). */
export const workspaceRoot = (): string => sub('workspace');

/** User-managed plugins. */
export const pluginsDir = (): string => sub('plugins');

/** Managed user skills. */
export const skillsDir = (): string => sub('skills');

/** Installed skill tools. */
export const toolsDir = (): string => sub('tools');

/** User help documentation store. (Stock help defaults live in the app bundle, not here.) */
export const helpDir = (): string => sub('help');

/** dev-browser server profiles and downloaded Chromium (DEV_BROWSER_DATA_DIR). */
export const devBrowserDir = (): string => sub('dev-browser');

/** dev-browser server log file. */
export const devBrowserLogFile = (): string => sub('dev-browser.log');

/** OpenCode per-agent config, custom MCP registry and prompt temp files. */
export const opencodeDir = (): string => sub('opencode');

/** Per-agent OpenCode config directory. */
export const opencodeAgentsDir = (agentId: string): string => sub('opencode', 'agents', agentId);

/** Per-agent OpenCode config file. */
export const opencodeAgentConfigFile = (agentId: string): string =>
  sub('opencode', 'agents', agentId, 'opencode.json');

/** Custom MCP server registry (JSON). */
export const customMcpRegistryFile = (): string => sub('opencode', 'custom-mcp-servers.json');

/** Build-mode quality-check review screenshots. */
export const buildReviewScreenshotsDir = (): string => sub('build-review-screenshots');

/** Build-mode runtime-tool screenshots. */
export const buildRuntimeToolScreenshotsDir = (): string => sub('build-runtime-tool-screenshots');

/** Persisted build-runtime PID registry (JSON file). */
export const runtimePidRegistryFile = (): string => sub('build-runtime-pids.json');

/** Fresh-install marker (JSON file). */
export const installMarkerFile = (): string => sub('.install-marker.json');

// ---------------------------------------------------------------------------
// OpenCode XDG folders - authority stays in opencode/xdg-env.ts.
// ---------------------------------------------------------------------------

const OPENCODE_XDG_DIR_NAMES = {
  XDG_CONFIG_HOME: 'opencode-xdg',
  XDG_DATA_HOME: 'opencode-xdg-data',
  XDG_STATE_HOME: 'opencode-xdg-state',
  XDG_CACHE_HOME: 'opencode-xdg-cache',
} as const;

export type OpenCodeXdgName = keyof typeof OPENCODE_XDG_DIR_NAMES;

/** Resolved path of one app-scoped OpenCode XDG folder under the data folder. */
export const opencodeXdgDir = (name: OpenCodeXdgName): string => sub(OPENCODE_XDG_DIR_NAMES[name]);

// ---------------------------------------------------------------------------
// Relocation targets - new subfolders replacing writes that escaped the data folder.
// ---------------------------------------------------------------------------

/** Canvas projects (previously ~/OpenDeskmate/canvas). */
export const canvasDir = (): string => sub('canvas');

/** Screenshot snapshots saved from data URLs (previously os.tmpdir()/opendeskmate-snapshots). */
export const snapshotsDir = (): string => sub('snapshots');

/** Ephemeral incognito session logs (previously os.tmpdir()/opendeskmate-incognito-sessions). */
export const incognitoSessionsDir = (): string => sub('incognito-sessions');

/** Attachment content temp files (previously app.getPath('temp')). */
export const attachmentsDir = (): string => sub('attachments');

/** Voice recording temp files (previously app.getPath('temp')/opendeskmate-voice). */
export const voiceDir = (): string => sub('voice');

/** Web-chat uploads (previously os.tmpdir()/open-deskmate/webchat-uploads). */
export const webchatUploadsDir = (): string => sub('webchat-uploads');

/** Skill ZIP extraction sessions (previously os.tmpdir()/open-deskmate-skillzip). */
export const skillSessionsDir = (): string => sub('skill-sessions');

/** Skill dependency download archives (previously os.tmpdir()/opendeskmate-skill-download-*). */
export const skillDownloadsDir = (): string => sub('skill-downloads');

/** OpenCode prompt temp files (previously app.getPath('temp')/opencode-prompt-*.txt). */
export const opencodePromptsDir = (): string => sub('opencode', 'prompts');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Create a directory if missing and return its path. */
export function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Create a subfolder of the data folder if missing and return its path. */
export function ensureSubdir(...segments: string[]): string {
  return ensureDir(sub(...segments));
}
