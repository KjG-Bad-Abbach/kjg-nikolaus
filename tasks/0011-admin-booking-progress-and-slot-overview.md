# Admin booking progress and time-slot overview

## Rationale

The user approved extending the selection-count column to show completion for all four data-entry steps of the booking wizard.
The user also requested a read-only time-slot overview on `/admin`, matching the wizard's grouping and “ausgebucht” indicators without checkboxes.
Only the admin interface changes visibly.

## Concept overview / diagram

```mermaid
flowchart LR
    Booking[Persisted booking data] --> Rules[Existing wizard rules]
    Rules --> Columns[Four step-status columns]
    Inventory[Native time-slot inventory] --> Read[Authenticated server read]
    Read --> Overview["Read-only /admin inventory"]
    Shared[Shared display helpers] --> Overview
    Shared --> Wizard[Unchanged wizard behavior]
```

## Implementation phases

### Phase 1: Show completion for each data-entry step

Goal: Admins can see which parts of each booking are empty, partial or complete.

#### Acceptance criteria (AC)

- [x] Booking management shows `Kontakt`, `Adresse / Geschenkablage`, `Gewählte Zeitfenster` and `Kinder` columns.
- [x] Each data-step cell is empty when no data is filled, orange with a text label when partly filled, and green with a text label when complete.
- [x] The time-slot column retains selected/required counts and the configured required count from task 0010.
- [x] Completeness and partial-state detection reuse the wizard's existing rules; address completeness includes the gift location.
- [x] Existing overall status, assigned-slot and confirmation columns remain; no additional `Kontrolle` column claims that the family visited or submitted the review screen.
- [x] Behavioral tests cover complete, partial and empty steps, including an address without a gift location and incomplete child details; focused checks pass.

### Phase 2: Show read-only time-slot availability on the overview

Goal: Admins can inspect the same availability offered by the public wizard without editing a booking.

#### Acceptance criteria (AC)

- [x] `/admin` shows all time slots grouped by day with the wizard's existing German date/time formatting.
- [x] Slots with no remaining reservations show “ausgebucht”; other slots do not.
- [x] Availability comes from the native backend inventory fields through existing authenticated server reads, without recalculating capacity from assigned slots or crediting an individual booking's reservations.
- [x] The inventory has no checkboxes, selection actions or save controls.
- [x] Empty inventory and a failed inventory read have distinct German messages; failed reads do not imply that all slots are available.
- [x] Existing overview navigation, authentication and pending-work warnings remain intact.
- [x] Behavioral tests cover availability, grouping, pagination and failure/empty states; real-router browser checks, typecheck, production build and scoped formatting/lint pass.

## Out of Scope

- Public booking behavior, authentication policy, permissions, backend schema or capacity-rule changes.
- Deadline presentation, work-focus recommendations and broader language cleanup.
- New table sorting/filtering, dependencies or screenshot baseline updates.

## Technical details

Phase 1 builds on the two-file selection-count implementation in task 0010.
Reuse existing completion and any-filled predicates, without cloning required-field lists.
Consolidate genuinely repeated badge presentation rather than adding separate status rules per column.
Use existing native time-slot reads for the overview and keep credentials server-owned.
Keep the assignment reader's identity/date contract unchanged; compose overview-specific validation of `available_reservations` over that reader.
The overview does not require or validate an unused reservation maximum.
Share the existing wizard's grouping and full-slot predicate where needed by both real callers; extracting pure helpers must preserve the public wizard's behavior.
Keep overview availability distinct from the capacity of final assigned slots.
Use a readable dark foreground for the admin “ausgebucht” label without changing the public wizard's appearance.

### Sibling map

- Per-step completion mirrors `stepNavigation.ts` and `uiStore.svelte.ts`; the review step has no independent persisted input.
- Step badges follow `StatusBadge.svelte` and the count badge from task 0010; overall status retains its distinct aggregate meaning.
- Overview grouping, labels and full-slot detection mirror `TimeSlotStep.svelte`, without its selection controls or per-booking reservation credit.
- Overview loading mirrors existing admin loaders and `readAdminTimeSlots`, using internal transport and the signed-in admin JWT.
- Overview inventory tests reuse the existing admin HTTP backend and table/component fixtures.

## Notes / risks / open questions

Task 0010 remains the selection-count prerequisite; this task adds the other step columns without discarding that behavior.
Tests use a synthetic backend and do not verify the user's deployment.
No changelog or version update is required.
Phase 1 passed 163 focused table, helper and SSR tests, typecheck and scoped formatting/lint.
The phase-1 test review has no open findings.
The phase-1 feature review found no correctness, architecture or security findings.
Corrected phase 2 passed 242 focused tests, typecheck and scoped formatting/lint.
The corrected production build and 159 cross-browser cases passed, including the new table cells and existing login, navigation and pending-work behavior.
The correction test review has no findings.
The combined feature review confirmed both corrections and final verification; no findings remain open.
Generated failure screenshots were removed; existing screenshot baselines remain unchanged.
Semgrep was unavailable; no tooling was installed.
