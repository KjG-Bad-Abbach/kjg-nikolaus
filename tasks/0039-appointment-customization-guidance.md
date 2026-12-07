# Appointment customization guidance

## Rationale

Explain why an appointment override is disabled without an assigned slot, and replace the misleading default-slot terminology.

## Acceptance criteria (AC)

- [x] An unassigned booking shows guidance to assign a slot on the slot-assignment page before overriding its appointment.
- [x] Each appointment input references its own helper text for assistive technology.
- [x] Assigned bookings show the assigned-slot terminology and explain that an empty override uses the assigned slot.
- [x] Invalid-appointment guidance uses the same assigned-slot terminology.
- [x] Existing editability, message saving, date formatting, and server-rendering behavior remain unchanged.
- [x] Focused behavioral tests, independent code/test and architecture reviews, formatting, and the complete repository checks pass.
- [x] The verified change is consolidated into the existing appointment-guidance change as one commit, separate from the selection-table change.

## Technical details

The existing implementation is in `frontend/src/lib/components/admin/EmailCustomizer.svelte`.
Tighten its component tests and the existing server-rendering test instead of duplicating these presentation checks in new end-to-end tests.
Keep existing test cases and strengthen their assertions; no test deletions are approved for this change.
Run focused tests during implementation and the complete repository gate after reviews.

## Out of Scope

- Allowing appointment overrides without assigned slots.
- Changes to persistence, delivery eligibility, dependencies, or the completed selection-table change.

## Test changes

- Strengthened existing component cases for assigned and unassigned guidance, disabled overrides, independently editable family messages, date formatting, and both malformed-appointment recovery instructions.
- Strengthened helper-association checks across booking cards and independent component roots; reproduced the duplicate-helper-ID regression before fixing instance scoping.
- Updated the existing SSR terminology expectation while retaining neutral time-zone rendering and booking-immutability checks.
- No test cases deleted; no redundant end-to-end or backend presentation tests added.
