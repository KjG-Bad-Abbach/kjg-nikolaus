# Keep booking details left-aligned

## Rationale

The user requested a consistent left position for Details, with the optional notes cue immediately to its right instead of space-between alignment.

## Concept overview / diagram

Booking row footer: Details → optional notes cue.

## Acceptance criteria (AC)

- [x] Details stays left-aligned with and without notes.
- [x] The notes cue follows Details with the existing gap, not distributed spacing.
- [x] Existing detail actions and notes visibility remain unchanged; focused browser tests pass.
- [x] Frontend release checks and independent review pass before the user-requested release commit.

## Technical details

Update the footer in `frontend/src/lib/components/admin/BookingCheckboxGroup.svelte` and its existing browser test.
Keep the existing wrapping and spacing utilities; remove `justify-between` and put the button before the conditional cue.
Use the existing notes cases and rendered geometry assertions to cover the requested positions.
Other Details controls in `TimeSlotGrid.svelte` do not render this notes cue and remain unchanged.

## Verification

The layout assertion failed against the original footer; all 35 focused browser tests passed after the change.
Independent correctness, test, simplicity and security review has no open findings.
Frontend release checks passed: 3,115 unit tests with per-file coverage gates and 658 E2E passes with five existing skips across three projects.
Formatting made no changes; lint, typechecks and the production build passed.
The browser suite exercised the frontend at `http://127.0.0.1:3000`.

## Out of Scope

- Assignment behavior, copy changes, dependencies, push and deployment.
