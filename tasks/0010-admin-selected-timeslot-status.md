# Selected time-slot status in booking management

## Rationale

The user approved a booking-table column showing how many preferred time slots each family selected.
The agreed display uses a green badge for complete selections, an orange warning badge for partial selections, and no badge for no selections.

## Concept overview / diagram

```mermaid
flowchart LR
    Booking[Family selections] --> Count[Selection count]
    Config[Required selection count] --> Status[Existing completion rule]
    Count --> Badge[Booking table badge]
    Status --> Badge
```

## Acceptance criteria (AC)

- [x] Booking management shows a “Gewählte Zeitfenster” column with selected/required counts.
- [x] Complete selections show a green badge; partial selections show an orange warning badge.
- [x] Empty or absent family selections leave the cell empty, without a badge.
- [x] Completion follows the existing configured required-count rule and is independent of the assigned slot or other incomplete booking fields.
- [x] Behavioral component tests cover the three states and a non-default required count; focused tests, typecheck and scoped formatting/lint pass.

## Out of Scope

- Deadline summaries, work-focus recommendations, overview inventory or broader translation.
- Public booking UI changes, new sorting/filtering or new data-fetching behavior.
- New components, dependencies or changes to persisted data.

## Technical details

`BookingTable.svelte` already receives family `time_slots` and configured `maxTimeSlots`.
Reuse the existing time-slot completion predicate; do not duplicate the completion threshold.
Use German count text so the badge conveys its meaning without relying on color alone.
Keep the existing overall status and assigned-slot columns unchanged.

### Sibling map

- Count completeness mirrors `areTimeSlotsComplete`, already used by `getBookingStatus`.
- Badge shape follows `StatusBadge.svelte`; green means complete, orange specifically means partial family selections.
- Behavioral tests extend `BookingTable.svelte.spec.ts` and its existing fixtures.

## Notes / risks / open questions

No new API fields, permission changes, changelog or version update is needed.
The focused suite passed 58 baseline tests and 65 tests after the change; new cases reproduced the missing behavior before implementation.
Typecheck and scoped formatting/lint passed.
Independent test review confirmed 65 passing tests and no findings.
The approved extension to the other wizard steps is tracked in [task 0011](0011-admin-booking-progress-and-slot-overview.md).
