# Email table selection

## Rationale

Reuse the admin overview table instead of maintaining separate email filters and a selection list.

## Acceptance criteria (AC)

- [x] Step 1 uses the existing overview table, column filters, and sorting, with selection checkboxes and select-all-visible and clear-selection controls.
- [x] Only the email view offers delivery choices for ready to send, unassigned, and sent; readiness reuses the existing assigned-slot-and-not-sent rule.
- [x] The email view initially filters to ready-to-send bookings; sent bookings remain unselectable, and filtering preserves hidden selections.
- [x] Global counts describe all bookings and selections; table counts describe filtered bookings and visible selections.
- [x] Step 1, including its stepper and table, uses the full viewport width with normal page padding; later steps retain their current width.
- [x] Aside from the requested sticky name column, overview behavior and the remaining email workflow stay unchanged, including booking details and entry-booking focus.
- [x] The selection column stays visible during horizontal scrolling and uses the same capitalization as the other column headings.
- [x] The name column keeps its original order and stays sticky in both views: at the left edge in the overview, and beside the selection column in the email view, without overlap.
- [x] Ready-to-send rows display a blue arrow and label; sent rows retain the green check and label.

## Implementation phases

### Phase 1: Harden the accepted selection table

Goal: remove the superseded selector and make the accepted table behavior production-ready.

#### Acceptance criteria (AC)

- [x] `BookingSelector.svelte` is removed; no live source or test imports remain.
- [x] Delivery classification and filtering have focused unit coverage, including unchanged overview semantics.
- [x] Component coverage verifies filtered counters, selection and clear controls, disabled sent rows, retained hidden selections, and isolated selection state.
- [x] Wizard/page coverage verifies the default ready filter, entry-booking visibility and focus, details, and selection through the existing customization/preview/send workflow.
- [x] Browser coverage verifies both sticky columns and Step 1 width while later steps retain their original width, without duplicating lower-layer cases.
- [x] Tests using the old selector are migrated; obsolete list-only tests are removed only where superseded or inapplicable to the accepted table.
- [x] Relevant current documentation reflects table-based selection.
- [x] Code and architecture reviews have no unresolved findings; formatting and the complete repository checks pass.
- [x] All selection-table changes are consolidated into the existing selection-table change; the appointment hint and wording change remain separate.

## Out of Scope

- Dependency changes, appointment-override behavior, and the separate appointment hint and terminology change.

## Technical details

Use the existing shared table and filter helpers through optional email-view capabilities, not a copied table.
Use behavior- and risk-focused tests as defined in [the testing standards](../docs/TESTING_STANDARDS.md#testing-work-follows-behavior-and-risk).
The user approved removing obsolete selector-only tests after migrating relevant behavior, and replacing vertical-list layout checks with table selection and sticky-column checks.
Run focused checks during implementation and the complete repository checks once as the final gate before consolidating the selection change.

## Notes / risks / open questions

The user ended prototyping mode and authorized completing, verifying, and consolidating this selection-table change as one commit.
Keep the accepted look and behavior unless a correctness fix is necessary.

## Test changes

Selector test names below refer to the removed `BookingSelector.svelte.spec.ts`.
The user approved these removals and migrations.

- Deleted `BookingSelector_VisibleBookingsAt%ipx_Expect_ContactNamesVisible`, covered by the responsive sticky-table case in `frontend/e2e/admin-dashboard.test.ts`; vertical cards are superseded.
- Deleted `BookingSelector_VisibleBookings_Expect_EmailAddresses`, covered by `BookingTable.svelte.spec.ts` → `should render emails correctly`.
- Deleted `BookingSelector_NoBookings_Expect_EmptyState` and `BookingSelector_OptionalInventoryOmitted_Expect_EmptyListAndZeroCounters`, covered by `SendEmailsPage_EmptyInventoryAndTemplates_Expect_EmptySelectionWithDispatchDisabled`; optional omitted inventory is not a page contract.
- Deleted `BookingSelector_InitialSelection_Expect_ZeroSelected`, covered by `Render_InitialState_Expect_FiveStepsAndEmptySelectionWithLockedNavigation`.
- Deleted `BookingSelector_CheckboxSelected_Expect_SelectedCounterUpdated`, `BookingSelector_AssignedBookingSelected_Expect_AssignedCounterUpdated`, `BookingSelector_VisiblePreferences_Expect_PreferenceCounter`, `BookingSelector_FilteredInventory_Expect_UnfilteredTotalCounter`, and `BookingSelector_AssignedSelection_Expect_AssignedCounter`, covered by `SendEmailsPage_InitialReadyFilterAndSearch_Expect_SeparateGlobalAndTableCounters`.
- Deleted `BookingSelector_CheckboxClickedTwice_Expect_SelectedThenDeselected`, `BookingSelector_SelectAllVisible_Expect_OnlyEligibleVisibleBookingsSelected`, `BookingSelector_ClearSelection_Expect_ZeroSelected`, `BookingSelector_NoVisibleBookings_Expect_SelectAllDisabled`, and `BookingSelector_NoSelection_Expect_ClearDisabled`, covered by `BookingTable_EmailSelection_Expect_VisibleEligibleRowsOnlyAndClearIncludesHiddenRows`.
- Deleted `BookingSelector_SentBooking_Expect_CheckboxDisabled`, `BookingSelector_SentBooking_Expect_SentStatus`, and `BookingSelector_AssignedUnsentBooking_Expect_ReadyStatus`, covered by the same table selection test.
- Deleted `BookingSelector_BookingSelected_Expect_Highlighted` and `BookingSelector_SentBooking_Expect_ReducedOpacity`, covered by checkbox-state and sent-indicator assertions in the same table selection test; card-only styling is superseded.
- Deleted `BookingSelector_UnassignedBooking_Expect_NoSlotStatus`, covered by `GetEmailDelivery_%s_Expect_Status%s` and the table's missing-slot test.
- Deleted `BookingSelector_AssignedSlot_Expect_FormattedInBrowserTimeZone`, covered by `BookingTable_MountedTokyoZone_Expect_GermanAssignedSlotOnBrowserDay`.
- Deleted `BookingSelector_AssignmentOverride_Expect_OverrideDisplayed`, covered by `HandlePreviewEmail_SelectedBookingAndCustomization_Expect_ConfiguredZoneEnvelopeAndBrowserLocalDetails`; effective appointments remain in the appointment flow, not the assigned-slot table column.
- Deleted `BookingSelector_MalformedOverride_%s_Expect_ActionableErrorWithoutRawValueOrSlotFallback`, covered by `EmailCustomizer_MalformedLoadedOverride(%s)_Expect_ActionableErrorWithoutFallbackOrWrite` at the correction owner.
- Deleted `BookingSelector_ConfiguredPreferenceCount_Expect_StatusUsesCurrentThreshold`, covered by `BookingTable_ConfiguredCount_Expect_StatusOrderMatchesBadgesInBothDirections`.
- Deleted `BookingSelector_IndependentRoots_Expect_SelectionChangesStayLocal`, covered by `Render_IndependentWizards_Expect_IsolatedSelectionsAndCustomizations` and `EmailSelectionStore_IndependentInstances_Expect_SelectionCustomizationAndResetStayLocal`.
- Deleted `BookingSelector_NoPreferences_Expect_ZeroPreferenceCounter`, covered by the table selection and empty-page counter tests.
- Deleted `BookingSelector_VariedContactNames_Expect_FullNamesDisplayed`, covered by the table row-rendering and `getOverviewBookingName` tests.
- Deleted the selection case of `AdminScrollbar_%s_Expect_ThemeDrivenScrollableListOnlyInsideApp`, covered by responsive horizontal-table geometry in `admin-dashboard.test.ts`; customization and results cases remain.
- Merged `EmailSelectionComponents_ServerRendering_Expect_NoBrowserTimeZoneGuessAndOverridePreserved` into `EmailCustomizer_ServerRendering_Expect_NoBrowserTimeZoneGuessOrBookingMutation`, `BookingTable_UTCServer_Expect_NeutralAssignedSlotUntilBrowserZoneIsKnown`, and `SendEmailsPage_IndependentSSRRequests_Expect_IsolatedSelectionAndImmutableDataWithoutBrowserZoneGuess`.
- Replaced `SendEmailsPage_RapidSearchEdits_Expect_ImmediateInputAndOnlyFinalQueryAfter300Milliseconds` and `SendEmailsPage_%sFilterAndSearch%s_Expect_MatchingBookingsAndCount`, covered by the page's separate global/table counter test and immediate per-column filters; overview debounce is unchanged.
- Replaced `email main layout follows responsive breakpoints without leaking to sibling admin routes`, covered by the Step 1/Step 2 width and pinned-column browser case, retaining responsive padding and sibling isolation.
- Retained send payload assertions in `Send_CustomizedBooking_Expect_SavedCustomizationAndReviewedZone`, extending them to hidden selections; the superseded card date assertion is covered by the appointment preview test above.
- Added focused delivery/filter unit cases, table selection/sorting cases, page/store integration, details-focus regressions, and responsive sticky-column browser assertions at their behavior-owning layers.
