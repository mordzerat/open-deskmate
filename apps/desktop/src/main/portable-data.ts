/**
 * Decides where the app keeps its local data (settings, tasks, history, plugins, logs, OpenCode state).
 *
 * - Dev (`pnpm dev`, unpackaged): `<repo root>/.dev-data` (git-ignored), so every clone starts empty.
 * - Packaged on Windows/Linux: `<install dir>/data` when that folder is writable (per-user installs,
 *   unzipped/portable copies). Falls back to Electron's default (`%APPDATA%/<app name>`) when it is not,
 *   e.g. a machine-wide install under `C:\Program Files`.
 * - Packaged on macOS: Electron's default. Writing inside a signed `.app` bundle breaks its signature.
 *
 * An explicit `--user-data-dir` switch always wins (used by E2E tests and power users).
 * API keys are never stored here; they live in the OS keychain (see store/secureStorage.ts).
 *
 * This module must be imported before any other main-process module that reads `app.getPath('userData')`.
 */
import { app } from 'electron';
import fs from 'fs';
import path from 'path';

export type DataLocationMode = 'dev' | 'portable' | 'default' | 'explicit';

export interface DataLocation {
  mode: DataLocationMode;
  /** The folder chosen here, or null when Electron's own userData resolution is left in charge. */
  dir: string | null;
}

const DATA_DIR_NAME = 'data';
const DEV_DATA_DIR_NAME = '.dev-data';

/** True if `dir` exists (or can be created) and a file can be written to and removed from it. */
export function isWritableDir(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.write-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, '');
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

/** Walks up from `startDir` to the pnpm workspace root; returns `startDir` if none is found. */
export function findRepoRoot(startDir: string): string {
  let current = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(current, 'pnpm-workspace.yaml'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(startDir);
    current = parent;
  }
}

/** Folder that holds the running executable (for the single-file portable build, the .exe's own folder). */
export function getInstallDir(): string {
  const portableExeDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableExeDir && portableExeDir.trim()) return portableExeDir;
  return path.dirname(process.execPath);
}

// Fallback branches deliberately avoid app.getPath('userData'): reading it this early would pin the
// default path before index.ts sets app.name, changing where existing installs look for their data.
export function resolveDataLocation(): DataLocation {
  if (app.commandLine.hasSwitch('user-data-dir')) {
    return { mode: 'explicit', dir: null };
  }

  if (!app.isPackaged) {
    const dir = path.join(findRepoRoot(app.getAppPath()), DEV_DATA_DIR_NAME);
    if (isWritableDir(dir)) return { mode: 'dev', dir };
    return { mode: 'default', dir: null };
  }

  if (process.platform !== 'darwin') {
    const dir = path.join(getInstallDir(), DATA_DIR_NAME);
    if (isWritableDir(dir)) return { mode: 'portable', dir };
  }

  return { mode: 'default', dir: null };
}

let resolved: DataLocation | null = null;

/** Applies the data location once; safe to call repeatedly. */
export function applyDataLocation(): DataLocation {
  if (resolved) return resolved;
  resolved = resolveDataLocation();
  if (resolved.dir) {
    app.setPath('userData', resolved.dir);
    console.log(`[Data] Using ${resolved.mode} data folder: ${resolved.dir}`);
  } else {
    console.log(`[Data] Using ${resolved.mode} data folder (Electron userData)`);
  }
  return resolved;
}

export function getDataLocation(): DataLocation {
  return resolved ?? applyDataLocation();
}

applyDataLocation();
