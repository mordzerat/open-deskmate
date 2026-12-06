#!/usr/bin/env node
/**
 * Generates REPO_MAP.md and REPO_MAP.json: where things are, what each Markdown file is for, what is on
 * which line, and the machine-readable function inventory that the SPS tooling consumes (SPS_STANDARD.md).
 *
 *   pnpm repo-map            # rewrite REPO_MAP.md and REPO_MAP.json
 *   pnpm repo-map --check    # exit 1 if either file is out of date
 *
 * Only git-tracked files are listed. Output is deterministic (no timestamps), so it only changes when the
 * repo does. Descriptions of key files live in KEY_FILES below; Markdown descriptions come from each file.
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const inventory = require('./lib/function-inventory.cjs');

const ROOT = path.resolve(__dirname, '..');
const OUTPUT = 'REPO_MAP.md';
const JSON_OUTPUT = 'REPO_MAP.json';

// ---------------------------------------------------------------------------------------------------------
// Curated descriptions (paths relative to the repo root)
// ---------------------------------------------------------------------------------------------------------

const DIRECTORIES = [
  ['.github/', 'CI workflows (build/test, PR-title lint, release) and issue / PR templates.'],
  ['apps/desktop/', 'The Electron app: main process, preload, React renderer, build scripts, tests.'],
  ['apps/desktop/src/main/', 'Main process: app bootstrap, IPC handlers, OpenCode integration, services, stores.'],
  ['apps/desktop/src/main/opencode/', 'Runs the bundled OpenCode CLI: config generation, process adapter, CLI path, env.'],
  ['apps/desktop/src/main/services/', 'Feature services (model discovery, thinking runtime, help docs, connectors, build mode, ...).'],
  ['apps/desktop/src/main/store/', 'Persistence: electron-store settings/history and keychain-backed secrets.'],
  ['apps/desktop/src/main/ipc/', 'ipcMain handlers exposed to the renderer.'],
  ['apps/desktop/src/preload/', 'contextBridge API (`window.accomplish`).'],
  ['apps/desktop/src/renderer/', 'React UI: pages, components, Zustand stores, IPC wrapper.'],
  ['apps/desktop/resources/', 'Packaged resources: icons, NSIS installer hooks, stock Help pages (help-defaults).'],
  ['apps/desktop/resources/help-defaults/', 'Stock in-app Help pages, copied to the user\'s data folder on start.'],
  ['apps/desktop/skills/', 'Agent skills and MCP tools shipped with the app (SKILL.md files are read by the agent).'],
  ['apps/desktop/scripts/', 'Build, packaging, postinstall and dev helper scripts.'],
  ['apps/desktop/e2e/', 'Playwright end-to-end tests.'],
  ['apps/desktop/__tests__/', 'Vitest unit and integration tests.'],
  ['packages/shared/', 'Shared TypeScript types used by main and renderer.'],
  ['docs/', 'Design and feature notes.'],
  ['scripts/', 'Repo-level scripts: the repo map generator, the SPS validator and the shared function inventory.'],
];

const KEY_FILES = [
  ['package.json', 'Root workspace scripts (dev, build, typecheck, repo-map).'],
  ['pnpm-workspace.yaml', 'Workspace package list.'],
  ['.gitignore', 'Ignored files, including local agent notes (CLAUDE.md) and dev data (.dev-data/).'],
  ['.github/workflows/ci.yml', 'CI: install (frozen lockfile), typecheck, tests.'],
  ['.github/workflows/commitlint.yml', 'Checks that PR titles follow conventional commits.'],
  ['.github/workflows/release.yml', 'Release build workflow.'],
  ['apps/desktop/package.json', 'Desktop scripts, dependencies and electron-builder config (installer, portable, asar).'],
  ['apps/desktop/resources/installer.nsh', 'NSIS hooks: per-user install, "keep/remove app data" uninstall page, keeps <install>/data on update.'],
  ['apps/desktop/src/main/portable-data.ts', 'Chooses the data folder (.dev-data, <install>/data or default) before anything reads userData.'],
  ['apps/desktop/src/main/app-paths.ts', 'Single source of truth for app-owned folders; every data path resolves through here under the data folder.'],
  ['apps/desktop/src/main/index.ts', 'Electron bootstrap: single instance, protocol handler, window, service start-up.'],
  ['apps/desktop/src/main/ipc/handlers.ts', 'Most IPC handlers: tasks, settings, API keys, connectors, build mode.'],
  ['apps/desktop/src/main/ipc/model-provider-handlers.ts', 'IPC for custom providers, model discovery and thinking levels.'],
  ['apps/desktop/src/main/opencode/adapter.ts', 'Spawns and streams the OpenCode CLI; permissions, recovery, thinking-fallback retry.'],
  ['apps/desktop/src/main/opencode/config-generator.ts', 'Writes the per-agent opencode.json (providers, models, MCP servers, system prompt).'],
  ['apps/desktop/src/main/opencode/cli-path.ts', 'Finds the bundled OpenCode binary in dev and packaged builds.'],
  ['apps/desktop/src/main/opencode/xdg-env.ts', 'App-scoped XDG config/data/state/cache folders for OpenCode.'],
  ['apps/desktop/src/main/opencode/provider-key-env.ts', 'Passes custom provider keys to OpenCode via {env:...} instead of the config file.'],
  ['apps/desktop/src/main/opencode/task-manager.ts', 'Runs and queues tasks, dev-browser start-up.'],
  ['apps/desktop/src/main/services/model-discovery.ts', 'Live model lists from Anthropic and OpenAI-compatible providers (cached).'],
  ['apps/desktop/src/main/services/model-providers.ts', 'Merged provider/model catalogue for the UI.'],
  ['apps/desktop/src/main/services/thinking-runtime.ts', 'Per-model thinking options at runtime, incl. suppression after a rejection.'],
  ['apps/desktop/src/main/services/help-docs.ts', 'Syncs stock Help pages into the data folder and serves them.'],
  ['apps/desktop/src/main/store/secureStorage.ts', 'Secrets in the OS keychain only; legacy file migration.'],
  ['apps/desktop/src/main/store/appSettings.ts', 'App settings (electron-store), incl. model thinking levels.'],
  ['apps/desktop/src/main/store/taskHistory.ts', 'Task history persistence.'],
  ['apps/desktop/src/main/store/modelProviders.ts', 'Custom provider definitions.'],
  ['apps/desktop/src/main/store/freshInstallCleanup.ts', 'Clears old data after a macOS reinstall.'],
  ['apps/desktop/src/main/utils/bundled-node.ts', 'Paths to the bundled Node.js used by MCP servers.'],
  ['apps/desktop/src/preload/index.ts', 'Exposes window.accomplish; must match ipc/handlers.ts.'],
  ['apps/desktop/src/renderer/lib/accomplish.ts', 'Typed renderer wrapper for window.accomplish.'],
  ['apps/desktop/src/renderer/lib/ipc-errors.ts', 'Strips Electron\'s IPC error prefix for display.'],
  ['apps/desktop/src/renderer/App.tsx', 'Routes and the onboarding gate.'],
  ['apps/desktop/src/renderer/components/layout/SettingsDialog.tsx', 'Settings UI (very large; search for anchors).'],
  ['apps/desktop/src/renderer/pages/Onboarding.tsx', 'First-run setup (API key or local model).'],
  ['packages/shared/src/types/provider.ts', 'Provider/model types, current Claude models, local server presets.'],
  ['packages/shared/src/types/thinking.ts', 'Thinking levels, capabilities and provider option mapping.'],
  ['packages/shared/src/types/task.ts', 'Task and TaskConfig types.'],
  ['apps/desktop/scripts/postinstall.cjs', 'Rebuilds native modules (node-pty, keytar) and installs skill deps.'],
  ['apps/desktop/scripts/dev-clean.cjs', 'Cross-platform `pnpm dev` with CLEAN_START=1.'],
  ['apps/desktop/scripts/opencode-smoke.cjs', 'Smoke test for the bundled OpenCode CLI.'],
  ['apps/desktop/scripts/download-nodejs.cjs', 'Downloads the Node.js binaries bundled with the app.'],
  ['apps/desktop/scripts/package.cjs', 'electron-builder wrapper used by the build scripts.'],
  ['apps/desktop/e2e/playwright.config.ts', 'Playwright projects and settings.'],
  ['apps/desktop/e2e/fixtures/electron-app.ts', 'Launches the built app per test with a temporary --user-data-dir.'],
  ['scripts/repo-map.cjs', 'Generates this file and REPO_MAP.json.'],
  ['scripts/sps-validate.cjs', 'SPS structural validator: Mode A (changed functions) and Mode B (full repo), with baseline and JSON report support.'],
  ['scripts/lib/function-inventory.cjs', 'Shared AST function inventory behind the SPS validator and REPO_MAP.json.'],
  ['REPO_MAP.json', 'Machine-readable repo map: every in-scope function with line spans and SPS tag facts (consumed by tools and agents).'],
];

const DOC_ROLES = {
  'README.md': 'Main README: features, install, data location, local servers, commands, troubleshooting.',
  'AGENTS.md': 'Guide for AI coding agents and contributors: architecture, data/secrets, conventions, rules.',
  'CONTRIBUTING.md': 'How to contribute.',
  'WINDOWS_PORT_CHANGES.md': 'Changelog of the Windows port.',
  'REPO_MAP.md': 'This file.',
  'SPS_STANDARD.md': 'Structured Programming Specification standard: required and conditional SPS tags, agent rules, validator modes and the machine-readable function inventory.',
};

// ---------------------------------------------------------------------------------------------------------

const git = (args) => execSync(`git ${args}`, { cwd: ROOT, encoding: 'utf8' });
const tracked = new Set(git('ls-files').split(/\r?\n/).filter(Boolean));
tracked.add(OUTPUT);
tracked.add(JSON_OUTPUT);
const readText = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const link = (rel, line) => `[${rel}${line ? `:${line}` : ''}](${encodeURI(rel)}${line ? `#L${line}` : ''})`;
const esc = (s) => s.replace(/\|/g, '\\|');

function markdownInfo(rel) {
  if (rel === OUTPUT) return { title: 'Repo map', summary: '', headings: [] };
  const lines = readText(rel).split('\n');
  const headings = [];
  let inFence = false;
  let inFrontMatter = lines[0] === '---';
  let summary = '';
  let title = '';
  lines.forEach((line, i) => {
    if (inFrontMatter) {
      if (i > 0 && line === '---') inFrontMatter = false;
      const m = line.match(/^(name|description):\s*(.+)$/);
      if (m && m[1] === 'description' && !summary) summary = m[2].replace(/^['"]|['"]$/g, '');
      return;
    }
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) return;
    const h = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (h) {
      headings.push({ level: h[1].length, text: h[2], line: i + 1 });
      if (!title && h[1].length === 1) title = h[2];
      return;
    }
    if (!summary && line.trim() && !/^(<|>|\||!\[|---|\*\*\*|- \[|\s*[-*] )/.test(line.trim())) summary = line.trim();
  });
  if (summary.length > 160) summary = summary.slice(0, 157).replace(/\s+\S*$/, '') + '...';
  return { title, summary, headings };
}

function codeSymbols(rel) {
  const text = readText(rel).split('\n');
  const out = [];
  text.forEach((line, i) => {
    let m;
    if (/\.(ts|tsx)$/.test(rel)) {
      m = line.match(/^export\s+(?:default\s+)?(?:async\s+)?(function|class|const|interface|type|enum)\s+([A-Za-z0-9_$]+)/);
      if (m) out.push(`${m[2]}:${i + 1}`);
    } else if (/\.nsh$/.test(rel)) {
      m = line.match(/^\s*!macro\s+([A-Za-z0-9_]+)/) || line.match(/^\s*Function\s+([A-Za-z0-9_.]+)/);
      if (m) out.push(`${m[1]}:${i + 1}`);
    } else if (/package\.json$/.test(rel)) {
      m = line.match(/^\s{4}"([^"]+)":\s*"/);
      if (m && inScripts(text, i)) out.push(`${m[1]}:${i + 1}`);
    } else if (/\.ya?ml$/.test(rel)) {
      m = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
      if (m && inSection(text, i, 'jobs:')) out.push(`job ${m[1]}:${i + 1}`);
    }
  });
  return out;
}

function inScripts(lines, idx) {
  for (let j = idx; j >= 0; j--) {
    if (/^\s{2}"scripts":\s*\{/.test(lines[j])) return true;
    if (/^\s{2}"[^"]+":/.test(lines[j]) && j !== idx) return false;
  }
  return false;
}

function inSection(lines, idx, header) {
  for (let j = idx; j >= 0; j--) {
    if (lines[j].startsWith(header)) return true;
    if (/^[A-Za-z]/.test(lines[j])) return false;
  }
  return false;
}

function lineCount(rel) {
  return readText(rel).split('\n').length;
}

function docGroup(rel) {
  if (rel.startsWith('apps/desktop/resources/help-defaults/')) return 'help';
  if (rel.startsWith('apps/desktop/skills/')) return 'skills';
  if (rel.startsWith('.github/')) return 'github';
  return 'project';
}

function build() {
  const md = [...tracked].filter((f) => /\.md$/i.test(f) && !f.includes('node_modules')).sort();
  const out = [];
  out.push('# Repo map');
  out.push('');
  out.push('Generated by `scripts/repo-map.cjs` — run `pnpm repo-map` after adding, moving or renaming docs or key');
  out.push('files (`pnpm repo-map --check` reports whether this file is current). Line numbers point at section');
  out.push('headings and exported symbols; links open the file on GitHub at that line.');
  out.push('');
  out.push('Start with [README.md](README.md) (what the app does, install, commands) and [AGENTS.md](AGENTS.md)');
  out.push('(architecture, where data is stored, secrets policy, conventions).');
  out.push('');
  out.push('## Contents');
  out.push('');
  out.push('- [Directories](#directories)');
  out.push('- [Key files](#key-files)');
  out.push('- [Markdown files](#markdown-files)');
  out.push('  - [Project docs](#project-docs)');
  out.push('  - [GitHub templates](#github-templates)');
  out.push('  - [In-app Help pages](#in-app-help-pages)');
  out.push('  - [Agent skills](#agent-skills)');
  out.push('');

  out.push('## Directories');
  out.push('');
  out.push('| Folder | What is in it |');
  out.push('|---|---|');
  for (const [dir, desc] of DIRECTORIES) {
    if ([...tracked].some((f) => f.startsWith(dir))) out.push(`| \`${dir}\` | ${esc(desc)} |`);
  }
  out.push('');

  out.push('## Key files');
  out.push('');
  out.push('| File | Lines | Purpose | Where (symbol:line) |');
  out.push('|---|---|---|---|');
  for (const [rel, desc] of KEY_FILES) {
    if (!tracked.has(rel) || !fs.existsSync(path.join(ROOT, rel))) continue;
    const symbols = codeSymbols(rel);
    const shown = symbols.slice(0, 40).map((s) => `\`${s}\``).join(', ');
    const more = symbols.length > 40 ? ` … (+${symbols.length - 40} more)` : '';
    out.push(`| ${link(rel)} | ${lineCount(rel)} | ${esc(desc)} | ${shown}${more} |`);
  }
  out.push('');

  out.push('## Markdown files');
  out.push('');
  out.push('Every tracked `.md` file. "Runtime" marks files the app or agent reads while running (editing them changes');
  out.push('app behaviour or in-app content).');
  out.push('');

  const groups = [
    ['project', 'Project docs', 3, 'Read by people and coding agents; not loaded by the app.'],
    ['github', 'GitHub templates', 2, 'Used by GitHub for new issues and pull requests.'],
    ['help', 'In-app Help pages', 2,
      'Runtime. Copied into the app data folder on start; unedited copies are refreshed on update. When you change a page, add its previous hash to `apps/desktop/resources/help-defaults/.stock-history.json` if it is not there yet. Menu order and titles: `apps/desktop/resources/help-defaults/index.json`.'],
    ['skills', 'Agent skills', 2, 'Runtime. Read by the agent when a skill applies.'],
  ];

  for (const [key, title, depth, note] of groups) {
    const files = md.filter((f) => docGroup(f) === key);
    if (files.length === 0) continue;
    out.push(`### ${title}`);
    out.push('');
    out.push(note);
    out.push('');
    out.push('| File | Lines | What it is | Sections (line) |');
    out.push('|---|---|---|---|');
    for (const rel of files) {
      const info = markdownInfo(rel);
      const what = DOC_ROLES[rel] || info.summary || info.title || '';
      const sections = info.headings
        .filter((h) => h.level >= 2 && h.level <= depth)
        .map((h) => `${'·'.repeat(h.level - 2)}${h.text} (${h.line})`)
        .join('; ');
      const lines = rel === OUTPUT ? '' : String(lineCount(rel));
      out.push(`| ${link(rel)} | ${lines} | ${esc(what)} | ${esc(sections)} |`);
    }
    out.push('');
  }

  return out.join('\n');
}

/**
 * @sps
 * @what Builds the machine-readable repo map object: every in-scope file with its line count and its function inventory (name, kind, span, exported flag, parameter names and SPS tag facts), plus corpus statistics. Uses the same extraction module as the SPS validator, so tools and agents consume one shared inventory.
 * @params root - absolute repo root.
 * @sideEffects Reads all in-scope files and spawns git to list them.
 * @returns A plain JSON-serializable object `{ version, generator, standard, scope, statistics, files }` with files sorted by path and each file's functions sorted by line.
 * @invariants The output is deterministic for a given working tree (no timestamps), so `--check` can compare it byte for byte.
 */
function machineReadableMap(root) {
  const filesWithFunctions = new Map();
  const entries = inventory.buildInventory(root);
  for (const entry of entries) {
    if (!filesWithFunctions.has(entry.file)) filesWithFunctions.set(entry.file, []);
    filesWithFunctions.get(entry.file).push({
      name: entry.name,
      kind: entry.kind,
      line: entry.line,
      endLine: entry.endLine,
      exported: entry.exported,
      params: entry.params,
      sps: entry.sps.present,
      spsTags: Object.keys(entry.sps.tags).sort(),
    });
  }
  const files = inventory.listInScopeFiles(root).map((rel) => ({
    path: rel,
    lines: lineCount(rel),
    functions: filesWithFunctions.get(rel) || [],
  }));
  return {
    version: 1,
    generator: 'scripts/repo-map.cjs',
    standard: 'SPS_STANDARD.md',
    scope: 'apps/desktop/src, packages/<package>/src, scripts, apps/desktop/scripts (TypeScript/JavaScript; tests and build output excluded)',
    statistics: {
      files: files.length,
      functions: entries.length,
      functionsWithSps: entries.filter((entry) => entry.sps.present).length,
    },
    files,
  };
}

const jsonContent = `${JSON.stringify(machineReadableMap(ROOT), null, 2)}\n`;
const target = path.join(ROOT, OUTPUT);
const jsonTarget = path.join(ROOT, JSON_OUTPUT);
if (process.argv.includes('--check')) {
  const content = build();
  const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n') : '';
  if (current !== content) {
    console.error(`${OUTPUT} is out of date. Run: pnpm repo-map`);
    process.exit(1);
  }
  const currentJson = fs.existsSync(jsonTarget) ? fs.readFileSync(jsonTarget, 'utf8').replace(/\r\n/g, '\n') : '';
  if (currentJson !== jsonContent) {
    console.error(`${JSON_OUTPUT} is out of date. Run: pnpm repo-map`);
    process.exit(1);
  }
  console.log(`${OUTPUT} and ${JSON_OUTPUT} are up to date.`);
} else {
  // Write the JSON first: build() lists REPO_MAP.json in the key-files table
  // only when the file already exists on disk, so the markdown map must be
  // generated after the JSON exists, or the pair would be inconsistent.
  fs.writeFileSync(jsonTarget, jsonContent);
  fs.writeFileSync(target, build());
  console.log(`Wrote ${OUTPUT} and ${JSON_OUTPUT}`);
}
