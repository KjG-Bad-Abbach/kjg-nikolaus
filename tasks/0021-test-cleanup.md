# Repository-wide test cleanup

## Rationale

Reduce repeat test time without losing required behavioral coverage.
Prioritize measured runtime savings, not the number of deleted tests.

## Concept overview

`Measure → inventory → approve coverage mapping → add covering tests → remove duplication → verify`

Keep domain branches and boundaries at the lowest practical layer.
Retain integration evidence for persistence, authorization, transactions and framework wiring, and E2E evidence for critical browser journeys and visual contracts.

## Implementation phases

Each implementation slot targets about one hour, including focused verification.
Stop at a verified entry boundary; split unfinished work into another slot rather than removing a test before its replacement passes.
Planning does not authorize implementation.
Execute approved slots one at a time when requested.

### Phase 1: Measure and rank the cleanup

Goal: establish the test-project inventory, baseline timings and coverage-preserving proposals before changing tests.

#### Acceptance criteria (AC)

- [ ] Measure each runnable suite once, serially, recording wall time, runner-reported execution time, test counts, exit status and setup/build overhead where available.
- [ ] Separate frontend browser and Node/SSR collectors, backend unit/API and disposable integration files, E2E browser projects, and the two Node tooling suites.
- [ ] Inventory the baseline-dependent upgrade rehearsal; measure it only with an explicitly selected compatible baseline.
- [ ] Inventory the manual real-stack demo smoke separately; measure it only against an explicitly selected owned synthetic run and scenario.
- [ ] Delegate one `review-tests` findings-only inventory per test project, without executing additional suites.
- [ ] Deduplicate findings into exact source-test → covering-test mappings, distinguishing existing coverage from replacements to add first.
- [ ] Rank proposed slots by conservative runtime reduction, accounting for browser-project multiplication, parallelism, replacement cost and startup costs that remain.
- [ ] Present one short `test | action | covered by` table for approval, including every unclear proposal and deletion without named existing coverage.

### Phase 2: Apply the ranked cleanup slots

Goal: remove the most expensive approved duplication first while preserving all required assertions.

#### Acceptance criteria (AC)

- [ ] Populate the ranked slot list below from completed measurements and inventories before implementation.
- [ ] Use a fresh `step-runner` session for each project-specific slot.
- [ ] Run the relevant existing tests before edits, then add any missing lower-layer test and demonstrate that it passes before removing its higher-layer counterpart.
- [ ] Preserve unique assertions when extending an existing journey or merging data-driven cases.
- [ ] Run only touched tests during a slot; use no full-suite runs, broad coverage collectors or snapshot updates.
- [ ] Return a failing covering test as a question; do not repair production behavior, weaken the test or continue its deletion.
- [ ] Record completed entries and focused verification without treating fewer tests alone as a performance gain.

#### Ranked slots

[NEEDS CLARIFICATION] Baseline measurements and inventory findings are in progress.
Replace this placeholder with project-specific, roughly one-hour slots ordered by measured benefit.

### Phase 3: Verify and record the cleanup

Goal: establish behavioral preservation and report the measured improvement before committing.

#### Acceptance criteria (AC)

- [ ] Independently review the test-only changes and confirm that production files, dependencies, coverage thresholds and screenshot baselines remain unchanged.
- [ ] Complete formatting and static checks before the final test run.
- [ ] Compare before/after coverage for production files exercised by changed tests using installed tooling and identical collection settings; report every drop.
- [ ] Compare scoped mutation results only if tooling is already installed; otherwise record its absence without installing it.
- [ ] Run the complete default suite, including all configured E2E browser projects and both Node tooling suites, exactly once after all edits as the last verification action before committing.
- [ ] Run frontend collectors serially with no frontend server or competing generator, and retain coverage merge behavior.
- [ ] Capture final output in timestamped logs with commands, working-copy state, scope, exit codes and completion status; investigate logs instead of rerunning unchanged suites.
- [ ] Report runtime changes separately from estimates, failures, skipped tests and unverified upgrade/deployment checks.
- [ ] Append one `## Test changes` section naming each deletion as `deleted X, covered by Y`, plus merges and added covering tests.
- [ ] Commit only the approved test-cleanup concern using `vcs-commit`; include the plan, exclude scratch evidence and unrelated work, and do not rerun suites through commit hooks.

## Out of Scope

- Features, production behavior or production-code refactoring to make tests easier.
- Dependency acquisition, new tooling, expanded integration access, CI changes, altered test-project matrices or reduced coverage thresholds.
- Deleting required behavior without explicit approval.
- Updating or deleting visual baselines to obtain a passing run.
- Real email, deployed authorization, PostgreSQL rollout validation or invented upgrade baselines.

## Technical details

### Test-project map

| Project | Test corpus | Baseline and final entry point |
| --- | --- | --- |
| Backend default | `backend/tests/**/*.test.ts`, including disposable integration tests | `pnpm --dir backend test` |
| Frontend client and server | `frontend/src/` browser, Node and SSR tests; shared completion behavior exercised by consumers | `pnpm --dir frontend test:unit` |
| E2E and HTTP fixture contracts | `frontend/e2e/`, including the webserver prerequisite check | `pnpm --dir frontend test:e2e` |
| Strapi tooling | `scripts/strapi-versions.test.mjs` | `node --test scripts/strapi-versions.test.mjs` |
| Disposable review tooling | `scripts/booking-review-demo/demo.test.mjs` | `node --test scripts/booking-review-demo/demo.test.mjs` |
| Upgrade rehearsal | `backend/tests/rehearsal/mainUpgrade.check.ts` | Separate baseline-dependent command in the [database guide](../backend/database/README.md#rehearse-upgrades-with-a-compatible-baseline) |
| Manual real-stack smoke | `scripts/booking-review-demo/smoke.mjs` | `node scripts/booking-review-demo/smoke.mjs <owned-manifest>`; requires a running synthetic review stack |

The frontend auth-specific configuration selects tests already in the default corpus; do not count or run those twice.
Shared completion code has no standalone test script; preserve consumer/runtime contracts rather than assuming identical imports are redundant.

### Execution constraints

Follow the [testing standards](../docs/TESTING_STANDARDS.md), [development constraints](../DEVELOPMENT.md) and [frontend coverage instructions](../frontend/README.md#check-and-test).
Set both dependency-verification environment variables before every pnpm execution.
Use existing approved dependencies and provisioned browsers only.
Do not use the pre-commit wrapper scripts for measurement or final verification: they install dependencies and repeat full CI commands.

Keep raw timing reports and review findings outside committed documentation; summarize decisions and measured results here.
The initial timing baseline and the single final post-cleanup suite run are separate runs explicitly requested for this task.

## Notes / risks / open questions

- [NEEDS CLARIFICATION] Compatible upgrade baseline source, or explicit deferral of rehearsal execution.
- [NEEDS CLARIFICATION] Owned synthetic review run/scenario, or explicit deferral of manual real-stack smoke measurement.
- One local baseline sample gives directional timings, not a statistical benchmark or a CI runtime guarantee.
- Removing a branch assertion from an integration test may save no startup time if its suite must still launch the same application.
- Data-driven merges usually improve maintenance, not runtime, when they execute the same cases and setup.
- Obtain explicit approval for the consolidated deletion table before edits, following the repository's deletion rule.
- No tests or production behavior have been changed by this plan.
