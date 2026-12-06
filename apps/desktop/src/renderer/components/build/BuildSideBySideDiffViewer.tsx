// Side-by-side before/after diff viewer extracted from pages/Build.tsx
// (Build Operator migration: diff cluster). Row/class helpers live in
// lib/build-diff; renderDiffLine is colocated here as its only consumer.
import { Button } from '@/components/ui/button';
import {
  buildSideBySideDiffRowsFromContents,
  buildSideBySideDiffRowsFromPatchSection,
  getDiffLineClasses,
  type BuildSideBySideDiffLine,
} from '@/lib/build-diff';
import { cn } from '@/lib/utils';
import { ChevronsUpDown, Loader2, Lock } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactElement, UIEvent as ReactUIEvent } from 'react';

export interface BuildSideBySideDiffViewerProps {
  filePath?: string | null;
  beforeContent?: string;
  afterContent?: string;
  beforeUnavailableReason?: string;
  afterUnavailableReason?: string;
  beforeTruncated?: boolean;
  afterTruncated?: boolean;
  patchSection?: string;
  fullscreen?: boolean;
  loading?: boolean;
  error?: string | null;
}

/**
 * @sps
 * @what Renders a single side-by-side diff line as a numbered row.
 * @params line - the diff line to render; its kind selects the row highlight classes via getDiffLineClasses.
 * @params key - the React key for the row element.
 * @sideEffects None.
 * @returns A JSX grid row with a right-aligned line-number gutter (blank when the line has no number) and the line text in a monospace element (a space placeholder for empty text).
 */
function renderDiffLine(line: BuildSideBySideDiffLine, key: string): ReactElement {
  return (
    <div
      key={key}
      className={cn(
        'grid min-w-max grid-cols-[3.5rem_minmax(max-content,1fr)] border-l-2 text-[11px] leading-5',
        getDiffLineClasses(line)
      )}
    >
      <span className="select-none border-r border-border/40 bg-background/35 px-2 text-right font-mono text-[10px] text-muted-foreground/70">
        {line.lineNumber ?? ''}
      </span>
      <code className="px-2 font-mono whitespace-pre text-foreground">
        {line.text || ' '}
      </code>
    </div>
  );
}

/**
 * @sps
 * @what Renders a side-by-side before/after diff viewer for one changed file: synchronized scrollable panes, added/deleted line counters and a clickable minimap preview, with rows built from full file contents (LCS alignment) or from a patch section.
 * @params filePath - the file path shown in the header; falls back to a 'Select a changed file' placeholder.
 * @params beforeContent - the full original file content; when either content prop is defined, rows are computed from content instead of the patch section.
 * @params afterContent - the full updated file content.
 * @params beforeUnavailableReason - message explaining why the before content is unavailable, shown in the pane header and body.
 * @params afterUnavailableReason - message explaining why the after content is unavailable, shown in the pane header and body.
 * @params beforeTruncated - whether the before content preview was truncated.
 * @params afterTruncated - whether the after content preview was truncated.
 * @params patchSection - the single-file patch section used to build rows when full content is unavailable.
 * @params fullscreen - when true the viewer fills its container height instead of capping panes at 58vh; defaults to false.
 * @params loading - when true, a spinner is shown in the header while file content loads; defaults to false.
 * @params error - error text shown in the header, or null/undefined when there is no error.
 * @sideEffects Owns React state (scroll lock, minimap viewport); pane scroll handlers mirror scrollTop between the two panes and clear the sync flag via requestAnimationFrame. No network or storage I/O.
 * @returns The viewer's JSX element.
 */
export function BuildSideBySideDiffViewer({
  filePath,
  beforeContent,
  afterContent,
  beforeUnavailableReason,
  afterUnavailableReason,
  beforeTruncated,
  afterTruncated,
  patchSection,
  fullscreen = false,
  loading = false,
  error,
}: BuildSideBySideDiffViewerProps): ReactElement {
  const beforePaneRef = useRef<HTMLDivElement | null>(null);
  const afterPaneRef = useRef<HTMLDivElement | null>(null);
  const minimapRef = useRef<HTMLDivElement | null>(null);
  const syncingScrollRef = useRef(false);
  const [scrollLocked, setScrollLocked] = useState(true);
  const [viewport, setViewport] = useState({ top: 0, height: 100 });
  const hasFullContent = beforeContent !== undefined || afterContent !== undefined;
  const rows = useMemo(
    () => (hasFullContent
      ? buildSideBySideDiffRowsFromContents(beforeContent, afterContent)
      : buildSideBySideDiffRowsFromPatchSection(patchSection || '')),
    [afterContent, beforeContent, hasFullContent, patchSection]
  );
  const addedLines = useMemo(() => rows.filter((row) => row.after.kind === 'added').length, [rows]);
  const deletedLines = useMemo(() => rows.filter((row) => row.before.kind === 'deleted').length, [rows]);
  const minimapMarkers = useMemo(() => {
    if (rows.length === 0) return [];
    const binCount = Math.min(220, Math.max(1, rows.length));
    const bins = new Map<number, { added: boolean; deleted: boolean }>();
    rows.forEach((row, index) => {
      const added = row.after.kind === 'added';
      const deleted = row.before.kind === 'deleted';
      if (!added && !deleted) return;
      const bin = Math.min(binCount - 1, Math.floor((index / rows.length) * binCount));
      const current = bins.get(bin) || { added: false, deleted: false };
      bins.set(bin, { added: current.added || added, deleted: current.deleted || deleted });
    });
    return Array.from(bins.entries()).map(([bin, marker]) => ({
      bin,
      top: `${(bin / binCount) * 100}%`,
      height: `${Math.max(0.8, 100 / binCount)}%`,
      kind: marker.added && marker.deleted ? 'mixed' : marker.added ? 'added' : 'deleted',
    }));
  }, [rows]);

  const updateViewportFromElement = useCallback((element: HTMLDivElement) => {
    const scrollHeight = Math.max(1, element.scrollHeight);
    const clientHeight = Math.max(1, element.clientHeight);
    if (scrollHeight <= clientHeight) {
      setViewport((current) => (current.top === 0 && current.height === 100 ? current : { top: 0, height: 100 }));
      return;
    }
    const height = Math.max(7, Math.min(100, (clientHeight / scrollHeight) * 100));
    const scrollable = Math.max(1, scrollHeight - clientHeight);
    const top = Math.min(100 - height, (element.scrollTop / scrollable) * (100 - height));
    setViewport((current) => (
      Math.abs(current.top - top) < 0.3 && Math.abs(current.height - height) < 0.3
        ? current
        : { top, height }
    ));
  }, []);

  useEffect(() => {
    const pane = afterPaneRef.current || beforePaneRef.current;
    if (pane) updateViewportFromElement(pane);
  }, [rows.length, updateViewportFromElement]);

  const handlePaneScroll = useCallback((event: ReactUIEvent<HTMLDivElement>, side: 'before' | 'after') => {
    const source = event.currentTarget;
    updateViewportFromElement(source);
    if (!scrollLocked || syncingScrollRef.current) return;
    const target = side === 'before' ? afterPaneRef.current : beforePaneRef.current;
    if (!target) return;
    syncingScrollRef.current = true;
    target.scrollTop = source.scrollTop;
    window.requestAnimationFrame(() => {
      syncingScrollRef.current = false;
    });
  }, [scrollLocked, updateViewportFromElement]);

  const scrollToRatio = useCallback((ratio: number) => {
    const clampedRatio = Math.max(0, Math.min(1, ratio));
    for (const pane of [beforePaneRef.current, afterPaneRef.current]) {
      if (!pane) continue;
      pane.scrollTop = clampedRatio * Math.max(0, pane.scrollHeight - pane.clientHeight);
      updateViewportFromElement(pane);
    }
  }, [updateViewportFromElement]);

  const handleMinimapClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    const rect = minimapRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    scrollToRatio((event.clientY - rect.top) / rect.height);
  }, [scrollToRatio]);

  /**
   * @sps
   * @what Builds one side's pane: a header with the side label and unavailability reason, plus a scrollable body listing that side's diff rows or a placeholder message.
   * @params side - which pane to build: 'before' or 'after'.
   * @sideEffects None.
   * @returns The pane's JSX element.
   */
  const renderPane = (side: 'before' | 'after') => {
    const unavailableReason = side === 'before' ? beforeUnavailableReason : afterUnavailableReason;
    const content = side === 'before' ? beforeContent : afterContent;
    const ref = side === 'before' ? beforePaneRef : afterPaneRef;
    return (
      <div className="min-w-0 min-h-0 flex flex-col">
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-border/50 px-2 text-[10px] font-medium uppercase text-muted-foreground">
          <span>{side === 'before' ? 'Before' : 'After'}</span>
          {content === undefined && unavailableReason ? (
            <span className="truncate normal-case" title={unavailableReason}>{unavailableReason}</span>
          ) : null}
        </div>
        <div
          ref={ref}
          className={cn(
            'min-h-0 flex-1 overflow-auto bg-background/55',
            fullscreen ? 'max-h-none' : 'max-h-[58vh]'
          )}
          onScroll={(event) => handlePaneScroll(event, side)}
        >
          <div className="min-w-full py-1">
            {rows.length > 0 ? rows.map((row) => renderDiffLine(side === 'before' ? row.before : row.after, `${side}-${row.id}`)) : (
              <div className="p-3 text-[11px] text-muted-foreground">
                {unavailableReason || 'No file content available for this side.'}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };
  const truncatedPreviewStillVisible = Boolean(
    (beforeTruncated && beforeContent === undefined)
    || (afterTruncated && afterContent === undefined)
  );

  return (
    <div className={cn('min-h-0 rounded-md border border-border/60 bg-muted/10', fullscreen ? 'flex h-full flex-col' : 'flex flex-col')}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 px-2 py-1.5">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-medium text-foreground" title={filePath || undefined}>
            {filePath || 'Select a changed file'}
          </div>
          <div className="flex flex-wrap gap-2 text-[10px] text-muted-foreground">
            <span>{hasFullContent ? 'Full file view' : 'Patch view'}</span>
            <span><span className="text-emerald-500">+{addedLines}</span> <span className="text-red-500">-{deletedLines}</span></span>
            <span
              className="inline-flex items-center gap-1.5"
              title="Mini preview colors: green means added lines, red means deleted lines, orange means additions and deletions in the same area, and blank means unchanged lines."
            >
              <span className="h-2 w-2 rounded-sm bg-emerald-500" />
              <span className="h-2 w-2 rounded-sm bg-red-500" />
              <span className="h-2 w-2 rounded-sm bg-amber-500" />
              <span>mini preview</span>
            </span>
            {truncatedPreviewStillVisible ? (
              <span
                className="text-amber-500"
                title="The full file could not be loaded for at least one side, so this side is still using a shortened preview."
              >
                Large file preview truncated
              </span>
            ) : null}
            {error ? <span className="text-destructive">{error}</span> : null}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" /> : null}
          <Button
            type="button"
            size="sm"
            variant={scrollLocked ? 'secondary' : 'outline'}
            className="h-7 gap-1 px-2 text-[10px]"
            onClick={() => setScrollLocked((current) => !current)}
            title={scrollLocked ? 'Before and after panes scroll together.' : 'Before and after panes scroll independently.'}
          >
            {scrollLocked ? <Lock className="h-3 w-3" /> : <ChevronsUpDown className="h-3 w-3" />}
            {scrollLocked ? 'Locked' : 'Unlocked'}
          </Button>
        </div>
      </div>
      <div className={cn('grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_48px]', fullscreen ? 'h-full' : '')}>
        {renderPane('before')}
        {renderPane('after')}
        <div
          ref={minimapRef}
          className="relative cursor-pointer border-l border-border/60 bg-background/50"
          onClick={handleMinimapClick}
          title="Mini preview. Green means added lines, red means deleted lines, orange means additions and deletions in the same area, and blank means unchanged lines. Click to jump through the selected file."
        >
          {minimapMarkers.map((marker) => (
            <div
              key={`${marker.bin}-${marker.kind}`}
              className={cn(
                'absolute left-2 right-2 rounded-sm',
                marker.kind === 'added'
                  ? 'bg-emerald-500'
                  : marker.kind === 'deleted'
                    ? 'bg-red-500'
                    : 'bg-amber-500'
              )}
              style={{ top: marker.top, height: marker.height }}
            />
          ))}
          <div
            className="absolute left-0 right-0 rounded-sm border border-primary/80 bg-primary/15"
            style={{ top: `${viewport.top}%`, height: `${viewport.height}%` }}
          />
        </div>
      </div>
    </div>
  );
}