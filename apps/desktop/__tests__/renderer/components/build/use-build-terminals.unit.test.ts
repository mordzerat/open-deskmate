// @vitest-environment jsdom
/**
 * Seam tests for useBuildTerminals — the single owner of Build Mode terminal
 * sessions (extracted from the Build.tsx god-component in migration Phase 4
 * step 3).
 *
 * The contract these tests pin down:
 * - a session is ensured only when the terminal section is actually visible,
 *   presets are loaded and the workspace path is ready;
 * - tab actions (create/split/activate/clear/interrupt/close) call the IPC API
 *   with the active agent and keep pane ids consistent with the snapshot;
 * - polling keeps the snapshot fresh while visible and stays quiet when hidden;
 * - failures surface through onError, and closing the last session auto-creates
 *   a replacement tab.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildTerminalSessionSummary, BuildTerminalSnapshot } from '@accomplish/shared';
import { useBuildTerminals } from '../../../../src/renderer/components/build/useBuildTerminals';

type TerminalsOptions = Parameters<typeof useBuildTerminals>[0];

function makeSession(id: string, overrides: Partial<BuildTerminalSessionSummary> = {}): BuildTerminalSessionSummary {
  return {
    id,
    title: `Tab ${id}`,
    shellLabel: 'powershell',
    cwd: 'C:\\work',
    workspaceRelativePath: 'rel/ws',
    running: false,
    pid: 1000 + Number(id.replace(/\D/g, '') || '0'),
    ...overrides,
  } as BuildTerminalSessionSummary;
}

function makeSnapshot(
  agentId: string,
  activeSessionId: string | null,
  sessions: BuildTerminalSessionSummary[] = []
): BuildTerminalSnapshot {
  return { agentId, activeSessionId, sessions } as BuildTerminalSnapshot;
}

function createAccomplishMock() {
  return {
    getBuildTerminalSnapshot: vi.fn(async () => makeSnapshot('agent-1', 's1', [makeSession('s1')])),
    createBuildTerminalSession: vi.fn(async () => makeSnapshot('agent-1', 's2', [makeSession('s1'), makeSession('s2')])),
    setBuildTerminalActiveSession: vi.fn(async (input: { sessionId: string }) =>
      makeSnapshot('agent-1', input.sessionId, [makeSession('s1'), makeSession('s2')])),
    clearBuildTerminalSession: vi.fn(async () => ({})),
    interruptBuildTerminalSession: vi.fn(async () => ({})),
    closeBuildTerminalSession: vi.fn(async () => makeSnapshot('agent-1', 's2', [makeSession('s2')])),
  };
}

describe('useBuildTerminals', () => {
  let accomplish: ReturnType<typeof createAccomplishMock>;
  let onError: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      setTimeout(() => callback(0), 0) as unknown as number);
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => clearTimeout(handle));
    accomplish = createAccomplishMock();
    onError = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function renderTerminals(overrides: Partial<TerminalsOptions> = {}) {
    const options: TerminalsOptions = {
      accomplish,
      activeAgentId: 'agent-1',
      workspaceRelativePath: 'rel/ws',
      terminalSectionHidden: false,
      presetsLoaded: true,
      workspacePathReady: true,
      onError,
      ...overrides,
    };
    return renderHook(() => useBuildTerminals(options));
  }

  /** Flush the ensure effect's two requestAnimationFrame hops and pending promises. */
  async function flushEnsure() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
  }

  describe('ensure-on-visible', () => {
    it('fetches the snapshot once the section is visible and ready', async () => {
      // Act
      const { result } = renderTerminals();
      await flushEnsure();

      // Assert
      expect(accomplish.getBuildTerminalSnapshot).toHaveBeenCalledTimes(1);
      expect(accomplish.getBuildTerminalSnapshot).toHaveBeenCalledWith({ agentId: 'agent-1' });
      expect(result.current.terminalSnapshot?.sessions).toHaveLength(1);
      expect(result.current.activeTerminalSession?.id).toBe('s1');
    });

    it.each([
      ['the section is hidden', { terminalSectionHidden: true }],
      ['presets are not loaded', { presetsLoaded: false }],
      ['the workspace path is not ready', { workspacePathReady: false }],
      ['there is no active agent', { activeAgentId: null }],
    ])('does not fetch when %s', async (_label, overrides) => {
      // Act
      renderTerminals(overrides as Partial<TerminalsOptions>);
      await flushEnsure();

      // Assert
      expect(accomplish.getBuildTerminalSnapshot).not.toHaveBeenCalled();
      expect(accomplish.createBuildTerminalSession).not.toHaveBeenCalled();
    });

    it('creates a session when the snapshot is empty', async () => {
      // Arrange
      accomplish.getBuildTerminalSnapshot.mockResolvedValue(makeSnapshot('agent-1', null, []));

      // Act
      const { result } = renderTerminals();
      await flushEnsure();

      // Assert
      expect(accomplish.createBuildTerminalSession).toHaveBeenCalledWith({
        agentId: 'agent-1',
        workspaceRelativePath: 'rel/ws',
        splitFromSessionId: undefined,
      });
      expect(result.current.terminalSnapshot?.sessions).toHaveLength(2);
    });
  });

  describe('polling', () => {
    it('refreshes on the 2s interval while visible', async () => {
      // Act
      renderTerminals();
      await flushEnsure();
      expect(accomplish.getBuildTerminalSnapshot).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });

      // Assert
      expect(accomplish.getBuildTerminalSnapshot.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    it('does not poll while the section is hidden', async () => {
      // Act
      renderTerminals({ terminalSectionHidden: true });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      // Assert
      expect(accomplish.getBuildTerminalSnapshot).not.toHaveBeenCalled();
    });
  });

  describe('tab actions', () => {
    it('activateBuildTerminalSession switches the active session and the pane', async () => {
      // Act
      const { result } = renderTerminals();
      await flushEnsure();
      await act(async () => {
        await result.current.activateBuildTerminalSession('s2');
      });

      // Assert
      expect(accomplish.setBuildTerminalActiveSession).toHaveBeenCalledWith({ agentId: 'agent-1', sessionId: 's2' });
      expect(result.current.terminalSnapshot?.activeSessionId).toBe('s2');
      expect(result.current.activeTerminalSession?.id).toBe('s2');
      expect(result.current.terminalPaneSessions.map((session) => session.id)).toEqual(['s2']);
    });

    it('activate reports failures through onError', async () => {
      // Arrange
      accomplish.setBuildTerminalActiveSession.mockRejectedValue(new Error('nope'));

      // Act
      const { result } = renderTerminals();
      await flushEnsure();
      await act(async () => {
        await result.current.activateBuildTerminalSession('s2');
      });

      // Assert
      expect(onError).toHaveBeenCalledWith('nope');
    });

    it('createBuildTerminalTab adds a pane for the new session', async () => {
      // Act
      const { result } = renderTerminals();
      await flushEnsure();
      await act(async () => {
        await result.current.createBuildTerminalTab();
      });

      // Assert
      expect(accomplish.createBuildTerminalSession).toHaveBeenLastCalledWith({
        agentId: 'agent-1',
        workspaceRelativePath: 'rel/ws',
        splitFromSessionId: undefined,
      });
      expect(result.current.terminalPaneSessions.map((session) => session.id)).toContain('s2');
    });

    it('createBuildTerminalTab with splitFromSessionId keeps the source pane first', async () => {
      // Arrange
      accomplish.getBuildTerminalSnapshot.mockResolvedValue(makeSnapshot('agent-1', 's1', [makeSession('s1')]));

      // Act
      const { result } = renderTerminals();
      await flushEnsure();
      await act(async () => {
        await result.current.createBuildTerminalTab('s1');
      });

      // Assert
      expect(accomplish.createBuildTerminalSession).toHaveBeenCalledWith({
        agentId: 'agent-1',
        workspaceRelativePath: 'rel/ws',
        splitFromSessionId: 's1',
      });
      expect(result.current.terminalPaneSessions.map((session) => session.id)[0]).toBe('s1');
    });

    it('clear and interrupt act on the active session', async () => {
      // Act
      const { result } = renderTerminals();
      await flushEnsure();
      await act(async () => {
        await result.current.clearActiveBuildTerminal();
      });
      await act(async () => {
        await result.current.interruptActiveBuildTerminal();
      });

      // Assert
      expect(accomplish.clearBuildTerminalSession).toHaveBeenCalledWith({ agentId: 'agent-1', sessionId: 's1' });
      expect(accomplish.interruptBuildTerminalSession).toHaveBeenCalledWith({ agentId: 'agent-1', sessionId: 's1' });
    });

    it('clear and interrupt are no-ops without an active session', async () => {
      // Arrange
      accomplish.getBuildTerminalSnapshot.mockResolvedValue(makeSnapshot('agent-1', null, []));
      accomplish.createBuildTerminalSession.mockResolvedValue(makeSnapshot('agent-1', null, []));

      // Act
      const { result } = renderTerminals();
      await flushEnsure();
      await act(async () => {
        await result.current.clearActiveBuildTerminal();
        await result.current.interruptActiveBuildTerminal();
      });

      // Assert
      expect(accomplish.clearBuildTerminalSession).not.toHaveBeenCalled();
      expect(accomplish.interruptBuildTerminalSession).not.toHaveBeenCalled();
    });

    it('closeBuildTerminalTab removes the pane and auto-creates a tab when the result is empty', async () => {
      // Arrange
      accomplish.getBuildTerminalSnapshot.mockResolvedValue(makeSnapshot('agent-1', 's1', [makeSession('s1')]));
      accomplish.closeBuildTerminalSession.mockResolvedValue(makeSnapshot('agent-1', null, []));
      accomplish.createBuildTerminalSession.mockResolvedValue(makeSnapshot('agent-1', 's9', [makeSession('s9')]));

      // Act
      const { result } = renderTerminals();
      await flushEnsure();
      await act(async () => {
        await result.current.closeActiveBuildTerminal();
      });

      // Assert
      expect(accomplish.closeBuildTerminalSession).toHaveBeenCalledWith({ agentId: 'agent-1', sessionId: 's1' });
      expect(accomplish.createBuildTerminalSession).toHaveBeenCalled();
      expect(result.current.terminalSnapshot?.sessions.map((session) => session.id)).toEqual(['s9']);
    });
  });

  describe('snapshot equivalence', () => {
    it('keeps the current snapshot reference when an equivalent snapshot arrives', async () => {
      // Arrange
      const snapA = makeSnapshot('agent-1', 's1', [makeSession('s1')]);
      const snapADeepCopy = makeSnapshot('agent-1', 's1', [makeSession('s1')]);
      accomplish.getBuildTerminalSnapshot.mockResolvedValueOnce(snapA).mockResolvedValue(snapADeepCopy);

      // Act
      const { result } = renderTerminals();
      await flushEnsure();
      expect(result.current.terminalSnapshot).toBe(snapA);

      // The polling refresh returns a deep-equal snapshot; the reference must not change.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });

      // Assert
      expect(result.current.terminalSnapshot).toBe(snapA);
    });
  });
});