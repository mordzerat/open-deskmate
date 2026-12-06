// Pure diff helpers, types and summary message constants extracted from
// pages/Build.tsx (Build Operator migration: diff cluster). No React imports.
import type { BuildWorkspaceDiff } from '@accomplish/shared';

/**
 * @sps
 * @what Builds a stable signature string for a workspace diff, summarizing the diff mode, baseline id and per-file change metadata.
 * @params diff - the workspace diff to summarize, or null.
 * @sideEffects None.
 * @returns A `::`-joined signature of the diff mode (or `'none'`), the baseline id and a sorted `|`-joined list of per-file entries (`relativePath:changeType:beforeContentLength:afterContentLength` plus `bt`/`at` truncation markers), or `undefined` when the diff has no files.
 */
export function getBuildReviewDiffSignature(diff: BuildWorkspaceDiff | null): string | undefined {
  const files = diff?.files || [];
  if (files.length === 0) return undefined;
  return [
    diff?.mode || 'none',
    diff?.baselineId || '',
    files
      .map((file) => [
        file.relativePath,
        file.changeType,
        file.beforeContent?.length || 0,
        file.afterContent?.length || 0,
        file.beforeTruncated ? 'bt' : '',
        file.afterTruncated ? 'at' : '',
      ].join(':'))
      .sort()
      .join('|'),
  ].join('::');
}

export type BuildWorkspaceDiffFileEntry = NonNullable<BuildWorkspaceDiff['files']>[number];

export interface BuildChangedFileSummary {
  relativePath: string;
  changeType?: BuildWorkspaceDiffFileEntry['changeType'];
  addedLines: number;
  deletedLines: number;
}

export type BuildDiffLineKind = 'context' | 'added' | 'deleted' | 'empty';

export interface BuildSideBySideDiffLine {
  lineNumber?: number;
  text: string;
  kind: BuildDiffLineKind;
}

export interface BuildSideBySideDiffRow {
  id: string;
  before: BuildSideBySideDiffLine;
  after: BuildSideBySideDiffLine;
}

export interface BuildChangedFilesSummaryResult {
  files: BuildChangedFileSummary[];
  totalAddedLines: number;
  totalDeletedLines: number;
}

export interface BuildChangedFilesSummaryMessagePayload {
  kind: 'build_changed_files_summary';
  runId: string;
  diffSignature?: string;
  createdAt: string;
  summary: BuildChangedFilesSummaryResult;
}

export const BUILD_CHANGED_FILES_SUMMARY_MESSAGE_PREFIX = 'opendeskmate:build-changed-files-summary:';

/**
 * @sps
 * @what Normalizes a diff path token (from a diff header or a `---`/`+++` line) for summary display and path matching.
 * @params input - the raw path text to normalize.
 * @sideEffects None.
 * @returns The trimmed text with surrounding double quotes removed and `\"` escapes unescaped; an empty string when the result is empty or is `/dev/null`; otherwise the result with a leading `a/` or `b/` prefix removed.
 */
export function normalizeDiffPathForSummary(input: string): string {
  const cleaned = input
    .trim()
    .replace(/^"|"$/g, '')
    .replace(/\\"/g, '"');
  if (!cleaned || cleaned === '/dev/null') return '';
  return cleaned.replace(/^[ab]\//, '');
}

/**
 * @sps
 * @what Splits the text of a diff header into tokens, honoring double-quoted segments that may contain escaped quotes.
 * @params input - the header text following `diff --git` / `diff --synthetic`.
 * @sideEffects None.
 * @returns Tokens in order: quoted segments with `\"` unescaped, and runs of non-space characters.
 */
export function parseDiffHeaderTokens(input: string): string[] {
  const tokens: string[] = [];
  const matcher = /"((?:\\"|[^"])*)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(input))) {
    tokens.push(match[1] ? match[1].replace(/\\"/g, '"') : match[2]);
  }
  return tokens;
}

/**
 * @sps
 * @what Extracts the normalized file path from a `diff --git` or `diff --synthetic` header line.
 * @params line - a single diff line to test.
 * @sideEffects None.
 * @returns The normalized second header token (falling back to the first) when the line is such a header with at least two tokens and a token normalizes to a non-empty path, or `null` when the line is not a header, has fewer than two tokens, or no token normalizes to a path.
 */
export function extractDiffHeaderPath(line: string): string | null {
  const headerMatch = /^diff --(?:git|synthetic)\s+(.+)$/.exec(line.trim());
  if (!headerMatch) return null;
  const tokens = parseDiffHeaderTokens(headerMatch[1]);
  if (tokens.length < 2) return null;
  return normalizeDiffPathForSummary(tokens[1]) || normalizeDiffPathForSummary(tokens[0]) || null;
}

/**
 * @sps
 * @what Splits file content into lines for diffing.
 * @params content - the file content, or undefined.
 * @sideEffects None.
 * @returns The content's lines with CRLF sequences normalized to LF and a trailing final newline removed; an empty array when the content is falsy or normalizes to an empty string.
 */
export function splitContentLinesForDiff(content: string | undefined): string[] {
  if (!content) return [];
  const normalized = content.replace(/\r\n/g, '\n');
  if (!normalized) return [];
  const lines = normalized.split('\n');
  if (normalized.endsWith('\n')) {
    lines.pop();
  }
  return lines;
}

/**
 * @sps
 * @what Counts the number of lines in file content.
 * @params content - the file content, or undefined.
 * @sideEffects None.
 * @returns The number of lines `splitContentLinesForDiff` produces for the content.
 */
export function countContentLines(content: string | undefined): number {
  return splitContentLinesForDiff(content).length;
}

/**
 * @sps
 * @what Computes added and deleted line counts between two file contents: common prefix and suffix lines are trimmed first, then the remaining lines are compared.
 * @params beforeContent - the original file content, or undefined.
 * @params afterContent - the updated file content, or undefined.
 * @sideEffects None.
 * @returns `{ addedLines, deletedLines }`: when either remainder is empty after trimming, all remaining lines of the other side count as added/deleted; otherwise the longest-common-subsequence count is subtracted from each side (exact dynamic programming while `beforeLines.length * afterLines.length <= 200000`, or an order-insensitive multiset-intersection approximation above that threshold).
 * @invariants Both counts are non-negative and never exceed the respective side's line count.
 */
export function computeLineDiffStats(beforeContent: string | undefined, afterContent: string | undefined): { addedLines: number; deletedLines: number } {
  let beforeLines = splitContentLinesForDiff(beforeContent);
  let afterLines = splitContentLinesForDiff(afterContent);

  while (beforeLines.length > 0 && afterLines.length > 0 && beforeLines[0] === afterLines[0]) {
    beforeLines = beforeLines.slice(1);
    afterLines = afterLines.slice(1);
  }

  while (
    beforeLines.length > 0
    && afterLines.length > 0
    && beforeLines[beforeLines.length - 1] === afterLines[afterLines.length - 1]
  ) {
    beforeLines = beforeLines.slice(0, -1);
    afterLines = afterLines.slice(0, -1);
  }

  if (beforeLines.length === 0 || afterLines.length === 0) {
    return {
      addedLines: afterLines.length,
      deletedLines: beforeLines.length,
    };
  }

  const comparisonSize = beforeLines.length * afterLines.length;
  if (comparisonSize > 200_000) {
    const beforeCounts = new Map<string, number>();
    for (const line of beforeLines) {
      beforeCounts.set(line, (beforeCounts.get(line) || 0) + 1);
    }
    let commonLines = 0;
    for (const line of afterLines) {
      const count = beforeCounts.get(line) || 0;
      if (count > 0) {
        commonLines += 1;
        beforeCounts.set(line, count - 1);
      }
    }
    return {
      addedLines: Math.max(0, afterLines.length - commonLines),
      deletedLines: Math.max(0, beforeLines.length - commonLines),
    };
  }

  const previous = new Array(afterLines.length + 1).fill(0);
  const current = new Array(afterLines.length + 1).fill(0);
  for (let beforeIndex = 1; beforeIndex <= beforeLines.length; beforeIndex += 1) {
    for (let afterIndex = 1; afterIndex <= afterLines.length; afterIndex += 1) {
      current[afterIndex] = beforeLines[beforeIndex - 1] === afterLines[afterIndex - 1]
        ? previous[afterIndex - 1] + 1
        : Math.max(previous[afterIndex], current[afterIndex - 1]);
    }
    for (let index = 0; index <= afterLines.length; index += 1) {
      previous[index] = current[index];
      current[index] = 0;
    }
  }

  const commonLines = previous[afterLines.length] || 0;
  return {
    addedLines: Math.max(0, afterLines.length - commonLines),
    deletedLines: Math.max(0, beforeLines.length - commonLines),
  };
}

/**
 * @sps
 * @what Creates one side-by-side diff line object.
 * @params lineNumber - the 1-based line number to display, or undefined for rows without a line number.
 * @params text - the line text.
 * @params kind - the line kind: 'context', 'added', 'deleted' or 'empty'.
 * @sideEffects None.
 * @returns A `BuildSideBySideDiffLine` carrying the given lineNumber, text and kind.
 */
export function createDiffLine(
  lineNumber: number | undefined,
  text: string,
  kind: BuildDiffLineKind
): BuildSideBySideDiffLine {
  return { lineNumber, text, kind };
}

/**
 * @sps
 * @what Creates the empty placeholder line used on the side of a diff row that has no corresponding line.
 * @sideEffects None.
 * @returns A `BuildSideBySideDiffLine` with empty text and kind 'empty' (no line number).
 */
export function createEmptyDiffLine(): BuildSideBySideDiffLine {
  return { text: '', kind: 'empty' };
}

/**
 * @sps
 * @what Builds side-by-side diff rows from two full file contents, aligning them with a longest-common-subsequence dynamic program.
 * @params beforeContent - the original file content, or undefined.
 * @params afterContent - the updated file content, or undefined.
 * @sideEffects None.
 * @returns One row per aligned position: equal lines form 'context' rows carrying both line numbers; runs of deletions and insertions between equal lines are paired into 'changed' rows, using empty placeholder lines where a side runs out first; row ids encode the alignment kind and line numbers. Returns an empty array when both contents have no lines.
 * @invariants When `beforeLines.length * afterLines.length > 250000` the LCS is skipped and rows fall back to plain positional pairing (`fallbackRows`) to bound memory.
 */
export function buildSideBySideDiffRowsFromContents(
  beforeContent: string | undefined,
  afterContent: string | undefined
): BuildSideBySideDiffRow[] {
  const beforeLines = splitContentLinesForDiff(beforeContent);
  const afterLines = splitContentLinesForDiff(afterContent);
  if (beforeLines.length === 0 && afterLines.length === 0) return [];

  /**
   * @sps
   * @what Builds the fallback rows for `buildSideBySideDiffRowsFromContents` by pairing before/after lines positionally, without LCS alignment.
   * @sideEffects None.
   * @returns One row per line index up to the longer side: indices where both sides have the same text produce a 'context' row on both sides, otherwise the side that has a line produces a 'deleted'/'added' row and the missing side an empty placeholder line.
   */
  const fallbackRows = () => {
    const rows: BuildSideBySideDiffRow[] = [];
    const maxRows = Math.max(beforeLines.length, afterLines.length);
    for (let index = 0; index < maxRows; index += 1) {
      const beforeText = beforeLines[index];
      const afterText = afterLines[index];
      if (beforeText !== undefined && afterText !== undefined && beforeText === afterText) {
        rows.push({
          id: `same-${index}`,
          before: createDiffLine(index + 1, beforeText, 'context'),
          after: createDiffLine(index + 1, afterText, 'context'),
        });
      } else {
        rows.push({
          id: `changed-${index}`,
          before: beforeText !== undefined ? createDiffLine(index + 1, beforeText, 'deleted') : createEmptyDiffLine(),
          after: afterText !== undefined ? createDiffLine(index + 1, afterText, 'added') : createEmptyDiffLine(),
        });
      }
    }
    return rows;
  };

  const comparisonSize = beforeLines.length * afterLines.length;
  if (comparisonSize > 250_000) {
    return fallbackRows();
  }

  const dp = Array.from({ length: beforeLines.length + 1 }, () => new Array<number>(afterLines.length + 1).fill(0));
  for (let beforeIndex = beforeLines.length - 1; beforeIndex >= 0; beforeIndex -= 1) {
    for (let afterIndex = afterLines.length - 1; afterIndex >= 0; afterIndex -= 1) {
      dp[beforeIndex][afterIndex] = beforeLines[beforeIndex] === afterLines[afterIndex]
        ? dp[beforeIndex + 1][afterIndex + 1] + 1
        : Math.max(dp[beforeIndex + 1][afterIndex], dp[beforeIndex][afterIndex + 1]);
    }
  }

  type DiffOperation =
    | { kind: 'equal'; beforeLineNumber: number; afterLineNumber: number; text: string }
    | { kind: 'delete'; beforeLineNumber: number; text: string }
    | { kind: 'insert'; afterLineNumber: number; text: string };

  const operations: DiffOperation[] = [];
  let beforeIndex = 0;
  let afterIndex = 0;
  while (beforeIndex < beforeLines.length && afterIndex < afterLines.length) {
    if (beforeLines[beforeIndex] === afterLines[afterIndex]) {
      operations.push({
        kind: 'equal',
        beforeLineNumber: beforeIndex + 1,
        afterLineNumber: afterIndex + 1,
        text: beforeLines[beforeIndex],
      });
      beforeIndex += 1;
      afterIndex += 1;
    } else if (dp[beforeIndex + 1][afterIndex] >= dp[beforeIndex][afterIndex + 1]) {
      operations.push({ kind: 'delete', beforeLineNumber: beforeIndex + 1, text: beforeLines[beforeIndex] });
      beforeIndex += 1;
    } else {
      operations.push({ kind: 'insert', afterLineNumber: afterIndex + 1, text: afterLines[afterIndex] });
      afterIndex += 1;
    }
  }
  while (beforeIndex < beforeLines.length) {
    operations.push({ kind: 'delete', beforeLineNumber: beforeIndex + 1, text: beforeLines[beforeIndex] });
    beforeIndex += 1;
  }
  while (afterIndex < afterLines.length) {
    operations.push({ kind: 'insert', afterLineNumber: afterIndex + 1, text: afterLines[afterIndex] });
    afterIndex += 1;
  }

  const rows: BuildSideBySideDiffRow[] = [];
  let operationIndex = 0;
  while (operationIndex < operations.length) {
    const operation = operations[operationIndex];
    if (operation.kind === 'equal') {
      rows.push({
        id: `equal-${operation.beforeLineNumber}-${operation.afterLineNumber}`,
        before: createDiffLine(operation.beforeLineNumber, operation.text, 'context'),
        after: createDiffLine(operation.afterLineNumber, operation.text, 'context'),
      });
      operationIndex += 1;
      continue;
    }

    const deletions: Extract<DiffOperation, { kind: 'delete' }>[] = [];
    const insertions: Extract<DiffOperation, { kind: 'insert' }>[] = [];
    while (operationIndex < operations.length && operations[operationIndex].kind !== 'equal') {
      const next = operations[operationIndex];
      if (next.kind === 'delete') deletions.push(next);
      if (next.kind === 'insert') insertions.push(next);
      operationIndex += 1;
    }

    const maxChangedRows = Math.max(deletions.length, insertions.length);
    for (let index = 0; index < maxChangedRows; index += 1) {
      const deletedLine = deletions[index];
      const insertedLine = insertions[index];
      rows.push({
        id: `changed-${deletedLine?.beforeLineNumber ?? 'x'}-${insertedLine?.afterLineNumber ?? 'x'}-${index}`,
        before: deletedLine ? createDiffLine(deletedLine.beforeLineNumber, deletedLine.text, 'deleted') : createEmptyDiffLine(),
        after: insertedLine ? createDiffLine(insertedLine.afterLineNumber, insertedLine.text, 'added') : createEmptyDiffLine(),
      });
    }
  }

  return rows;
}

/**
 * @sps
 * @what Extracts the patch section belonging to a single file from a multi-file patch.
 * @params patch - the full patch text, or undefined.
 * @params relativePath - the workspace-relative path of the file to extract, or null/undefined.
 * @sideEffects None.
 * @returns The lines of the first section that starts at a `diff --git`/`diff --synthetic` header and whose header path or any `---`/`+++` line normalizes to the target path, joined with newlines; an empty string when the patch or the normalized target path is missing, or when no section matches.
 */
export function extractPatchSectionForPath(patch: string | undefined, relativePath?: string | null): string {
  const normalizedTarget = normalizeDiffPathForSummary(relativePath || '');
  if (!patch || !normalizedTarget) return '';

  const lines = patch.split(/\r?\n/);
  const sections: string[][] = [];
  let currentSection: string[] = [];
  for (const line of lines) {
    if (line.startsWith('diff --git ') || line.startsWith('diff --synthetic ')) {
      if (currentSection.length > 0) sections.push(currentSection);
      currentSection = [line];
    } else if (currentSection.length > 0) {
      currentSection.push(line);
    }
  }
  if (currentSection.length > 0) sections.push(currentSection);

  const section = sections.find((candidate) => {
    const headerPath = extractDiffHeaderPath(candidate[0]);
    if (headerPath === normalizedTarget) return true;
    return candidate.some((line) => {
      if (!line.startsWith('+++ ') && !line.startsWith('--- ')) return false;
      return normalizeDiffPathForSummary(line.slice(4)) === normalizedTarget;
    });
  });

  return section?.join('\n') || '';
}

/**
 * @sps
 * @what Builds side-by-side diff rows from a single file's patch section by walking its unified-diff lines.
 * @params patchSection - the patch section text for one file.
 * @sideEffects None.
 * @returns Rows in patch order: `@@` hunk headers become unnumbered 'context' rows and seed the running before/after line counters; '-' lines become 'deleted' rows, '+' lines 'added' rows and remaining (optionally space-prefixed) lines 'context' rows, each advancing the relevant counter; empty lines and lines starting with `diff --`, `index `, `--- `, `+++ ` or `\ No newline` are skipped. Returns an empty array when the section is blank.
 */
export function buildSideBySideDiffRowsFromPatchSection(patchSection: string): BuildSideBySideDiffRow[] {
  if (!patchSection.trim()) return [];
  const rows: BuildSideBySideDiffRow[] = [];
  let beforeLineNumber = 0;
  let afterLineNumber = 0;

  for (const line of patchSection.split(/\r?\n/)) {
    const hunkMatch = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(line);
    if (hunkMatch) {
      beforeLineNumber = Number(hunkMatch[1]);
      afterLineNumber = Number(hunkMatch[2]);
      rows.push({
        id: `hunk-${beforeLineNumber}-${afterLineNumber}`,
        before: createDiffLine(undefined, line, 'context'),
        after: createDiffLine(undefined, line, 'context'),
      });
      continue;
    }

    if (!line || line.startsWith('diff --') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ')) {
      continue;
    }
    if (line.startsWith('\\ No newline')) {
      continue;
    }

    if (line.startsWith('-')) {
      rows.push({
        id: `delete-${beforeLineNumber}-${rows.length}`,
        before: createDiffLine(beforeLineNumber, line.slice(1), 'deleted'),
        after: createEmptyDiffLine(),
      });
      beforeLineNumber += 1;
    } else if (line.startsWith('+')) {
      rows.push({
        id: `insert-${afterLineNumber}-${rows.length}`,
        before: createEmptyDiffLine(),
        after: createDiffLine(afterLineNumber, line.slice(1), 'added'),
      });
      afterLineNumber += 1;
    } else {
      const text = line.startsWith(' ') ? line.slice(1) : line;
      rows.push({
        id: `context-${beforeLineNumber}-${afterLineNumber}-${rows.length}`,
        before: createDiffLine(beforeLineNumber, text, 'context'),
        after: createDiffLine(afterLineNumber, text, 'context'),
      });
      beforeLineNumber += 1;
      afterLineNumber += 1;
    }
  }

  return rows;
}

/**
 * @sps
 * @what Maps a side-by-side diff line's kind to the Tailwind classes used to render its row.
 * @params line - the diff line whose kind selects the classes.
 * @sideEffects None.
 * @returns Emerald border/background classes for 'added', red for 'deleted', a muted transparent-border style for 'empty', and a transparent border with hover background for 'context'.
 */
export function getDiffLineClasses(line: BuildSideBySideDiffLine): string {
  if (line.kind === 'added') return 'border-l-emerald-500/70 bg-emerald-500/10';
  if (line.kind === 'deleted') return 'border-l-red-500/70 bg-red-500/10';
  if (line.kind === 'empty') return 'border-l-transparent bg-muted/20 text-muted-foreground/50';
  return 'border-l-transparent hover:bg-muted/20';
}

/**
 * @sps
 * @what Maps a unified diff line's prefix to the Tailwind classes used to render it.
 * @params line - the raw unified diff line.
 * @sideEffects None.
 * @returns Emerald classes for '+' lines (excluding '+++'), red for '-' lines (excluding '---'), primary-colored for '@@' hunk headers, semibold for 'diff --' headers, muted for '+++'/'---'/'index ' metadata lines, and plain foreground otherwise.
 */
export function getUnifiedDiffLineClasses(line: string): string {
  if (line.startsWith('+') && !line.startsWith('+++')) {
    return 'border-l-emerald-500/70 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
  }
  if (line.startsWith('-') && !line.startsWith('---')) {
    return 'border-l-red-500/70 bg-red-500/10 text-red-700 dark:text-red-300';
  }
  if (line.startsWith('@@')) {
    return 'border-l-primary/60 bg-primary/10 text-primary';
  }
  if (line.startsWith('diff --')) {
    return 'border-l-transparent bg-muted/20 font-semibold text-foreground';
  }
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('index ')) {
    return 'border-l-transparent text-muted-foreground';
  }
  return 'border-l-transparent text-foreground';
}

/**
 * @sps
 * @what Aggregates per-file added and deleted line counts from a multi-file patch.
 * @params patch - the full patch text, or undefined.
 * @sideEffects None.
 * @returns A map from normalized file path to `{ addedLines, deletedLines }`. Paths are keyed from `diff --git`/`diff --synthetic` headers, with `+++` lines (and `---` lines only while no path is known yet) as fallbacks; '+'/'-' lines increment the current path's counters.
 */
export function extractPatchLineStats(patch: string | undefined): Map<string, { addedLines: number; deletedLines: number }> {
  const stats = new Map<string, { addedLines: number; deletedLines: number }>();
  let currentPath = '';

  /**
   * @sps
   * @what Returns the stats entry for a path, creating and storing a zeroed entry first when the path is not yet in the map.
   * @params relativePath - the normalized file path to look up.
   * @sideEffects Mutates the stats map captured from the enclosing function by inserting a new zeroed entry when the path is missing.
   * @returns The (possibly newly created) stats entry object for the path.
   */
  const ensureStats = (relativePath: string) => {
    const existing = stats.get(relativePath);
    if (existing) return existing;
    const next = { addedLines: 0, deletedLines: 0 };
    stats.set(relativePath, next);
    return next;
  };

  for (const line of (patch || '').split(/\r?\n/)) {
    const headerPath = extractDiffHeaderPath(line);
    if (headerPath) {
      currentPath = headerPath;
      ensureStats(currentPath);
      continue;
    }

    if (line.startsWith('+++ ')) {
      const plusPath = normalizeDiffPathForSummary(line.slice(4));
      if (plusPath) {
        currentPath = plusPath;
        ensureStats(currentPath);
      }
      continue;
    }

    if (line.startsWith('--- ')) {
      const minusPath = normalizeDiffPathForSummary(line.slice(4));
      if (!currentPath && minusPath) {
        currentPath = minusPath;
        ensureStats(currentPath);
      }
      continue;
    }

    if (!currentPath) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      ensureStats(currentPath).addedLines += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      ensureStats(currentPath).deletedLines += 1;
    }
  }

  return stats;
}