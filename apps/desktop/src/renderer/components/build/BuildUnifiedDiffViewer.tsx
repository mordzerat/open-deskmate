// Unified diff viewer extracted from pages/Build.tsx
// (Build Operator migration: diff cluster). Line-class helper lives in
// lib/build-diff.
import { getUnifiedDiffLineClasses } from '@/lib/build-diff';
import { cn } from '@/lib/utils';
import { useMemo } from 'react';
import type { ReactElement } from 'react';

/**
 * @sps
 * @what Renders a read-only unified diff as numbered lines, color-coded by line prefix (added, deleted, hunk headers, file headers and metadata lines get distinct classes).
 * @params patch - the unified patch text; when blank or whitespace-only a 'No patch available.' placeholder is shown instead.
 * @params fullscreen - when true the viewer fills its container height instead of a max-height cap; defaults to false.
 * @params compact - when true (and not fullscreen) the viewer is capped at a small max height; defaults to false.
 * @sideEffects None.
 * @returns The viewer's JSX element.
 */
export function BuildUnifiedDiffViewer({
  patch,
  fullscreen = false,
  compact = false,
}: {
  patch?: string;
  fullscreen?: boolean;
  compact?: boolean;
}): ReactElement {
  const lines = useMemo(() => (patch || '').split(/\r?\n/), [patch]);
  if (!patch?.trim()) {
    return (
      <div className={cn(
        'overflow-auto rounded-md border border-border/60 bg-muted/30 p-2 text-[11px] leading-relaxed text-muted-foreground',
        fullscreen ? 'h-full max-h-none' : compact ? 'max-h-36' : 'max-h-[60vh]'
      )}>
        No patch available.
      </div>
    );
  }

  return (
    <div className={cn(
      'overflow-auto rounded-md border border-border/60 bg-muted/30 font-mono text-[11px] leading-relaxed',
      fullscreen ? 'h-full max-h-none' : compact ? 'max-h-36' : 'max-h-[60vh]'
    )}>
      <div className="min-w-max py-1">
        {lines.map((line, index) => (
          <div
            key={`unified-diff-line-${index}`}
            className={cn('grid grid-cols-[3.5rem_minmax(max-content,1fr)] border-l-2', getUnifiedDiffLineClasses(line))}
          >
            <span className="select-none border-r border-border/40 bg-background/35 px-2 text-right text-[10px] text-muted-foreground/70">
              {index + 1}
            </span>
            <code className="px-2 whitespace-pre">{line || ' '}</code>
          </div>
        ))}
      </div>
    </div>
  );
}