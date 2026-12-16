# Assignment dialog keyboard scrolling

## Rationale

The existing small-viewport keyboard journey intermittently fails when returning from the manual booking-link field to the assignment controls.
Resolve this blocker separately from appointment customization guidance.

## Acceptance criteria (AC)

- [x] Diagnose the failing Home-key journey at 320 by 256 CSS pixels and distinguish a product defect from a test synchronization defect.
- [x] Preserve keyboard access to the slot chooser, manual link, and close control, including focus and visibility assertions.
- [x] Correct the smallest responsible implementation or test arrangement without arbitrary delays, weakened assertions, or deleted test cases.
- [x] Repeat the affected Chromium journey to verify stability and check the same behavior in Firefox.
- [x] Independent code/test review and the complete repository gate pass.
- [x] Keep the blocker fix in a separate commit from appointment customization guidance.

## Technical details

The regression is in `frontend/e2e/admin-assign-slots.test.ts`, in the manual booking-link journey.
The failing assertion expects the slot chooser in the viewport after Home while the details region remains focused.
Home instead reveals the dialog heading at the panel top; at this viewport the chooser is farther down.
Verify that outcome first, then use the existing tab order to reach the chooser and verify focus and visibility.
Track the actual active element when traversing the native time input; Chromium can focus an internal input part without the host matching `:focus`.
Use existing fixture and browser infrastructure.

## Out of Scope

- Changes to appointment customization, assignment eligibility, persistence, dependencies, or the accepted selection-table UI.

## Test changes

- Corrected the existing small-viewport keyboard journey to verify Home's settled top, heading visibility, and retained region focus.
- Retained keyboard access to the slot chooser through tab navigation and preserved its focus and visibility checks.
- Added Close visibility during keyboard focus, before a click can scroll it into view.
- Kept manual-copy, link-field, and dismissal assertions; no cases deleted or assertions replaced by arbitrary delays or forced scrolling.
