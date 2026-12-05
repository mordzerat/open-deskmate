/**
 * Vitest global setup: gives the whole test run a throwaway home.
 *
 * Electron is mocked in tests, so electron-store (and anything else that uses the OS's per-user
 * folders) would otherwise write into the real %APPDATA%, ~/Library or ~/.config. Pointing those
 * folders at a temporary directory keeps test runs from touching the developer's machine and from
 * affecting each other. Runs before the test workers start, so they inherit these variables.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

export default function setup(): () => void {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'opendeskmate-vitest-'));
  const dirs = {
    HOME: path.join(root, 'home'),
    USERPROFILE: path.join(root, 'home'),
    APPDATA: path.join(root, 'appdata', 'Roaming'),
    LOCALAPPDATA: path.join(root, 'appdata', 'Local'),
    XDG_CONFIG_HOME: path.join(root, 'xdg', 'config'),
    XDG_DATA_HOME: path.join(root, 'xdg', 'data'),
    XDG_STATE_HOME: path.join(root, 'xdg', 'state'),
    XDG_CACHE_HOME: path.join(root, 'xdg', 'cache'),
  };

  const previous: Record<string, string | undefined> = {};
  for (const [name, dir] of Object.entries(dirs)) {
    fs.mkdirSync(dir, { recursive: true });
    previous[name] = process.env[name];
    process.env[name] = dir;
  }
  process.env.OPENDESKMATE_TEST_HOME = root;

  return () => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    delete process.env.OPENDESKMATE_TEST_HOME;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  };
}
