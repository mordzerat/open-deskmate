import fs from 'fs';
import path from 'path';

/**
 * App-scoped XDG folders for the bundled OpenCode CLI.
 *
 * OpenCode keeps its config, database (sessions), state, cache and installed provider packages under the
 * XDG base directories. Without these overrides it shares them with any OpenCode the user installed
 * separately, and a schema written by a different OpenCode version makes the bundled CLI refuse to start
 * ("Database is not empty and has no session table").
 *
 * `opencode-xdg` keeps its existing name so the config location of earlier versions is unchanged.
 */
export const OPENCODE_XDG_DIRS = {
  XDG_CONFIG_HOME: 'opencode-xdg',
  XDG_DATA_HOME: 'opencode-xdg-data',
  XDG_STATE_HOME: 'opencode-xdg-state',
  XDG_CACHE_HOME: 'opencode-xdg-cache',
} as const;

export type OpenCodeXdgEnv = Partial<Record<keyof typeof OPENCODE_XDG_DIRS, string>>;

/** Creates the folders under `userDataPath` and returns the env vars to set. Skips any folder it cannot create. */
export function buildOpenCodeXdgEnv(userDataPath: string): OpenCodeXdgEnv {
  const env: OpenCodeXdgEnv = {};
  for (const [name, dirName] of Object.entries(OPENCODE_XDG_DIRS) as Array<[keyof typeof OPENCODE_XDG_DIRS, string]>) {
    const dir = path.join(userDataPath, dirName);
    try {
      fs.mkdirSync(dir, { recursive: true });
      env[name] = dir;
    } catch (error) {
      console.warn(`[OpenCode CLI] Failed to prepare app-scoped ${name}:`, error);
    }
  }
  return env;
}
