import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildOpenCodeXdgEnv, OPENCODE_XDG_DIRS } from '@main/opencode/xdg-env';

describe('buildOpenCodeXdgEnv', () => {
  let tempDir: string | undefined;

  afterEach(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('points every OpenCode XDG folder inside the app data folder and creates them', () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xdg-env-test-'));

    const env = buildOpenCodeXdgEnv(tempDir);

    expect(Object.keys(env).sort()).toEqual(Object.keys(OPENCODE_XDG_DIRS).sort());
    for (const [name, dirName] of Object.entries(OPENCODE_XDG_DIRS)) {
      const dir = env[name as keyof typeof OPENCODE_XDG_DIRS];
      expect(dir).toBe(path.join(tempDir, dirName));
      expect(fs.statSync(dir!).isDirectory()).toBe(true);
    }
  });

  it('keeps the config folder name used by earlier versions', () => {
    expect(OPENCODE_XDG_DIRS.XDG_CONFIG_HOME).toBe('opencode-xdg');
  });
});
