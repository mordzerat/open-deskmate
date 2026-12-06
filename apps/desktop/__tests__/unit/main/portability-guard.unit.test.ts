/**
 * Portability guard.
 *
 * Scans every source file in src/main for the patterns that let app-owned data escape the
 * portable data folder (or that spawn a shell script the app cannot run on Windows), and fails
 * if any appear outside a documented allowlist. This locks in the portability work: reintroducing
 * a homedir/tmpdir/appData write, a `C:\Users\...` personal path, or a `.sh` spawn target breaks
 * the build here instead of shipping.
 *
 * The allowlist is intentional and each entry has a reason. Adding to it requires a good reason -
 * prefer resolving the path through src/main/app-paths.ts.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const SRC_MAIN = path.resolve(testDir, '../../../src/main');

/** Patterns that must not appear (outside the allowlist) in src/main. */
const FORBIDDEN: Array<{ name: string; re: RegExp }> = [
  { name: 'os.tmpdir()', re: /os\.tmpdir\(\)/ },
  { name: "getPath('temp')", re: /getPath\(\s*'temp'\s*\)/ },
  { name: "getPath('appData')", re: /getPath\(\s*'appData'\s*\)/ },
  { name: 'os.homedir()', re: /os\.homedir\(\)/ },
  { name: 'server.sh', re: /server\.sh/ },
  { name: 'bash/sh spawn', re: /spawn(?:Sync)?\(\s*['"](?:bash|sh)['"]/ },
];

/**
 * Allowlisted (file path relative to src/main -> forbidden patterns it may still use), with the
 * reason. These are legitimate: test-safe fallbacks, read-only discovery/probes, save-dialog
 * defaults, and the path module's own documentation.
 */
const ALLOWLIST: Record<string, { patterns: string[]; reason: string }> = {
  'app-paths.ts': {
    patterns: ['os.tmpdir()', 'os.homedir()', "getPath('temp')"],
    reason: 'Owns every app-owned path; os.tmpdir() is the test-safe data-root fallback, the rest are doc comments.',
  },
  'opencode/adapter.ts': {
    patterns: ["getPath('temp')"],
    reason: "app.getPath('temp') is the last-resort cwd fallback only if the agent workspace cannot be prepared.",
  },
  'store/modelLimits.ts': {
    patterns: ['os.tmpdir()'],
    reason: 'Test-only electron-store cwd (NODE_ENV=test / VITEST); production uses userData.',
  },
  'store/freshInstallCleanup.ts': {
    patterns: ["getPath('appData')"],
    reason: 'Read-only probe of known legacy app-name folders under appData.',
  },
  'store/secureStorage.ts': {
    patterns: ["getPath('appData')", 'os.homedir()'],
    reason: 'Read-only legacy secret-migration probe; os.homedir()/username derive a stable keychain service salt (no write).',
  },
  'ipc/handlers.ts': {
    patterns: ['os.homedir()'],
    reason: "Save-dialog defaultPath at ~/Downloads (user-facing chooser).",
  },
  'services/build-mode/file-service.ts': {
    patterns: ['os.homedir()'],
    reason: "Save-dialog defaultPath at ~/Downloads (user-facing chooser).",
  },
  'opencode/cli-path.ts': {
    patterns: ['os.homedir()'],
    reason: 'Read-only discovery of the user global OpenCode install (nvm / npm global); never a write target.',
  },
  'services/agent-workspace-default.ts': {
    patterns: ['os.homedir()'],
    reason: 'Legacy ~/agent-workspaces keep-if-it-has-user-content probe (migration aid).',
  },
};

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-electron') continue;
      out.push(...walkTsFiles(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('portability guard (src/main)', () => {
  it('scans a non-trivial number of source files', () => {
    const files = walkTsFiles(SRC_MAIN);
    expect(files.length).toBeGreaterThan(50);
  });

  it('has no app-owned data writes outside the data folder, and no .sh spawn targets', () => {
    const violations: string[] = [];
    for (const file of walkTsFiles(SRC_MAIN)) {
      const rel = path.relative(SRC_MAIN, file).split(path.sep).join('/');
      const src = fs.readFileSync(file, 'utf8');
      for (const { name, re } of FORBIDDEN) {
        if (!re.test(src)) continue;
        const allowed = ALLOWLIST[rel]?.patterns ?? [];
        if (!allowed.includes(name)) {
          violations.push(`${rel}  ->  ${name}`);
        }
      }
    }
    if (violations.length > 0) {
      throw new Error(
        'Portability violations found (app-owned data must live under the data folder via src/main/app-paths.ts):\n' +
          violations.join('\n') +
          '\nIf a use is legitimate, add it to the ALLOWLIST in this test with a reason.'
      );
    }
    expect(violations).toEqual([]);
  });
});
