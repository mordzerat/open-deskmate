import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ dataDir: '', stored: {} as Record<string, string> }));

vi.mock('electron', () => ({ app: { getPath: () => env.dataDir } }));
vi.mock('@main/store/buildWorkspaces', () => ({
  getConfiguredBuildWorkspaceRoot: (id: string) => env.stored[id] ?? null,
  setConfiguredBuildWorkspaceRoot: (id: string, value: string | null) => {
    if (value) env.stored[id] = value;
    else delete env.stored[id];
  },
}));

import * as workspaces from '@main/services/agent-workspace-default';

let tempDir = '';
/** Stand-in for the pre-portable folder, so tests never look at the real C:\ drive or home folder. */
let legacyRoot = '';

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-workspace-test-'));
  env.dataDir = path.join(tempDir, 'data');
  env.stored = {};
  legacyRoot = path.join(tempDir, 'legacy');
  fs.mkdirSync(env.dataDir, { recursive: true });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 });
});

describe('agent-workspace-default', () => {
  it('defaults to <data folder>/workspace/<agent> and does not touch the disk', () => {
    const expected = path.join(env.dataDir, 'workspace', 'research');
    expect(workspaces.getDefaultAgentWorkspacePath('Research')).toBe(expected);
    expect(workspaces.getAgentWorkspaceRoot('Research', { legacyRoot })).toBe(expected);
    expect(fs.existsSync(expected)).toBe(false);
  });

  it('creates the default folder on demand', () => {
    const folder = workspaces.ensureAgentWorkspace('main');
    expect(folder).toBe(path.join(env.dataDir, 'workspace', 'main'));
    expect(fs.statSync(folder).isDirectory()).toBe(true);
  });

  it('normalizes agent ids the same way Build mode always has', () => {
    expect(workspaces.normalizeAgentWorkspaceId('Main')).toBe('main');
    expect(workspaces.normalizeAgentWorkspaceId('My Agent!!')).toBe('my-agent');
    expect(workspaces.normalizeAgentWorkspaceId('--a__b--')).toBe('a__b');
    expect(workspaces.normalizeAgentWorkspaceId('')).toBe('main');
  });

  it('stores folders inside the data folder as relative paths and others as absolute', () => {
    expect(workspaces.toStoredWorkspacePath(path.join(env.dataDir, 'workspace', 'site'))).toBe('workspace/site');
    const outside = path.join(tempDir, 'projects', 'site');
    expect(workspaces.toStoredWorkspacePath(outside)).toBe(path.resolve(outside));

    expect(workspaces.fromStoredWorkspacePath('workspace/site')).toBe(path.join(env.dataDir, 'workspace', 'site'));
    expect(workspaces.fromStoredWorkspacePath(path.resolve(outside))).toBe(path.resolve(outside));
  });

  it('uses any selected folder and can go back to the default', () => {
    const project = path.join(tempDir, 'projects', 'site');
    fs.mkdirSync(project, { recursive: true });

    expect(workspaces.setAgentWorkspaceRoot('main', project)).toBe(path.resolve(project));
    expect(workspaces.getAgentWorkspaceRoot('main')).toBe(path.resolve(project));

    expect(workspaces.setAgentWorkspaceRoot('main', null)).toBe(path.join(env.dataDir, 'workspace', 'main'));
    expect(env.stored.main).toBeUndefined();
  });

  it('keeps a relative entry when the selected folder is inside the data folder', () => {
    const inside = path.join(env.dataDir, 'workspace', 'other-project');
    fs.mkdirSync(inside, { recursive: true });
    workspaces.setAgentWorkspaceRoot('main', inside);
    expect(env.stored.main).toBe('workspace/other-project');
  });

  it('rejects relative, missing and non-folder paths', () => {
    expect(() => workspaces.setAgentWorkspaceRoot('main', 'relative/path')).toThrow('full folder path');
    expect(() => workspaces.setAgentWorkspaceRoot('main', path.join(tempDir, 'missing'))).toThrow('Folder not found');
    const file = path.join(tempDir, 'file.txt');
    fs.writeFileSync(file, 'x');
    expect(() => workspaces.setAgentWorkspaceRoot('main', file)).toThrow('Not a folder');
  });

  it('keeps an older agent-workspaces folder only when it holds the user\'s own files', () => {
    const legacy = path.join(legacyRoot, 'main');
    fs.mkdirSync(path.join(legacy, 'memory'), { recursive: true });
    fs.mkdirSync(path.join(legacy, '.opendeskmate'), { recursive: true });
    // Only app-created entries: use the new default.
    expect(workspaces.getAgentWorkspaceRoot('main', { legacyRoot })).toBe(path.join(env.dataDir, 'workspace', 'main'));
    expect(env.stored.main).toBeUndefined();

    fs.writeFileSync(path.join(legacy, 'package.json'), '{}');
    expect(workspaces.getAgentWorkspaceRoot('main', { legacyRoot })).toBe(legacy);
    expect(env.stored.main).toBe(legacy);
  });

  it('looks for the legacy folder where older versions put it on this OS', () => {
    const expected =
      process.platform === 'win32' ? 'C:/agent-workspaces' : path.join(os.homedir(), 'agent-workspaces');
    expect(workspaces.getLegacyAgentWorkspacesRoot()).toBe(expected);
  });
});
