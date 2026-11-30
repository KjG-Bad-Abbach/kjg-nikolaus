# Expand daily team visits

## Rationale

Open a day's team visit lists without expanding each team separately.

## Concept overview

`Day header action → that day's native team-route disclosures open`

## Acceptance criteria (AC)

- [x] Each day's “Team erstellen” action has an adjacent “Alle Besuche aufklappen” button.
- [x] Activation opens every team visit list for that day without changing other days or unrelated disclosures.
- [x] Individual collapse still works; repeated activation reopens collapsed lists without closing open lists.
- [x] Expansion remains available when editing is disabled and does not change saved booking or team data.

## Technical details

- Retain the prototype in `frontend/src/lib/components/admin/TimeSlotGrid.svelte`; change it only to resolve verified defects.
- Add browser-component coverage in the existing adjacent spec, reusing its fixtures.
- Verify the existing component baseline, focused new coverage, frontend formatting/type checks, and desktop/mobile rendering.
- Complete independent feature review, then run the full frontend suite once after final code changes.

### Sibling map

- Same behavior: all team-route disclosures within the selected day, including team-only days.
- Unchanged: other days, optional bookings, and individual booking disclosures.

## Out of Scope

- Collapse-all actions, persisted expansion, new dependencies, and backend changes.

## Test changes

- Added four data-driven browser-component cases for day isolation, unrelated disclosure states, individual collapse, repeated expansion, and edit-permission combinations.
- No tests deleted or merged.

## Verification

- Focused tests, Prettier, scoped ESLint, and frontend type checks passed.
- Desktop and mobile visual checks passed; independent review has no open findings.
- Full frontend suite passed: 3,218 unit tests and 679 E2E tests; 5 E2E tests skipped.
- Coverage thresholds passed.
