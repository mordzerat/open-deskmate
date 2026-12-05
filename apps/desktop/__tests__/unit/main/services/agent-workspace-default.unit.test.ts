import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mkdirSync = vi.hoisted(() => vi.fn());
vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return { ...actual, default: { ...actual, mkdirSync }, mkdirSync };
});

import {
  ensureDefaultAgentWorkspace,
  getDefaultAgentWorkspacePath,
  getDefaultAgentWorkspacesRoot,
  normalizeAgentWorkspaceId,
} from '@main/services/agent-workspace-default';

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const setPlatform = (value: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { value, configurable: true });

describe('agent-workspace-default', () => {
  afterEach(() => {
    Object.defineProperty(process, 'platform', originalPlatform);
    mkdirSync.mockClear();
  });

  it('uses C:/agent-workspaces on Windows and ~/agent-workspaces elsewhere', () => {
    setPlatform('win32');
    expect(getDefaultAgentWorkspacesRoot()).toBe('C:/agent-workspaces');

    setPlatform('linux');
    expect(getDefaultAgentWorkspacesRoot()).toBe(path.join(os.homedir(), 'agent-workspaces'));
  });

  it('normalizes agent ids the same way Build mode always has', () => {
    expect(normalizeAgentWorkspaceId('Main')).toBe('main');
    expect(normalizeAgentWorkspaceId('My Agent!!')).toBe('my-agent');
    expect(normalizeAgentWorkspaceId('--a__b--')).toBe('a__b');
    expect(normalizeAgentWorkspaceId('')).toBe('main');
    expect(normalizeAgentWorkspaceId('***')).toBe('main');
  });

  it('builds the per-agent path without touching the disk', () => {
    setPlatform('win32');
    expect(getDefaultAgentWorkspacePath('Research')).toBe(path.resolve('C:/agent-workspaces', 'research'));
    expect(mkdirSync).not.toHaveBeenCalled();
  });

  it('creates the folder when asked to ensure it', () => {
    setPlatform('win32');
    const folder = ensureDefaultAgentWorkspace('main');
    expect(folder).toBe(path.resolve('C:/agent-workspaces', 'main'));
    expect(mkdirSync).toHaveBeenCalledWith(folder, { recursive: true });
  });
});
