// @vitest-environment jsdom
/**
 * Seam tests for useBuildSections — the single owner of Build Mode section
 * visibility and hidden-section locks (extracted from the Build.tsx
 * god-component in migration Phase 4).
 *
 * The contract these tests pin down:
 * - showing a section always clears that section's hidden-lock, so "Show
 *   tools" can never be a no-op for a locked section;
 * - showAllBuildSections is the single "reveal everything" writer and clears
 *   every lock;
 * - the derived operator-only flags only flip when ALL five sections (and
 *   ALL five locks) line up.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, test } from 'vitest';
import {
  BUILD_SECTION_KEYS,
  useBuildSections,
  type BuildSectionKey,
} from '../../../../src/renderer/components/build/useBuildSections';

type SectionsApi = ReturnType<typeof useBuildSections>;

type SectionVisibilityField =
  | 'leftPanelCollapsed'
  | 'runtimePreviewSectionHidden'
  | 'terminalSectionHidden'
  | 'runtimeLogsSectionHidden'
  | 'diffSectionHidden';

const VISIBILITY_FIELD_BY_SECTION: Record<BuildSectionKey, SectionVisibilityField> = {
  workspace: 'leftPanelCollapsed',
  runtimePreview: 'runtimePreviewSectionHidden',
  terminal: 'terminalSectionHidden',
  runtimeLogs: 'runtimeLogsSectionHidden',
  diff: 'diffSectionHidden',
};

const DISPLAY_NAME_BY_SECTION: Record<BuildSectionKey, string> = {
  workspace: 'Project & Workspace',
  runtimePreview: 'Runtime Preview',
  terminal: 'Terminal',
  runtimeLogs: 'Runtime Logs',
  diff: 'Changes & Git',
};

function renderSections() {
  return renderHook(() => useBuildSections());
}

function expectAllSectionsVisible(api: SectionsApi) {
  expect(api.leftPanelCollapsed).toBe(false);
  expect(api.runtimePreviewSectionHidden).toBe(false);
  expect(api.terminalSectionHidden).toBe(false);
  expect(api.runtimeLogsSectionHidden).toBe(false);
  expect(api.diffSectionHidden).toBe(false);
  expect(api.hiddenBuildSections).toEqual([]);
}

describe('useBuildSections', () => {
  afterEach(() => {
    cleanup();
  });

  describe('initial state', () => {
    it('starts with every section visible and no locks', () => {
      // Act
      const { result } = renderSections();

      // Assert
      expectAllSectionsVisible(result.current);
      expect(result.current.hiddenSectionLocks).toEqual({});
      expect(result.current.aiBuildOperatorOnlyActive).toBe(false);
      expect(result.current.aiBuildOperatorOnlyLocked).toBe(false);
    });
  });

  describe('setBuildSectionHidden()', () => {
    test.each(BUILD_SECTION_KEYS)('hides "%s" and lists it in hiddenBuildSections', (section) => {
      // Arrange
      const { result } = renderSections();

      // Act
      act(() => {
        result.current.setBuildSectionHidden(section, true);
      });

      // Assert
      expect(result.current[VISIBILITY_FIELD_BY_SECTION[section]]).toBe(true);
      expect(result.current.hiddenBuildSections).toContain(DISPLAY_NAME_BY_SECTION[section]);
    });

    test.each(BUILD_SECTION_KEYS)('shows "%s" again and removes it from hiddenBuildSections', (section) => {
      // Arrange
      const { result } = renderSections();
      act(() => {
        result.current.setBuildSectionHidden(section, true);
      });

      // Act
      act(() => {
        result.current.setBuildSectionHidden(section, false);
      });

      // Assert
      expect(result.current[VISIBILITY_FIELD_BY_SECTION[section]]).toBe(false);
      expect(result.current.hiddenBuildSections).not.toContain(DISPLAY_NAME_BY_SECTION[section]);
    });

    it('clears only the shown section\'s lock so "Show tools" is never a no-op', () => {
      // Arrange — lock two sections (locking also hides them)
      const { result } = renderSections();
      act(() => {
        result.current.toggleHiddenSectionLock('terminal');
      });
      act(() => {
        result.current.toggleHiddenSectionLock('diff');
      });
      expect(result.current.hiddenSectionLocks).toEqual({ terminal: true, diff: true });

      // Act — show the terminal section through the action path
      act(() => {
        result.current.setBuildSectionHidden('terminal', false);
      });

      // Assert
      expect(result.current.terminalSectionHidden).toBe(false);
      expect(result.current.hiddenSectionLocks).toEqual({ diff: true });
    });

    it('keeps locks when hiding a section', () => {
      // Arrange
      const { result } = renderSections();
      act(() => {
        result.current.toggleHiddenSectionLock('diff');
      });

      // Act
      act(() => {
        result.current.setBuildSectionHidden('terminal', true);
      });

      // Assert
      expect(result.current.hiddenSectionLocks).toEqual({ diff: true });
    });

    it('does not churn the lock map when showing a section that was never locked', () => {
      // Arrange
      const { result } = renderSections();
      const locksBefore = result.current.hiddenSectionLocks;

      // Act
      act(() => {
        result.current.setBuildSectionHidden('terminal', false);
      });

      // Assert — the lock-clearing updater bails out with the same object
      expect(result.current.hiddenSectionLocks).toBe(locksBefore);
    });
  });

  describe('toggleHiddenSectionLock()', () => {
    it('hides and locks the section on the first toggle', () => {
      // Arrange
      const { result } = renderSections();

      // Act
      act(() => {
        result.current.toggleHiddenSectionLock('runtimeLogs');
      });

      // Assert
      expect(result.current.runtimeLogsSectionHidden).toBe(true);
      expect(result.current.hiddenSectionLocks).toEqual({ runtimeLogs: true });
    });

    it('unlocks on the second toggle but keeps the section hidden', () => {
      // Arrange
      const { result } = renderSections();
      act(() => {
        result.current.toggleHiddenSectionLock('runtimeLogs');
      });

      // Act
      act(() => {
        result.current.toggleHiddenSectionLock('runtimeLogs');
      });

      // Assert
      expect(result.current.runtimeLogsSectionHidden).toBe(true);
      expect(result.current.hiddenSectionLocks).toEqual({});
    });

    it('tracks locks per section independently', () => {
      // Arrange
      const { result } = renderSections();
      act(() => {
        result.current.toggleHiddenSectionLock('workspace');
      });
      act(() => {
        result.current.toggleHiddenSectionLock('diff');
      });

      // Act
      act(() => {
        result.current.toggleHiddenSectionLock('workspace');
      });

      // Assert
      expect(result.current.hiddenSectionLocks).toEqual({ diff: true });
      expect(result.current.leftPanelCollapsed).toBe(true);
      expect(result.current.diffSectionHidden).toBe(true);
    });
  });

  describe('showAllBuildSections()', () => {
    it('reveals every section and clears every lock', () => {
      // Arrange — full operator lock mode hides and locks everything
      const { result } = renderSections();
      act(() => {
        result.current.toggleAiBuildOperatorOnlyLock();
      });
      expect(result.current.aiBuildOperatorOnlyLocked).toBe(true);

      // Act
      act(() => {
        result.current.showAllBuildSections();
      });

      // Assert
      expectAllSectionsVisible(result.current);
      expect(result.current.hiddenSectionLocks).toEqual({});
      expect(result.current.aiBuildOperatorOnlyActive).toBe(false);
    });

    it('clears locks even for sections that were visible', () => {
      // Arrange
      const { result } = renderSections();
      act(() => {
        result.current.setHiddenSectionLocks({ diff: true, terminal: true });
      });

      // Act
      act(() => {
        result.current.showAllBuildSections();
      });

      // Assert
      expectAllSectionsVisible(result.current);
      expect(result.current.hiddenSectionLocks).toEqual({});
    });
  });

  describe('toggleAiBuildOperatorOnly()', () => {
    it('hides every section when switching operator-only mode on', () => {
      // Arrange
      const { result } = renderSections();

      // Act
      act(() => {
        result.current.toggleAiBuildOperatorOnly();
      });

      // Assert
      BUILD_SECTION_KEYS.forEach((section) => {
        expect(result.current[VISIBILITY_FIELD_BY_SECTION[section]]).toBe(true);
      });
      expect(result.current.aiBuildOperatorOnlyActive).toBe(true);
      expect(result.current.hiddenBuildSections).toHaveLength(BUILD_SECTION_KEYS.length);
      expect(result.current.hiddenSectionLocks).toEqual({});
    });

    it('hides every section from a mixed state because operator mode was not active', () => {
      // Arrange — only two sections hidden, so operator mode is not active
      const { result } = renderSections();
      act(() => {
        result.current.setBuildSectionHidden('terminal', true);
      });
      act(() => {
        result.current.setBuildSectionHidden('diff', true);
      });

      // Act
      act(() => {
        result.current.toggleAiBuildOperatorOnly();
      });

      // Assert — the toggle hides all five sections
      BUILD_SECTION_KEYS.forEach((section) => {
        expect(result.current[VISIBILITY_FIELD_BY_SECTION[section]]).toBe(true);
      });
      expect(result.current.aiBuildOperatorOnlyActive).toBe(true);
    });

    it('shows every section and clears locks when switching operator-only mode off', () => {
      // Arrange — operator-only mode active with a lock on every section
      const { result } = renderSections();
      act(() => {
        result.current.toggleAiBuildOperatorOnlyLock();
      });

      // Act — operator mode is active, so the plain toggle reveals everything
      act(() => {
        result.current.toggleAiBuildOperatorOnly();
      });

      // Assert
      expectAllSectionsVisible(result.current);
      expect(result.current.aiBuildOperatorOnlyActive).toBe(false);
      expect(result.current.hiddenSectionLocks).toEqual({});
    });
  });

  describe('toggleAiBuildOperatorOnlyLock()', () => {
    it('hides and locks every section when switching the lock on', () => {
      // Arrange
      const { result } = renderSections();

      // Act
      act(() => {
        result.current.toggleAiBuildOperatorOnlyLock();
      });

      // Assert
      BUILD_SECTION_KEYS.forEach((section) => {
        expect(result.current[VISIBILITY_FIELD_BY_SECTION[section]]).toBe(true);
        expect(result.current.hiddenSectionLocks[section]).toBe(true);
      });
      expect(result.current.aiBuildOperatorOnlyLocked).toBe(true);
      expect(result.current.aiBuildOperatorOnlyActive).toBe(true);
    });

    it('clears all locks but keeps sections hidden when switching the lock off', () => {
      // Arrange
      const { result } = renderSections();
      act(() => {
        result.current.toggleAiBuildOperatorOnlyLock();
      });

      // Act
      act(() => {
        result.current.toggleAiBuildOperatorOnlyLock();
      });

      // Assert
      expect(result.current.hiddenSectionLocks).toEqual({});
      BUILD_SECTION_KEYS.forEach((section) => {
        expect(result.current[VISIBILITY_FIELD_BY_SECTION[section]]).toBe(true);
      });
      expect(result.current.aiBuildOperatorOnlyLocked).toBe(false);
    });

    it('is not considered locked when only some sections are locked', () => {
      // Arrange — lock four of the five sections
      const { result } = renderSections();
      (['workspace', 'runtimePreview', 'terminal', 'runtimeLogs'] as BuildSectionKey[]).forEach((section) => {
        act(() => {
          result.current.toggleHiddenSectionLock(section);
        });
      });

      // Assert
      expect(result.current.aiBuildOperatorOnlyLocked).toBe(false);
      expect(result.current.aiBuildOperatorOnlyActive).toBe(false);
    });
  });

  describe('derived values', () => {
    it('lists hidden display names in section order', () => {
      // Arrange
      const { result } = renderSections();

      // Act — hide sections out of declaration order
      act(() => {
        result.current.setBuildSectionHidden('diff', true);
      });
      act(() => {
        result.current.setBuildSectionHidden('terminal', true);
      });
      act(() => {
        result.current.setBuildSectionHidden('workspace', true);
      });

      // Assert
      expect(result.current.hiddenBuildSections).toEqual([
        'Project & Workspace',
        'Terminal',
        'Changes & Git',
      ]);
    });

    it('is not operator-only while a single section is still visible', () => {
      // Arrange
      const { result } = renderSections();

      // Act — hide every section except the diff
      BUILD_SECTION_KEYS.filter((section) => section !== 'diff').forEach((section) => {
        act(() => {
          result.current.setBuildSectionHidden(section, true);
        });
      });

      // Assert
      expect(result.current.diffSectionHidden).toBe(false);
      expect(result.current.aiBuildOperatorOnlyActive).toBe(false);
    });

    it('lets the raw setters update visibility without clearing locks (documents the writer seam)', () => {
      // Arrange — lock the terminal section through the action path
      const { result } = renderSections();
      act(() => {
        result.current.toggleHiddenSectionLock('terminal');
      });

      // Act — bypass the action path with the raw useState setter
      act(() => {
        result.current.setTerminalSectionHidden(false);
      });

      // Assert — the section shows, but its lock survives the raw write
      expect(result.current.terminalSectionHidden).toBe(false);
      expect(result.current.hiddenSectionLocks).toEqual({ terminal: true });
    });
  });
});