import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  globalRoot: null as string | null,
  agents: [{ id: 'main', name: 'Main', workspaceRoot: undefined as string | undefined }],
}));

vi.mock('@main/store/appSettings', () => ({
  getWorkspaceRoot: () => state.globalRoot,
  getActiveAgentId: () => 'main',
  setActiveAgentId: vi.fn(),
  getSelectedModel: () => null,
}));
vi.mock('@main/store/agents', () => ({
  listAgents: () => state.agents,
  getAgent: (id: string) => state.agents.find((agent) => agent.id === id),
  getDefaultAgentId: () => 'main',
  normalizeAgentIdForStore: (id: string) => id,
}));
vi.mock('@main/store/taskModelOverrides', () => ({ getTaskModelOverride: () => null }));

const ensureDefaultAgentWorkspace = vi.hoisted(() => vi.fn((agentId: string) => `/default/${agentId}`));
vi.mock('@main/services/agent-workspace-default', () => ({ ensureDefaultAgentWorkspace }));

import { getAgentContext } from '@main/services/agent-context';

describe('getAgentContext() workspace folder', () => {
  beforeEach(() => {
    state.globalRoot = null;
    state.agents = [{ id: 'main', name: 'Main', workspaceRoot: undefined }];
    ensureDefaultAgentWorkspace.mockClear();
  });

  it('falls back to the agent default folder when nothing is configured (fresh install)', () => {
    expect(getAgentContext().workspaceRoot).toBe('/default/main');
    expect(ensureDefaultAgentWorkspace).toHaveBeenCalledWith('main');
  });

  it('uses the folder chosen in Settings', () => {
    state.globalRoot = '/chosen/in/settings';
    expect(getAgentContext().workspaceRoot).toBe('/chosen/in/settings');
    expect(ensureDefaultAgentWorkspace).not.toHaveBeenCalled();
  });

  it("prefers the agent's own folder over the Settings folder", () => {
    state.globalRoot = '/chosen/in/settings';
    state.agents = [{ id: 'main', name: 'Main', workspaceRoot: '/agent/own' }];
    expect(getAgentContext().workspaceRoot).toBe('/agent/own');
  });
});
