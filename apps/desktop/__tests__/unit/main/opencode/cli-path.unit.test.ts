/**
 * Unit tests for OpenCode CLI path resolution (src/main/opencode/cli-path.ts).
 *
 * The OS is set explicitly per test (process.platform) and the filesystem is an in-memory fake,
 * so the Windows, macOS and Linux branches all run on any machine, including Linux CI.
 * Paths are built with the same `path` module the code uses, so the tests check which file is
 * chosen, not which separator the host OS uses.
 */
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT = path.resolve('/repo');
const APP_PATH = path.join(ROOT, 'apps', 'desktop');
const HOME = path.resolve('/home/tester');
const RESOURCES = path.resolve('/install/resources');
const BUNDLED_NODE = path.resolve('/bundled/node');

// ---------------------------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------------------------

const fakeFs = vi.hoisted(() => {
  const files = new Map<string, Buffer>();
  const dirs = new Map<string, Set<string>>();
  const fds: string[] = [];
  const enoent = (p: string) => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
  return { files, dirs, fds, enoent };
});

vi.mock('fs', async () => {
  const { join } = await import('path');
  const { files, dirs, fds, enoent } = fakeFs;
  const api = {
    existsSync: vi.fn((p: string) => files.has(p) || dirs.has(p)),
    readdirSync: vi.fn((p: string, options?: { withFileTypes?: boolean }) => {
      const children = dirs.get(p);
      if (!children) throw enoent(p);
      const names = [...children].sort();
      if (!options?.withFileTypes) return names;
      return names.map((name) => {
        const full = join(p, name);
        return { name, isDirectory: () => dirs.has(full), isFile: () => files.has(full) };
      });
    }),
    readFileSync: vi.fn((p: string) => {
      const content = files.get(p);
      if (!content) throw enoent(p);
      return content.toString('utf8');
    }),
    openSync: vi.fn((p: string) => {
      if (!files.has(p)) throw enoent(p);
      fds.push(p);
      return fds.length - 1;
    }),
    readSync: vi.fn((fd: number, buffer: Buffer, offset: number, length: number, position: number) => {
      const content = files.get(fds[fd]) ?? Buffer.alloc(0);
      return content.copy(buffer, offset, position, position + length);
    }),
    closeSync: vi.fn(),
  };
  return { default: api, ...api };
});

vi.mock('os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('os')>();
  const { resolve } = await import('path');
  const homedir = () => resolve('/home/tester');
  return { ...actual, default: { ...actual, homedir }, homedir };
});

const mockApp = vi.hoisted(() => ({ isPackaged: false, getAppPath: () => '' }));
vi.mock('electron', () => ({ app: mockApp }));

const mockExecSync = vi.hoisted(() => vi.fn());
vi.mock('child_process', () => ({ default: { execSync: mockExecSync }, execSync: mockExecSync }));

vi.mock('@main/utils/bundled-node', async () => {
  const { resolve } = await import('path');
  return { getNodePath: () => resolve('/bundled/node') };
});

import {
  getBundledOpenCodeVersion,
  getOpenCodeCliPath,
  isOpenCodeBundled,
  OPENCODE_CLI_PATH_ENV,
} from '@main/opencode/cli-path';

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const NATIVE_EXE = Buffer.from('MZ\x90\x00native');
const PLACEHOLDER_EXE = Buffer.from('#!/bin/sh\necho "postinstall did not run"\n');
const SCRIPT = Buffer.from('#!/usr/bin/env node\n');

function addDir(dir: string): void {
  if (fakeFs.dirs.has(dir)) return;
  fakeFs.dirs.set(dir, new Set());
  const parent = path.dirname(dir);
  if (parent !== dir) {
    addDir(parent);
    fakeFs.dirs.get(parent)!.add(path.basename(dir));
  }
}

function addFile(file: string, content: Buffer | string = SCRIPT): void {
  addDir(path.dirname(file));
  fakeFs.dirs.get(path.dirname(file))!.add(path.basename(file));
  fakeFs.files.set(file, Buffer.isBuffer(content) ? content : Buffer.from(content));
}

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const originalResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath');

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
}

const devPaths = {
  dotBin: (platform: NodeJS.Platform) =>
    path.join(APP_PATH, 'node_modules', '.bin', platform === 'win32' ? 'opencode.cmd' : 'opencode'),
  packageBin: (name: string) => path.join(APP_PATH, 'node_modules', 'opencode-ai', 'bin', name),
  pnpmExe: (pkg: string) =>
    path.join(ROOT, 'node_modules', '.pnpm', `${pkg}@1.19.6`, 'node_modules', pkg, 'bin', 'opencode.exe'),
};

const packagedPaths = {
  bin: (name: string) => path.join(RESOURCES, 'app.asar.unpacked', 'node_modules', 'opencode-ai', 'bin', name),
  platformExe: (pkg: string) => path.join(RESOURCES, 'app.asar.unpacked', 'node_modules', pkg, 'bin', 'opencode.exe'),
  packageJson: (asar: 'app.asar' | 'app.asar.unpacked') =>
    path.join(RESOURCES, asar, 'node_modules', 'opencode-ai', 'package.json'),
};

const globalCandidates: Record<'win32' | 'darwin' | 'linux', string> = {
  win32: path.join(HOME, 'AppData', 'Roaming', 'npm', 'opencode.cmd'),
  darwin: '/opt/homebrew/bin/opencode',
  linux: '/usr/local/bin/opencode',
};

beforeEach(() => {
  fakeFs.files.clear();
  fakeFs.dirs.clear();
  fakeFs.fds.length = 0;
  mockApp.isPackaged = false;
  mockApp.getAppPath = () => APP_PATH;
  mockExecSync.mockReset();
  mockExecSync.mockImplementation(() => {
    throw new Error('not found');
  });
  vi.stubEnv(OPENCODE_CLI_PATH_ENV, '');
  vi.stubEnv('NVM_DIR', '');
  vi.stubEnv('NVM_SYMLINK', '');
  vi.stubEnv('APPDATA', '');
  Object.defineProperty(process, 'resourcesPath', { value: RESOURCES, configurable: true, writable: true });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform);
  if (originalResourcesPath) {
    Object.defineProperty(process, 'resourcesPath', originalResourcesPath);
  } else {
    delete (process as { resourcesPath?: string }).resourcesPath;
  }
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------------------------
// Dev mode: behaviour shared by every OS
// ---------------------------------------------------------------------------------------------

describe.each(['win32', 'darwin', 'linux'] as const)('dev mode on %s', (platform) => {
  beforeEach(() => setPlatform(platform));

  it('uses the CLI bundled in node_modules', () => {
    addFile(devPaths.dotBin(platform));
    expect(getOpenCodeCliPath()).toEqual({ command: devPaths.dotBin(platform), args: [] });
    expect(isOpenCodeBundled()).toBe(true);
  });

  it('prefers the bundled CLI over a global install', () => {
    addFile(devPaths.dotBin(platform));
    addFile(globalCandidates[platform]);
    expect(getOpenCodeCliPath().command).toBe(devPaths.dotBin(platform));
  });

  it('uses a global install only when no bundled CLI exists', () => {
    addFile(globalCandidates[platform]);
    expect(getOpenCodeCliPath()).toEqual({ command: globalCandidates[platform], args: [] });
    expect(isOpenCodeBundled()).toBe(true);
  });

  it('uses OPENCODE_CLI_PATH ahead of the bundled CLI', () => {
    const custom = path.resolve('/tools/opencode-custom');
    addFile(custom);
    addFile(devPaths.dotBin(platform));
    vi.stubEnv(OPENCODE_CLI_PATH_ENV, custom);
    expect(getOpenCodeCliPath()).toEqual({ command: custom, args: [] });
  });

  it('ignores OPENCODE_CLI_PATH when the file is missing', () => {
    addFile(devPaths.dotBin(platform));
    vi.stubEnv(OPENCODE_CLI_PATH_ENV, path.resolve('/missing/opencode'));
    expect(getOpenCodeCliPath().command).toBe(devPaths.dotBin(platform));
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(OPENCODE_CLI_PATH_ENV), expect.any(String));
  });

  it('falls back to `opencode` on PATH when nothing is installed', () => {
    expect(getOpenCodeCliPath()).toEqual({ command: 'opencode', args: [] });
  });

  it('reports the CLI as available only when PATH lookup succeeds', () => {
    expect(isOpenCodeBundled()).toBe(false);

    mockExecSync.mockReturnValue('opencode');
    expect(isOpenCodeBundled()).toBe(true);
    expect(mockExecSync).toHaveBeenCalledWith(
      platform === 'win32' ? 'where opencode' : 'which opencode',
      expect.anything()
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Dev mode: OS-specific lookups
// ---------------------------------------------------------------------------------------------

describe('dev mode on macOS and Linux', () => {
  it.each(['darwin', 'linux'] as const)('finds nvm installs under the home folder on %s', (platform) => {
    setPlatform(platform);
    const nvmBin = path.join(HOME, '.nvm', 'versions', 'node', 'v22.1.0', 'bin', 'opencode');
    addFile(nvmBin);
    expect(getOpenCodeCliPath().command).toBe(nvmBin);
  });

  it('honours NVM_DIR', () => {
    setPlatform('linux');
    const nvmDir = path.resolve('/opt/nvm');
    const nvmBin = path.join(nvmDir, 'versions', 'node', 'v20.10.0', 'bin', 'opencode');
    addFile(nvmBin);
    vi.stubEnv('NVM_DIR', nvmDir);
    expect(getOpenCodeCliPath().command).toBe(nvmBin);
  });

  it('checks Homebrew only on macOS', () => {
    addFile('/opt/homebrew/bin/opencode');

    setPlatform('darwin');
    expect(getOpenCodeCliPath().command).toBe('/opt/homebrew/bin/opencode');

    setPlatform('linux');
    expect(getOpenCodeCliPath().command).toBe('opencode');
  });

  it('uses /usr/local/bin on macOS and Linux', () => {
    addFile('/usr/local/bin/opencode');
    for (const platform of ['darwin', 'linux'] as const) {
      setPlatform(platform);
      expect(getOpenCodeCliPath().command).toBe('/usr/local/bin/opencode');
    }
  });
});

describe('dev mode on Windows', () => {
  beforeEach(() => setPlatform('win32'));

  it('prefers the native opencode.exe from the opencode-ai package', () => {
    addFile(devPaths.packageBin('opencode.exe'), NATIVE_EXE);
    addFile(devPaths.dotBin('win32'));
    expect(getOpenCodeCliPath()).toEqual({ command: devPaths.packageBin('opencode.exe'), args: [] });
  });

  it('skips a placeholder opencode.exe and uses the platform package from the pnpm store', () => {
    const pkg = `opencode-windows-${process.arch}`;
    addFile(devPaths.packageBin('opencode.exe'), PLACEHOLDER_EXE);
    addFile(devPaths.pnpmExe(pkg), NATIVE_EXE);
    expect(getOpenCodeCliPath()).toEqual({ command: devPaths.pnpmExe(pkg), args: [] });
  });

  it('uses the baseline platform package when the regular one is missing', () => {
    const pkg = `opencode-windows-${process.arch}-baseline`;
    addFile(devPaths.pnpmExe(pkg), NATIVE_EXE);
    expect(getOpenCodeCliPath()).toEqual({ command: devPaths.pnpmExe(pkg), args: [] });
  });

  it('runs a JS entrypoint with the bundled Node when no native exe exists', () => {
    addFile(devPaths.packageBin('opencode'));
    expect(getOpenCodeCliPath()).toEqual({ command: BUNDLED_NODE, args: [devPaths.packageBin('opencode')] });
  });

  it('finds a global npm install under APPDATA', () => {
    const appData = path.resolve('/Users/tester/AppData/Roaming');
    const npmCmd = path.join(appData, 'npm', 'opencode.cmd');
    vi.stubEnv('APPDATA', appData);
    addFile(npmCmd);
    expect(getOpenCodeCliPath().command).toBe(npmCmd);
  });

  it('finds the active nvm-windows version through NVM_SYMLINK', () => {
    const symlink = path.resolve('/nvm4w/nodejs');
    vi.stubEnv('NVM_SYMLINK', symlink);
    addFile(path.join(symlink, 'opencode.cmd'));
    expect(getOpenCodeCliPath().command).toBe(path.join(symlink, 'opencode.cmd'));
  });

  it('never looks at macOS/Linux install locations', () => {
    addFile('/usr/local/bin/opencode');
    addFile('/opt/homebrew/bin/opencode');
    addFile(path.join(HOME, '.nvm', 'versions', 'node', 'v22.1.0', 'bin', 'opencode'));
    expect(getOpenCodeCliPath().command).toBe('opencode');
  });
});

// ---------------------------------------------------------------------------------------------
// Packaged app
// ---------------------------------------------------------------------------------------------

describe('packaged app', () => {
  beforeEach(() => {
    mockApp.isPackaged = true;
  });

  describe('on Windows', () => {
    beforeEach(() => setPlatform('win32'));

    it('runs the native opencode.exe from the unpacked asar', () => {
      addFile(packagedPaths.bin('opencode.exe'), NATIVE_EXE);
      expect(getOpenCodeCliPath()).toEqual({ command: packagedPaths.bin('opencode.exe'), args: [] });
      expect(isOpenCodeBundled()).toBe(true);
    });

    it('uses the opencode-windows-<arch> package when bin/opencode.exe is a placeholder', () => {
      const exe = packagedPaths.platformExe(`opencode-windows-${process.arch}`);
      addFile(packagedPaths.bin('opencode.exe'), PLACEHOLDER_EXE);
      addFile(exe, NATIVE_EXE);
      expect(getOpenCodeCliPath()).toEqual({ command: exe, args: [] });
    });

    it('runs an older JS entrypoint with the bundled Node', () => {
      addFile(packagedPaths.bin('opencode'));
      expect(getOpenCodeCliPath()).toEqual({ command: BUNDLED_NODE, args: [packagedPaths.bin('opencode')] });
    });

    it('throws when no CLI is bundled', () => {
      expect(() => getOpenCodeCliPath()).toThrow('OpenCode CLI not found in bundled opencode-ai package');
      expect(isOpenCodeBundled()).toBe(false);
    });
  });

  describe.each(['darwin', 'linux'] as const)('on %s', (platform) => {
    beforeEach(() => setPlatform(platform));

    it('runs bin/opencode directly', () => {
      addFile(packagedPaths.bin('opencode'));
      expect(getOpenCodeCliPath()).toEqual({ command: packagedPaths.bin('opencode'), args: [] });
      expect(isOpenCodeBundled()).toBe(true);
    });

    it('accepts bin/opencode.exe used by newer opencode-ai releases', () => {
      addFile(packagedPaths.bin('opencode.exe'), NATIVE_EXE);
      expect(getOpenCodeCliPath()).toEqual({ command: packagedPaths.bin('opencode.exe'), args: [] });
    });

    it('ignores global installs', () => {
      addFile('/usr/local/bin/opencode');
      expect(() => getOpenCodeCliPath()).toThrow('OpenCode CLI not found');
      expect(isOpenCodeBundled()).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// getBundledOpenCodeVersion()
// ---------------------------------------------------------------------------------------------

describe('getBundledOpenCodeVersion()', () => {
  describe('packaged app', () => {
    beforeEach(() => {
      mockApp.isPackaged = true;
      setPlatform('win32');
    });

    it('reads the version from the unpacked package.json', () => {
      addFile(packagedPaths.packageJson('app.asar.unpacked'), JSON.stringify({ version: '1.19.6' }));
      expect(getBundledOpenCodeVersion()).toBe('1.19.6');
    });

    it('falls back to the package.json inside app.asar', () => {
      addFile(packagedPaths.packageJson('app.asar'), JSON.stringify({ version: '1.19.5' }));
      expect(getBundledOpenCodeVersion()).toBe('1.19.5');
    });

    it('returns null when no package.json exists', () => {
      expect(getBundledOpenCodeVersion()).toBeNull();
    });
  });

  describe('dev mode', () => {
    it('runs the resolved CLI with --version and parses the number', () => {
      setPlatform('linux');
      addFile(devPaths.dotBin('linux'));
      mockExecSync.mockReturnValue('opencode 1.19.6\n');

      expect(getBundledOpenCodeVersion()).toBe('1.19.6');
      expect(mockExecSync).toHaveBeenCalledWith(`"${devPaths.dotBin('linux')}" --version`, expect.anything());
    });

    it('passes the script path when the CLI runs through Node', () => {
      setPlatform('win32');
      addFile(devPaths.packageBin('opencode'));
      mockExecSync.mockReturnValue('2.0.1');

      expect(getBundledOpenCodeVersion()).toBe('2.0.1');
      expect(mockExecSync).toHaveBeenCalledWith(
        `"${BUNDLED_NODE}" "${devPaths.packageBin('opencode')}" --version`,
        expect.anything()
      );
    });

    it('returns null when the version command fails', () => {
      setPlatform('darwin');
      addFile(devPaths.dotBin('darwin'));
      expect(getBundledOpenCodeVersion()).toBeNull();
    });
  });
});
