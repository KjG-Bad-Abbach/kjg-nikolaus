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

- [x] Rerun the previously failed E2E selection without competing work; record executed counts, elapsed time, skips and source stability.
- [ ] Measure each runnable suite serially, recording wall time, runner-reported execution time, test counts, exit status and setup/build overhead where available.
- [ ] Separate frontend browser and Node/SSR collectors, backend unit/API and disposable integration files, E2E browser projects, and the two Node tooling suites.
- [ ] Inventory the baseline-dependent upgrade rehearsal; measure it only with an explicitly selected compatible baseline.
- [ ] Inventory the manual real-stack demo smoke separately; measure it only against an explicitly selected owned synthetic run and scenario.
- [x] Delegate one `review-tests` findings-only inventory per test project, without executing additional suites.
- [ ] Deduplicate findings into exact source-test → covering-test mappings, distinguishing existing coverage from replacements to add first.
- [ ] Rank proposed slots by conservative runtime reduction, accounting for browser-project multiplication, parallelism, replacement cost and startup costs that remain.
- [ ] Present one short `test | action | covered by` table for approval, including every unclear proposal and deletion without named existing coverage.

### Phase 2: Apply the ranked cleanup slots

Goal: remove the most expensive approved duplication first while preserving all required assertions.

#### Acceptance criteria (AC)

- [ ] Confirm the provisional ranked slots below against a stable baseline before implementation.
- [ ] Use a fresh `step-runner` session for each project-specific slot.
- [ ] Run the relevant existing tests before edits, then add any missing lower-layer test and demonstrate that it passes before removing its higher-layer counterpart.
- [ ] Preserve unique assertions when extending an existing journey or merging data-driven cases.
- [ ] Run only touched tests during a slot; use no full-suite runs, broad coverage collectors or snapshot updates.
- [ ] Return a failing covering test as a question; do not repair production behavior, weaken the test or continue its deletion.
- [ ] Record completed entries and focused verification without treating fewer tests alone as a performance gain.

#### Ranked slots

Each numbered row targets one hour: roughly 10 minutes for the focused baseline, 35 minutes for changes and 15 minutes for focused verification.
Cross-project entries use separate fresh `step-runner` calls; the covering-test entry must finish before its E2E entry starts.
Split a row if its characterization or verification exceeds the timebox.

The runtime column is measured test-body time targeted by the proposal, not promised net savings.
Moved assertions, replacement tests and unchanged startup costs reduce savings.
Chromium-only figures must not be multiplied into an asserted all-browser speedup.
E2E target totals combine successful cases from the initial attempt and the failed-only rerun on different checkouts.
They are observed costs, not one same-revision full-suite benchmark.
The provisional order favors direct removals before characterization-heavy reductions and merges whose assertions still need execution.

| Slot | Test project and cleanup                                                                                                                                        | Measured target time                                                                | Covering evidence and prerequisite                                                                                                                                                                                                                                                               |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0    | Revalidate exact retirement/coverage mappings against current tests                                                                                             | About one hour; no additional full-suite run authorized                             | Keep all tests until the current behavior and proposed deletions are approved.                                                                                                                                                                                                                   |
| 1    | E2E assignment: remove redundant capacity `team`/`details` lifecycle variants, stale-capacity retry, saved-override sent-team variant and failed-rename restore | 49.1 s across three projects                                                        | Existing assignment page capacity/retry/remount and team-rename tests; appointment current-sent-flag matrix; retain the checkbox lifecycle, materialized-instant team journey and rename retry.                                                                                                  |
| 2    | E2E email: reduce scheduling, reset and missing-template data variants                                                                                          | 41.0 s across three projects                                                        | Existing wizard scheduling/recovery/original-minute matrices and template loader cases; retain complementary timestamp/null and team-day/overlap journeys.                                                                                                                                       |
| 3    | Backend persistence: remove only sender `read` and `mismatch` rows                                                                                              | 26.3 s on the backend critical file                                                 | Existing pipeline read-failure and saved-field-agreement cases; add a two-booking stale-hint rejection/continuation case FIRST.                                                                                                                                                                  |
| 4    | E2E overview: reduce deadline, final-date and inventory-state tables                                                                                            | 21.9 s across three projects                                                        | Existing BookingTable family-boundary, DeadlineSummary, adminWorkFocus and loader/page inventory cases; retain keyboard sorting, missing-final-date handoff and unavailable-inventory recovery.                                                                                                  |
| 5    | Email wizard journey: merge seven fragments; lower search/empty branches and Ada/Linus follow-up variants                                                       | 42.5 s across three projects before merged-journey cost                             | Add full zero-counter assertions to the existing empty-page test FIRST; extend `should display booking information` through confirmation cancellation before removing follow-up variants; preserve progress, controls, counters, sent-row restrictions, preview envelope and no-send assertions. |
| 6    | Assignment recovery: lower internal-team, slotless-restore and row-time recovery variants                                                                       | 36.0 s across three projects before replacement cost                                | Add internal sent-team preservation, absent-confirmation retry/restore and row-time restore/retry-cancel page cases FIRST; retain one real HTTP retry/approval journey per failure.                                                                                                              |
| 7    | E2E overview composition: merge count failures and search/filter journey into existing destinations                                                             | 16.5 s across three projects before moved assertions                                | Existing summary/layout/table contracts; preserve unknown counts and recovery in failed-read destinations, and input/filter recovery in the paginated-read destination.                                                                                                                          |
| 8    | E2E uncertainty: merge reset/reselection and false/unavailable status-read journeys                                                                             | 22.3 s across three projects before moved assertions                                | Existing wizard uncertainty/risk tables; retain each transition, read-only status requests, ordinary-versus-risk approval, exact recipient/delivery counts and no replay.                                                                                                                        |
| 9    | E2E sent assignment: combine cancel/failure/approval; merge inventory into the private-create journey                                                           | 18.1 s across three projects before moved assertions                                | Existing cancel/approved-failure page cases and loader/grid identities; preserve native private requests, saved-state reload and exact counts; preserve the expanded persistent-activation contract FIRST.                                                                                       |
| 10   | Public E2E: fold heading smoke into initialization; reduce zone variants; merge slot-search round trip                                                          | 9.6 s across three projects before replacement/move cost                            | Add Berlin-browser/configured-zone page cases and Address round-trip search retention FIRST; retain Tokyo contact submission, all screenshots and genuine HTTP bootstrap.                                                                                                                        |
| 11   | Browser wizard: reduce completion-event, deadline, malformed-timestamp and reconciliation variants; merge presentation checkpoints                              | Profile wizard file: 102.1 s; actual reduction requires focused measurement         | Existing customizer event matrix, Node deadline/timestamp/projection tables and retained wizard transitions; consolidate initial/busy assertions before removing their old fixtures.                                                                                                             |
| 12   | Browser assignment: narrow overlap lifecycle, blocked-capacity and atomic-row variants; lower time/name arithmetic                                              | Profile assignment page file: 98.1 s; actual reduction requires focused measurement | Add exact time-composition/name unit rows FIRST; preserve every entrypoint, native keyboard/live-clock behavior, exact request fields and positive overlap approval.                                                                                                                             |
| 13   | Strapi tooling: retire six wrapper validation variants and one current-marker version                                                                           | Only part of a 12.0 s suite                                                         | Add three missing direct marker/core cases FIRST; keep shell abort/no-acquisition, numeric downgrade, cross-manifest mismatch and non-default current-marker sentinels.                                                                                                                          |

Slots 11–12 must both be considered when interpreting frontend wall time: the browser runner overlaps the 102.1 s wizard file and 98.1 s assignment file.
Trimming only a noncritical file may not shorten the collector.

#### Exact retirement boundaries for the first slots

These are proposed changes, not deletion approval.
Named patterns refer to existing parameterized test titles.

| Test                                                                                                                                       | Action                                                                                | Covered by                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `admin-assign-slots.test.ts`: `page-local capacity exception permits team/details assignment…`; `failed over-capacity assignment retries…` | Remove those three cases; retain checkbox lifecycle and all unique browser assertions | `AssignmentPage_FullSlotCapacityOverrideVia%s…`, `AssignmentPage_CapacityOverrideDisabledAfterWriteFailure…`, `AssignmentPage_CapacityOverrideAfterOccupancyDrops…`, `AssignmentPage_CapacityOverrideRemount…` in the assignment page spec |
| Same E2E file: `sent native team reassignment preserves the full saved override…`                                                          | Remove saved-override variant only                                                    | `PlanningAssignmentPatch_Sent%sOverride%s…` in `appointment.spec.ts`; `AssignmentPage_TeamSelectionSent%sOverride%s…`; retained materialized-slot-instant E2E                                                                              |
| Same E2E file: `failed team rename retains unsaved input and supports restore…`                                                            | Remove restore variant only                                                           | `AssignmentPage_TeamRenameFailure…`, failed-phase `AssignmentPage_Team%sLogout…`; retained E2E rename retry                                                                                                                                |
| `persistence.test.ts`: `SendEmails_read_Expect_HonestOutcomesAndIndependentPersistedFlags`                                                 | Remove only this row                                                                  | `confirmationPipeline.test.ts`: `SendEmails_%sFailure_Expect_PerBookingFailureWithoutReplayOrSecrets` with `read`                                                                                                                          |
| Same persistence table: `SendEmails_mismatch_Expect_HonestOutcomesAndIndependentPersistedFlags`                                            | Add batch-continuation characterization FIRST, then remove this row                   | Extend `SendEmails_SavedFields%jSupplied%j_Expect_Agreement%sBeforeEffects`: first stale-hint booking rejected without effects, second booking sent/persisted                                                                              |
| `admin-email-preview.test.ts`: fresh timestamp/overlap and null/team-day; recovered timestamp/team-day and null/overlap                    | Remove four complementary variants only                                               | `Customize_SchedulingException($warning,$scenario)…`, `DraftRecovery_SchedulingException($warning,$scenario)…` in `EmailWizard.svelte.spec.ts`; retain the opposite pairings                                                               |
| Same preview file: `completed patch-only customization…original minute resets`; missing subject-only/body-only template variants           | Remove three variants; keep clear reset and both-missing-template journeys            | `Customize_RestoreOriginalMinute(%s)…`; send-email loader `Load_%s_Expect_EmptyPageInputs`; existing empty-template page warning                                                                                                           |
| `admin-send-emails.test.ts`: Ada/Linus `booking follow-up focuses…`                                                                        | Remove two data variants; retain Grace and unavailable-target journeys                | `SendEmailsPage_FollowUp%s…` and loader `Load_BookingFocus%s…`                                                                                                                                                                             |

Expand the remaining slots to equally exact approved case mappings before delegation.
If a covering test is itself consolidated later, update the mapping to its final surviving owner before removing either copy.

#### Lower-priority candidates remain unapproved

The repository-wide inventory includes the following work, but measurements do not justify presenting it as the first runtime-saving tranche.
Retain these tests unless a later explicit proposal names the exact removals and passing replacements.

| Later work                                                                            | Suggested one-hour units                                                                                                                               | Reason for lower priority                                                                                                                                     |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend assignment allocation, intent/capacity, shared cutoff and team-input matrices | Allocation units; malformed/capacity units; cutoff/team parser units, each before native reductions                                                    | Deadline-enforcement file is 101.7 s and teams 28.2 s, both overlapped by the 307.4 s persistence file; fewer cases need not shorten the default backend run. |
| Backend rendering, defaults, validation, URL and placeholder/route-detector cleanup   | One slot each for defaults; rendering bindings; timezone/security rendering; validators; URL/scaffold cleanup                                          | Pipeline file is only 1.5 s and provisioning 0.3 s; primarily layering/maintenance work.                                                                      |
| Frontend Node read/save/outcome matrices                                              | Duration/calendar units; saved-acknowledgment units; read/layout reductions; action/grammar reductions; parent/outcome reductions                      | Entire Node collector is 12.0 s; preserve native request/error/authentication boundaries.                                                                     |
| Frontend Node fixtures and bootstrap                                                  | Bootstrap transport; deadline/SSR/unsaved-event consolidation; autosave/selection fixtures; handler/API/formatting tables                              | Some merges retain all runtime rows; most benefit is maintenance rather than suite time.                                                                      |
| Browser shared rules and components                                                   | Pure status ownership; reactive completion; badges/table consumers; rich-text boundaries; feedback/summary lifecycle merges; preview/customizer merges | Keep reactive/browser contracts; pure status file's body is only 0.024 s.                                                                                     |
| Icons, primitive attributes and field-forwarding tables                               | One focused contract-table slot per related component family                                                                                           | Preserve every component/key/input row; no runtime saving claimed.                                                                                            |

Do not pursue parser/action/filter/retirement-predicate extraction: those inventory suggestions require production edits.
Retain exhaustive installed/canonical package parity and unsupported-state probes by default; weakening or removing their distinct contracts needs a separate explicit decision.
Retain the upgrade rehearsal and manual real-stack smoke unchanged.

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

| Project                        | Test corpus                                                                                    | Baseline and final entry point                                                                                                          |
| ------------------------------ | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Backend default                | `backend/tests/**/*.test.ts`, including disposable integration tests                           | `pnpm --dir backend test`                                                                                                               |
| Frontend client and server     | `frontend/src/` browser, Node and SSR tests; shared completion behavior exercised by consumers | `pnpm --dir frontend test:unit`                                                                                                         |
| E2E and HTTP fixture contracts | `frontend/e2e/`, including the webserver prerequisite check                                    | `pnpm --dir frontend test:e2e`                                                                                                          |
| Strapi tooling                 | `scripts/strapi-versions.test.mjs`                                                             | `node --test scripts/strapi-versions.test.mjs`                                                                                          |
| Disposable review tooling      | `scripts/booking-review-demo/demo.test.mjs`                                                    | `node --test scripts/booking-review-demo/demo.test.mjs`                                                                                 |
| Upgrade rehearsal              | `backend/tests/rehearsal/mainUpgrade.check.ts`                                                 | Separate baseline-dependent command in the [database guide](../backend/database/README.md#rehearse-upgrades-with-a-compatible-baseline) |
| Manual real-stack smoke        | `scripts/booking-review-demo/smoke.mjs`                                                        | `node scripts/booking-review-demo/smoke.mjs <owned-manifest>`; requires a running synthetic review stack                                |

The frontend auth-specific configuration selects tests already in the default corpus; do not count or run those twice.
Shared completion code has no standalone test script; preserve consumer/runtime contracts rather than assuming identical imports are redundant.

### Measured profile

Serial local measurements used Node 22.23.5, installed dependencies, provisioned browsers and unchanged suite configuration.
Review inventories covered 22 backend files, 59 browser files, 40 Node/SSR files, 19 Playwright files, the HTTP prerequisite check, both Node tooling files and the two manual entrypoints.

| Suite                                    | Wall time   | Outcome                                                                       |
| ---------------------------------------- | ----------- | ----------------------------------------------------------------------------- |
| Initial E2E attempt, all three projects  | 28 m 45.3 s | Exit 1: 313 passed, 364 failed, 4 skipped; not a healthy performance baseline |
| Failed-only E2E rerun                    | 11 m 16.5 s | Exit 0: 364 selected, 363 executed/passed, 1 skipped; no failures or retries  |
| Backend, including coverage              | 5 m 11.1 s  | Exit 0: 798 passed                                                            |
| Frontend browser + Node + coverage merge | 2 m 13.7 s  | Exit 0: 3,213 passed                                                          |
| Strapi tooling                           | 12.0 s      | Exit 0: 98 passed                                                             |
| Disposable review tooling                | 6.1 s       | Exit 0: 21 passed                                                             |
| Upgrade rehearsal                        | Unmeasured  | Compatible historical baseline not selected                                   |
| Manual real-stack smoke                  | Unmeasured  | Fresh owned scenario/run not selected                                         |

Frontend collector durations were 111.9 s browser and 12.0 s Node; wrapper/report work accounts for the remaining wall time.
Do not add the merge reporter's repeated test totals or 124.0 s duration as another execution.
Backend test-body totals overlap across files; persistence alone occupied 307.4 s.
The complete Chromium E2E pass covered 227 tests and 396.3 s of test bodies.

The initial E2E server exited while Firefox was running after an `ENOENT` opening a built JavaScript asset.
The checkout also changed during that attempt; a competing rebuild remains plausible, not established.
Use successful observations rather than the initial connection-refusal failures when estimating cleanup targets.

The failed-only rerun ran on 2026-11-30 from 17:33:20.599 to 17:44:37.089 UTC, using one worker.
Playwright reported 675.1 s; the 676.5 s wall time also includes command startup and configured fixture checks/build/server startup.

| Rerun project   | Selected | Executed and passed | Failed | Skipped |
| --------------- | -------- | ------------------- | ------ | ------- |
| Firefox         | 146      | 145                 | 0      | 1       |
| Mobile Chromium | 218      | 218                 | 0      | 0       |
| Total           | 364      | 363                 | 0      | 1       |

Counts refer to Playwright cases, excluding its startup fixture checks.
The existing Firefox opaque-sandbox case remains skipped under [FU-001](follow-ups.md); it was not disabled by this task.
The old inventory title was mapped to its expanded successor, `renders nonempty paginated inventory with existing selections and persistent booking activation`.
Selection by preserved project/title identities avoided relying on another run's last-failed cache.
Source, configuration and dependency-manifest/lockfile fingerprints matched before and after the rerun.
No previously passing cases, unit suites or coverage collectors were rerun.
This successful subset is not a fresh full-suite duration or a same-revision replacement for the original baseline.

Coverage reports produced by the passing runs showed backend 99.64% statements / 98.96% branches and frontend 98.90% statements / 96.16% branches.
Preserve per-file reports for comparison; these aggregate figures do not establish preserved coverage after cleanup.
V8 coverage is installed in both projects; no mutation executable was found in their installed command directories.

### Execution constraints

Follow the [testing standards](../docs/TESTING_STANDARDS.md), [development constraints](../DEVELOPMENT.md) and [frontend coverage instructions](../frontend/README.md#check-and-test).
Set both dependency-verification environment variables before every pnpm execution.
Use existing approved dependencies and provisioned browsers only.
Do not use the pre-commit wrapper scripts for measurement or final verification: they install dependencies and repeat full CI commands.

Keep raw timing reports and review findings outside committed documentation; summarize decisions and measured results here.
The initial timing baseline and the single final post-cleanup suite run are separate runs explicitly requested for this task.

## Notes / risks / open questions

- Decision: record the requested failed-only rerun; retain provisional cleanup estimates without implementation or additional full-suite measurements.
- Upgrade rehearsal and manual real-stack smoke remain unchanged and unmeasured; select their required baseline/run only if later execution is requested.
- One local baseline sample gives directional timings, not a statistical benchmark or a CI runtime guarantee.
- Removing a branch assertion from an integration test may save no startup time if its suite must still launch the same application.
- Data-driven merges usually improve maintenance, not runtime, when they execute the same cases and setup.
- Obtain explicit approval for the consolidated deletion table before edits, following the repository's deletion rule.
- No tests or production behavior have been changed by this plan.
