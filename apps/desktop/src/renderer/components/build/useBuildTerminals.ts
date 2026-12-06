import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BuildTerminalSessionSummary, BuildTerminalSnapshot } from '@accomplish/shared';
import { useVisiblePolling } from '../../hooks/useVisiblePolling';

interface BuildTerminalsApi {
  getBuildTerminalSnapshot(input: { agentId: string }): Promise<BuildTerminalSnapshot>;
  createBuildTerminalSession(input: {
    agentId: string;
    workspaceRelativePath: string;
    splitFromSessionId?: string;
  }): Promise<BuildTerminalSnapshot>;
  setBuildTerminalActiveSession(input: { agentId: string; sessionId: string }): Promise<BuildTerminalSnapshot>;
  clearBuildTerminalSession(input: { agentId: string; sessionId: string }): Promise<unknown>;
  interruptBuildTerminalSession(input: { agentId: string; sessionId: string }): Promise<unknown>;
  closeBuildTerminalSession(input: { agentId: string; sessionId: string }): Promise<BuildTerminalSnapshot>;
}

function areBuildTerminalSnapshotsEquivalent(a: BuildTerminalSnapshot | null, b: BuildTerminalSnapshot | null): boolean {
  if (a === b) return true;
  if (!a || !b) return !a && !b;
  if (a.agentId !== b.agentId || a.activeSessionId !== b.activeSessionId || a.sessions.length !== b.sessions.length) {
    return false;
  }
  return a.sessions.every((session, index) => {
    const other = b.sessions[index];
    return session.id === other?.id
      && session.title === other?.title
      && session.shellLabel === other?.shellLabel
      && session.cwd === other?.cwd
      && session.workspaceRelativePath === other?.workspaceRelativePath
      && session.running === other?.running
      && session.pid === other?.pid;
  });
}

/**
 * Single owner of Build Mode terminal sessions (migration Phase 4 step 3).
 *
 * Previously the snapshot state, pane ids, request-race guard, refresh/ensure/
 * activate/clear/interrupt/close actions, the ensure-on-visible effect and the
 * 2s polling were scattered through the Build.tsx god-component. This hook owns
 * one source of truth for terminal sessions; the zombie-terminal defect class
 * is fixed main-side (task-lifecycle-effects closes sessions on completion) and
 * this keeps the renderer's mirror consistent.
 */
export function useBuildTerminals(options: {
  accomplish: BuildTerminalsApi;
  activeAgentId: string | null;
  workspaceRelativePath: string;
  terminalSectionHidden: boolean;
  presetsLoaded: boolean;
  workspacePathReady: boolean;
  onError: (message: string) => void;
}) {
  const {
    accomplish,
    activeAgentId,
    workspaceRelativePath,
    terminalSectionHidden,
    presetsLoaded,
    workspacePathReady,
    onError,
  } = options;

  const [terminalSnapshot, setTerminalSnapshot] = useState<BuildTerminalSnapshot | null>(null);
  const [terminalPaneSessionIds, setTerminalPaneSessionIds] = useState<string[]>([]);
  const terminalSnapshotRequestIdRef = useRef(0);

  const activeTerminalSession = useMemo(
    () => terminalSnapshot?.sessions.find((session) => session.id === terminalSnapshot.activeSessionId) || null,
    [terminalSnapshot]
  );
  const terminalPaneSessions = useMemo(() => {
    const sessions = terminalSnapshot?.sessions || [];
    const byId = new Map(sessions.map((session) => [session.id, session]));
    const resolved = terminalPaneSessionIds
      .map((sessionId) => byId.get(sessionId) || null)
      .filter((session): session is BuildTerminalSessionSummary => Boolean(session));
    return resolved;
  }, [terminalPaneSessionIds, terminalSnapshot?.sessions]);

  const refreshTerminalSnapshot = useCallback(async () => {
    if (!activeAgentId) return null;
    const requestId = ++terminalSnapshotRequestIdRef.current;
    try {
      const next = await accomplish.getBuildTerminalSnapshot({ agentId: activeAgentId });
      if (requestId !== terminalSnapshotRequestIdRef.current) {
        return next;
      }
      setTerminalSnapshot((current) => (areBuildTerminalSnapshotsEquivalent(current, next) ? current : next));
      return next;
    } catch {
      return null;
    }
  }, [accomplish, activeAgentId]);

  const ensureBuildTerminalSession = useCallback(async (splitFromSessionId?: string) => {
    if (!activeAgentId) return null;
    const requestId = ++terminalSnapshotRequestIdRef.current;
    try {
      const next = await accomplish.createBuildTerminalSession({
        agentId: activeAgentId,
        workspaceRelativePath,
        splitFromSessionId,
      });
      if (requestId !== terminalSnapshotRequestIdRef.current) {
        return next;
      }
      setTerminalSnapshot((current) => (areBuildTerminalSnapshotsEquivalent(current, next) ? current : next));
      return next;
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, [accomplish, activeAgentId, workspaceRelativePath, onError]);

  const activateBuildTerminalSession = useCallback(async (sessionId: string) => {
    if (!activeAgentId) return;
    const requestId = ++terminalSnapshotRequestIdRef.current;
    try {
      const next = await accomplish.setBuildTerminalActiveSession({ agentId: activeAgentId, sessionId });
      if (requestId !== terminalSnapshotRequestIdRef.current) {
        return;
      }
      setTerminalSnapshot((current) => (areBuildTerminalSnapshotsEquivalent(current, next) ? current : next));
      setTerminalPaneSessionIds((current) => (current.includes(sessionId) ? current : [sessionId]));
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }, [accomplish, activeAgentId, onError]);

  const createBuildTerminalTab = useCallback(async (splitFromSessionId?: string) => {
    const next = await ensureBuildTerminalSession(splitFromSessionId);
    if (!next?.activeSessionId) return;
    if (splitFromSessionId) {
      setTerminalPaneSessionIds((current) => {
        const base = current.length > 0 ? current.filter((id) => id !== next.activeSessionId) : [splitFromSessionId];
        const withoutSource = base.filter((id) => id !== splitFromSessionId);
        return [splitFromSessionId, ...withoutSource, next.activeSessionId].filter((id): id is string => Boolean(id));
      });
      return;
    }
    setTerminalPaneSessionIds([next.activeSessionId]);
  }, [ensureBuildTerminalSession]);

  const clearActiveBuildTerminal = useCallback(async () => {
    if (!activeAgentId || !activeTerminalSession) return;
    try {
      await accomplish.clearBuildTerminalSession({
        agentId: activeAgentId,
        sessionId: activeTerminalSession.id,
      });
      await refreshTerminalSnapshot();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }, [accomplish, activeAgentId, activeTerminalSession, refreshTerminalSnapshot, onError]);

  const interruptActiveBuildTerminal = useCallback(async () => {
    if (!activeAgentId || !activeTerminalSession) return;
    try {
      await accomplish.interruptBuildTerminalSession({
        agentId: activeAgentId,
        sessionId: activeTerminalSession.id,
      });
      await refreshTerminalSnapshot();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }, [accomplish, activeAgentId, activeTerminalSession, refreshTerminalSnapshot, onError]);

  const closeActiveBuildTerminal = useCallback(async () => {
    if (!activeAgentId || !activeTerminalSession) return;
    const requestId = ++terminalSnapshotRequestIdRef.current;
    try {
      const next = await accomplish.closeBuildTerminalSession({
        agentId: activeAgentId,
        sessionId: activeTerminalSession.id,
      });
      if (requestId !== terminalSnapshotRequestIdRef.current) {
        return;
      }
      setTerminalSnapshot((current) => (areBuildTerminalSnapshotsEquivalent(current, next) ? current : next));
      setTerminalPaneSessionIds((current) => current.filter((sessionId) => sessionId !== activeTerminalSession.id));
      if (next.sessions.length === 0) {
        await createBuildTerminalTab();
      } else if (!terminalPaneSessionIds.some((sessionId) => sessionId !== activeTerminalSession.id)) {
        const fallbackSessionId = next.activeSessionId || next.sessions[0]?.id || null;
        if (fallbackSessionId) {
          setTerminalPaneSessionIds([fallbackSessionId]);
        }
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }, [accomplish, activeAgentId, activeTerminalSession, createBuildTerminalTab, terminalPaneSessionIds, onError]);

  // Ensure a session exists when the terminal section becomes visible.
  useEffect(() => {
    if (!activeAgentId) return;
    if (!presetsLoaded || !workspacePathReady || terminalSectionHidden) return;
    let cancelled = false;
    let secondFrame = 0;
    // Let the workspace paint before starting a native shell process.
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        void (async () => {
          const next = await refreshTerminalSnapshot();
          if (cancelled) return;
          if (!next || next.sessions.length === 0) {
            await ensureBuildTerminalSession();
          }
        })();
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(secondFrame);
    };
  }, [activeAgentId, ensureBuildTerminalSession, presetsLoaded, refreshTerminalSnapshot, terminalSectionHidden, workspacePathReady, workspaceRelativePath]);

  useVisiblePolling(refreshTerminalSnapshot, 2000, !terminalSectionHidden);

  // Keep pane ids consistent with the snapshot (prune dead sessions, fall back
  // to the active one).
  useEffect(() => {
    const sessions = terminalSnapshot?.sessions || [];
    if (sessions.length === 0) {
      setTerminalPaneSessionIds([]);
      return;
    }

    const activeSessionId = terminalSnapshot?.activeSessionId || sessions[0]?.id || null;
    setTerminalPaneSessionIds((current) => {
      const availableIds = new Set(sessions.map((session) => session.id));
      const next = current.filter((sessionId) => availableIds.has(sessionId));
      if (next.length > 0) {
        return next;
      }
      return activeSessionId ? [activeSessionId] : [sessions[0].id];
    });
  }, [terminalSnapshot]);

  return {
    terminalSnapshot,
    activeTerminalSession,
    terminalPaneSessions,
    activateBuildTerminalSession,
    createBuildTerminalTab,
    clearActiveBuildTerminal,
    interruptActiveBuildTerminal,
    closeActiveBuildTerminal,
  };
}