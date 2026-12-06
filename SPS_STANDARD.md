# Structured Programming Specification (SPS) Standard

Every function in this repository carries a short, machine-checkable specification
next to its declaration. Specs exist so defects have a single place to be
prevented, reproduced and fixed: the contract is written down before the code is
touched, and a validator — not the agent or the reviewer — decides whether the
code satisfies it.

This standard complements the Build Operator migration (see
`BUILD_OPERATOR_MIGRATION.md` when present): extracted seams are only useful if
their contracts are explicit.

## Mandatory requirements

Every in-scope function, method, and callable declaration must have an SPS
specification.

## Required documentation

- `@sps`: Identifies the specification.
- `@what`: Describes the function's purpose.
- `@params`: Documents every parameter.
- `@sideEffects`: Documents mutations, I/O, network calls, database operations
  and other external effects. Use `None` when the function is pure.

## Conditional documentation

- `@returns`: Required for functions returning a value.
- `@pre`: Required when meaningful preconditions exist.
- `@post`: Required when meaningful postconditions exist.
- `@throws`: Documents expected exceptions and error conditions. Required when
  the function body can throw.
- `@invariants`: Documents relevant conditions that must remain true.

## Format

Specifications are JSDoc block comments placed directly above the declaration:

```typescript
/**
 * @sps
 * @what Clamps a number into an inclusive range.
 * @params value - the number to clamp.
 * @params min - lower bound of the range.
 * @params max - upper bound of the range; must not be smaller than `min`.
 * @sideEffects None.
 * @returns `value` clamped to the inclusive range [`min`, `max`].
 * @pre `min <= max`.
 * @post The result is within [`min`, `max`] for any numeric `value`.
 */
export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
```

Rules of thumb:

- One `@params` entry per parameter, as `name - description`. Destructured
  parameters are documented binding by binding.
- `@sideEffects None.` is a valid, complete statement for pure functions.
- Keep the spec synchronized with the signature: if the behavior or contract
  changes, the spec changes in the same edit.

## Scope

In-scope code (validated by the SPS validator):

- `apps/desktop/src/**`, `packages/<package>/src/**` — application TypeScript.
- `scripts/**`, `apps/desktop/scripts/**` — repo tooling (`.cjs`).

In-scope callables:

- Named function declarations (`function foo() {}`), at any nesting level.
- Identifier-named variable-bound function expressions and arrows
  (`const foo = () => {}`), including `memo`/`forwardRef` wrappers.
- Named class and object-literal methods, constructors and accessors.

Out of scope:

- Anonymous callbacks passed directly as arguments, and arrow functions assigned
  as object-literal properties (e.g. inline JSX handlers).
- Computed or pattern-named variable declarations.
- Tests (`apps/desktop/__tests__/`, `apps/desktop/e2e/`, `*.test.*`,
  `*.spec.*`) and type-only declarations (interfaces, type aliases, function
  type members).
- Generated files and build output (`node_modules`, `dist*`, `release`,
  `.dev-data`, `coverage`).

## Agent rules

1. Never implement or modify a function without reviewing its SPS.
2. When modifying a function, update its SPS if its behavior or contract
   changes.
3. Never invent behavior in SPS documentation.
4. SPS must describe actual implementation behavior, not intended or assumed
   behavior.
5. Every parameter must be documented.
6. Keep specifications synchronized with function signatures.
7. Do not remove SPS documentation without a valid reason.
8. Do not mark a function complete unless all applicable requirements are
   satisfied.
9. Do not modify generated files or excluded directories.
10. Run the validator before reporting task completion.

## Completion criteria

The task is not considered complete until the independent SPS validator passes
for all modified and newly created functions.

The validator, not the agent, determines SPS structural compliance.

## Validation

The validator is `scripts/sps-validate.cjs`. It parses the AST with the
TypeScript compiler API, extracts every in-scope callable with
`scripts/lib/function-inventory.cjs`, and checks these structural rules:

| Rule | Check |
|---|---|
| `sps-tag` | The `@sps` marker tag is present. |
| `what` | `@what` is present and non-empty. |
| `params` | Every parameter has a `name - description` entry in `@params` (required when the callable takes parameters). |
| `sideEffects` | `@sideEffects` is present and non-empty. |
| `returns` | `@returns` is present and non-empty when the callable returns a value (explicit non-void annotation, or a `return <expr>` in the body). |
| `throws` | `@throws` is present and non-empty when the function body throws. |

`@pre`, `@post` and `@invariants` are judgment-based and are intentionally not
machine-checked; their meaningfulness is reviewed by humans and agents. The
validator also never judges whether a spec is *accurate* — only structurally
present and complete. Accuracy remains an agent/review responsibility (rules 3
and 4).

Exit codes: `0` = pass, `1` = violations found, `2` = usage or setup error.

### Mode A — Incremental validation

Recommended for agents. Only checks modified and newly added functions:

- functions whose declaration lines intersect a changed range in
  `git diff <base>...HEAD` (default base: `origin/main`, override with
  `--base <ref>`), plus uncommitted working-tree changes, plus every function
  in untracked (new) files.
- Fast feedback during development; prevents new SPS debt.

```bash
pnpm sps                                    # vs origin/main
node scripts/sps-validate.cjs --base <ref>  # explicit base
node scripts/sps-validate.cjs --json        # machine-readable output
```

### Mode B — Full validation

Recommended for CI. Checks the entire repository:

- Finds historical SPS debt.
- Ensures repository-wide compliance (incrementally, with a baseline).
- Detects functions missed by agents.

```bash
pnpm sps:full
node scripts/sps-validate.cjs --mode full --report sps-report.json
```

#### Baseline (known debt)

The repository predates this standard, so a baseline records existing violations
as known debt; only new or worsened violations fail:

```bash
node scripts/sps-validate.cjs --mode full --emit-baseline sps-baseline.json
node scripts/sps-validate.cjs --mode full --baseline sps-baseline.json
```

Baseline keys are `file::function::rule`, so they survive line-number drift.
Regenerate the baseline only when debt is fixed or intentionally accepted;
never add new keys to make failing work pass.

### CI

The `sps-validation` job in `.github/workflows/ci.yml` runs Mode A against the
pull request base (blocking) and Mode B as a non-blocking report artifact. A
team that wants a hard repo-wide gate can commit a baseline and run Mode B
against it in CI.

## Machine-readable inventory

`pnpm repo-map` writes two files:

- `REPO_MAP.md` — the human-facing map (unchanged in spirit).
- `REPO_MAP.json` — the machine-readable map: every in-scope file with its
  functions (`name`, `kind`, `line`, `endLine`, `exported`, `params`, `sps`,
  `spsTags`) plus corpus statistics, so other tools and agents can consume the
  same function inventory the validator uses.

Both the validator and the repo map extract functions through the single shared
module `scripts/lib/function-inventory.cjs`, so there is one definition of
"in-scope function" for the whole repository. `REPO_MAP.json` is deterministic;
`pnpm repo-map --check` verifies both files are current.