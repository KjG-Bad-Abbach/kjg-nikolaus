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
The user approved autonomous execution of ranked Slots 1–13, except the subsequently deferred Slot 8 merge, with existing or newly added passing lower-layer coverage required before each retirement.
Prioritize ranked slots; independent project-specific steps may run in parallel when their edited files, generated outputs and fixtures do not conflict.
Retain the lower-priority maintenance backlog and all production-extraction suggestions.
Use focused verification throughout, then one final full-suite run and one cleanup commit.
Stop for failing covering tests, required coverage that cannot be established within scope, or unresolved behavior decisions.
Routine missing coverage is approved work: add characterization at the lowest valid layer before retirement.
Ask only when characterization fails, required behavior is ambiguous, or the change would exceed the approved scope.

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
Serialize all frontend collectors/builds in the shared checkout.
Independent Node tooling and backend unit characterization may proceed alongside Slot 1 prerequisites; each retirement still waits for its own covering tests.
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

These mappings define the approved ranked scope; each retirement remains conditional on verified coverage.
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

The slot acceptance criteria below define the remaining retirement boundaries.
If a covering test is itself consolidated later, update the mapping to its final surviving owner before removing either copy.

#### Approved first batch: assignment E2E duplication

This batch implements Slot 1 within the approved ranked cleanup.
Complete its focused verification before continuing; leave the final full-suite/commit gate until all ranked slots are complete.

##### Acceptance criteria (AC)

- [x] Revalidate the five proposed retirements against current tests, including their unique assertions and retained browser contracts.
- [x] Run the named appointment and assignment-page covering cases before any deletion; add the missing native-preservation and rename-restore characterization below first.
- [x] Measure a focused before run of the five retirement cases and their retained E2E journeys across all three configured projects.
- [x] Remove only the `team` and `details` capacity lifecycle variants, stale-capacity-retry standalone, saved-override sent-team variant and failed-rename-restore variant.
- [x] Retain the checkbox capacity lifecycle, materialized-slot-instant sent-team journey and failed-rename-retry journey with all required assertions.
- [x] Keep default blocking, every editor's option/flag parity, destination isolation, uncheck/reload persistence, current-override retry, exact sub-minute timestamps, approval/cancellation/focus, sent-status acknowledgment and rename recovery covered by their named owners.
- [x] Make no production, configuration, dependency or screenshot-baseline changes; add only the missing characterization required for approved retirements.
- [x] Run the surviving focused E2E selection across all three projects after edits; record commands, counts, elapsed times, outcomes and timing limitations.
- [x] Format the touched test file and independently review the approved cleanup.

The final recording gate owns the single consolidated `## Test changes` section for all slots.

##### Slot 1a: omitted-override native preservation

- [x] Establish existing focused native assignment/persistence coverage, then extend the closest integration owner using its existing disposable SQLite and mounted-route infrastructure.
- [x] With an already sent confirmation and saved sub-minute override, change slot/team in one native request omitting `assigned_time_slot_overwrite`; assert exact override preservation, new relations and sent reset only after successful acknowledgment.
- [x] Read the saved state again through the native boundary and verify exact timestamp and membership preservation, without substituting a predetermined mock acknowledgment.
- [x] Verify the existing frontend action boundary preserves omission in the upstream request and the returned saved timestamp; extend its existing test only if those assertions are missing.
- [x] Demonstrate characterization passes before retiring the saved-override E2E variant; retain the materialized-instant browser journey's cancellation, keyboard approval, focus and reload contract.
- [x] Use separate fresh project-specific runners if both backend and frontend tests need extension; format and independently review each touched test, with no E2E deletion in these prerequisite steps.

The existing frontend `conditionalAssignmentCases` table covers omitted fields separately, but not the combined slot/team request with preserved saved override.
Extend `SaveAssignment_$name_Expect_OnlyExplicitIntentAndCompleteConditionalAcknowledgment` with that combined intent and a sub-minute saved timestamp.
Assert the exact upstream body omits the override while the sanitized acknowledgment retains the saved timestamp, slot/team, hint and reset sent flag.
The response double proves forwarding/sanitization only; Slot 1a's real native integration case owns persistence.

##### Slot 1b: rename restore page contract

- [x] Run the existing failed-phase `AssignmentPage_Team%sLogout…` owner, then extend it with post-restore saved name, enabled editor, exactly one rejected write and no compensating write.
- [x] Retain cleared unload/error state and saved-name remount evidence; demonstrate the extended characterization passes before retiring the failed-rename-restore E2E.
- [x] Format and independently review this focused extension; keep production and E2E files unchanged until prerequisite completion.

#### Slot 2: representative email-preview variants

##### Acceptance criteria (AC)

- [x] Verify `Customize_SchedulingException($warning,$scenario)…`, `DraftRecovery_SchedulingException($warning,$scenario)…` and `Customize_RestoreOriginalMinute(%s)…` in `EmailWizard.svelte.spec.ts`, loader `Load_%s_Expect_EmptyPageInputs`, and page `SendEmailsPage_EmptyInventoryAndTemplates_Expect_EmptySelectionWithDispatchDisabled` before retirement.
- [x] Measure the seven retirement cases and their complementary surviving journeys across all three browser projects before editing.
- [x] Remove only fresh timestamp/overlap and null/team-day, recovered timestamp/team-day and null/overlap, original-minute reset, and missing subject-only/body-only variants from `admin-email-preview.test.ts`.
- [x] Retain fresh timestamp/team-day and null/overlap, recovered null/team-day and timestamp/overlap, clear reset, both-missing-template and combined sent/team-day warning journeys.
- [x] Preserve native timestamp/null inputs, same-day saves, cancelled/no-write behavior, field-only approved patches, exact timestamps, membership, saved-state reloads, independent hints, deferred-preview blocking, explicit recovery approval and draft cleanup in the surviving owners.
- [x] Preserve the template warning, nonempty subject/text/iframe, forward control, exact preview count and no-dispatch guard in the both-missing journey.
- [x] Format only the touched file, independently review the seven mappings, and verify the surviving focused selection across all three projects; report counts, wall/body timings and limitations.
- [x] Keep production, lower-layer tests, dependencies, configuration and screenshot baselines unchanged; return failed or insufficient coverage as a question.

#### Slot 3: sender failure ownership

##### Acceptance criteria (AC)

- [x] Establish focused baseline results for the existing `read` failure and saved-field disagreement cases in `confirmationPipeline.test.ts`, and the six-row sender table in `persistence.test.ts`.
- [x] Extend the existing stale-hint disagreement coverage to two bookings before removing integration rows: reject the first with save/refresh guidance and no delivery/flag write for it; send and persist the second independently.
- [x] Demonstrate the new characterization passes before retiring only `SendEmails_read_Expect_HonestOutcomesAndIndependentPersistedFlags` and `SendEmails_mismatch_Expect_HonestOutcomesAndIndependentPersistedFlags`.
- [x] Retain `success`, `cleared`, `transport` and `persistence` rows with their raw state/history, independent persisted flags and restart assertions unchanged.
- [x] Format touched tests, independently review ownership, and rerun the focused lower-layer and surviving persistence cases; report counts, timing and any coverage limitation without changing production.

#### Slot 4: overview branch ownership

##### Acceptance criteria (AC)

- [x] Verify `BookingTable_FamilyPhases…`, `BookingTable_MountedClock…`, `DeadlineSummary…Deadline…`, `DeadlineSummary_BetweenCutoffs…` and `DeadlineSummary_FamilyBoundary…` before reducing deadline E2Es.
- [x] Verify `GetAdminWorkFocus_AssignedIncompleteWithFinal%s…`, layout loader `Load_Invalid%sDeadline…`, overview loader `Load_EmptyInventory…`/`Load_%sFailure…`, and `AdminPage_InventoryError%s…` before reducing date/inventory E2Es.
- [x] Measure affected overview cases across all projects, then remove only four deadline timestamps other than `2030-11-16T18:00:00.000Z`, invalid/future final-date handoffs, and empty/malformed inventory variants from `admin-dashboard.test.ts`.
- [x] Retain the between-cutoffs journey's cards, expired styling, independent columns, completion badge, native keyboard focus/Enter sorting and `aria-sort`.
- [x] Retain the missing-final-date handoff's Grace-only ready filter, warning, unavailable-date message and exact shared paginated reads; retain unavailable-inventory HTTP failure/reload recovery and both populated actual-zone journeys.
- [x] Format the touched file, independently review the mappings, and verify surviving focused E2Es across all projects with counts and timing; keep production and lower-layer tests unchanged.

#### Slot 5: one complete email-review journey

##### Acceptance criteria (AC)

- [x] Verify existing wizard render/navigation/confirmation and slotless-customization cases, selector selection/counter cases, page filter/search and follow-up matrices, and authorized empty/follow-up loader cases.
- [x] First extend `SendEmailsPage_EmptyInventoryAndTemplates_Expect_EmptySelectionWithDispatchDisabled` with zero selected/assigned/preference/total counters, retaining empty/found text, disabled select-all/Next and no fetch; demonstrate it passes.
- [x] Extend `should display booking information` in `admin-send-emails.test.ts` through confirmation cancellation without dispatch before retiring the seven fragments named below.
- [x] Preserve five exact progress labels; empty/disabled Next; select/deselect/reselect and all counters; Grace email/missing-slot and Ada email/sent/disabled state; one customization card, disabled empty datetime-local, editable hint, Back/reselection state and forward navigation.
- [x] Preserve subject/text/iframe, static family/child details, exact preview envelope `{ bookingId: graceId, timeZone: 'Europe/Berlin' }`, Step 4 count, enabled send, confirmation count, cancellation to Step 4 and the no-send guard.
- [x] Retire only `should display email wizard with step indicators`, `should select booking and navigate to step 2`, `should show customization fields in step 2`, `should have next button disabled when no selections`, `should navigate through all wizard steps`, `should show confirmation dialog when clicking send`, and `should navigate back through wizard steps` after the extended destination passes.
- [x] Then retire `should filter bookings using search and filter`, `should handle empty state gracefully`, and Ada/Linus follow-up variants; retain Grace focus/search/no-selection/no-requests and unavailable-target recovery.
- [x] Preserve actual dispatch/pending-cardinality and post-send filter/disabled-recipient coverage in `admin-email-delivery.test.ts`; do not edit it in this slot.
- [x] Use separate fresh lower-layer and E2E delegations, with focused baselines and all-project E2E verification, formatting and independent review before continuing.

#### Slot 6: assignment recovery characterization

##### Acceptance criteria (AC)

- [x] First add `AssignmentPage_InternalSentTeamSwitchOverride%sCapacity%s…`: null/custom `.987` override × full/overfull slot, enabled controls, no approval, only booking/team fields, unchanged slot/override/hint/sent flag and no pending confirmation.
- [x] Extend `AssignmentPage_FailedTeamSelection%s…` with absent-confirmation unsent retry/restore; preserve zero saved visits during failure, atomic retry acknowledgment, and restore's null confirmation, empty team, unchecked slot, no second request, cleared guard and remount.
- [x] Add direct sent row-time restore/retry-cancel coverage with failed approved write, saved appointment/sent summary, locks, fresh approval before retry cancellation, no second write and clean matching remount.
- [x] Demonstrate all characterization passes before a separate E2E runner removes no-override internal-team, slotless-team restore, and sent row-time restore/retry-cancel variants.
- [x] Retain saved-override internal-team and real HTTP retry/approval journeys with exact payloads, counts, failure statuses and saved reloads; retain both popup recovery journeys.
- [x] Record focused before/after runs, format touched tests and independently review each project-specific step; no production changes.

#### Slot 7: overview composition

##### Acceptance criteria (AC)

- [x] Verify `DeadlineSummary_LoadedBookings…`, `DeadlineSummary_EmptySuccessfulCollection…`, unknown-count variants, work-focus empty/failure cases, `AdminLayout_SharedReadFailure%s…`, table filter/sort cases and overview search/configuration-update page cases.
- [x] Move bookings-failure summary assertions into `overview reports both failed reads distinctly and recovers both sections on reload`, and config-failure assertions into `overview reports config page single 503 instead of claiming a successful overview`.
- [x] Preserve each destination's real HTTP failure, resource distinction, healthy section, two unknown-count blocks, no false-complete cards and known recovered counts.
- [x] Extend `overview loads all paginated documents and nested relations through private server requests` with Grace email search/count, empty query-result state, clear-to-four-row recovery, confirmed-only Ada/sent badge and accessible search/filter labels.
- [x] After destinations pass, remove the count-classification standalone, empty summary variant, two moved failure-summary variants and standalone search/sort/filter journey; retain Slot 4's native keyboard sorting.
- [x] Measure and verify affected journeys across all projects, format and independently review; preserve private paginated reads and nested relations.

#### Slot 8: deferred uncertainty consolidation

The incomplete extensions were reverted and the original standalone tests retained by user decision.
The composed Chromium customization journey failed at the save/preview checkpoint; synchronization versus application behavior remains unconfirmed.
Do not add timeout padding or change production behavior to complete this cleanup.
The criteria below describe a separate follow-up, not remaining work in this execution.

##### Acceptance criteria (AC)

- [ ] Verify `Recovery_%sUnresolvedBooking…` and `Recovery_%s_Expect_SeparateRiskApprovalAndReadOnlyStatusChecks` before edits.
- [ ] Extend `SendEmails_CustomizationAfterUncertainty_Expect_RetainedActionableRiskBeforeResend` with reset/reselection and deselect/reselect before customization, preserving uncertainty, actionable status/risk controls, results return and no ordinary-approval send at every checkpoint.
- [ ] Preserve cancelled risk/no send, manual false-status read, exact approved current-hint/mail-zone request and exactly one additional delivery.
- [ ] Extend `SendEmails_UncertainAndunavailableStatus_Expect_SeparateDuplicateRiskApprovalOnlyForUnresolved` with successful false-status reads for both unresolved bookings before its real bookings 503; assert read-only traffic and sticky uncertainty.
- [ ] Preserve native modal distinction, ordinary/risk cancellation, unresolved-only two-recipient request, Zoe success, exact delivery count and disabled sent selection.
- [ ] After extended destinations pass, retire only reset/deselect-reselect uncertainty standalones and the false-status standalone; retain distinct disconnect/malformed, manual/online, in-flight, authorization and identity/reconciliation races.
- [ ] Measure focused before/after across all projects, format and independently review without production changes.

#### Slot 9: sent assignment and inventory composition

##### Acceptance criteria (AC)

- [x] Verify `AssignmentPage_CancelConfirmedChange…`, `AssignmentPage_ApprovedFailureAndRetry…`, loader `Load_LaterPages…`, `TimeSlotGrid_MixedRawIdentities_Expect_DocumentSelectionAndCallbacks` and `TimeSlotGrid_ActivateSharedBooking_Expect_PersistentHighlightWithoutHoverActivation`.
- [x] Extend `sent assignment approve preserves or resets sent status only after persistence` through cancel, reload, failed approved save, fresh approval/explicit retry, acknowledgment and reload.
- [x] Preserve no-write/old selection/sent/clean cancel, exactly one failed 500 with locked dirty work, and slot/sent changes only on successful acknowledgment with exact cumulative counts.
- [x] Move the current expanded inventory standalone's assertions into `immediately creates a missing confirmation through a private action and reloads the later-page slot` before mutation; preserve persistent activation rather than obsolete hover behavior.
- [x] Retain editable gate, labels, all-copy identity/selection/styles, activation lifetime and keyboard behavior, no premature dialog/write, exact page sequence, held acknowledgment, private request/JWT isolation and saved later-page reload.
- [x] Retire only cancel/failure standalones and inventory standalone after extended destinations pass; measure all-project focused before/after, format and independently review.

#### Slot 10: public journey consolidation

##### Acceptance criteria (AC)

- [x] First add mounted-page Berlin-browser/configured Berlin–Paris–Tokyo cases proving identity-based notice, correct names, enabled contact and browser-local `23:00 Uhr` deadline with a controlled pre-deadline clock.
- [x] First add `TimeSlotSearch_AddressRoundTrip…` for a resumed booking with two distinguishable slots: exact search query retained across Address navigation, matching row present, other row absent.
- [x] After characterization passes, remove only Berlin/Paris full contact zone variants, retaining Tokyo's real-zone submission, verification and exact saved email.
- [x] Extend `shows loading spinner and skips intro when introduction text missing` with visible heading/contact and absent error modal after Config release, then remove heading-only `demo.test.ts`.
- [x] Extend `selects, searches and submits time slots` with Address search-state round trip after its screenshot/save checks, then remove the standalone round-trip E2E.
- [x] Preserve genuine no-hook HTTP bootstrap, all screenshot baselines, native validation, selection-limit controls, chips and persisted slot checks.
- [x] Use separate fresh mounted-page/E2E runners, focused baseline/after runs, all-project E2E verification, formatting and independent review.

#### Slot 11: wizard branch and presentation ownership

##### Acceptance criteria (AC)

- [x] Verify customizer unfinished/completed event matrix, `AppointmentTimestamp_%j…`, Node deadline classes and `ProjectReconciledSentStatuses…` invalid/mixed projection cases before reductions.
- [x] In `Customize_UnfinishedThenCompleted…`, retain change-then-blur for both fields and remove four single-event rows; preserve typing/no-write, draft/unload, saving locks and acknowledged unlock assertions.
- [x] Remove only timezone-less `2024-12-06T19:30` rows from wizard invalid-recovery and customizer malformed-loaded matrices; retain empty/free-text, full preview malformed matrix, native calendar/year and deferred sibling cases.
- [x] Retain exact-deadline `Customize_ClosedDeadline…` and remove four other classification rows; preserve live-clock crossing and deferred draft recovery.
- [x] Retain numeric `7` malformed-identity wizard case and throws/empty/partial success-without-local-identity reads; remove other malformed-identity rows and only the malformed read variant, preserving uncertainty, no replay, approval and current-target verification.
- [x] Consolidate the ten initial-state/progress/selector/navigation singleton assertions into one checkpoint with five visible step buttons matched by exact DOM labels, visible first booking, zero count and disabled Back/Next.
- [x] Move selected/enabled Next and completed-selection checkmark into `Navigate_SelectedBooking_Expect_CustomizationStep`; merge pending-navigation and pending-loading cases with locks, visible loading controls, exact one dispatch and resolved results.
- [x] Verify replacements before retiring singleton bodies; preserve future-step/back navigation, filtered/empty states, iframe-review barriers and approval-during-flush behavior.
- [x] Measure focused browser before/after, format touched files and independently review.

#### Slot 12: assignment browser representatives

##### Acceptance criteria (AC)

- [x] First add exact `planningTimeOverride` unit rows for no override plus `20:15`, and a next-day sub-minute override edited to the original displayed clock; assert effective local date and minute precision rather than invented clearing.
- [x] First add `GetBookingName_Contact%j_Expect_DisplayName` covering all seven existing contact/name inputs and exact results; verify both new unit groups before page reduction.
- [x] Keep complete row-team `AssignmentPage_OverlapFrom%s…` lifecycle; narrow other four entrypoints to cancellation/approval/acknowledgment with focus, correct target, no premature flags and shared row/popup updates.
- [x] Preserve popup-team narrow-width conflict Details and all popup scheduling/chooser/current-inventory retry owners.
- [x] In `AssignmentPage_TeamSelectionSent%sOverride%s…`, retire only unsent/null after verifying the helper truth table and server atomic mapping. Retain unsent/custom and sent/null, plus sent/custom to prove the mounted cross-slot move omits the saved override.
- [x] Remove only unavailable checkbox/team `AssignmentPage_Limits%j…` rows; retain blocked chooser, every available/retry path, full-capacity entrypoint matrix and preference-versus-visit-capacity distinction.
- [x] Retain custom next-day `20:15` full time-edit lifecycle; retire only the two unit-migrated arithmetic page rows and retain both native original-minute row/popup variants.
- [x] Keep first-only and empty-name/email identity page rows; retire null/omitted/last/full/padded name variants after unit parity, preserving grid/dialog identity, cancellation/no-write and `Keine E-Mail`.
- [x] Preserve deadline keyboard/live-clock and positive-overlap approval behavior; do not extend into the deferred cross-day state/recovery or unrelated cleanup proposals.
- [x] Use separate fresh unit-characterization and page-consolidation runners, focused before/after measurements, formatting and independent review.

#### Slot 13: tooling validation representatives

##### Acceptance criteria (AC)

- [x] Run existing direct marker/core and retained workflow sentinels before edits; use installed Node and existing synthetic workflow fixtures only.
- [x] First add direct invalid-marker `^5.0.0` and `5.0.0-beta.1` cases and invalid-core `5.30.0-beta.1`, preserving actionable diagnostics and marker-independent version validation; demonstrate they pass.
- [x] Retire only invalid-baseline empty/invalid/range/prerelease and invalid-core missing/prerelease workflow rows.
- [x] Verify both direct current-marker versions, then retire only `applyCommand_CurrentMarker_5.30.0_Expect_ReadOnlySuccessWithoutNpx`; keep the `5.31.0` workflow's no-acquisition, unchanged manifests/marker and output.
- [x] Preserve null-baseline/ranged-core shell-abort sentinels, both future-baseline numeric downgrade rows, cross-manifest mismatch, pending intervals and all failure/publication/recovery contracts.
- [x] Make no parser extraction or production shell changes; measure focused before/after workflow cost, format touched tests and independently review.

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

- [x] Independently review the test-only changes and confirm that production files, dependencies, coverage thresholds and screenshot baselines remain unchanged.
- [x] Complete formatting and static checks before the final test run.
- [x] Compare before/after coverage for production files exercised by changed tests using installed tooling and identical collection settings; report every drop.
- [x] Compare scoped mutation results only if tooling is already installed; otherwise record its absence without installing it.
- [x] Run the complete default suite, including all configured E2E browser projects and both Node tooling suites, exactly once after all test edits as the last test verification before committing.
- [x] Run frontend collectors serially with no frontend server or competing generator, and retain coverage merge behavior.
- [x] Capture final output in timestamped logs with commands, working-copy state, scope, exit codes and completion status; investigate logs instead of rerunning unchanged suites.
- [x] Report runtime changes separately from estimates, failures, skipped tests and unverified upgrade/deployment checks.
- [x] Append one `## Test changes` section naming each deletion as `deleted X, covered by Y`, plus merges and added covering tests.
- [x] Commit only the approved test-cleanup concern using `vcs-commit`; include the plan, exclude scratch evidence and unrelated work, and do not rerun suites through commit hooks.

#### Final verification

The single serial gate finished in 27 m 10 s, with exit 0 for each command.

| Suite            | Wall time | Outcome                                                                    |
| ---------------- | --------- | -------------------------------------------------------------------------- |
| Backend          | 4 m 37 s  | 797 passed; about 34 s faster than the initial sample                       |
| E2E              | 20 m 4 s  | 538 passed, 5 existing Firefox skips; no comparable complete baseline time |
| Frontend unit    | 2 m 12 s  | 3,204 passed; about 2 s faster than the initial sample, including merge     |
| Strapi tooling   | 11 s      | 94 passed; about 1 s faster than the initial sample                         |
| Review tooling   | 6 s       | 21 passed; no material timing change                                       |

These are single observations, not a CI speedup estimate.
The E2E skips cover the opaque-sandbox case and four screenshot cases.
The upgrade rehearsal, manual real-stack smoke, and deployment checks remain unverified.

No measured coverage dropped on comparable unchanged source.
Backend LCOV showed no changes across 15 files; exact statement counters were unavailable, and the rounded aggregate stayed at 99.64%.
Frontend comparison across 105 unchanged files showed three additional covered statements in `bookingInit.ts` and no other changes.
The three components changed before cleanup are not directly comparable; `BookingCheckboxGroup.svelte` has additional covered lines, functions and one branch, `TimeSlotCell.svelte` is unchanged in the reports, and `TimeSlotGrid.svelte` has additional covered lines, functions and statements with unchanged branch counts.
Aggregate frontend statements/branches moved from 98.90%/96.16% to 98.95%/96.17%; backend branches stayed at 98.96%.
The coverage collectors do not establish parity for excluded files, E2E, or tooling; the owner mappings below record their behavioral coverage.
No installed mutation runner was found.

## Out of Scope

- Features, production behavior or production-code refactoring to make tests easier.
- Dependency acquisition, new tooling, expanded integration access, CI changes, altered test-project matrices or reduced coverage thresholds.
- Deleting required behavior without explicit approval.
- Updating or deleting visual baselines to obtain a passing run.
- Real email, deployed authorization, PostgreSQL rollout validation or invented upgrade baselines.
- Slot 8 uncertainty consolidation and diagnosis of its failed composed journey; retain the original standalone tests.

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
The preserved collectors used production equivalent to their initial measurement revision.
Three components changed before cleanup began: `BookingCheckboxGroup.svelte`, `TimeSlotCell.svelte` and `TimeSlotGrid.svelte`.
Separate their coverage deltas from unchanged-source comparisons; unchanged collection settings alone do not make those three source versions directly comparable.
V8 coverage is installed in both projects; no mutation executable was found in their installed command directories.

### Execution constraints

Follow the [testing standards](../docs/TESTING_STANDARDS.md), [development constraints](../DEVELOPMENT.md) and [frontend coverage instructions](../frontend/README.md#check-and-test).
Set both dependency-verification environment variables before every pnpm execution.
Use existing approved dependencies and provisioned browsers only.
Do not use the pre-commit wrapper scripts for measurement or final verification: they install dependencies and repeat full CI commands.

Keep raw timing reports and review findings outside committed documentation; summarize decisions and measured results here.
The initial timing baseline and the single final post-cleanup suite run are separate runs explicitly requested for this task.

## Notes / risks / open questions

- Decision: complete ranked Slots 1–13 except deferred Slot 8, with focused checks during implementation and one final full-suite run before one cleanup commit.
- Upgrade rehearsal and manual real-stack smoke remain unchanged and unmeasured; select their required baseline/run only if later execution is requested.
- One local baseline sample gives directional timings, not a statistical benchmark or a CI runtime guarantee.
- Removing a branch assertion from an integration test may save no startup time if its suite must still launch the same application.
- Data-driven merges usually improve maintenance, not runtime, when they execute the same cases and setup.
- Ranked retirements are approved conditionally on named passing coverage; proposals outside that scope require separate approval.
- Production behavior remains unchanged; the final Test changes section records the completed test migrations.

## Test changes

### Slots 1 and 6: assignment E2E representatives

In `admin-assign-slots.test.ts`:

- Deleted `page-local capacity exception permits … assignment only in its slot and resets on reload without removing saved visits` (`team`, `details`), covered by `AssignmentPage_FullSlotCapacityOverrideVia%s…`, `AssignmentPage_CapacityOverrideAfterOccupancyDrops…`, `AssignmentPage_CapacityOverrideRemount…`, and retained checkbox and popup retry/restore journeys.
- Deleted `failed over-capacity assignment retries use the current slot checkbox rather than stale override intent`, covered by `AssignmentPage_CapacityOverrideDisabledAfterWriteFailure…`, `AssignmentPage_CapacityOverrideUncheckedDuringqueued…`, and retained checkbox HTTP flag checks.
- Deleted `sent native team reassignment preserves the full saved override after keyboard cancellation and approval`, covered by the new native SQLite owner `Assignment_SentCombinedSlotAndTeamChangeWithoutOverride_Expect_ExactSavedOverrideAndMembershipAfterNativeReread`, the omission action `SaveAssignment_omitted override preserves saved sub-minute timestamp on slot and team change…`, the `PlanningAssignmentPatch_Sent%sOverride%s…` matrix, the mounted `AssignmentPage_TeamSelectionSenttrueOverride2026-12-08T20:45:00.000Z…` row, and the retained materialized-slot-instant E2E.
- Deleted `failed team rename retains unsaved input and supports restore without acknowledging rejected work`, covered by the strengthened `AssignmentPage_TeamfailedLogout_Expect_ExistingLayoutGuardRetainsPendingWork`, `AssignmentPage_TeamRenameFailure…`, and the retained HTTP rename retry.
- Deleted `team-only sent change with no override keeps slot, appointment, hint and sent status without a warning`, covered by the new `AssignmentPage_InternalSentTeamSwitchOverride%sCapacity%s…` matrix and retained saved-override E2E.
- Deleted `team assignment failure retains saved membership and counts until explicit restore`, covered by the new `restoreAbsentConfirmationUnsent` row of `AssignmentPage_FailedTeamSelection$name…`; added its `retryAbsentConfirmationUnsent` sibling and retained the real HTTP retry.
- Deleted `failed sent time edit supports … without changing saved values before acknowledgment` (`restore`, `retry cancel`), covered by corresponding new `AssignmentPage_FailedSentRowTimeRecovery%s…` rows and retained `retry approve` E2E.

### Slots 2 and 3: preview and sender representatives

- Deleted `hint and … appointment acknowledgments retain the current team after cancelled and approved … exceptions through reloads` (`timestamp`/`overlap`, `null`/`team-day`), covered by `Customize_SchedulingException($warning,$scenario)…` (`overlap`/`timestamp`, `team-day`/`restore-slot`) and the complementary E2E rows.
- Deleted `recovered … … exception defers only the appointment until explicit approval and keeps preview blocked` (`timestamp`/`team-day`, `null`/`overlap`), covered by `DraftRecovery_SchedulingException($warning,$scenario)…` (`team-day`/`timestamp`, `overlap`/`restore-slot`) and the complementary E2E rows.
- Deleted `completed patch-only customization saves retain assignments and omitted fields through reload and original minute resets`, covered by `Customize_RestoreOriginalMinute(2024-12-05T19:30)…` and retained clear-reset E2E.
- Deleted `missing … template warns without blocking a nonempty canonical default preview` (`subject`, `body`), covered by `Load_blank subject with populated rich text_Expect_EmptyPageInputs`, `Load_subject with blank nested rich text_Expect_EmptyPageInputs`, `SendEmailsPage_EmptyInventoryAndTemplates…`, and retained both-missing E2E.
- Deleted `SendEmails_read_Expect_HonestOutcomesAndIndependentPersistedFlags`, covered by `SendEmails_readFailure_Expect_PerBookingFailureWithoutReplayOrSecrets`.
- Deleted `SendEmails_mismatch_Expect_HonestOutcomesAndIndependentPersistedFlags`, covered by the strengthened `SendEmails_SavedFields{"additional_hint_text":null}Supplied{"additional_hint_text":"Stale hint"}_Expect_AgreementfalseBeforeEffects` (reject first stale hint without effects; send and persist the second).

### Slots 4 and 7: overview representatives

In `admin-dashboard.test.ts`:

- Deleted `shared deadlines and table family phases at … retain independent workflow columns and keyboard sorting` at `2030-11-16T17:59:59.999Z`, `2030-11-17T00:00:00.000Z`, `2030-11-17T18:00:00.000Z`, and `2030-11-17T18:00:00.001Z`, covered respectively by `BookingTable_FamilyPhases…` (`BeforePlanning`, `Between`, `FinalBoundary`, `AfterFinal`) and `DeadlineSummary_{FutureDeadline,BetweenCutoffs,EqualityDeadline,PastDeadline}…`. `BookingTable_MountedClock…` and `DeadlineSummary_FamilyBoundary…` cover live crossings; the `2030-11-16T18:00:00.000Z` E2E retains native keyboard sorting.
- Deleted `assigned incomplete booking recommends email with final deadline … and reuses shared reads` (`invalid`, `2099-12-01T00:00:00Z`), covered by `Load_InvalidfinalDeadline…`, `GetAdminWorkFocus_AssignedIncompleteWithFinal%s…` (`null`, future), `DeadlineSummary_Deadline%s…` (unavailable), and retained missing-date handoff.
- Deleted `overview inventory … has a distinct German state without available slots` (`empty`, `malformed`), covered by `Load_EmptyInventory…`, `Load_%sFailure_Expect_DistinctGermanErrorWithoutPartialInventory` (`malformed availability`), corresponding `AdminPage_InventoryError%s…` rows, and retained unavailable/reload E2E.
- Deleted `deadline count groups are exclusive and final completeness includes planning fields`, covered by `DeadlineSummary_LoadedBookings_Expect_DistinctGroupCountsFromConfiguredRequirements`.
- Deleted `shared summary … never claims completed work` (`empty`, `bookings failure`, `config failure`), covered respectively by `DeadlineSummary_EmptySuccessfulCollection…`, extended `overview reports both failed reads distinctly and recovers both sections on reload`, and extended `overview reports config page single 503 instead of claiming a successful overview`. Lower companions: `DeadlineSummary_$name_Expect_UnknownCountsRatherThanEmptyOrComplete`, `AdminLayout_SharedReadFailure%s…`, and `AdminPage_EmptyOrFailedResource…`.
- Deleted `search, sorting and status filters change nonempty overview rows and can recover from an empty search`, covered by extended `overview loads all paginated documents and nested relations through private server requests`, `AdminPage_RapidSearchEdits…`, `AdminPage_ConfigurationUpdates…`, retained `BookingTable` sorting/filtering cases, and the retained keyboard E2E above.

### Slot 5: email review composition

In `admin-send-emails.test.ts`:

- Deleted `should display email wizard with step indicators`, `should have next button disabled when no selections`, `should select booking and navigate to step 2`, `should show customization fields in step 2`, `should navigate through all wizard steps`, `should show confirmation dialog when clicking send`, and `should navigate back through wizard steps`, covered by the strengthened `should display booking information`. Lower owners include the final `Render_InitialState_Expect_FiveStepsAndEmptySelectionWithLockedNavigation`, `Navigate_SelectedBooking_Expect_CustomizationStep`, `Customize_SlotlessBooking(%s)…`, `Navigate_CustomizationStep_Expect_CanonicalPreview`, `Navigate_ReviewedPreview_Expect_ConfirmationStep`, `Render_ConfirmationStep_Expect_SelectedCount`, `Send_ConfirmationStep_Expect_ConfirmationDialogBeforeDispatch`, `Navigate_Back_Expect_PreviousStep`, and retained `BookingSelector` counter and sent-row checks.
- Deleted `should filter bookings using search and filter`, covered by `SendEmailsPage_%sFilterAndSearch%s_Expect_MatchingBookingsAndCount` and `SendEmails_PartialFailureAndOrdinaryRetry_Expect_PreservedSuccessAndCurrentSentFiltersAfterCustomizationAck`.
- Deleted `should handle empty state gracefully`, covered by strengthened `SendEmailsPage_EmptyInventoryAndTemplates_Expect_EmptySelectionWithDispatchDisabled` (four zero counters), `Load_%s_Expect_EmptyPageInputs`, `BookingSelector_NoBookings…`, and `BookingSelector_NoVisibleBookings…`.
- Deleted `booking follow-up focuses … without selecting or making email requests` (`Ada Alpha`, `Linus Charlie`), covered by `SendEmailsPage_FollowUp%s…`, `Load_BookingFocus%s…`, and retained `Grace Bravo` E2E.

### Slots 9 and 10: browser journey composition

- Deleted `sent assignment … preserves or resets sent status only after persistence` (`cancel`, `failure`), covered by extended `sent assignment approve preserves or resets sent status only after persistence`, `AssignmentPage_CancelConfirmedChange…`, and `AssignmentPage_ApprovedFailureAndRetry…`.
- Deleted `renders nonempty paginated inventory with existing selections and persistent booking activation`, covered by extended `immediately creates a missing confirmation through a private action and reloads the later-page slot`, `Load_LaterPages…`, `TimeSlotGrid_MixedRawIdentities…`, and `TimeSlotGrid_ActivateSharedBooking…`.
- Deleted `home page has expected h1` and its otherwise empty `demo.test.ts`, covered by extended `shows loading spinner and skips intro when introduction text missing` and mounted `should render main heading`; the genuine HTTP bootstrap remains in `http-contract.spec.ts`.
- Deleted `mail zone … preserves browser-local deadlines and booking creation` (`Europe/Berlin`, `Europe/Paris`), covered by new `ZoneNotice_BerlinBrowserConfiguredBerlinParisTokyo_Expect_IdentityBasedNoticeAndLocalDeadline(%s)` rows and retained `Asia/Tokyo` E2E for actual submission, verification and saved email.
- Deleted `retains slot search and filtering after visiting Address`, covered by extended `selects, searches and submits time slots`, new `TimeSlotSearch_AddressRoundTrip_Expect_QueryAndFilteredRowsRetained`, and existing `TimeSlotStep_MixedCaseSearch…`.

### Slot 11: wizard mounts and branch rows

- Deleted `Customize_UnfinishedThenCompleted($field,$completion)…` (`change` and `blur` for `additional_hint_text` and `assigned_time_slot_overwrite`), covered by the retained `change-then-blur` row for each field and `EmailCustomizer_UnfinishedInput($field)_Expect_LocalValueUntilSingleCompletedSubmission`.
- Deleted `DraftRecovery_InvalidAppointment(%s)…` and `EmailCustomizer_MalformedLoadedOverride(%s)…` (`2024-12-06T19:30` only), covered by their retained empty/free-text rows and installed/canonical `AppointmentTimestamp_"2026-12-06T18:30"_Expect_RejectionWithoutTruncationOrFormatting`.
- Deleted `Customize_ClosedDeadline(%s)…` (`null`, `undefined`, `invalid`, `2030-01-01T00:00:00Z`), covered by the exact-deadline wizard row and the corresponding `CanAdminAssignSlots_{NullDeadline,UndefinedDeadline,InvalidDeadline,BeforeDeadline}_Expect_Readonly` cases.
- Deleted `Recovery_MalformedIdentity(%s)…` (`undefined`, empty, whitespace) and `Recovery_SuccessWithoutLocalIdentityAnd%sRead…` (`malformed`), covered by the retained numeric `7` and `throws`/`empty`/`partial` rows respectively, plus `ProjectReconciledSentStatuses_InvalidOrMissingStatus%j…` and `ProjectReconciledSentStatuses_MixedAndInheritedEntries…`.
- Deleted `Render_InitialState_Expect_StepIndicators`, `Render_InitialState_Expect_SelectionStep`, `Navigate_FirstStep_Expect_BackDisabled`, `Render_InitialState_Expect_BookingSelector`, `Render_InitialState_Expect_CurrentProgressIndicator`, `Navigate_WithoutSelection_Expect_NextDisabled`, `Render_InitialState_Expect_CurrentContentArea`, `Render_InitialState_Expect_NavigationButtons`, `Render_ProgressBar_Expect_ExactlyFiveSteps`, and `Render_BookingSelector_Expect_SelectionCounter`, covered by new `Render_InitialState_Expect_FiveStepsAndEmptySelectionWithLockedNavigation`.
- Deleted `Select_Booking_Expect_NextEnabled` and `Navigate_CompletedSelection_Expect_Checkmark`, covered by strengthened `Navigate_SelectedBooking_Expect_CustomizationStep`.
- Deleted `Send_PendingRequest_Expect_NavigationDisabled` and `Send_PendingRequest_Expect_LoadingUntilCompletion`, covered by new `Send_PendingRequest_Expect_LoadingAndNavigationLockedUntilResults`.

### Slot 12: assignment page representatives

- Deleted `AssignmentPage_TeamSelectionSent%sOverride%s…` (unsent/null), covered by the retained unsent/custom row, `PlanningAssignmentPatch_SentfalseOverridenull…`, and `SaveAssignment_RowTeamAndAppointmentMatching%s…`. The sent/custom row remains the mounted owner of override omission for a combined slot and team change.
- Deleted `AssignmentPage_Limits%j…` (unavailable checkbox/team at global limit 3, capacity 1), covered by the same blocked chooser row, `TimeSlotGrid_PerSlotCapacityWith%sAssigned…`, and retained available retries and full-capacity entrypoint matrix.
- Deleted `AssignmentPage_TimeEditWithOverride%s…` (null override plus `20:15`, and `2026-12-07T18:23:14.125Z` edited to the original displayed clock), covered by new `PlanningTimeOverride_NoOverrideAndNewClock_Expect_EffectiveLocalDateAndEditedMinutePrecision` and `PlanningTimeOverride_NextDayOverrideAndOriginalClock_Expect_EffectiveLocalDateAndEditedMinutePrecision`. The retained custom next-day `20:15` row and native `AssignmentPage_OriginalMinuteWithSlotSecondsFrom%s…` row/popup pair cover the browser lifecycle.
- Deleted `AssignmentPage_SentBookingWith%s…` (`null names`, `omitted names`, `last only`, `full name`, `padded name`), covered by matching cases in the new seven-input `GetBookingName_Contact%j_Expect_DisplayName` table. Retained `first only` and `empty name/email` protect grid/dialog identity and clean cancellation.
- Deleted repeated failure/retry/reload checkpoints in `AssignmentPage_OverlapFrom%s…` (`popup team`, `row time`, `popup time`, `chooser`), covered by the complete row-team journey and the retained `PopupScheduling`, `FailedSentRowTimeRecovery`, native original-minute, `PopupChooser`, and `OverlapRetryAfterOtherAcknowledgment` cases. Each narrowed entrypoint still checks cancel/focus, exact intent, no saved flags while pending, and acknowledged row and popup state.

### Slot 13: tooling representatives

- Deleted `applyCommand_InvalidBaseline_%s_Expect_NoNpxOrMarkerWrite` (empty, `invalid`, `^5.0.0`, `5.0.0-beta.1`), covered by `readAppliedCodemodsVersion_InvalidMarker_5.30.0_%s_Expect_SafeRecoveryInstructions` (empty, `not-a-version`, new range/prerelease rows) and the retained null-baseline shell sentinel.
- Deleted `applyCommand_InvalidCore_%s_Expect_NoNpxOrMarkerWrite` (`undefined`, `5.30.0-beta.1`), covered by `validateStrapiVersions_InvalidCore_%s_Expect_ExactVersionFailure` (missing and new prerelease case) and the retained ranged-core shell sentinel.
- Deleted `applyCommand_CurrentMarker_5.30.0_Expect_ReadOnlySuccessWithoutNpx`, covered by `checkStrapiVersions_MatchingManifestsAndMarker_5.30.0_Expect_ReadOnlySuccess` and retained `applyCommand_CurrentMarker_5.31.0_Expect_ReadOnlySuccessWithoutNpx`.
