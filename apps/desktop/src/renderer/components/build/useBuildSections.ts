import { useCallback, useMemo, useState } from 'react';

export type BuildSectionKey = 'workspace' | 'runtimePreview' | 'terminal' | 'runtimeLogs' | 'diff';
export type BuildHiddenSectionLocks = Partial<Record<BuildSectionKey, boolean>>;
export const BUILD_SECTION_KEYS: BuildSectionKey[] = ['workspace', 'runtimePreview', 'terminal', 'runtimeLogs', 'diff'];

/**
 * Single owner of Build Mode section visibility and hidden-section locks.
 *
 * Extracted from the Build.tsx god-component (migration Phase 4): previously the
 * five visibility flags, the lock map and their writers lived inline, and the
 * toolbar buttons wrote raw booleans while bypassing lock clearing — a writer
 * race that could make "Show tools" a no-op. Everything that shows, hides or
 * locks a section now goes through this hook's actions.
 */
export function useBuildSections() {
  const [leftPanelCollapsed, setLeftPanelCollapsed] = useState(false);
  const [runtimePreviewSectionHidden, setRuntimePreviewSectionHidden] = useState(false);
  const [terminalSectionHidden, setTerminalSectionHidden] = useState(false);
  const [runtimeLogsSectionHidden, setRuntimeLogsSectionHidden] = useState(false);
  const [diffSectionHidden, setDiffSectionHidden] = useState(false);
  const [hiddenSectionLocks, setHiddenSectionLocks] = useState<BuildHiddenSectionLocks>({});

  const hiddenBuildSections = useMemo(() => {
    const hidden: string[] = [];
    if (leftPanelCollapsed) hidden.push('Project & Workspace');
    if (runtimePreviewSectionHidden) hidden.push('Runtime Preview');
    if (terminalSectionHidden) hidden.push('Terminal');
    if (runtimeLogsSectionHidden) hidden.push('Runtime Logs');
    if (diffSectionHidden) hidden.push('Changes & Git');
    return hidden;
  }, [diffSectionHidden, leftPanelCollapsed, runtimeLogsSectionHidden, runtimePreviewSectionHidden, terminalSectionHidden]);

  const aiBuildOperatorOnlyActive = leftPanelCollapsed
    && runtimePreviewSectionHidden
    && terminalSectionHidden
    && runtimeLogsSectionHidden
    && diffSectionHidden;
  const aiBuildOperatorOnlyLocked = useMemo(
    () => BUILD_SECTION_KEYS.every((section) => hiddenSectionLocks[section]),
    [hiddenSectionLocks]
  );

  const setBuildSectionHidden = useCallback((section: BuildSectionKey, hidden: boolean) => {
    if (section === 'workspace') setLeftPanelCollapsed(hidden);
    if (section === 'runtimePreview') setRuntimePreviewSectionHidden(hidden);
    if (section === 'terminal') setTerminalSectionHidden(hidden);
    if (section === 'runtimeLogs') setRuntimeLogsSectionHidden(hidden);
    if (section === 'diff') setDiffSectionHidden(hidden);
    if (!hidden) {
      setHiddenSectionLocks((current) => {
        if (!current[section]) return current;
        const next = { ...current };
        delete next[section];
        return next;
      });
    }
  }, []);

  const toggleHiddenSectionLock = useCallback((section: BuildSectionKey) => {
    const isLocked = Boolean(hiddenSectionLocks[section]);
    if (!isLocked) {
      setBuildSectionHidden(section, true);
      setHiddenSectionLocks((current) => ({ ...current, [section]: true }));
      return;
    }
    setHiddenSectionLocks((current) => {
      const next = { ...current };
      delete next[section];
      return next;
    });
  }, [hiddenSectionLocks, setBuildSectionHidden]);

  // Single writer for "reveal everything": un-hides every section AND clears
  // its hidden-lock, so a click can never be a no-op for locked sections.
  const showAllBuildSections = useCallback(() => {
    setBuildSectionHidden('workspace', false);
    setBuildSectionHidden('runtimePreview', false);
    setBuildSectionHidden('terminal', false);
    setBuildSectionHidden('runtimeLogs', false);
    setBuildSectionHidden('diff', false);
  }, [setBuildSectionHidden]);

  const toggleAiBuildOperatorOnly = useCallback(() => {
    BUILD_SECTION_KEYS.forEach((section) => setBuildSectionHidden(section, !aiBuildOperatorOnlyActive));
  }, [aiBuildOperatorOnlyActive, setBuildSectionHidden]);

  const toggleAiBuildOperatorOnlyLock = useCallback(() => {
    if (aiBuildOperatorOnlyLocked) {
      setHiddenSectionLocks({});
      return;
    }
    BUILD_SECTION_KEYS.forEach((section) => setBuildSectionHidden(section, true));
    setHiddenSectionLocks(BUILD_SECTION_KEYS.reduce<BuildHiddenSectionLocks>((next, section) => {
      next[section] = true;
      return next;
    }, {}));
  }, [aiBuildOperatorOnlyLocked, setBuildSectionHidden]);

  return {
    leftPanelCollapsed,
    setLeftPanelCollapsed,
    runtimePreviewSectionHidden,
    setRuntimePreviewSectionHidden,
    terminalSectionHidden,
    setTerminalSectionHidden,
    runtimeLogsSectionHidden,
    setRuntimeLogsSectionHidden,
    diffSectionHidden,
    setDiffSectionHidden,
    hiddenSectionLocks,
    setHiddenSectionLocks,
    hiddenBuildSections,
    aiBuildOperatorOnlyActive,
    aiBuildOperatorOnlyLocked,
    setBuildSectionHidden,
    toggleHiddenSectionLock,
    showAllBuildSections,
    toggleAiBuildOperatorOnly,
    toggleAiBuildOperatorOnlyLock,
  };
}