import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BuildTaskSessionListItem } from '@accomplish/shared';

interface BuildHistoryApi {
  listBuildTaskHistorySessions(input: {
    agentId: string;
    query?: string;
    includeArchived: boolean;
    limit: number;
  }): Promise<{ sessions?: BuildTaskSessionListItem[] }>;
  onTaskUpdate(callback: (event: { type?: string }) => void): () => void;
}

/**
 * Single owner of the Build task history list (migration Phase 4 step 2).
 *
 * Previously the list state, the refresh callback, the completion subscription
 * and the initial load were scattered through the Build.tsx god-component, and
 * the list was pull-only between explicit refreshes — chat-tab tasks could
 * complete without the Build history ever noticing. This hook owns one source
 * of truth: initial load, live refresh on task completion, search/archive
 * filtering, and the derived visible list.
 */
export function useBuildHistory(options: {
  accomplish: BuildHistoryApi;
  activeAgentId: string | null;
  onError: (message: string) => void;
}) {
  const { accomplish, activeAgentId, onError } = options;

  const [historyQuery, setHistoryQuery] = useState('');
  const [historyArchivedOnly, setHistoryArchivedOnly] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historySessions, setHistorySessions] = useState<BuildTaskSessionListItem[]>([]);

  const refreshHistorySessions = useCallback(async (query?: string) => {
    if (!activeAgentId) return;
    setHistoryBusy(true);
    try {
      const result = await accomplish.listBuildTaskHistorySessions({
        agentId: activeAgentId,
        query: (query ?? historyQuery) || undefined,
        includeArchived: true,
        limit: 80,
      });
      setHistorySessions(result.sessions || []);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setHistoryBusy(false);
    }
  }, [accomplish, activeAgentId, historyQuery, onError]);

  // Task-lifecycle contract: refresh the history list live when any task
  // completes, instead of relying on page-local polling alone.
  useEffect(() => {
    if (!activeAgentId) return;
    const unsubscribe = accomplish.onTaskUpdate((event) => {
      if (event?.type === 'complete') {
        void refreshHistorySessions();
      }
    });
    return unsubscribe;
  }, [accomplish, activeAgentId, refreshHistorySessions]);

  // Initial load (previously inline in the Build.tsx mount effect).
  useEffect(() => {
    if (!activeAgentId) return;
    let cancelled = false;
    void accomplish.listBuildTaskHistorySessions({
      agentId: activeAgentId,
      includeArchived: true,
      limit: 80,
    })
      .then((result) => {
        if (!cancelled) setHistorySessions(result.sessions || []);
      })
      .catch((err) => {
        if (!cancelled) onError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [accomplish, activeAgentId, onError]);

  const visibleHistorySessions = useMemo(() => (
    historyArchivedOnly
      ? historySessions.filter((session) => session.lifecycleStatus === 'archived')
      : historySessions
  ), [historyArchivedOnly, historySessions]);

  return {
    historyQuery,
    setHistoryQuery,
    historyArchivedOnly,
    setHistoryArchivedOnly,
    historyBusy,
    historySessions,
    setHistorySessions,
    visibleHistorySessions,
    refreshHistorySessions,
  };
}