#!/usr/bin/env node
/**
 * Shared function inventory for the SPS tooling (see SPS_STANDARD.md).
 *
 * Extracts every in-scope callable declaration from the repo's TypeScript and
 * JavaScript sources using the TypeScript compiler API, together with the SPS
 * tags found in each function's leading JSDoc block. Consumers:
 *   - scripts/sps-validate.cjs  (structural compliance, modes changed/full)
 *   - scripts/repo-map.cjs      (machine-readable REPO_MAP.json)
 *
 * This module reports facts only; it never decides pass/fail. The validator
 * applies the rules from SPS_STANDARD.md on top of these entries.
 */
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const IN_SCOPE_EXTENSIONS = new Set(['.ts', '.tsx', '.cjs', '.js', '.mjs']);

// Directories that are build output, dependencies or local data: never scanned.
const EXCLUDED_PATH_PARTS = [
  '/node_modules/',
  '/dist/',
  '/dist-electron/',
  '/release/',
  '/.dev-data/',
  '/coverage/',
  '/html-report/',
  '/test-results/',
];

// Path fragments that mark test/e2e code: out of SPS scope (see SPS_STANDARD.md).
const TEST_PATH_PREFIXES = ['apps/desktop/__tests__/', 'apps/desktop/e2e/'];
const TEST_FILE_PATTERNS = [/[\\/]__tests__[\\/]/, /\.test\.[cm]?[jt]sx?$/, /\.spec\.[cm]?[jt]sx?$/];

/**
 * @sps
 * @what Resolves and requires the `typescript` package for AST parsing, trying the repo root and the workspace packages in turn, or the path given by the SPS_TYPESCRIPT environment variable.
 * @params root - absolute repo root the script runs from.
 * @sideEffects Reads the filesystem through require resolution; no writes.
 * @returns The loaded TypeScript module object.
 * @throws Throws an Error when no typescript installation can be resolved.
 */
function loadTypeScript(root) {
  if (process.env.SPS_TYPESCRIPT) {
    return require(process.env.SPS_TYPESCRIPT);
  }
  const searchPaths = [
    root,
    path.join(root, 'apps', 'desktop'),
    path.join(root, 'packages', 'shared'),
  ];
  for (const searchPath of searchPaths) {
    try {
      return require(require.resolve('typescript', { paths: [searchPath] }));
    } catch {
      // try the next candidate
    }
  }
  throw new Error(
    'typescript could not be resolved. Run `pnpm install` in the repo, or set SPS_TYPESCRIPT to a typescript module path.'
  );
}

/**
 * @sps
 * @what Determines whether a repo-relative file path is inside the SPS scope (production sources under apps/desktop/src, packages/<package>/src and the repo script directories) and not excluded as test, build-output or dependency code.
 * @params relPath - repo-relative path with forward slashes.
 * @sideEffects None.
 * @returns True when the file is in SPS scope, false otherwise.
 * @invariants The decision depends only on the path, never on file contents.
 */
function isInScope(relPath) {
  const normalized = relPath.replace(/\\/g, '/');
  const ext = path.posix.extname(normalized);
  if (!IN_SCOPE_EXTENSIONS.has(ext)) return false;
  if (normalized.endsWith('.d.ts')) return false;
  if (EXCLUDED_PATH_PARTS.some((part) => normalized.includes(part))) return false;
  if (TEST_PATH_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return false;
  if (TEST_FILE_PATTERNS.some((pattern) => pattern.test(normalized))) return false;

  const inAppSrc = normalized.startsWith('apps/desktop/src/');
  const inPackageSrc = /^packages\/[^/]+\/src\//.test(normalized);
  const inScriptDirs = normalized.startsWith('scripts/') || normalized.startsWith('apps/desktop/scripts/');
  return inAppSrc || inPackageSrc || inScriptDirs;
}

/**
 * @sps
 * @what Maps a file extension to the TypeScript ScriptKind used when parsing it.
 * @params relPath - repo-relative file path.
 * @params ts - the loaded TypeScript module.
 * @sideEffects None.
 * @returns The ScriptKind for the file (JSX-aware for .tsx, JS for the rest).
 */
function scriptKindFor(relPath, ts) {
  if (relPath.endsWith('.tsx')) return ts.ScriptKind.TSX;
  return ts.ScriptKind.JS;
}

/**
 * @sps
 * @what Runs a git command in the repo root and returns trimmed stdout.
 * @params root - absolute repo root.
 * @params args - git command arguments as an array (no shell involved).
 * @sideEffects Spawns a git subprocess.
 * @returns The command stdout with trailing whitespace trimmed.
 * @throws Throws when git exits non-zero (e.g. not a git repository or unknown ref).
 */
function gitOutput(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
}

/**
 * @sps
 * @what Lists repo-relative paths of all files tracked by git.
 * @params root - absolute repo root.
 * @sideEffects Spawns `git ls-files`.
 * @returns Array of repo-relative paths (forward slashes), in git's order.
 */
function listTrackedFiles(root) {
  return gitOutput(root, ['ls-files']).split(/\r?\n/).filter(Boolean).map((f) => f.replace(/\\/g, '/'));
}

/**
 * @sps
 * @what Lists repo-relative paths of untracked files that are not git-ignored.
 * @params root - absolute repo root.
 * @sideEffects Spawns `git ls-files --others --exclude-standard`.
 * @returns Array of repo-relative paths (forward slashes).
 */
function listUntrackedFiles(root) {
  return gitOutput(root, ['ls-files', '--others', '--exclude-standard'])
    .split(/\r?\n/)
    .filter(Boolean)
    .map((f) => f.replace(/\\/g, '/'));
}

/**
 * @sps
 * @what Lists all in-scope files for an SPS scan, optionally including untracked (new) files.
 * @params root - absolute repo root.
 * @params includeUntracked - when true, also include untracked non-ignored files so brand-new files are validated.
 * @sideEffects Spawns `git ls-files` (and reads no file contents).
 * @returns Sorted array of repo-relative in-scope file paths.
 * @invariants The result is deterministic for a given working tree.
 */
function listInScopeFiles(root, includeUntracked = false) {
  const files = listTrackedFiles(root);
  if (includeUntracked) files.push(...listUntrackedFiles(root));
  return files.filter(isInScope).sort();
}

/**
 * @sps
 * @what Finds the leading JSDoc block comment of a node by walking backwards from the declaration: it skips whitespace, requires the text directly before the node to end in a `*\/` terminator, then walks upward line by line while lines are comment lines, so `/**` sequences inside documentation text cannot be mistaken for the comment opening.
 * @params sourceFile - the parsed TypeScript source file containing the node.
 * @params node - the AST node whose documentation is looked up.
 * @params ts - the loaded TypeScript module.
 * @sideEffects None.
 * @returns The comment text including the `/**` and closing delimiters, or null when the node has no directly preceding JSDoc block.
 * @invariants A line that is neither comment content (starting `*`) nor the opening (`/*`) ends the walk; blank lines between the comment and the declaration are allowed, blank lines inside the block are not.
 */
function leadingJsDocComment(sourceFile, node, ts) {
  const text = sourceFile.getFullText();
  let anchor = node;
  if (ts.isVariableDeclaration(node) && node.parent && ts.isVariableDeclarationList(node.parent)) {
    // A VariableDeclaration starts at its name; the const/let/var keyword,
    // modifiers and the leading JSDoc belong to the parent VariableDeclarationList.
    anchor = node.parent;
  }
  let i = anchor.getStart(sourceFile) - 1;
  while (i >= 0 && /\s/.test(text[i])) i -= 1;
  if (i < 1 || text[i] !== '/' || text[i - 1] !== '*') return null;

  // Start of the line holding the closing terminator.
  let lineStart = i;
  while (lineStart > 0 && text[lineStart - 1] !== '\n') lineStart -= 1;
  const sameLine = text.slice(lineStart, i);
  const sameLineOpen = sameLine.lastIndexOf('/*');
  if (sameLineOpen !== -1) {
    const comment = text.slice(lineStart + sameLineOpen, i + 2);
    return comment.startsWith('/**') ? comment : null;
  }

  // Multi-line block: walk upward while each previous line is comment content.
  let openStart = -1;
  let cursor = lineStart;
  for (;;) {
    if (cursor <= 0 || text[cursor - 1] !== '\n') break;
    let prevStart = cursor - 1;
    while (prevStart > 0 && text[prevStart - 1] !== '\n') prevStart -= 1;
    const line = text.slice(prevStart, cursor - 1).replace(/^[ \t]*/, '');
    if (line.startsWith('/*')) {
      openStart = prevStart;
      break;
    }
    if (!line.startsWith('*')) break;
    cursor = prevStart;
  }
  if (openStart === -1) return null;
  // openStart points at the line start (indentation included); trim so the
  // returned text begins at the `/**` opener.
  const comment = text.slice(openStart, i + 2).replace(/^[ \t]+/, '');
  return comment.startsWith('/**') ? comment : null;
}

/**
 * @sps
 * @what Parses a JSDoc block comment into a preamble and tagged sections. Lines starting with `@tag` open a new tag; later lines are continuations of the current tag (or the preamble before the first tag). `@param` is normalised to `params`.
 * @params commentText - the raw comment text including `/**` and `*\/` delimiters.
 * @sideEffects None.
 * @returns An object with `preamble` (text before the first tag, lines joined with newlines) and `tags`: a plain object mapping tag name to its joined text (continuations included). Tag names keep their written case; `@param` is normalised to `params`.
 * @invariants Repeated tags with the same name are merged into one entry (later text appended with newlines), so no tag content is lost.
 */
function parseJsdocTags(commentText) {
  let inner = commentText;
  if (inner.startsWith('/**')) inner = inner.slice(3);
  if (inner.endsWith('*/')) inner = inner.slice(0, -2);
  const lines = inner
    .split('\n')
    .map((line) => line.replace(/^\s*\* ?/, '').replace(/\s+$/, ''));

  const tags = {};
  const preambleLines = [];
  let currentTag = null;
  for (const line of lines) {
    const match = line.match(/^\s*@([A-Za-z][A-Za-z0-9_-]*)\s*(.*)$/);
    if (match) {
      const name = match[1].toLowerCase() === 'param' ? 'params' : match[1];
      currentTag = name;
      if (!tags[name]) tags[name] = '';
      if (match[2]) tags[name] = tags[name] ? `${tags[name]}\n${match[2]}` : match[2];
    } else if (currentTag) {
      tags[currentTag] = tags[currentTag] ? `${tags[currentTag]}\n${line}` : line;
    } else {
      preambleLines.push(line);
    }
  }
  return { preamble: preambleLines.join('\n').trim(), tags };
}

/**
 * @sps
 * @what Collects the parameter names of a callable node, expanding object/array destructuring patterns into their binding-element names and skipping sparse or pattern-less entries.
 * @params node - a FunctionDeclaration, MethodDeclaration, FunctionExpression or ArrowFunction node.
 * @params ts - the loaded TypeScript module.
 * @sideEffects None.
 * @returns Array of parameter name strings in declaration order (rest parameters are included under their plain name).
 */
function paramNamesOf(node, ts) {
  const names = [];
  /**
   * @sps
   * @what Appends the identifier names found in a parameter name node to `names`, recursing into object/array destructuring patterns.
   * @params nameNode - the AST node naming the parameter (identifier or binding pattern), or undefined.
   * @sideEffects Mutates the `names` array captured from the enclosing call.
   * @returns None.
   */
  const pushBindingName = (nameNode) => {
    if (!nameNode) return;
    if (ts.isIdentifier(nameNode)) {
      names.push(nameNode.text);
      return;
    }
    if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
      for (const element of nameNode.elements) {
        if (element.name) pushBindingName(element.name);
      }
    }
  };
  for (const parameter of node.parameters || []) {
    if (ts.isOmittedExpression(parameter.name)) continue;
    pushBindingName(parameter.name);
  }
  return names;
}

/**
 * @sps
 * @what Walks a node's descendants without entering nested function boundaries, so returns/throws belonging to inner callbacks or nested functions are not attributed to the outer function.
 * @params node - the AST node to start from (its own boundaries are not re-checked).
 * @params ts - the loaded TypeScript module.
 * @params visit - callback invoked with every non-boundary descendant node.
 * @sideEffects None.
 * @returns None; `visit` produces the effect.
 */
function walkWithinFunction(node, ts, visit) {
  /**
   * @sps
   * @what Determines whether an AST node is a function boundary that a body walk must not descend into.
   * @params candidate - the AST node to test.
   * @sideEffects None.
   * @returns True when the node is a function declaration, function expression, arrow function, method, constructor or accessor.
   */
  const isBoundary = (candidate) =>
    ts.isFunctionDeclaration(candidate) ||
    ts.isFunctionExpression(candidate) ||
    ts.isArrowFunction(candidate) ||
    ts.isMethodDeclaration(candidate) ||
    ts.isConstructorDeclaration(candidate) ||
    ts.isGetAccessorDeclaration(candidate) ||
    ts.isSetAccessorDeclaration(candidate);
  /**
   * @sps
   * @what Visits every descendant of a node through `visit`, stopping at nested function boundaries so returns/throws inside inner callbacks are not attributed to the outer function.
   * @params current - the AST node to descend into.
   * @sideEffects None; the caller-supplied `visit` callback produces the effect.
   * @returns None.
   */
  const recurse = (current) => {
    ts.forEachChild(current, (child) => {
      if (isBoundary(child)) return;
      visit(child);
      recurse(child);
    });
  };
  recurse(node);
}

/**
 * @sps
 * @what Determines whether a callable returns a value: an explicit return-type annotation decides when present (void/never/undefined count as "no value"), otherwise the body is scanned for `return` statements that carry an expression (nested function bodies excluded).
 * @params node - the callable AST node (has optional `type` annotation and `body`).
 * @params ts - the loaded TypeScript module.
 * @sideEffects None.
 * @returns True when the callable returns a value, false when it provably returns nothing or has no body.
 */
function returnsValue(node, ts) {
  if (node.type) {
    const kind = node.type.kind;
    return !(
      kind === ts.SyntaxKind.VoidKeyword ||
      kind === ts.SyntaxKind.NeverKeyword ||
      kind === ts.SyntaxKind.UndefinedKeyword
    );
  }
  const body = node.body;
  if (!body) return false;
  if (!ts.isBlock(body)) return true; // expression-bodied arrow
  let found = false;
  walkWithinFunction(body, ts, (child) => {
    if (found) return;
    if (ts.isReturnStatement(child) && child.expression) found = true;
  });
  return found;
}

/**
 * @sps
 * @what Determines whether a callable's own body contains a `throw` statement (nested function bodies excluded, matching returnsValue's boundary rule).
 * @params node - the callable AST node.
 * @params ts - the loaded TypeScript module.
 * @sideEffects None.
 * @returns True when the function body throws directly, false otherwise.
 */
function functionThrows(node, ts) {
  const body = node.body;
  if (!body) return false;
  if (!ts.isBlock(body)) return false; // expression bodies cannot throw statements
  let found = false;
  walkWithinFunction(body, ts, (child) => {
    if (found) return;
    if (ts.isThrowStatement(child)) found = true;
  });
  return found;
}

/**
 * @sps
 * @what Extracts the function/arrow node behind a variable initializer, unwrapping only React wrappers (memo/forwardRef, optionally qualified with `React.`) so unrelated call expressions are not mistaken for function definitions.
 * @params initializer - the VariableDeclaration initializer node, or undefined.
 * @params ts - the loaded TypeScript module.
 * @sideEffects None.
 * @returns The innermost FunctionExpression/ArrowFunction node when the initializer (directly or through memo/forwardRef) defines one, otherwise null.
 */
function functionInitializer(initializer, ts) {
  if (!initializer) return null;
  if (ts.isFunctionExpression(initializer) || ts.isArrowFunction(initializer)) return initializer;
  if (!ts.isCallExpression(initializer)) return null;
  const callee = initializer.expression;
  /**
   * @sps
   * @what Checks whether an AST node is the identifier naming a React wrapper whose call expression may be unwrapped (memo, forwardRef).
   * @params nameNode - the AST node to test.
   * @sideEffects None.
   * @returns True when the node is the identifier `memo` or `forwardRef`.
   */
  const isWrapper = (nameNode) =>
    ts.isIdentifier(nameNode) && (nameNode.text === 'memo' || nameNode.text === 'forwardRef');
  const calleeIsWrapper =
    isWrapper(callee) ||
    (ts.isPropertyAccessExpression(callee) && isWrapper(callee.name));
  if (!calleeIsWrapper) return null;
  for (const argument of initializer.arguments) {
    const fn = functionInitializer(argument, ts);
    if (fn) return fn;
  }
  return null;
}

/**
 * @sps
 * @what Checks whether a declaration node carries the `export` modifier.
 * @params node - the AST node to inspect.
 * @params ts - the loaded TypeScript module.
 * @sideEffects None.
 * @returns True when the node is exported, false otherwise.
 */
function isExported(node, ts) {
  const modifiers = node.modifiers || (ts.getModifiers ? ts.getModifiers(node) : []) || [];
  return modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
}

/**
 * @sps
 * @what Extracts a stable display name and kind for a callable node: plain name for identifiers, `Class.member` for class members, literal text for string/numeric method names; computed or pattern names yield null so the caller can skip them.
 * @params node - a FunctionDeclaration, MethodDeclaration, ConstructorDeclaration or accessor node.
 * @params ts - the loaded TypeScript module.
 * @sideEffects None.
 * @returns An object `{ name, kind }`, or null when the node has no stable name. Kind is one of function, arrow, method, constructor, accessor.
 */
function nameAndKindOf(node, ts) {
  if (ts.isFunctionDeclaration(node)) {
    return node.name ? { name: node.name.text, kind: 'function' } : null;
  }
  if (ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
    const className = node.parent && ts.isClassDeclaration(node.parent) && node.parent.name
      ? node.parent.name.text
      : null;
    let methodName = null;
    if (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) || ts.isNumericLiteral(node.name)) {
      methodName = node.name.text;
    }
    if (!methodName) return null;
    const kind = ts.isMethodDeclaration(node) ? 'method' : 'accessor';
    return { name: className ? `${className}.${methodName}` : methodName, kind };
  }
  if (ts.isConstructorDeclaration(node)) {
    const className = node.parent && ts.isClassDeclaration(node.parent) && node.parent.name
      ? node.parent.name.text
      : null;
    return { name: className ? `${className}.constructor` : 'constructor', kind: 'constructor' };
  }
  return null;
}

/**
 * @sps
 * @what Parses one source file and extracts an inventory entry for every in-scope callable declaration it contains (named function declarations, named variable-bound function expressions/arrows including memo/forwardRef wrappers, and named class/object methods, constructors and accessors). Anonymous callbacks and computed/pattern names are skipped by design (see SPS_STANDARD.md scope rules).
 * @params ts - the loaded TypeScript module.
 * @params relPath - repo-relative file path (forward slashes).
 * @params text - the file contents.
 * @sideEffects None.
 * @returns Array of inventory entries `{ file, name, kind, line, endLine, exported, params, returnsValue, throws, sps: { present, tags } }` in source order. `sps.tags` maps tag name to text; `sps.present` is true only when the `@sps` tag exists.
 * @invariants Entries are sorted by ascending start line; line numbers are 1-based and point at the declaration's first token (including modifiers).
 */
function collectFileFunctions(ts, relPath, text) {
  const sourceFile = ts.createSourceFile(relPath, text, ts.ScriptTarget.Latest, true, scriptKindFor(relPath, ts));
  const entries = [];

  /**
   * @sps
   * @what Builds an inventory entry for one declaration node — line span, exported flag, parameter names, return/throw facts and parsed SPS tags — and appends it to the entries array.
   * @params declarationNode - the AST node carrying the declaration (its start position and modifiers decide the span and the exported flag).
   * @params callableNode - the AST node whose signature and body describe the callable.
   * @params name - the resolved display name of the callable.
   * @params kind - the callable kind to record (function, arrow, function-expression, method, constructor, accessor).
   * @sideEffects Appends one entry to the `entries` array captured from the enclosing call.
   * @returns None.
   */
  const record = (declarationNode, callableNode, name, kind) => {
    const startPos = declarationNode.getStart(sourceFile);
    const startLine = sourceFile.getLineAndCharacterOfPosition(startPos).line + 1;
    const endLine = sourceFile.getLineAndCharacterOfPosition(declarationNode.getEnd()).line + 1;
    const comment = leadingJsDocComment(sourceFile, declarationNode, ts);
    const parsed = comment ? parseJsdocTags(comment) : null;
    const tags = parsed ? parsed.tags : {};
    entries.push({
      file: relPath,
      name,
      kind,
      line: startLine,
      endLine,
      exported: isExported(declarationNode, ts),
      params: paramNamesOf(callableNode, ts),
      returnsValue: returnsValue(callableNode, ts),
      throws: functionThrows(callableNode, ts),
      sps: {
        present: Object.prototype.hasOwnProperty.call(tags, 'sps'),
        tags,
      },
    });
  };

  /**
   * @sps
   * @what AST visitor that records each in-scope callable declaration it finds (named function declarations, methods, constructors, accessors and identifier-named variable-bound functions) and descends into child nodes.
   * @params node - the AST node to inspect.
   * @sideEffects Appends entries to the `entries` array captured from the enclosing call.
   * @returns None.
   */
  const visit = (node) => {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node)
    ) {
      const named = nameAndKindOf(node, ts);
      if (named) record(node, node, named.name, named.kind);
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const fn = functionInitializer(node.initializer, ts);
      if (fn) {
        const kind = ts.isArrowFunction(fn) ? 'arrow' : 'function-expression';
        record(node, fn, node.name.text, kind);
      }
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(sourceFile, visit);
  entries.sort((a, b) => a.line - b.line || a.name.localeCompare(b.name));
  return entries;
}

/**
 * @sps
 * @what Builds the full function inventory for the repo (or a subset of files), reading each in-scope file from disk and collecting its callable declarations with their SPS tag facts.
 * @params root - absolute repo root.
 * @params options - `{ files }` optional pre-computed file list; `{ includeUntracked }` forwarded to listInScopeFiles when no file list is given.
 * @sideEffects Reads every in-scope file from disk; spawns git when the file list is derived.
 * @returns Array of inventory entries (see collectFileFunctions), concatenated in file order.
 */
function buildInventory(root, options = {}) {
  const ts = loadTypeScript(root);
  const files = options.files || listInScopeFiles(root, Boolean(options.includeUntracked));
  const entries = [];
  for (const relPath of files) {
    const text = fs.readFileSync(path.join(root, relPath), 'utf8');
    entries.push(...collectFileFunctions(ts, relPath, text));
  }
  return entries;
}

module.exports = {
  EXCLUDED_PATH_PARTS,
  buildInventory,
  collectFileFunctions,
  gitOutput,
  isInScope,
  leadingJsDocComment,
  listInScopeFiles,
  listTrackedFiles,
  listUntrackedFiles,
  loadTypeScript,
  parseJsdocTags,
};