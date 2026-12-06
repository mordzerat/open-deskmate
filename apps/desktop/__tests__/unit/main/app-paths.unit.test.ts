/**
 * Unit tests for src/main/app-paths.ts - the single source of truth for app-owned folders.
 * Verifies every accessor resolves under the data folder with the correct (stable) folder name,
 * that the test-safe fallback never touches the home folder, and that ensureDir creates folders.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const electronState = { userData: '' };

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'userData') {
        if (!electronState.userData) throw new Error('userData unavailable');
        return electronState.userData;
      }
      throw new Error(`unexpected getPath(${name})`);
    },
  },
}));

let tempRoot: string;
const originalTestHome = process.env.OPENDESKMATE_TEST_HOME;

describe('app-paths', () => {
  beforeEach(() => {
    vi.resetModules();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'app-paths-test-'));
    electronState.userData = tempRoot;
    delete process.env.OPENDESKMATE_TEST_HOME;
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    if (originalTestHome === undefined) delete process.env.OPENDESKMATE_TEST_HOME;
    else process.env.OPENDESKMATE_TEST_HOME = originalTestHome;
  });

  it('resolves established folders under userData with stable names', async () => {
    const ap = await import('@main/app-paths');
    expect(ap.appDataRoot()).toBe(tempRoot);
    expect(ap.workspaceRoot()).toBe(path.join(tempRoot, 'workspace'));
    expect(ap.pluginsDir()).toBe(path.join(tempRoot, 'plugins'));
    expect(ap.skillsDir()).toBe(path.join(tempRoot, 'skills'));
    expect(ap.toolsDir()).toBe(path.join(tempRoot, 'tools'));
    expect(ap.helpDir()).toBe(path.join(tempRoot, 'help'));
    expect(ap.devBrowserDir()).toBe(path.join(tempRoot, 'dev-browser'));
    expect(ap.devBrowserLogFile()).toBe(path.join(tempRoot, 'dev-browser.log'));
    expect(ap.opencodeDir()).toBe(path.join(tempRoot, 'opencode'));
    expect(ap.opencodeAgentsDir('main')).toBe(path.join(tempRoot, 'opencode', 'agents', 'main'));
    expect(ap.opencodeAgentConfigFile('main')).toBe(path.join(tempRoot, 'opencode', 'agents', 'main', 'opencode.json'));
    expect(ap.customMcpRegistryFile()).toBe(path.join(tempRoot, 'opencode', 'custom-mcp-servers.json'));
    expect(ap.buildReviewScreenshotsDir()).toBe(path.join(tempRoot, 'build-review-screenshots'));
    expect(ap.buildRuntimeToolScreenshotsDir()).toBe(path.join(tempRoot, 'build-runtime-tool-screenshots'));
    expect(ap.runtimePidRegistryFile()).toBe(path.join(tempRoot, 'build-runtime-pids.json'));
    expect(ap.installMarkerFile()).toBe(path.join(tempRoot, '.install-marker.json'));
  });

  it('resolves relocation-target folders under userData', async () => {
    const ap = await import('@main/app-paths');
    expect(ap.canvasDir()).toBe(path.join(tempRoot, 'canvas'));
    expect(ap.snapshotsDir()).toBe(path.join(tempRoot, 'snapshots'));
    expect(ap.incognitoSessionsDir()).toBe(path.join(tempRoot, 'incognito-sessions'));
    expect(ap.attachmentsDir()).toBe(path.join(tempRoot, 'attachments'));
    expect(ap.voiceDir()).toBe(path.join(tempRoot, 'voice'));
    expect(ap.webchatUploadsDir()).toBe(path.join(tempRoot, 'webchat-uploads'));
    expect(ap.skillSessionsDir()).toBe(path.join(tempRoot, 'skill-sessions'));
    expect(ap.skillDownloadsDir()).toBe(path.join(tempRoot, 'skill-downloads'));
    expect(ap.opencodePromptsDir()).toBe(path.join(tempRoot, 'opencode', 'prompts'));
  });

  it('resolves the OpenCode XDG folders', async () => {
    const ap = await import('@main/app-paths');
    expect(ap.opencodeXdgDir('XDG_CONFIG_HOME')).toBe(path.join(tempRoot, 'opencode-xdg'));
    expect(ap.opencodeXdgDir('XDG_DATA_HOME')).toBe(path.join(tempRoot, 'opencode-xdg-data'));
    expect(ap.opencodeXdgDir('XDG_STATE_HOME')).toBe(path.join(tempRoot, 'opencode-xdg-state'));
    expect(ap.opencodeXdgDir('XDG_CACHE_HOME')).toBe(path.join(tempRoot, 'opencode-xdg-cache'));
  });

  it('falls back to OPENDESKMATE_TEST_HOME (never the home folder) when Electron is unavailable', async () => {
    electronState.userData = ''; // make app.getPath('userData') throw
    process.env.OPENDESKMATE_TEST_HOME = tempRoot;
    const ap = await import('@main/app-paths');
    expect(ap.appDataRoot()).toBe(tempRoot);
    expect(ap.canvasDir()).toBe(path.join(tempRoot, 'canvas'));
    expect(ap.appDataRoot()).not.toContain(os.homedir());
  });

  it('ensureDir creates the folder and returns its path', async () => {
    const ap = await import('@main/app-paths');
    const dir = path.join(tempRoot, 'nested', 'folder');
    expect(fs.existsSync(dir)).toBe(false);
    expect(ap.ensureDir(dir)).toBe(dir);
    expect(fs.statSync(dir).isDirectory()).toBe(true);
  });
});
