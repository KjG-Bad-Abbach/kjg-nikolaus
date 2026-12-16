# Use simultaneous visit capacity for admin assignment

## Rationale

The user identified that the admin capacity warning uses the wrong limit.
They approved correcting the warning, disabled controls and backend enforcement together, with regression tests and documentation, while preserving public preference behavior.
`slot.max_bookings` describes simultaneous visits; `config.max_time_slots` describes family preferences and public overbooking.
Status: Both implementation phases and full release regression complete; committed after the separate schema-comparison correction.

## Concept overview / diagram

The loaded destination slot supplies `max_bookings` to the existing assignment checks and capacity warning.
The backend independently reads that slot inside the existing transactional assignment flow before accepting a changed assignment.
The global preference setting no longer supplies admin assignment capacity.

## Implementation phases

### Phase 1: Correct the default slot limit

Goal: Default admin assignment uses each slot's simultaneous visit capacity.

#### Acceptance criteria (AC)

- [x] Each admin slot's warning and assignment controls use that slot's `max_bookings`, including the details chooser, direct team assignment and retry.
- [x] The backend rejects a changed assignment when that destination slot's acknowledged assignment count reaches `max_bookings`, regardless of `config.max_time_slots`.
- [x] Different slot capacities work on the same page; capacity above the global preference count remains usable, and capacity below it is enforced.
- [x] Existing assignments remain viewable and removable when full or over capacity; unchanged-slot edits retain existing behavior.
- [x] Missing or invalid slot capacity never falls back to the global preference count; invalid assignment inventory follows existing error handling.
- [x] Backend capacity validation applies only to new or changed destinations; invalid stored capacity does not block unchanged-slot edits or unassignment.
- [x] Public preference selection, reservation multiplication and booking completeness remain unchanged.
- [x] Regression tests reproduce the wrong-limit behavior before the fix and verify frontend/backend parity; affected checks, typechecks and builds pass without weakening assertions or gates.
- [x] Technical guidance distinguishes the corrected admin rule from historical behavior; repository instructions retain the persistent limit-semantics reference.
- [x] Independent correctness, test, security and simplicity review has no unresolved introduced findings.

### Phase 2: Allow explicit page-local capacity exceptions

Goal: An administrator can deliberately exceed one slot's capacity without changing its configured limit or public reservations.

The user requested a checkbox beside the warning and selected an override lasting until page reload.

#### Acceptance criteria (AC)

- [x] A labelled checkbox beside each full slot's warning enables extra assignments for that slot only; unchecked is the default after page load.
- [x] While enabled, the slot remains visibly over capacity and the checkbox remains available to turn the exception off, including if occupancy drops below capacity.
- [x] Checkbox, direct team assignment, details chooser and staging/retry all honor the same page-owned destination-slot override.
- [x] The protected assignment request carries an explicit boolean capacity override for the chosen destination; the backend permits over-capacity writes only when explicitly requested by an authenticated admin.
- [x] The override bypasses only the occupancy cap, not slot-capacity validity, authentication, deadline, preference/sent/day approval, team or appointment rules.
- [x] Unchecking blocks further over-capacity assignments without removing saved bookings; reload resets checkbox state without removing saved over-capacity bookings.
- [x] No override setting is persisted or shared between admins; public preference capacity and reservation behavior stay unchanged.
- [x] Regression tests verify default blocking, checked assignment above capacity, other-slot isolation, unchecking/reload and protected backend behavior; affected checks and independent whole-change review pass.

#### Technical details

Keep one page-owned set of overridden slot document IDs and reuse existing assignment helpers and prop flow.
Do not place the override in the saved confirmation patch or database.
Use an optional request-only boolean `allow_capacity_override` inside the backend mutation's `data` envelope, parsed separately from saved fields.
Omitted or false retains the normal cap; malformed values fail validation.
The SvelteKit action accepts and forwards explicit override intent without changing public booking endpoints.
Read current checkbox state for each destination when staging or dispatching a retry; do not retain stale approval to override a slot after its checkbox is unchecked.

### Phase 3: Verify and commit for release

Goal: Commit the verified change after the repository's full regression gates.

The user requested a release commit after implementation.
The backend release run reproduced pre-existing B003; the user approved a [separate schema-comparison test fix](0018-stable-schema-preservation-comparison.md) committed before this feature.

#### Acceptance criteria (AC)

- [x] Full backend and frontend unit/coverage gates pass without assertion or threshold weakening.
- [x] All E2E files and projects are accounted for, retaining the stable 198-case assignment run and executing the remaining files without duplicate runs.
- [x] Final formatting, lint, typechecks and builds pass; independent reviews remain valid for the final source.
- [x] Commit only the intended feature files; no push or deployment.

## Technical details

Reuse existing capacity helpers, saved assignment counts, staging/retry flow and backend transaction.
Remove obsolete global-capacity props and text rather than retaining two competing capacity sources.
Do not change database schemas, persisted values, public HTTP request shapes or authentication.
Update existing fixtures with explicit slot capacities where their scenarios require them; retain all existing test cases and behavioral assertions.
The user explicitly chose to preserve backend unchanged-slot edits when stored capacity is missing or invalid.
The full assignment inventory still rejects invalid capacity through its existing load-error path.

### Sibling map

| Surface                   | Sibling / shared owner                                                       | Required alignment                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Grid warning and checkbox | `BookingCheckboxGroup`, `TimeSlotCell`, `TimeSlotGrid`, `bookingPlanning.ts` | The rendered row's slot capacity governs new assignments; current assignments and unassignment remain available.     |
| Details chooser           | `BookingSlotChooser`, assignment page staging/retry                          | Each destination option and final staging check use that destination's capacity.                                     |
| Backend assignment        | `assignment.ts`, transactional assignment tests                              | Enforce the same destination capacity from stored slot data; preserve deadline, history, team and appointment rules. |
| Slot reads / fixtures     | `adminBookingReads`, existing slot mocks and E2E server fixtures             | Preserve per-slot capacity through loading; never substitute the global preference multiplier.                       |
| Public preferences        | Time-slot service, booking service, public slot step                         | Preserve `max_bookings × max_time_slots` reservation capacity and preference-count behavior.                         |
| Documentation             | `docs/admin-booking-management.md`, task 0014 Phase 6                        | Describe this correction without implementing deferred uncapped assignment or conflict review.                       |

## Out of Scope

- Deferred Phase 6 generally uncapped allocation, overlap warnings or route optimization.
- Public booking behavior changes, migrations, persisted overrides, new dependencies or configuration.
- Authentication changes, deployment or pushes.

## Notes / risks / open questions

Existing slots may already have more final assignments than their simultaneous capacity.
Keep them visible and allow removal or unchanged-slot editing; do not migrate or silently remove assignments.

## Verification

- Wrong-limit regressions reproduced before the fix: six frontend and 21 backend failures.
- Override regressions reproduced before implementation: 11 frontend, four backend and 15 fixture failures.
- Final focused checks passed: 638 unique frontend tests across ten files, 268 backend tests and 83 HTTP-fixture checks.
- Assignment E2E passed all 198 cases: 66 each in Chromium, Firefox and Chromium mobile.
- Frontend formatting/lint, typecheck and build passed; backend formatting, typecheck and build passed.
- Independent backend/action and whole-change integration reviews found no introduced findings; no semantic source changes followed those reviews.
- Public preference/read/completeness regressions passed; no tests were deleted or screenshot baselines changed.
- Full backend regression passed all 798 tests with unchanged coverage gates after the separately committed B003 correction.
- Full frontend unit coverage passed all 3,115 tests across 99 files: the passing browser leg was retained, and the failed Node leg was replaced after adding the missing capacity to one overview fixture without changing assertions.
- Complete E2E coverage passed 658 cases with five existing Firefox skips across 19 files and three projects; the retained assignment run was not repeated.
- Final formatting made no changes; lint, typechecks and builds remained green.
- Semgrep was unavailable and backend ESLint was unconfigured.
- Svelte architecture was traced manually because structural-graph coverage omitted those files.
- No live production, deployed HTTPS, PostgreSQL or SMTP verification; no push or deployment performed.
