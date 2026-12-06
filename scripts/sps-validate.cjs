#!/usr/bin/env node
/**
 * SPS structural validator (see SPS_STANDARD.md).
 *
 * Mode A (incremental, default): validates only functions that were added or
 *   changed relative to a base ref (plus uncommitted working-tree changes and
 *   untracked new files). Fast feedback for agents; prevents new SPS debt.
 *     node scripts/sps-validate.cjs                      # vs origin/main
 *     node scripts/sps-validate.cjs --base origin/main
 *
 * Mode B (full): validates every in-scope function in the repository. Finds
 *   historical SPS debt; pair with --baseline to gate only on new violations.
 *     node scripts/sps-validate.cjs --mode full
 *     node scripts/sps-validate.cjs --mode full --baseline sps-baseline.json
 *     node scripts/sps-validate.cjs --mode full --emit-baseline sps-baseline.json
 *
 * Options: --json (machine output), --report <path> (write JSON report),
 *          --help.
 *
 * Exit codes: 0 = no failing violations, 1 = failing violations found,
 * 2 = usage or setup error.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const inventory = require('./lib/function-inventory.cjs');

const ROOT = path.resolve(__dirname, '..');

/**
 * @sps
 * @what Parses command-line arguments into validator options.
 * @params argv - process.argv.slice(2).
 * @sideEffects None.
 * @returns An object `{ mode, base, json, report, baseline, emitBaseline, help }` with mode defaulting to 'changed' and unset options as null/undefined.
 * @throws Throws an Error on an unknown flag or an invalid --mode value.
 */
function parseArgs(argv) {
  const options = { mode: 'changed', base: null, json: false, report: null, baseline: null, emitBaseline: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    /**
     * @sps
     * @what Reads the value that must follow the current flag, advancing the argument cursor.
     * @sideEffects Advances the argument cursor captured from the enclosing call.
     * @returns The next argument string.
     * @throws Throws an Error when the flag is the last argument and no value follows it.
     */
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[i];
    };
    if (arg === '--mode') options.mode = next().toLowerCase();
    else if (arg === '--base') options.base = next();
    else if (arg === '--json') options.json = true;
    else if (arg === '--report') options.report = next();
    else if (arg === '--baseline') options.baseline = next();
    else if (arg === '--emit-baseline') options.emitBaseline = next();
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.mode !== 'changed' && options.mode !== 'full') {
    throw new Error(`Invalid --mode "${options.mode}" (expected "changed" or "full")`);
  }
  return options;
}

/**
 * @sps
 * @what Resolves the git base ref for incremental validation: the explicit --base value, otherwise origin/main, otherwise main.
 * @params root - absolute repo root.
 * @params explicit - the --base value, or null/undefined.
 * @sideEffects Spawns `git rev-parse --verify --quiet` for each candidate.
 * @returns The first resolvable base ref string.
 * @throws Throws an Error when no candidate resolves and none was given explicitly.
 */
function resolveBase(root, explicit) {
  if (explicit) return explicit;
  for (const candidate of ['origin/main', 'main']) {
    try {
      inventory.gitOutput(root, ['rev-parse', '--verify', '--quiet', candidate]);
      return candidate;
    } catch {
      // candidate not present; try the next one
    }
  }
  throw new Error('No base ref found (tried origin/main, main). Pass --base <ref>.');
}

/**
 * @sps
 * @what Collects per-file changed line ranges for a file, from the committed diff against the base ref (three-dot, merge-base semantics) and the working-tree diff against HEAD. Hunk headers `@@ -a,b +c,d @@` contribute ranges [c, c+d-1]; zero-count hunks (pure deletions) are skipped.
 * @params root - absolute repo root.
 * @params base - the base ref to diff against.
 * @sideEffects Spawns two `git diff --unified=0` subprocesses.
 * @returns A Map from repo-relative file path to an array of `{ start, end }` ranges (1-based, inclusive).
 */
function collectChangedRanges(root, base) {
  const ranges = new Map();
  /**
   * @sps
   * @what Parses one unified diff (zero context) and records the new-file line range of every hunk into the ranges map; hunks with a zero added-line count (pure deletions) are skipped and deleted files (`+++ /dev/null`) are ignored.
   * @params diffText - the raw `git diff --unified=0` output to parse.
   * @sideEffects Mutates the `ranges` map captured from the enclosing call.
   * @returns None.
   */
  const parseDiff = (diffText) => {
    let current = null;
    for (const line of diffText.split('\n')) {
      if (line.startsWith('+++ ')) {
        const target = line.slice(4).trim();
        if (target === '/dev/null') {
          current = null;
        } else {
          current = target.replace(/^b\//, '');
          if (!ranges.has(current)) ranges.set(current, []);
        }
      } else if (line.startsWith('@@') && current) {
        const match = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
        if (match) {
          const start = parseInt(match[1], 10);
          const count = match[2] === undefined ? 1 : parseInt(match[2], 10);
          if (count > 0) ranges.get(current).push({ start, end: start + count - 1 });
        }
      }
    }
  };
  parseDiff(inventory.gitOutput(root, ['diff', '--unified=0', '--no-color', '--no-ext-diff', `${base}...HEAD`]));
  parseDiff(inventory.gitOutput(root, ['diff', '--unified=0', '--no-color', '--no-ext-diff', 'HEAD']));
  return ranges;
}

/**
 * @sps
 * @what Decides whether an inventory entry counts as added/changed for incremental validation: true when its file is untracked (new file) or any of its declaration lines intersects a changed range of that file.
 * @params entry - an inventory entry from function-inventory.cjs.
 * @params ranges - per-file changed ranges from collectChangedRanges.
 * @params untracked - Set of untracked in-scope file paths.
 * @sideEffects None.
 * @returns True when the entry must be validated, false otherwise.
 */
function entryIsChanged(entry, ranges, untracked) {
  if (untracked.has(entry.file)) return true;
  const fileRanges = ranges.get(entry.file);
  if (!fileRanges || fileRanges.length === 0) return false;
  return fileRanges.some((range) => entry.line <= range.end && entry.endLine >= range.start);
}

/**
 * @sps
 * @what Checks whether a parameter name is documented inside a @params tag body: the name appears as a whole word followed by a `-` or `:` separator (optionally after whitespace, commas or newlines, covering both `@params foo - desc` and indented multi-line lists).
 * @params name - the parameter name to look for.
 * @params paramsText - the joined text of all @params/@param tags (continuations included).
 * @sideEffects None.
 * @returns True when the parameter is documented, false otherwise.
 */
function isParamDocumented(name, paramsText) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|[\\s,;(])${escaped}\\s*[-:–—]`, 'm');
  return pattern.test(paramsText);
}

/**
 * @sps
 * @what Applies the SPS_STANDARD.md structural rules to one inventory entry: the @sps marker, non-empty @what and @sideEffects, full @params coverage when the callable takes parameters, @returns when the callable returns a value, and @throws when its body throws. @pre/@post/@invariants are judgment-based and intentionally not machine-checked.
 * @params entry - an inventory entry from function-inventory.cjs.
 * @sideEffects None.
 * @returns Array of `{ rule, message }` objects, one per violated rule; empty when compliant.
 */
function checkEntry(entry) {
  const rules = [];
  const tags = entry.sps.tags;
  /**
   * @sps
   * @what Checks whether the entry's parsed JSDoc contains a tag with the given name (case-sensitive), regardless of the tag's text.
   * @params name - the tag name to look for.
   * @sideEffects None.
   * @returns True when the tag is present.
   */
  const has = (name) => Object.prototype.hasOwnProperty.call(tags, name);
  /**
   * @sps
   * @what Checks whether the entry's parsed JSDoc contains a tag with the given name whose text is non-empty after trimming.
   * @params name - the tag name to look for.
   * @sideEffects None.
   * @returns True when the tag is present and has non-empty text.
   */
  const nonEmpty = (name) => has(name) && String(tags[name]).trim().length > 0;

  if (!entry.sps.present) rules.push({ rule: 'sps-tag', message: 'missing @sps marker tag' });
  if (!nonEmpty('what')) rules.push({ rule: 'what', message: 'missing or empty @what' });
  if (!nonEmpty('sideEffects')) rules.push({ rule: 'sideEffects', message: 'missing or empty @sideEffects' });

  if (entry.params.length > 0) {
    if (!has('params')) {
      rules.push({ rule: 'params', message: `missing @params (parameters: ${entry.params.join(', ')})` });
    } else {
      const undocumented = entry.params.filter((name) => !isParamDocumented(name, tags.params));
      if (undocumented.length > 0) {
        rules.push({ rule: 'param-undocumented', message: `@params does not document: ${undocumented.join(', ')}` });
      }
    }
  }

  if (entry.returnsValue && !nonEmpty('returns')) {
    rules.push({ rule: 'returns', message: 'returns a value but @returns is missing or empty' });
  }
  if (entry.throws && !nonEmpty('throws')) {
    rules.push({ rule: 'throws', message: 'body throws but @throws is missing or empty' });
  }
  return rules;
}

/**
 * @sps
 * @what Builds the stable baseline key for a violation (file, function name and rule), so baselines survive line-number drift.
 * @params entry - the inventory entry the violation was found on.
 * @params rule - the violated rule id.
 * @sideEffects None.
 * @returns The key string `file::name::rule`.
 */
function violationKey(entry, rule) {
  return `${entry.file}::${entry.name}::${rule}`;
}

/**
 * @sps
 * @what Renders the human-readable validation report: mode/base header, per-file violation lines, known-debt count when a baseline is applied, and a final PASS/FAIL line.
 * @params result - the validation result object `{ mode, base, checked, filesChecked, violations, knownDebt }` where violations carry file/line/name/rules.
 * @sideEffects None.
 * @returns The report text (no trailing newline handling; caller prints).
 */
function formatTextReport(result) {
  const lines = [];
  const baseNote = result.mode === 'changed' ? `, base: ${result.base}` : '';
  lines.push(`SPS validation (mode: ${result.mode}${baseNote})`);
  lines.push(`Checked ${result.checked} function(s) in ${result.filesChecked} file(s).`);
  lines.push('');
  if (result.violations.length === 0) {
    if (result.knownDebt > 0) lines.push(`PASS (known debt suppressed: ${result.knownDebt})`);
    else lines.push('PASS: all checked functions satisfy SPS_STANDARD.md.');
    return lines.join('\n');
  }
  let currentFile = null;
  for (const violation of result.violations) {
    if (violation.file !== currentFile) {
      currentFile = violation.file;
      lines.push(currentFile);
    }
    for (const rule of violation.rules) {
      lines.push(`  ${violation.line}: ${violation.name} — ${rule.rule}: ${rule.message}`);
    }
  }
  lines.push('');
  const debtNote = result.knownDebt > 0 ? ` (plus ${result.knownDebt} known debt item(s) from baseline)` : '';
  lines.push(`FAIL: ${result.violations.length} function(s) violate SPS_STANDARD.md${debtNote}.`);
  return lines.join('\n');
}

/**
 * @sps
 * @what Validator entry point: builds the function inventory, selects the entries to check per mode, applies the structural rules, splits violations against an optional baseline, writes optional JSON report / baseline files and exits 0/1/2.
 * @params argv - process.argv.slice(2).
 * @sideEffects Reads the repo via git and the filesystem; may write the --report and --emit-baseline files; calls process.exit.
 * @returns None (process exits).
 * @throws Nothing directly; setup/usage errors are caught and reported with exit code 2.
 */
function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (err) {
    console.error(`sps-validate: ${err.message}`);
    console.error('Usage: node scripts/sps-validate.cjs [--mode changed|full] [--base <ref>] [--json] [--report <path>] [--baseline <path>] [--emit-baseline <path>]');
    process.exit(2);
    return;
  }
  if (options.help) {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n/, ''));
    process.exit(0);
    return;
  }

  let base = null;
  let ranges = new Map();
  let untracked = new Set();
  try {
    if (options.mode === 'changed') {
      base = resolveBase(ROOT, options.base);
      ranges = collectChangedRanges(ROOT, base);
      untracked = new Set(inventory.listUntrackedFiles(ROOT).filter(inventory.isInScope));
    }
  } catch (err) {
    console.error(`sps-validate: ${err.message}`);
    process.exit(2);
    return;
  }

  let entries;
  try {
    entries = inventory.buildInventory(ROOT, { includeUntracked: options.mode === 'changed' });
  } catch (err) {
    console.error(`sps-validate: ${err.message}`);
    process.exit(2);
    return;
  }

  const selected = options.mode === 'changed'
    ? entries.filter((entry) => entryIsChanged(entry, ranges, untracked))
    : entries;
  const filesChecked = new Set(selected.map((entry) => entry.file)).size;

  let baselineKeys = null;
  if (options.baseline) {
    try {
      const raw = JSON.parse(fs.readFileSync(options.baseline, 'utf8'));
      baselineKeys = new Set(Array.isArray(raw) ? raw : raw.keys || []);
    } catch (err) {
      console.error(`sps-validate: cannot read baseline ${options.baseline}: ${err.message}`);
      process.exit(2);
      return;
    }
  }

  const violations = [];
  let knownDebt = 0;
  for (const entry of selected) {
    const rules = checkEntry(entry);
    if (rules.length === 0) continue;
    if (baselineKeys) {
      const allKnown = rules.every((rule) => baselineKeys.has(violationKey(entry, rule.rule)));
      if (allKnown) {
        knownDebt += 1;
        continue;
      }
    }
    violations.push({ file: entry.file, line: entry.line, name: entry.name, kind: entry.kind, rules });
  }

  const result = { mode: options.mode, base, checked: selected.length, filesChecked, knownDebt, violations };

  if (options.emitBaseline) {
    const allEntries = options.mode === 'full' ? entries : selected;
    const keys = [];
    for (const entry of allEntries) {
      for (const rule of checkEntry(entry)) keys.push(violationKey(entry, rule.rule));
    }
    keys.sort();
    fs.writeFileSync(options.emitBaseline, `${JSON.stringify({ version: 1, note: 'Known SPS debt. Generated by scripts/sps-validate.cjs --mode full --emit-baseline. Remove entries as they are fixed.', keys }, null, 2)}\n`);
    console.error(`Wrote baseline with ${keys.length} key(s) to ${options.emitBaseline}`);
  }

  if (options.report) {
    const report = { ...result, generatedAt: new Date().toISOString(), violations: violations.map((v) => ({ ...v })) };
    fs.writeFileSync(options.report, `${JSON.stringify(report, null, 2)}\n`);
  }

  if (options.json) {
    console.log(JSON.stringify({ ...result, violations: violations.map((v) => ({ ...v, key: violationKey(v, v.rules[0].rule) })) }, null, 2));
  } else {
    console.log(formatTextReport(result));
  }

  process.exit(violations.length > 0 ? 1 : 0);
}

main(process.argv.slice(2));