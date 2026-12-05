import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const electronState = {
  isPackaged: false,
  appPath: '',
  hasUserDataSwitch: false,
  setPath: vi.fn(),
};

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return electronState.isPackaged;
    },
    getAppPath: () => electronState.appPath,
    setPath: (...args: unknown[]) => electronState.setPath(...args),
    commandLine: { hasSwitch: (name: string) => name === 'user-data-dir' && electronState.hasUserDataSwitch },
  },
}));

let tempRoot: string;
const originalPlatform = process.platform;
const originalExecPath = process.execPath;
const originalPortableDir = process.env.PORTABLE_EXECUTABLE_DIR;

function setPlatform(platform: NodeJS.Platform) {
  Object.defineProperty(process, 'platform', { value: platform });
}

describe('portable-data', () => {
  beforeEach(() => {
    vi.resetModules();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'portable-data-test-'));
    electronState.isPackaged = false;
    electronState.hasUserDataSwitch = false;
    electronState.setPath.mockReset();
    delete process.env.PORTABLE_EXECUTABLE_DIR;
  });

  afterEach(() => {
    setPlatform(originalPlatform);
    Object.defineProperty(process, 'execPath', { value: originalExecPath });
    if (originalPortableDir === undefined) delete process.env.PORTABLE_EXECUTABLE_DIR;
    else process.env.PORTABLE_EXECUTABLE_DIR = originalPortableDir;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('uses <repo root>/.dev-data in dev and sets userData to it', async () => {
    fs.writeFileSync(path.join(tempRoot, 'pnpm-workspace.yaml'), '');
    const appDir = path.join(tempRoot, 'apps', 'desktop');
    fs.mkdirSync(appDir, { recursive: true });
    electronState.appPath = appDir;

    const { getDataLocation } = await import('@main/portable-data');

    const expected = path.join(tempRoot, '.dev-data');
    expect(getDataLocation()).toEqual({ mode: 'dev', dir: expected });
    expect(electronState.setPath).toHaveBeenCalledWith('userData', expected);
    expect(fs.existsSync(expected)).toBe(true);
  });

  it('uses <install dir>/data for a packaged Windows app in a writable folder', async () => {
    electronState.isPackaged = true;
    setPlatform('win32');
    Object.defineProperty(process, 'execPath', { value: path.join(tempRoot, 'OpenDeskmate.exe') });

    const { getDataLocation } = await import('@main/portable-data');

    expect(getDataLocation()).toEqual({ mode: 'portable', dir: path.join(tempRoot, 'data') });
    expect(electronState.setPath).toHaveBeenCalledWith('userData', path.join(tempRoot, 'data'));
  });

  it('uses PORTABLE_EXECUTABLE_DIR for the single-file portable build', async () => {
    electronState.isPackaged = true;
    setPlatform('win32');
    Object.defineProperty(process, 'execPath', { value: path.join(os.tmpdir(), 'extracted', 'OpenDeskmate.exe') });
    process.env.PORTABLE_EXECUTABLE_DIR = tempRoot;

    const { getDataLocation } = await import('@main/portable-data');

    expect(getDataLocation()).toEqual({ mode: 'portable', dir: path.join(tempRoot, 'data') });
  });

  it('falls back to Electron userData when the install folder is not writable', async () => {
    electronState.isPackaged = true;
    setPlatform('win32');
    // A file where the install folder should be makes mkdir of <install>/data fail.
    const blocker = path.join(tempRoot, 'not-a-dir');
    fs.writeFileSync(blocker, '');
    Object.defineProperty(process, 'execPath', { value: path.join(blocker, 'OpenDeskmate.exe') });

    const { getDataLocation } = await import('@main/portable-data');

    expect(getDataLocation()).toEqual({ mode: 'default', dir: null });
    expect(electronState.setPath).not.toHaveBeenCalled();
  });

  it('never writes inside the app bundle on macOS', async () => {
    electronState.isPackaged = true;
    setPlatform('darwin');
    Object.defineProperty(process, 'execPath', { value: path.join(tempRoot, 'OpenDeskmate') });

    const { getDataLocation } = await import('@main/portable-data');

    expect(getDataLocation()).toEqual({ mode: 'default', dir: null });
    expect(fs.existsSync(path.join(tempRoot, 'data'))).toBe(false);
  });

  it('respects an explicit --user-data-dir switch', async () => {
    electronState.hasUserDataSwitch = true;

    const { getDataLocation } = await import('@main/portable-data');

    expect(getDataLocation()).toEqual({ mode: 'explicit', dir: null });
    expect(electronState.setPath).not.toHaveBeenCalled();
  });
});
