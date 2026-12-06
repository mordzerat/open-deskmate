# Build Operator Migration Log

Strangler migration of the Build Operator surface (`apps/desktop/src/renderer/pages/Build.tsx`,
~17.7k lines) started 2026-12-06. Goal: make future defects easier to prevent,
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

## Verification

- E2E: 29/29 green (was 19 failed / 10 passed before the rewrite).
- Unit: no new failures vs baseline (57 failed / 1267 passed / 12 skipped;
  baseline 58/1266/12 — pre-existing frontend harness noise).
- Typecheck clean at every gate.

## Follow-up wave (not yet done)

- **Step 3:** `useBuildTerminals` hook (terminal snapshot, ensure-on-visible,
  polling, tab actions). The zombie-terminal bug class is already fixed on the
  main side (Phase 2); this is renderer-side ownership.
- **Steps 4-5:** extract presentation modules (BuildToolbar, BuildHistoryDropdown,
  BuildTerminalSection, BuildRuntimeLogsSection, BuildDiffSection,
  BuildWorkspacePanel) and the task-runner/view-persistence hooks; shrink
  Build.tsx toward a composition root.
- **Seam tests:** unit tests per extracted hook.
- **SettingsDialog.tsx:** same god-component disease; deferred to a later wave.

## Standing rules

- Each step gated by: typecheck, Build Operator specs, full E2E.
- Preserve over replace; stop and report when evidence contradicts the plan.