// @vitest-environment jsdom
/**
 * Seam tests for useBuildHistory — the single owner of the Build Mode task
 * history list (extracted from the Build.tsx god-component in migration
 * Phase 4 step 2).
 *
 * The contract these tests pin down:
 * - the initial load runs once for the active agent and not at all without one;
 * - the list refreshes live when a task completes (onTaskUpdate 'complete'),
 *   and the subscription is released on unmount;
 * - the search query and the archived filter apply to refreshes and to the
 *   derived visible list;
 * - failures surface through onError and `busy` never gets stuck.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildTaskSessionListItem } from '@accomplish/shared';
import { useBuildHistory } from '../../../../src/renderer/components/build/useBuildHistory';

function makeSession(id: string, lifecycleStatus: string): BuildTaskSessionListItem {
  return { id, lifecycleStatus } as BuildTaskSessionListItem;
}

function createAccomplishMock() {
  return {
    listBuildTaskHistorySessions: vi.fn(async () => ({ sessions: [] as BuildTaskSessionListItem[] })),
    onTaskUpdate: vi.fn(() => () => {}),
  };
}

describe('useBuildHistory', () => {
  let accomplish: ReturnType<typeof createAccomplishMock>;
  let onError: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    accomplish = createAccomplishMock();
    onError = vi.fn();
  });

  afterEach(() => {
    cleanup();
  });

  function renderHistory(activeAgentId: string | null = 'agent-1') {
    return renderHook(() => useBuildHistory({ accomplish, activeAgentId, onError }));
  }

  describe('initial state', () => {
    it('starts empty, idle, with no filters', async () => {
      // Act
      const { result } = renderHistory();
      await act(async () => {});

      // Assert
      expect(result.current.historyQuery).toBe('');
      expect(result.current.historyArchivedOnly).toBe(false);
      expect(result.current.historyBusy).toBe(false);
      expect(result.current.historySessions).toEqual([]);
      expect(result.current.visibleHistorySessions).toEqual([]);
    });
  });

  describe('initial load', () => {
    it('loads sessions for the active agent on mount', async () => {
      // Arrange
      accomplish.listBuildTaskHistorySessions.mockResolvedValue({ sessions: [makeSession('s1', 'completed')] });

      // Act
      const { result } = renderHistory();
      await act(async () => {});

      // Assert
      expect(accomplish.listBuildTaskHistorySessions).toHaveBeenCalledWith({
        agentId: 'agent-1',
        includeArchived: true,
        limit: 80,
      });
      expect(result.current.historySessions).toHaveLength(1);
      expect(result.current.visibleHistorySessions).toHaveLength(1);
    });

    it('does not load when there is no active agent', async () => {
      // Act
      renderHistory(null);
      await act(async () => {});

      // Assert
      expect(accomplish.listBuildTaskHistorySessions).not.toHaveBeenCalled();
    });

    it('normalizes a missing sessions array to []', async () => {
      // Arrange
      accomplish.listBuildTaskHistorySessions.mockResolvedValue({});

      // Act
      const { result } = renderHistory();
      await act(async () => {});

      // Assert
      expect(result.current.historySessions).toEqual([]);
    });

    it('reports load failures through onError', async () => {
      // Arrange
      accomplish.listBuildTaskHistorySessions.mockRejectedValue(new Error('boom'));

      // Act
      const { result } = renderHistory();
      await act(async () => {});

      // Assert
      expect(onError).toHaveBeenCalledWith('boom');
      expect(result.current.historySessions).toEqual([]);
    });
  });

  describe('refreshHistorySessions()', () => {
    it('passes the current query, with empty collapsing to undefined', async () => {
      // Act
      const { result } = renderHistory();
      await act(async () => {});
      accomplish.listBuildTaskHistorySessions.mockClear();

      await act(async () => {
        await result.current.refreshHistorySessions();
      });

      // Assert
      expect(accomplish.listBuildTaskHistorySessions).toHaveBeenLastCalledWith({
        agentId: 'agent-1',
        query: undefined,
        includeArchived: true,
        limit: 80,
      });

      // Act
      act(() => {
        result.current.setHistoryQuery('build 2');
      });
      await act(async () => {
        await result.current.refreshHistorySessions();
      });

      // Assert
      expect(accomplish.listBuildTaskHistorySessions).toHaveBeenLastCalledWith({
        agentId: 'agent-1',
        query: 'build 2',
        includeArchived: true,
        limit: 80,
      });
    });

    it('does nothing when there is no active agent', async () => {
      // Act
      const { result } = renderHistory(null);
      await act(async () => {
        await result.current.refreshHistorySessions();
      });

      // Assert
      expect(accomplish.listBuildTaskHistorySessions).not.toHaveBeenCalled();
    });

    it('flips busy while a refresh is in flight and clears it afterwards', async () => {
      // Arrange
      let resolveList: ((value: { sessions: BuildTaskSessionListItem[] }) => void) | null = null;
      accomplish.listBuildTaskHistorySessions.mockImplementation(
        () => new Promise((resolve) => { resolveList = resolve; })
      );
      const { result } = renderHistory();
      await act(async () => {});
      // The initial load does not set busy; only explicit refreshes do.
      expect(result.current.historyBusy).toBe(false);

      // Act
      let refreshPromise: Promise<void> | null = null;
      act(() => {
        refreshPromise = result.current.refreshHistorySessions();
      });
      expect(result.current.historyBusy).toBe(true);

      await act(async () => {
        resolveList?.({ sessions: [] });
        await refreshPromise;
      });

      // Assert
      expect(result.current.historyBusy).toBe(false);
    });

    it('stringifies non-Error failures', async () => {
      // Arrange
      accomplish.listBuildTaskHistorySessions.mockRejectedValue('oops');

      // Act
      renderHistory();
      await act(async () => {});

      // Assert
      expect(onError).toHaveBeenCalledWith('oops');
    });
  });

  describe('live refresh on task completion', () => {
    it('subscribes once and refreshes on a complete event', async () => {
      // Act
      const { result } = renderHistory();
      await act(async () => {});

      // Assert
      expect(accomplish.onTaskUpdate).toHaveBeenCalledTimes(1);
      accomplish.listBuildTaskHistorySessions.mockClear();

      // Act
      const onTaskUpdateCallback = accomplish.onTaskUpdate.mock.calls[0][0] as (event: { type?: string }) => void;
      await act(async () => {
        onTaskUpdateCallback({ type: 'complete' });
      });

      // Assert
      expect(accomplish.listBuildTaskHistorySessions).toHaveBeenCalledTimes(1);
      expect(result.current.historyBusy).toBe(false);
    });

    it('ignores non-complete task events', async () => {
      // Act
      renderHistory();
      await act(async () => {});
      accomplish.listBuildTaskHistorySessions.mockClear();

      const onTaskUpdateCallback = accomplish.onTaskUpdate.mock.calls[0][0] as (event: { type?: string }) => void;
      await act(async () => {
        onTaskUpdateCallback({ type: 'update' });
      });

      // Assert
      expect(accomplish.listBuildTaskHistorySessions).not.toHaveBeenCalled();
    });

    it('unsubscribes on unmount', async () => {
      // Arrange
      const unsubscribe = vi.fn();
      accomplish.onTaskUpdate.mockReturnValue(unsubscribe);

      // Act
      const { unmount } = renderHistory();
      await act(async () => {});
      unmount();

      // Assert
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
  });

  describe('visibleHistorySessions', () => {
    it('filters to archived sessions when archivedOnly is set', async () => {
      // Arrange
      accomplish.listBuildTaskHistorySessions.mockResolvedValue({
        sessions: [makeSession('s1', 'completed'), makeSession('s2', 'archived'), makeSession('s3', 'archived')],
      });

      // Act
      const { result } = renderHistory();
      await act(async () => {});

      // Assert
      expect(result.current.visibleHistorySessions).toHaveLength(3);

      act(() => {
        result.current.setHistoryArchivedOnly(true);
      });
      expect(result.current.visibleHistorySessions.map((session) => session.id)).toEqual(['s2', 's3']);

      act(() => {
        result.current.setHistoryArchivedOnly(false);
      });
      expect(result.current.visibleHistorySessions).toHaveLength(3);
    });
  });
});