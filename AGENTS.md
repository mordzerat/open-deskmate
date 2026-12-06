# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex and others) and contributors working in this repository.
For a file-by-file map of the repo and its docs, see [REPO_MAP.md](REPO_MAP.md).

## Project Overview

OpenDeskmate is a local-first desktop AI assistant built with Electron, forked from Openwork. The app hosts a local React UI (bundled via Vite) that talks to the main process through `contextBridge` IPC. The main process runs the bundled OpenCode CLI (via `node-pty`) to execute user tasks. Users bring their own model access: API keys for Anthropic, OpenAI, Google or xAI, or a local / OpenAI-compatible server (Ollama, Strata, LM Studio, llama.cpp). Keys are stored only in the OS keychain.

## Common Commands

Run from the repo root:

```bash
pnpm install                          # Install dependencies (CI uses --frozen-lockfile)
pnpm dev                              # Run the desktop app in dev mode (Vite + Electron)
pnpm dev:clean                        # Dev mode with CLEAN_START=1 (wipes .dev-data on launch; keys stay in the keychain)
pnpm build                            # Build all workspaces
pnpm build:desktop                    # Build the Windows desktop app (installer + portable)
pnpm lint                             # TypeScript checks
pnpm typecheck                        # Type validation
pnpm clean                            # Clean build outputs and node_modules
pnpm repo-map                         # Regenerate REPO_MAP.md and REPO_MAP.json
pnpm sps                              # SPS validation: changed and new functions only (Mode A)
pnpm sps:full                         # SPS validation: whole repository (Mode B)
pnpm -F @accomplish/desktop test      # Unit + integration tests (Vitest)
pnpm -F @accomplish/desktop test:e2e  # Playwright E2E tests (needs a prior build)
pnpm -F @accomplish/desktop opencode:smoke  # Smoke-test the bundled OpenCode CLI (see the script for env vars)
```

## Architecture

### Monorepo Layout
```
apps/desktop/     # Electron app (main/preload/renderer)
packages/shared/  # Shared TypeScript types
```

### Desktop App Structure (`apps/desktop/src/`)

**Main Process** (`main/`):
- `portable-data.ts` - Chooses the data folder; imported first by `index.ts` (see "Where data is stored")
- `index.ts` - Electron bootstrap, single-instance enforcement, `accomplish://` protocol handler
- `ipc/handlers.ts` - IPC handlers for task lifecycle, settings, onboarding, API keys
- `opencode/adapter.ts` - OpenCode CLI wrapper using `node-pty`; streams output, handles permissions, retries without thinking parameters when a provider rejects them
- `opencode/config-generator.ts` - Generates the per-agent `opencode.json` (providers, models, MCP servers, prompt)
- `services/model-discovery.ts` - Live model lists from Anthropic and custom OpenAI-compatible providers
- `services/thinking-runtime.ts` - Per-model thinking levels at runtime
- `store/secureStorage.ts` - Secrets via `keytar` (OS keychain only)
- `store/appSettings.ts` - App settings via `electron-store`
- `store/taskHistory.ts` - Task history persistence

**Preload** (`preload/index.ts`):
- Exposes the `window.accomplish` API via `contextBridge`
- Provides typed IPC methods for task operations, settings, events

**Renderer** (`renderer/`):
- `main.tsx` - React entry with HashRouter
- `App.tsx` - Main routing + onboarding gate
- `pages/` - Home, Execution, History, Build, Help, Onboarding, Subagents, WorkboardItem
- `components/layout/SettingsDialog.tsx` - Settings UI (very large: search for anchors instead of reading it whole)
- `stores/taskStore.ts` - Zustand store for task/UI state
- `lib/accomplish.ts` - Typed wrapper for the IPC API

### IPC Communication Flow
```
Renderer (React)
    ↓ window.accomplish.* calls
Preload (contextBridge)
    ↓ ipcRenderer.invoke
Main Process
    ↓ Native APIs (keytar, node-pty, electron-store)
    ↑ IPC events
Preload
    ↑ ipcRenderer.on callbacks
Renderer
```

### Key Dependencies
- `node-pty` - PTY for OpenCode CLI spawning
- `keytar` - Secret storage in the OS keychain
- `electron-store` - Local settings and history (never secrets)
- `opencode-ai` - Bundled OpenCode CLI (Anthropic, OpenAI, Google, xAI and OpenAI-compatible providers)

## Where data is stored

`src/main/portable-data.ts` sets Electron's `userData` before any other module reads it:

| How the app runs | Data folder |
|---|---|
| `pnpm dev` (unpackaged) | `<repo root>/.dev-data/` (git-ignored; each clone starts empty) |
| Packaged on Windows/Linux, install folder writable | `<install dir>/data/` |
| Packaged, install folder not writable (e.g. Program Files), or macOS | Electron's default (`%APPDATA%\<app name>` on Windows) |
| Started with `--user-data-dir=<path>` (E2E tests) | that path |

- Settings, tasks, history, plugins, skills, logs and the bundled OpenCode's config/data/state/cache (`opencode-xdg*` folders) all live there.
- The browser automation server (`skills/dev-browser`) keeps its profiles and the Chromium it downloads in `<data folder>/dev-browser` (passed as `DEV_BROWSER_DATA_DIR`). If it cannot start, tasks continue without browser automation.
- Each agent's working folder (Build mode, and Chat when no folder is set) defaults to `<data folder>/workspace/<agent>` (`src/main/services/agent-workspace-default.ts`). Build mode's "Select folder" accepts any folder; the choice is saved per agent in the `build-workspaces` store, relative to the data folder when it is inside it, so moving the install keeps working. Older versions used `C:\agent-workspaces\<agent>` (`~/agent-workspaces/<agent>` elsewhere); such a folder is kept only if it holds the user's own files.
- The NSIS uninstaller (`apps/desktop/resources/installer.nsh`) keeps `<install dir>/data` on updates and on "Keep app data", and removes it on "Remove app data".
- **Secrets never go there.** API keys and tokens are stored only in the OS keychain. If the keychain is unavailable, saving fails with `KeychainUnavailableError`. Custom provider keys reach OpenCode through `{env:OPENDESKMATE_PROVIDER_KEY_<ID>}` placeholders, never as plain text in `opencode.json`.

## Code Conventions

- TypeScript everywhere (no JS for app logic; small build scripts in `apps/desktop/scripts/` are `.cjs`)
- Use `pnpm -F @accomplish/desktop ...` for desktop-specific commands
- Shared types go in `packages/shared/src/types/`
- Renderer state via Zustand store actions
- Keep IPC handlers (`src/main/ipc/handlers.ts`), preload (`src/preload/index.ts`) and `src/renderer/lib/accomplish.ts` in sync

### Image Assets in Renderer

**IMPORTANT:** Always use ES module imports for images in the renderer, never absolute paths.

```typescript
// CORRECT - Use ES imports
import logoImage from '/assets/logo.png';
<img src={logoImage} alt="Logo" />

// WRONG - Absolute paths break in packaged app
<img src="/assets/logo.png" alt="Logo" />
```

**Why:** In development, Vite serves `/assets/...` from the public folder. But in the packaged Electron app, the renderer loads via the `file://` protocol, and absolute paths like `/assets/logo.png` resolve to the filesystem root instead of the app bundle. ES imports are processed by Vite to use `import.meta.url`, which works correctly in both environments.

Static assets go in `apps/desktop/public/assets/`.

## Environment Variables

- `CLEAN_START=1` - Wipe the data folder on app start (API keys in the keychain are kept)
- `E2E_SKIP_AUTH=1` / `E2E_MOCK_TASK_EVENTS=1` - Skip onboarding / mock task events (E2E tests)
- `OPENDESKMATE_OPENCODE_PRINT_LOGS=1` - Pass `--print-logs` to the OpenCode CLI
- `OPENDESKMATE_LOG_OPENCODE_CONFIG=1` - Log the generated OpenCode config
- `OPENCODE_CLI_PATH=<file>` - Dev only: run this OpenCode CLI instead of the bundled one. Without it, dev uses the CLI in `node_modules` (the version the app ships with) and falls back to a global install for the current OS, then `opencode` on PATH

## Testing

- Unit + integration: `pnpm -F @accomplish/desktop test` (Vitest; the secret store uses an in-memory keychain under test)
- Test isolation: `__tests__/global-setup.ts` and `__tests__/setup.ts` point HOME, APPDATA and XDG folders at a throwaway folder per test file, so stores never write to your real profile. Tests that create temp folders must delete them
- E2E: `pnpm -F @accomplish/desktop test:e2e` (Playwright, serial execution as Electron requires; each launch gets a temporary `--user-data-dir`)
- E2E config: `apps/desktop/e2e/playwright.config.ts`

## Bundled Node.js

The packaged app bundles standalone Node.js v22.23.5 binaries to ensure MCP servers work on machines without Node.js installed.

### Key Files
- `src/main/utils/bundled-node.ts` - Utility to get bundled node/npm/npx paths
- `scripts/download-nodejs.cjs` - Downloads Node.js binaries for all platforms
- `scripts/after-pack.cjs` - Copies the correct binary into the app bundle during build

### CRITICAL: Spawning npx/node in Main Process

**IMPORTANT:** When spawning `npx` or `node` in the main process, you MUST add the bundled Node.js bin directory to PATH. This is because `npx` uses a `#!/usr/bin/env node` shebang which looks for `node` in PATH.

```typescript
import { spawn } from 'child_process';
import { getNpxPath, getBundledNodePaths } from '../utils/bundled-node';

// Get bundled paths
const npxPath = getNpxPath();
const bundledPaths = getBundledNodePaths();

// Build environment with bundled node in PATH
let spawnEnv: NodeJS.ProcessEnv = { ...process.env };
if (bundledPaths) {
  const delimiter = process.platform === 'win32' ? ';' : ':';
  spawnEnv.PATH = `${bundledPaths.binDir}${delimiter}${process.env.PATH || ''}`;
}

// Spawn with the modified environment
spawn(npxPath, ['-y', 'some-package@latest'], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: spawnEnv,
});
```

**Why:** Without adding `bundledPaths.binDir` to PATH, the spawned process will fail with exit code 127 ("node not found") on machines that don't have Node.js installed system-wide.

### For MCP Server Configs

When generating MCP server configurations, pass `NODE_BIN_PATH` in the environment so spawned servers can add it to their PATH:

```typescript
environment: {
  NODE_BIN_PATH: bundledPaths?.binDir || '',
}
```

## Key Behaviors

- Single-instance enforcement - a second instance focuses the existing window
- Secrets stored only in the OS keychain (macOS Keychain, Windows Credential Manager, Linux Secret Service)
- API key validation via a test request to the respective provider API
- OpenCode CLI permissions are bridged to the UI via IPC `permission:request` / `permission:respond`
- Task output streams through `task:update` and `task:progress` IPC events

## SPS (Structured Programming Specification)

Every in-scope function, method and callable declaration carries an SPS
specification: a JSDoc block with `@sps`, `@what`, `@params` (one entry per
parameter) and `@sideEffects`, plus conditional `@returns`, `@pre`, `@post`,
`@throws` and `@invariants` where applicable. The full standard — required
tags, scope rules, agent rules and validator details — lives in
[SPS_STANDARD.md](SPS_STANDARD.md).

- Review a function's SPS before implementing or modifying it; when its
  behavior or contract changes, update the spec in the same edit.
- Run `pnpm sps` (Mode A: changed and new functions) before reporting a task
  complete. CI gates pull requests on it; `pnpm sps:full` (Mode B) reports
  whole-repo debt and supports a committed baseline for new-debt gating.
- `REPO_MAP.json` is the machine-readable function inventory (same extraction
  module as the validator, `scripts/lib/function-inventory.cjs`); regenerate it
  with `pnpm repo-map`.

## Repository Rules

- Never commit credentials, API keys, tokens, `.env` files, keychain data, or personal paths and usernames. Before committing, scan `git diff --cached` for `sk-`, `sk-ant-`, `Bearer`, `api_key` and `token=`.
- Keep machine-specific notes (local agent instructions such as `CLAUDE.md`) out of the repo; `.gitignore` excludes `CLAUDE.md`.
- Don't hardcode owner-specific values. Local server presets (Strata, LM Studio, llama.cpp) only provide editable default URLs.
- Don't break the existing Anthropic, OpenAI, Google, xAI or Ollama paths.
- Work on feature branches and open PRs. PR titles must follow conventional commits (`feat:`, `fix:`, `chore:`, ...); CI checks them.
- When you add, move or rename docs or key files, run `pnpm repo-map` and commit the updated `REPO_MAP.md` and `REPO_MAP.json`.
- New or modified functions must satisfy `SPS_STANDARD.md`; run `pnpm sps` (Mode A) before reporting a task complete.
