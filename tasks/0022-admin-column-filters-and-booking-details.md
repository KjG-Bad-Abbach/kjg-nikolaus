# Admin column filters and read-only booking details

## Rationale

Let admins find missing booking information through column filters and inspect a booking without leaving the overview.
Replace the overview's combined search and standalone status dropdown, not the table or assignment workflow.

## Concept overview / diagram

```mermaid
flowchart LR
    Data["Authenticated layout<br>bookings and config"]
    Rules["Shared completion rules<br>column and group states"]
    Session["Tab-local filter storage"]
    Filters["Column filter state"]
    Table["Filter then existing sort<br>overview table"]
    Overview["Overview popup owner<br>selection and focus"]
    Popup["Shared booking content<br>inside ConfirmDialog"]
    Assignment["Assignment popup owner<br>existing scheduling and focus"]
    Data --> Rules
    Rules --> Table
    Data --> Overview
    Session <--> Filters
    Filters --> Table
    Table -->|Row or Details button| Overview
    Overview --> Popup
    Assignment -->|Inject edit controls| Popup
    Overview -.->|Navigate to assignment page| Assignment
```

### Filter choices

| Column                | Control and choices                                                                    |
| --------------------- | -------------------------------------------------------------------------------------- |
| Name                  | Separate text search against displayed first name + last name                          |
| Email                 | Separate text search against email                                                     |
| Address               | Checkboxes: Empty / Partial / Complete                                                 |
| Selected time windows | Checkboxes: Empty / Partial / Complete                                                 |
| Contact               | Checkboxes: Empty / Partial / Complete                                                 |
| Gift location         | Checkboxes: Empty / Filled                                                             |
| Children              | Checkboxes: Empty / Partial / Complete                                                 |
| Overall status        | Two independent checkbox groups: Planning and Details, each Empty / Partial / Complete |
| Assigned time slot    | Checkboxes: Unassigned / Assigned                                                      |
| Email delivery        | Checkboxes: Not sent / Sent                                                            |

Planning covers street address and preferred time-window selections.
Details covers contact, gift location and children, independently of planning.
For either group, Complete means every constituent is complete; Empty means every constituent is empty; otherwise Partial.
Assignment and delivery never affect either completion group.

## Implementation phases

### Phase 1: Filter bookings through column headers

Goal: Deliver working column filters without adding persistence or changing the assignment workflow.

#### Acceptance criteria (AC)

- [x] The controls follow the filter-choice contract above and sit beneath their column headings, outside the sort buttons.
      Checkboxes remain visible, with labelled Planning and Details groups in the Overall status header; no expandable menus.
      The former combined search and standalone status dropdown are removed.
- [x] Fresh filter state has empty text queries and every checkbox selected.
      Checkbox choices combine with OR within a group; text queries, columns and the two overall groups combine with AND.
      All or none selected means unrestricted, including binary groups; show a brief hint explaining this exception.
      Keep the actual checked selections rather than silently converting none to all.
- [x] Each text input updates immediately and applies a trimmed, case-insensitive substring query after the existing 300 ms debounce.
      Name queries do not match email and email queries do not match name.
      Replaced queries and unmounted instances cannot apply stale searches.
- [x] Completion filters match the existing badges and shared predicates, with blank completion cells unchanged.
      Whitespace follows existing normalization.
      Address excludes gift location; preferred time windows are complete at or above `config.max_time_slots`, not an assignment-capacity limit.
      Children retain current behavior: a blank child record or notes without children is Partial; Complete requires at least one child and all required fields for every child.
- [x] Planning and Details group filters follow the contract above.
      Planning Complete plus Details Empty or Partial finds planning-ready bookings missing remaining family details.
      Changing bookings or `max_time_slots` recomputes matches without losing selections.
- [x] Missing confirmation means Unassigned and Not sent.
      Assignment filtering uses the saved assigned-slot relation; delivery filtering uses the saved `confirmation_sent` flag, not email receipt.
- [x] Restricted groups show their selected-option counts; the Overall status control identifies its active groups.
      All/none groups have no restrictive-filter indicator.
      Text filters visibly identify nonblank queries.
      The existing matching/total booking count stays visible.
- [x] Reset all clears both searches, selects every checkbox and restores unfiltered rows without waiting for an old debounce timer.
      It leaves sorting unchanged.
      Zero matches retain accessible filters and offer the same reset action; failed booking/config reads retain their existing errors rather than appearing as successful empty results.
- [x] Keyboard and touch users can operate labelled native checkboxes and text inputs, with visible focus.
      Taller headers and their controls stay usable in the horizontally scrolling table on narrow screens.
      Column titles align at the top and natural-height filter boxes align at the bottom.
      Borderless white search inputs retain a small inset and show their active badge above the input.
      Deadline phases and neutral SSR dates remain intact.
- [x] Every column sorts from its heading without affecting filters.
      Preserve the existing Name, Email and Overall status orderings.
      Address, Contact and Children sort by Empty, Partial, Complete; Gift location and Email delivery sort by Empty/Not sent before Filled/Sent.
      Selected time windows sort by count; assigned slots sort by the saved start time with unassigned first in ascending order.
      Previously used columns break ties in most-recent-first order, keeping their directions.
      Promoting a previous column moves it to the front without duplication or a direction change; activating the current primary reverses it.
      Only the primary shows a direction and `aria-sort`; other columns show a neutral sort icon.

#### Technical details

Keep one authoritative filter object in `frontend/src/routes/admin/+page.svelte`, containing entered text and raw checkbox selections.
Compose the header controls in `frontend/src/lib/components/admin/BookingTable.svelte` against that same state; do not maintain a second table-owned filter model.
Keep applied queries inside the debounce owner; derive active indicators and matching rows instead of storing synchronized copies.
Remove obsolete overview filter props and bindings; retain the shared debounce helper for its other consumers.
Extend `useDebouncedSearchQuery` with one immediate-application operation for Reset all that cancels pending application without changing the email page's normal search behavior.
Do not add a configurable scheduler, another search store or a separate reset mechanism.
Use one small reusable labelled checkbox group, not a generic filter registry.
Define the all/none-unrestricted interpretation once for matching and active indicators; Reset all uses the same default selections as initialization.

Separate pure completion classification and matching from browser storage and rendering.
Reuse `stepNavigation.ts`, `string.ts` and `@kjg/booking-completion` predicates rather than redefining field requirements.
Extract the existing planning-state calculation in `adminOverview.ts` for reuse by counts and filters.
Share column completion states between badges and filters; compute Details from those same constituent states.

Keep filter and debounce state isolated across component instances and SSR requests.

Extend the existing `BookingTable.svelte.spec.ts`, `routes/admin/bookings.page.svelte.spec.ts` and `e2e/admin-dashboard.test.ts` at their current behavioral seams.
Use data-driven pure matching tests for all/none/single/multiple selections and representative cross-column combinations, not the full Cartesian product.
Use component interactions for debounce/reset/keyboard behavior and recomputation on updated input data, with a small route-level browser flow.
Include typing followed by Reset all before the debounce expires.

### Phase 2: Open shared booking details from overview rows

Goal: Inspect the assignment popup's booking information from the overview without enabling edits.

#### Acceptance criteria (AC)

- [x] Clicking a booking row or activating its labelled Details button opens the correct booking by `documentId`, including after filtering and sorting.
      Keep semantic table cells and a real keyboard-accessible button, without making every cell a tab stop.
      Interactive descendants and selecting text do not accidentally open the popup.
- [x] Both pages reuse `ConfirmDialog` and one booking-information component with matching information, ordering, empty-field fallbacks and browser-local formatting.
      It shows effective appointment, assigned team and day, saved planning conflicts, confirmation status and existing confirmation-navigation link, original slot when overridden, preferred time windows, contact details, address, gift location, children and parent notes.
      Conflicts use the complete loaded collection, not only visible filtered bookings.
- [x] The overview popup has no slot chooser, team/time editors, save/retry controls or mutation requests.
      It links to `/admin/assign-slots` for changes.
      Opening details uses the already-loaded booking collection, even when the separate inventory read fails.
- [x] Closing by Close, Escape or backdrop returns focus to the originating booking's Details button.
      If the booking disappears, use the overview heading as a visible fallback.
      The dialog remains scrollable and usable on narrow screens; opening/closing preserves filters and sorting.
- [x] Assignment-page behavior remains unchanged after extraction: all existing entry points, controls, conflicts, permissions, approval flow, pending/retry feedback and guarded focus restoration retain parity.
      The shared information reflects acknowledged booking updates while the popup is open.
      Booking updates and injected controls do not recreate the open dialog or disturb native focus restoration and stacked approvals.

#### Technical details

Extract the booking-information content from `frontend/src/routes/admin/assign-slots/+page.svelte` into a shared admin component, preserving behavior before adding the overview caller.
Keep `ConfirmDialog.svelte` as the sole modal-lifecycle owner; do not introduce another modal controller or open/close state.
Reuse booking-name/address helpers and `bookingPlanning.ts` formatting/conflict helpers.
Limit the shared content component to booking-information inputs, the dialog's title ID, a close callback and an optional page-owned content fragment for controls.
Keep selection, scheduling state, mutations, focus recovery and assignment callbacks page-owned, injecting feedback and controls through that fragment rather than a shared editable/read-only mode API.
The read-only caller supplies navigation instead of edit controls.

Run the existing assignment popup tests before and after extraction; add characterization only where extraction-sensitive behavior lacks coverage.
Extend overview component/browser tests against the Phase 2 AC, including unchanged backend request snapshots.
Retain assignment coverage in `routes/admin/assign-slots/page.svelte.spec.ts` and `e2e/admin-assign-slots.test.ts`.

### Phase 3: Restore filters within the browser tab

Goal: Preserve the working filters across navigation and reload without changing their matching behavior.

#### Acceptance criteria (AC)

- [x] Searches and checkbox selections survive navigation away/back and reload in the same browser tab through account-scoped `sessionStorage`.
      They are not written to URL parameters, `localStorage`, server storage or another account's filter state.
      Preserve entered search text, including edits whose debounce has not expired, and exact checked choices, including none selected.
- [x] Restore finishes before initial defaults can overwrite saved choices.
      Restored text drives matching without waiting for a typing debounce; an obsolete pending query cannot replace restored or reset values.
- [x] Missing or malformed state falls back to defaults.
      Inaccessible storage leaves filters usable in memory with a nonblocking persistence-unavailable message.
      Reset all remains effective after navigation and reload.

#### Technical details

Use feature-specific read, validate and write functions at the existing filter owner's boundary, not a second state owner, global store or generic persistence service.
Persist only the entered text and raw selections from Phase 1; never persist derived queries, counts, matching rows, booking records, popup selection or editor drafts.
Validate restored filter values before applying them to that same object.
Support only the format this feature writes; do not add stored-format migrations or legacy aliases.
Keep browser access after mounting and use the debounce owner's immediate-application path for restoration.
Do not add editor-draft recovery.

Extend the existing overview route/component tests against the Phase 3 AC.
Cover typing before navigation while debounce is pending; extend the Phase 1 reset-before-debounce case with navigation away/back.

#### Immediate navigation regression

- [x] After invalid stored filters fall back to defaults, a newly typed filter survives immediate navigation even before the matching debounce expires.
- [x] Verify the actual write and remount without adding a delay or a forced update before unmount.

### Follow-up: Restore sorting within the browser tab

Goal: Restore the overview’s full sort order alongside its filters.

#### Acceptance criteria (AC)

- [x] Navigation away and back and reload restore the primary sort and all tie-breakers in order, with their saved directions, for the same account and tab.
- [x] Missing or malformed saved sorting falls back to Name ascending without discarding saved filters.
      Blocked storage leaves sorting usable in memory.
- [x] Reset all clears only the filters.
      The primary header alone retains the directional arrow and `aria-sort`.

#### Technical details

Use the existing overview storage boundary and the same account and tab scope as the filters.
Validate the sort history against the supported columns and directions, with no duplicate columns.
Keep existing saved filters readable without a migration.

## Out of Scope

- Backend APIs, schemas, authentication, booking edits, assignment rules, capacity limits and email dispatch changes.
- Changes to deadline-card totals, overall badge labels or status sorting.
- Filter menus, a replacement table/filter framework, new dependencies, URL sharing, cross-tab synchronization or persistent user preferences.
- New assignment-page booking deep links, automatic assignment navigation, deployment or VCS operations.

## Technical details

Update `docs/admin-booking-management.md` during each corresponding phase: overview controls and their data-flow diagram in Phase 1, shared-popup responsibilities in Phase 2, and filter-storage flow in Phase 3.

### Sibling map

| Changed/new member                         | Existing sibling and shared contract                                                                                                          | Intended difference                                                                                                            |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Overview Name/Email searches               | `useDebouncedSearchQuery` and `routes/admin/send-emails/+page.svelte`: instance-owned 300 ms application and timer cleanup                    | Overview splits fields; email-page matching and controls stay unchanged                                                        |
| Column completion and group classification | `stepNavigation.ts`, `derivedBookingStores.svelte.ts`, `adminOverview.ts`, and shared completion predicates: same filled/required-field rules | Details excludes planning; the final deadline card and existing Overall status badge still include it                          |
| Repeated categorical header controls       | `BookingTable.svelte` headers and `BookingSelector.svelte` checkboxes: native keyboard interaction                                            | Filters require explicit checkbox labels; BookingSelector lacks them and remains a separate accessibility fix                  |
| Filter storage                             | `customizationDrafts.ts`: user-scoped, validated browser-storage access                                                                       | Filters use tab-local session storage and recoverable defaults, not local-storage editor-draft recovery or logout coordination |
| Shared booking-details content             | Assignment details popup and `ConfirmDialog.svelte`: identical information, modal lifecycle and formatting                                    | Assignment retains editing/approval composition; overview is read-only and restores focus to its row button                    |
| Overview/assignment read models            | `+layout.server.ts` → `readAdminBookings`: normalized paginated `AdminBooking` collection with populated relations                            | Overview uses loaded data without adding assignment inventory/team reads                                                       |

### Verification follows existing gates

Follow `DEVELOPMENT.md` and `frontend/README.md#check-and-test` for environment safeguards, focused commands and serial full checks.
Establish relevant existing tests before implementation; adapt obsolete filter interactions to the new contract without deleting tests unless separately approved.
After focused checks, run frontend typechecks, lint, build, full unit coverage and the existing E2E suite serially.
Validate the overview at `http://localhost:3000` with desktop and narrow viewports, including visible header checkboxes and read-only popup navigation.
No real notification is expected from filtering or inspection; these checks do not establish SMTP delivery.

## Notes / risks / open questions

- None-selected means unrestricted by explicit user choice; unchecked boxes can otherwise look like no matches.
- Search strings can contain personal data; session storage is not a secure store.

## Test changes

Phase 1 adapts existing tests to the header controls and adds matching, sorting, reset, and narrow-screen coverage.
No tests were deleted or merged.
