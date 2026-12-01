# Move assignment E2E coverage to lower layers

## Rationale

Full assignment journeys accounted for 540 seconds of case time in the previous green suite.
The approved 43 logical migration candidates accounted for 423 seconds across three browser projects, before replacement costs.
Keep the 14 native sentinels and migrate assertions rather than duplicating entire journeys.

## Concept overview

Pure tests own decisions and arithmetic.
Mounted browser tests own rendered interactions and save timing.
Loader and action tests own server mapping, request-only tests own any otherwise uncovered actual HTTP contract, and native SQLite tests own real persistence.
Keep an E2E row whenever the lower tests and retained sentinels cannot jointly prove its behavior.

## Implementation phases

### Phase 1: Move chooser restore coverage

- [x] Move only the `restore` variant of `popup slot editing retains capacity, stacked approval and saved state through failed save …`.
- [x] Prove the saved chooser option, disabled full destination, stacked Escape and focus, failed write and restore without replay, cleared warning, original Details trigger focus, and saved metadata after a fresh load.
- [x] Verify `PopupChooser%s_Expect_StackedApprovalSavedMetadataRecoveryAndFocus` and the `ConfirmDialog` trigger/owner focus tests; extend the closest owner only where it lacks assertions.
- [x] Keep the E2E `retry` variant with its native focus and actual HTTP lifecycle.

### Phase 2: Move mounted interactions and calculation matrices

- [x] Migrate five geometry/hit-target rows: uneven cards at desktop and 375 px, compact keyboard rows at 1440 and 375 px, and the name/checkbox versus address/blank-space row.
- [x] Migrate six route-guard rows: back/unfinished, branding/failed, back/running, follow-up/unfinished, follow-up/failed, and clean/hash navigation.
- [x] Migrate Berlin/New York variants of unfinished-input and exact-minute restore.
- [x] Migrate all six zone variants of unsent row-team and time-only completion after verifying live HTTP field presence for team-only, slot changes with explicit `null`, and non-null time-only writes.
- [x] Use actual rendered styles, input and focus for layout and interaction assertions, and actual local zones for date arithmetic.
- [x] Keep real router and hydration boundaries in retained E2E; verify Firefox-sensitive assertions in Firefox or retain the affected source rows.

### Phase 3: Move save, inventory, and persistence projections

- [x] Migrate unfinished daily-team input with Escape.
- [x] Migrate inline creation, held team acknowledgment, and rename retry after ordered live CRUD, persistence before response release, and failure/retry reread checks pass.
- [x] Migrate overlap versus touching and independent route and Details layout.
- [x] Migrate commit before withheld acknowledgment and optional assignment/unassignment after their live write and reread checks pass.
- [x] Migrate three sent-approval rows: sent without appointment, sent-slot cancel/fail/retry, and sent-time retry/approve.
- [x] Migrate five removal/refresh rows: saved-override sent switch, both team-removal variants, failed removal with fresh read after hint update, and absent-confirmation retry.
- [x] Migrate four capacity and unassignment rows: checkbox override lifecycle, independent capacities, overfull cleanup, and held reassignment/unassignment.
- [x] Migrate held serialized saves and both later-inventory-page failures.
- [x] Preserve exact attempt counts and field presence, failure/status and reread outcomes, and pending versus acknowledged UI.
- [x] Use the existing loopback fixture for a single request-only collection only where a retained browser sentinel and the action or native tests do not already prove the actual wire contract.

### Phase 4: Verify, commit, and rank the next batch

- [x] Record each retirement against its named passing owners and independently review the 43 migrations and retained sentinels.
- [x] Run focused replacements before removing their source rows, then run all default suites after the test edits; compare coverage and record timing and limits.
- [ ] Create one commit after the approved batch passes.
- [ ] Measure the resulting default suite after the commit and rank the next E2E families using case times, replacement costs, and the behavior each layer can prove.

The pre-commit gate measured 12m 47s for Playwright (431 passed, five existing skips), down from 20m 4s in the preceding green round.
Backend (798 passed), frontend unit (3,241 passed), and Strapi tooling (94 passed) also passed.
The unchanged review-tooling process shutdown assertion failed once; the authorized isolated rerun passed all 21 cases without edits.
Rounded backend statement/branch coverage remained 99.64%/98.96%; frontend rose from 98.95%/96.17% to 98.98%/96.26%.
These aggregate comparisons do not prove per-file coverage parity.

## Technical details

Retained E2E rows: team timezone remount; popup chooser retry; grouped team select; sent materialized override; optional removal; assignment-to-email handoff; unfinished branding exit; held destination exit; full-document and external unload; private create and later-page reload; read-only deadline; Tokyo midnight grouping; and Tokyo exact-minute restore.
Keep their existing browser projects.
If a migrated assertion needs a real router or page-to-action checkpoint, put only that checkpoint into its retained sentinel.

## Out of scope

- Changes to production behavior, browser concurrency, or screenshot baselines.
- Slot 8, the upgrade rehearsal, and the manual real-stack smoke.
- Implementation of the next ranked batch.

## Test changes

The removed rows are from `admin-assign-slots.test.ts`.
The 22 request-only cases in `assignment-http.test.ts` run once against the built adapter and the existing synthetic loopback fixture; they do not replace real SQLite persistence tests.

- Deleted popup chooser `restore`, covered by `PopupChooser%s_Expect_StackedApprovalSavedMetadataRecoveryAndFocus`, the `ConfirmDialog` focus cases, action failure mapping, and retained native chooser `retry`.
- Deleted uneven desktop/mobile cards (two), compact keyboard rows at 1440/375 px (two), and name/checkbox versus address/blank-space (one), covered by `AssignmentPage_UnevenTeamCardsAt…`, `AssignmentPage_KeyboardReassignmentAt…`, `BookingCheckboxGroup_ElsewhereAssignedAt…`, and `AssignmentPage_CompactMouseTargetsAt…`, respectively.
- Deleted back/unfinished, branding/failed, back/running, follow-up/unfinished and follow-up/failed route exits, covered by corresponding `ApproveInternalExitWith…Via…` rows, `CancelInternalExitWithfailedSave`, `UnfinishedTime`, the follow-up loader and page, and retained held-destination and assignment-to-email E2E cases.
- Deleted clean/hash navigation, covered by `CleanInternalExit`, `PendinghashNavigation`, and a real no-prompt hash click in the retained held-destination journey.
- Deleted unsent team-change and time-only completion (Berlin, New York and Tokyo in each family), covered by `PlanningTeamAndClock`, `CurrentTeamFromOtherRow`, `TimeEditWithOverride`, action mapping, and HTTP `switches an unsent team without sending a slot or dropping the unchanged override` and `writes only the non-null time override, then explicitly clears it on a slot change`.
- Deleted Berlin/New York unfinished input and exact-minute restore, covered by the isolated-zone appointment tests, `OriginalMinuteWithSlotSecondsFrom%s`, action and SQLite checks, and retained Tokyo exact-minute journey.
- Deleted inline daily-team creation, held rename, failed rename retry, and unfinished team input/Escape, covered respectively by `TeamCreationCancellationAndAcknowledgment`, `TeamHeldRename`, `TeamRenameFailure`, and `DirtyTeamInternalExit`. The request-only CRUD, held rename, and 503/retry cases cover live persistence and rereads.
- Deleted overlap/touching and independent route/Details layout, covered by `WorkListOverlap`, action field-presence cases, and `OpenSavedRoutesAt1440px/375px`.
- Deleted commit before withheld route acknowledgment and optional assignment/unassignment, covered by `HeldRouteTimeAndTeamMove`, `OutsidePreferencesSent…Approve…`, `OptionalBookings`, and HTTP `rereads the saved Grace route time before acknowledgment and the later team move` and `rereads the Grace exception and the Linus optional assignment and held explicit clear`.
- Deleted sent team without appointment, sent-slot cancel/fail/retry, and sent-time retry/approve, covered respectively by `SentWithoutAppointmentteam`, `CancelConfirmedChangeslot move` with `ApprovedFailureAndRetrySlotMove`, and `FailedSentRowTimeRecoveryretry approve`; corresponding `sent … rereads unchanged after … and saved after identical 201 retry` HTTP cases cover both actual attempts.
- Deleted saved-override sent switch, sent/unsent team removals, failed removal after a hint update, and absent-confirmation retry, covered by `InternalSentTeamSwitchOverride%sCapacity%s`, `RemoveTeamSent%s`, `FailedRemovalCancelledRetryThen%s`, and `FailedTeamSelection` (`retryAbsentConfirmationUnsent`). Five matching HTTP cases cover exact partial writes, independent reads, and saved results.
- Deleted checkbox override lifecycle, independent capacities, overfull cleanup, and held reassignment/unassignment, covered by `FullSlotCapacityOverrideVia`, `CapacityOverrideAfterOccupancyDrops`, `CapacityOverrideRemount`, `IndependentCapacities`, `ClearSlot`, `HeldSaveSucceeds`, and `HeldSchedulingWrite`. Four matching HTTP cases cover exact flags, null versus omitted fields, status sequences, and rereads.
- Deleted held serialized saves, covered by `HeldSchedulingWrite`, `HeldSaveSucceeds`, `RetryWithNewerEdit`, `PartialFailure`, and HTTP `held assignment allows an independent booking to commit before the acknowledged target moves again`.
- Deleted both later-inventory-page failures (`503`, `disconnect`), covered by corresponding `Load_InventoryLaterPage%s` and HTTP `assignment inventory page 2 … returns no partial inventory and fresh reads recover` cases, plus mounted `LoadFailureThenFreshInventory`.
