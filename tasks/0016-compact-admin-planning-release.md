# Compact admin planning release

## Rationale

The user approved the planning prototype and requested release preparation with updated and added tests, parallelizing independent work.
This completes the approved UI changes without adding Phase 6 features.
Functionality and risk-focused testing take priority over coverage percentages.
Status: Implementation and local release verification complete; deployment remains separate.

## Approved requirements

- “The time slot overview should be as small as possible”: move appointment/team summaries, confirmation status/action and the explicit slot chooser into the existing details popup.
- Put the address beside the name on the first line; collapse elsewhere-assigned copies to name, address and expansion; add centered separators between bookings.
- Retain inline clock/team controls and the existing saved-state, approval and recovery owners.
- Mark the current team; label other options occupied/free using another saved booking with the same team and exact assigned slot, excluding the current booking.
- Sort team names alphabetically within day groups in dropdowns and the overview.
- Prefix other-day teams with `Anderer Tag: ` and always require existing approval for changed cross-day team selections, including first assignments and appointments already on the team day.
- Temporarily increase access-token and frontend access-cookie limits to 24 hours; retain the refresh diagnosis/restoration follow-up.
- “Finish the prototype for release with updated / added tests”; the earlier test-change deferral is lifted.

## Implementation phases

### Phase 1: Release the compact planning interface

Goal: The approved planning interface preserves its editing guarantees with meaningful regression coverage.

#### Acceptance criteria

- [x] Compact name/address rows, centered separators and initially collapsed elsewhere-assigned copies work on desktop and narrow mobile screens; expansion retains reassignment and keyboard access.
- [x] The existing details popup owns the moved appointment/team, confirmation status/action and slot chooser; inline time/team controls remain available in expanded rows.
- [x] Popup slot changes reuse existing capacity, deadline, saved-state and booking-lock rules; cancellation makes no write, failures retain retry/restore, and stacked approval/focus return remain usable.
- [x] Dropdown occupancy excludes the current booking and follows acknowledged exact slot/team assignments, including assigned no-preference bookings; hints do not restrict selection.
- [x] Both team views share alphabetical ordering within chronological day groups; other-day labels use the displayed row day.
- [x] Cross-day team selection and retry require the same approval/message for first assignments, preserved sent appointments and same-team moves from another row; no-op, clock-only, team removal and source-null chooser behavior remain unchanged.
- [x] Existing tests follow the approved relocated/disclosed controls without losing their behavioral assertions; new tests cover the changed outcomes and observed regressions.
- [x] Remove unused preview-only props, forwarding and lint waivers together; retain all used day-context and focus behavior without broader refactoring.
- [x] Technical guidance and its assignment data-flow diagram describe the delivered popup and dropdown behavior.

#### Technical details

The existing saved confirmation and `createAutoSave` remain authoritative.
Keep one details popup and one approval owner; do not add another editor, schedule projection, coordinator or queue.
Remove only the obsolete row `timeSlots`/`timeZone` contract and forwarding made unnecessary by moving the chooser, updating callers and fixtures rather than retaining preview scaffolding.
Do not delete test cases without user approval.
Review any necessary admin screenshot changes visually; do not bulk-update unrelated baselines.
Focused UI verification passed 395 tests across seven files.
Assignment E2E passed 180 cases across three projects; email-preview E2E passed 92 with its existing Firefox sandbox skip.
The final assignment run used stable source/tests after correcting popup focus setup; no baseline updates or test deletions were needed.

### Phase 2: Verify the temporary authentication window

Goal: Backend issuance and frontend cookie handling consistently support the approved workaround.

#### Acceptance criteria

- [x] Native backend issuance uses the configured 86,400-second access lifetime; existing controlled short-token refresh tests retain their original purpose.
- [x] Frontend authentication permits the 86,400-second access cookie but never exceeds an upstream token's actual expiry.
- [x] Refresh inactivity, absolute session bounds, role verification, cookie security flags and existing logout/failure behavior remain unchanged.
- [x] Authentication tests reflect the temporary policy while retaining refresh, expiry and cleanup assertions.
- [x] [FU-011](follow-ups.md#fu-011) remains open for the unconfirmed refresh failure and restoration of short-lived access tokens; documentation distinguishes this workaround from a fix.

#### Technical details

Keep the existing backend and frontend constants; no new configuration surface or authentication redesign.
Existing tokens retain their original expiry.
Activation requires updated services and a fresh login.
Longer bearer-token validity is an accepted temporary trade-off, not an extension of permissions.
Backend authentication coverage passed 18 focused tests; the full backend passed 714 tests with unchanged coverage gates, typecheck and build.
Frontend authentication passed 101 focused server-project tests; independent authentication source review has no findings.

### Phase 3: Complete release verification

Goal: The integrated working copy passes functional gates and independent review.

#### Acceptance criteria

- [x] Affected focused tests pass before one final full backend/frontend regression run, with frontend runners serialized and independent backend work parallelized where safe.
- [x] Formatting, lint, typechecks and application builds pass; existing coverage gates are evaluated without coverage-only tests.
- [x] Existing three-project E2E coverage passes with established skips reported; no unrelated assertion or baseline weakening.
- [x] Disposable native desktop/mobile checks exercise details editing, disclosure/focus, occupancy/day labels and cross-day cancellation/approval using synthetic data only.
- [x] Independent correctness, test-adequacy, quality/security and whole-change simplicity review have no unresolved findings.
- [x] Record performed checks and deployment limits without linking ignored evidence from committed documentation.

#### Technical details

For native verification, update only the existing guarded synthetic runtime's access-token lifetime to match the approved policy.
Back up its database/configuration first and verify startup/restart preservation without reseeding or changing grants, credentials, sessions, mail transport or network guards.
Frontend browser checks start only after the UI runner owner releases the shared artifacts.
Final E2E evidence may combine disjoint file runs against the same final source instead of rerunning already-green files.
Account for the complete test-file inventory across all three projects and rerun affected files if subsequent changes invalidate their evidence.
The guarded fixture passed startup and second-restart health checks with the 24-hour access setting, preserving 57 raw tables, four confirmations, two teams, twelve sessions, schema/grants, templates, credentials and mail/network guards.
Fresh-login/native UI checks passed at 1440, 375 and 390 px, including popup cancellation/focus, labels, first cross-day assignment and saved-route reload.
The fresh JWT lifetime was 86,400 seconds; its HttpOnly/Strict cookie expired 628 ms before the token.
Local HTTP used `Secure=false`; deployed HTTPS and actual 24-hour elapsed behavior were not tested, and refresh correctness remains deferred through FU-011.
The complete 19-file, three-project E2E inventory passed 640 tests with five established skips: the retained two-file shard and remaining 17-file shard cover all 645 unique cases.
No production-code, E2E assertion, skip or baseline changes invalidated the retained shard.
The full frontend unit command passed 3,074 tests across 99 files, including the browser/Node blob merge and unchanged coverage gates.
Coverage was 98.91% statements, 96.12% branches, 99.59% functions and 99.49% lines.
Full frontend formatting, lint and typecheck passed with no formatter changes or diagnostics; application builds passed.
Independent review found no introduced defects.

- [x] Follow-up handoff complete: the pre-existing cell-forwarding test concern moved to [FU-015](follow-ups.md#fu-015) (B005); the test improvement remains open there.

## Technical details

### Sibling map

| Changed surface             | Existing owner or sibling                                                   | Required alignment                                                                                    |
| --------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Compact rows and disclosure | `BookingCheckboxGroup.svelte`, `TimeSlotCell.svelte`, `TimeSlotGrid.svelte` | Preserve row identity, hover and booking-scoped scheduling ownership.                                 |
| Editable details            | Assignment page, `BookingSlotChooser.svelte`, `ConfirmDialog.svelte`        | Reuse the protected chooser and native approval, pending feedback and focus behavior.                 |
| Team labels and ordering    | `bookingPlanning.ts`, acknowledged grid bookings/team routes                | One name comparator; exact saved slot/team occupancy and displayed-day labels, not overlap detection. |
| Cross-day approval          | `planningDayWarning`, assignment staging/retry/dialog message               | Use current candidate/source slot data consistently; email retains its existing team-day rules.       |
| Temporary access lifetime   | Backend plugin config, frontend `adminAuth`, existing authentication tests  | Match token/cookie bounds without changing refresh or authorization contracts.                        |
| Delivered architecture      | `docs/admin-booking-management.md`, FU-011                                  | Replace superseded row/read-only guidance and reference the temporary policy exception.               |

## Out of Scope

- Phase 6 overlap/conflict review, uncapped admin allocation and additional progress features.
- Maps, optimization, exports and Markdown handoff.
- Fixing the underlying refresh problem or redesigning authentication/configuration.
- New dependencies, downloads, integration permissions, deployment or production-data changes.
- Unrequested VCS operations.

## Notes / risks / open questions

- PostgreSQL rollout, deployed HTTPS/proxy behavior and real SMTP delivery require separate verification; local fixtures and captured JSON mail do not establish them.
- Existing Firefox skips and [FU-014](follow-ups.md#fu-014) (B004) remain outside this change unless a demonstrated blocker requires a user decision.
- [x] B003 is resolved by [task 0018](0018-stable-schema-preservation-comparison.md).
- The temporary access window does not extend already-issued tokens or prove refresh correctness.
