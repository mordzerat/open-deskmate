# Build Operator Migration Log

Strangler migration of the Build Operator surface (`apps/desktop/src/renderer/pages/Build.tsx`,
~17k lines) started 2026-12-06. Goal: make future defects easier to prevent,
reproduce and fix by giving every defect class a single owner, and shrink the
god-component incrementally without a rewrite.

## Root causes found (Phase 0 sweep)

1. **No task-lifecycle contract.** Task completion is event-based in main, but
   dependent resources were not bound to it: Build terminals only closed via an
   explicit click or app shutdown (`closeSession` called only from
   `handlers.ts` and `index.ts` shutdown); the Build history list was
   pull-based (refresh only on open/query/agent-change) while chat tasks
   completed elsewhere.
2. **Competing state writers.** Section visibility was three booleans written
   from 8+ places; the "Show tools" buttons set raw booleans and bypassed the
   hidden-lock clearing, so a click could be a no-op for locked sections.
3. **No coverage of the affected surface.** Zero renderer tests existed; the
   E2E suite described a UI that no longer exists (stale testids), so it was
   red/fictional and caught none of the above.
4. **Permission modal stuck after Deny.** Nothing in renderer or main ever
   cleared the modal request state on deny.

## Landed

| Commit | What |
|---|---|
| (PR #2) | Phase 0 E2E net (`e2e/specs/build-operator.spec.ts`) + instrumentation testids |
| (PR #2) | Phase 1: `updateTaskStatus` mirrors terminal task statuses into the Build history registry (`store/taskHistory.ts` seam; `store/buildTaskHistory.ts`); Build history refreshes live on completion |
| (PR #2) | Phase 2: terminals + build runtime close on completion (`services/task-lifecycle-effects.ts`) |
| (PR #2) | Permission modal dismisses on every decision (`App.tsx`) |
| (PR #2) | Stale E2E suite rewritten against the current UI (home/settings/execution) |
| `e041f1c` | Phase 4 step 1: `useBuildSections` hook (single owner of visibility + locks) |
| `ee5aecf` | Phase 4 step 2: `useBuildHistory` hook (single owner of the history list) |
| (PR #4, `cc9a0f7`) | Phase 4 step 3: `useBuildTerminals` hook (terminal snapshot, pane ids, ensure-on-visible, polling, tab actions) |
| `efab23f` | Phase 4 step 3.5: runtime screenshot annotation core (565 lines, pure move) extracted to `lib/build-runtime-screenshot.ts` |
| `37c44b4` | First renderer seam tests: 28 tests for `useBuildSections` (jsdom unit project) |
| `53a5a6a` | SPS specs for the screenshot module (23/23 functions) |
| (main, `a5c923d`) | SPS standard + structural validator + machine-readable `REPO_MAP.json` (see `SPS_STANDARD.md`); wave code is now spec-gated by `pnpm sps` |
| `a8c5874` | Phase 4 step 4a: diff cluster extraction — `lib/build-diff.ts` + `BuildSideBySideDiffViewer`/`BuildUnifiedDiffViewer`; Build.tsx 16,987 → 16,257 lines (pure move, 681 lines matched mechanically) |
| `b323972` | Seam tests for `useBuildHistory` (13) + `useBuildTerminals` (16) — 57 renderer tests total |

## Verification

- E2E: 29/29 green at step 3 and re-run as the batched gate before this wave
  merged into main: **29/29 green (2.0 min), build clean**. (CI's mac E2E job
  is separately red on a pre-existing Node-binary checksum mismatch, unrelated
  to this work.)
- Unit: no new failures vs baseline (57 failed / 1267 passed / 12 skipped;
  baseline 58/1266/12 — pre-existing frontend harness noise); 57 new renderer
  seam tests all green.
- Typecheck clean at every gate; `pnpm sps` (Mode A) clean for every wave
  function (screenshot module 23/23, diff modules 21/21 specced).

## Follow-up wave (in progress)

- **Steps 4-5 (remaining):** in-page JSX sections (BuildToolbar,
  BuildHistoryDropdown, BuildTerminalSection, BuildRuntimeLogsSection,
  BuildDiffSection shell, BuildWorkspacePanel) and the task-runner /
  view-persistence hooks; shrink Build.tsx toward a composition root.
- **Seam tests:** the three extracted hooks are covered (57 tests); pure-module
  tests ride along with each further extraction.
- **SettingsDialog.tsx:** same god-component disease; deferred to a later wave.

## Standing rules

- Each step gated by: typecheck, Build Operator specs, full E2E (batched gate
  before merging the wave into main).
- New or modified functions must satisfy `SPS_STANDARD.md`; run `pnpm sps`
  before reporting a step complete.
- Workflow (owner instruction, 2026-12-06): land work by merging into `main`
  directly — no pull requests.
- Preserve over replace; stop and report when evidence contradicts the plan.