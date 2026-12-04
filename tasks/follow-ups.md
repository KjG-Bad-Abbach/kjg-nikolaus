# Bug Description

- **FU-001 — Firefox hostile-response email-preview isolation**
- **Status:** Deferred by user decision; retain the test with a Firefox-only skip.
- **Scope:** Arbitrary hostile HTML injected directly into the preview response, bypassing the canonical renderer.
- **Trust model:** Template/configuration editors are trusted staff; normal booking fields are escaped by the renderer.

## Steps to reproduce

- Temporarily re-enable the Firefox case in [the retained preview isolation test](../frontend/e2e/admin-email-preview.test.ts).
- From `frontend/`, run:

```sh
pnpm exec playwright test e2e/admin-email-preview.test.ts --project=firefox --grep "actual opaque sandbox"
```

## Faulty behaviour

- Firefox requests the controlled local `/__preview-trap/image` URL despite the sandbox and first-head CSP.
- Exact browser-internal cause unconfirmed; no equivalent path demonstrated through escaped booking inputs.
- Current full-response isolation test passes in Chromium desktop/mobile.

## Expected behaviour

- Keep the case and its assertions; Chromium desktop/mobile remain enabled.
- Re-enable Firefox after the chosen isolation approach blocks automatic trap requests while preserving formatting and script/parent-navigation restrictions.
- Verify in the application across all three browser projects without request blockers masking failures.
- Any new HTML endpoint or nested-frame design requires a separate decision.

# Bug Description

- **FU-002 — Duplicate IDs can repeat confirmation dispatch**
- **Status:** Pre-existing; separate follow-up, outside task 0005 implementation.
- **Source:** [Send validation](../backend/src/utils/ConfirmationEmail.ts) and [dispatch loop](../backend/src/api/booking-confirmation/services/booking-confirmation.ts).

## Steps to reproduce

- With a synthetic booking and deterministic transport double, invoke the send service with the same booking ID twice.
- Reject the first transport call and resolve the second; independent review reproduced two invocations.

## Faulty behaviour

- Duplicate dispatch; only the final result retained under that booking ID, masking the earlier uncertain outcome.

## Expected behaviour

- Reject duplicate booking IDs before protected dispatch work; regression asserts no transport invocation.

# Bug Description

- **FU-003 — Verification email logs raw provider errors**
- **Status:** Pre-existing; separate follow-up, outside task 0005 implementation.
- **Source:** [Public verification-email service](../backend/src/api/booking/services/booking.ts).

## Steps to reproduce

- Reject verification transport with a synthetic error containing recipient/provider details.
- Independent review reproduced those details reaching `console.error` unchanged.

## Faulty behaviour

- Raw provider errors can expose recipient addresses, SMTP details, or credentials in application logs.

## Expected behaviour

- Fixed or controlled-classification diagnostics; retain rejection behavior without logging provider/recipient details.
- Verification-service regression checks every log argument for excluded details.

# Bug Description

- **FU-004 — HTTP fixture permits impossible successful delivery**
- **Status:** Pre-existing; separate follow-up, outside task 0005 implementation.
- **Source:** [Admin HTTP fixture](../frontend/e2e/fixtures/adminHttpBackend.ts) and [fixture checks](../frontend/e2e/fixtures/adminHttpBackend.check.ts).

## Steps to reproduce

- Use the retained fixture's default send outcome for an unassigned booking.
- Existing positive fixture checks reproduce success without an assigned confirmation.

## Faulty behaviour

- Canned success can record delivery and create a sent confirmation without an assigned slot, unlike production eligibility checks.
- New delivery browser scenarios avoid this debt by explicitly assigning their confirmations.

## Expected behaviour

- Seed assigned confirmations for positive checks; absent confirmation or assignment returns ordinary failure without delivery or sent mutation.
- Retain meaningful cases; do not add a second template engine to the fixture.

# Bug Description

- **FU-005 — Shared history writer logs raw database errors**
- **Status:** Pre-existing; separate follow-up, outside task 0005 implementation.
- **Source:** [Shared history writer](../backend/src/api/booking/services/booking.ts), reused by the transactional confirmation mutation.

## Steps to reproduce

- Reject a history insertion with a synthetic database error containing sensitive binding text.
- Observe every argument passed to the shared writer's `console.error` before it rethrows the error.

## Faulty behaviour

- The writer logs the raw caught error; database errors can contain SQL bindings, including populated booking snapshots and customization text.
- Sanitized controller responses and later bounded diagnostics cannot remove this earlier output.

## Expected behaviour

- Emit fixed or bounded-classification diagnostics while preserving rethrow and transaction rollback.
- Add regression coverage checking every log argument for excluded synthetic contact/address/child/customization details.

# Task Description

- **FU-006 — Enable the four Firefox homepage/gallery scenarios**
- **Status:** Requested follow-up; implementation pending.
- **Source:** [Homepage screenshot](../frontend/e2e/homepage-smoke.spec.ts) and [screenshot gallery](../frontend/e2e/screenshot-gallery.spec.ts).

As a maintainer I want the four Chromium-scoped screenshot scenarios enabled for Firefox so that their visual and behavioral assertions cover Firefox too.

## Acceptance criteria

- **Given:** The homepage and three gallery scenarios currently skip Firefox.
  - **When:** Their browser restriction is removed and missing Firefox baselines are captured and reviewed.
  - **Then:** Homepage, happy-path, read-only and error-modal scenarios pass in Firefox with every existing assertion retained.
- **Given:** Existing Chromium/mobile baselines and the separate FU-001 deferral.
  - **When:** The full browser suite runs without updating snapshots.
  - **Then:** Existing baselines remain unchanged, all four Firefox scenarios run, and FU-001 remains separately tracked.

# Task Description

- **FU-007 — Extend backend behavioral testing**
- **Status:** Requested follow-up; implementation pending.
- **Source:** [Public booking API](../backend/src/api/booking/), [existing backend tests](../backend/tests/) and [testing strategy](../docs/TESTING_STANDARDS.md#testing-work-follows-behavior-and-risk).

As a maintainer I want meaningful tests for remaining application-owned backend behavior so that public booking and CRUD integration regressions are detected.

## Acceptance criteria

- **Given:** Partial public booking service coverage and custom controller/lifecycle behavior.
  - **When:** Existing tests are reviewed and extended using the installed test infrastructure.
  - **Then:** Tests exercise normalization, slot-capacity handling, create/update outcomes, history persistence, verification-email lifecycle dispatch and relevant failures without weakening existing assertions.
- **Given:** Native CRUD/routing for configuration, slots, history and confirmations.
  - **When:** Integration tests exercise supported operations and permission boundaries.
  - **Then:** Observable application contracts are verified rather than factory declarations or framework internals; existing disposable Strapi fixtures are reused without real SMTP or production writes.

# Task Description

- **FU-008 — Expand backend coverage gates for existing and new tests**
- **Status:** Requested follow-up; coordinate with FU-007 for missing behavioral cases.
- **Source:** [Coverage inventory and thresholds](../backend/vitest.config.ts) and [existing verification-email tests](../backend/tests/api/booking/sendVerificationEmail.test.ts).

As a maintainer I want application-owned backend sources exercised by existing and new tests included in coverage reporting and gates so that uncovered behavior is visible and enforced.

## Acceptance criteria

- **Given:** Existing booking tests execute, but their application source files are outside the coverage inventory.
  - **When:** The inventory is expanded to the relevant application-owned booking, lifecycle, routing, CRUD and configuration code.
  - **Then:** Reports expose uncovered paths; existing tests remain enabled and missing meaningful cases are added through FU-007 rather than hidden by exclusions.
- **Given:** The expanded inventory and existing per-file coverage floors.
  - **When:** The normal backend test command runs existing and new tests.
  - **Then:** Coverage gates pass without lowering thresholds, rewriting counters or adding factory-only assertions; documentation identifies the measured scope without claiming coverage of Strapi internals.

<a id="fu-009"></a>

# Task Description

- **FU-009 — Consistent planning and communication across device timezones**
- **Status:** Deferred by user decision; initial scope uses browser-local UI/input, configured-zone emails and non-blocking mismatch notices.
- **Source:** [Route-planning plan](0014-route-planning-and-team-assignment.md) and [team handoff](0015-team-markdown-handoff.md).

As an administrator I want an unambiguous appointment and team-day interpretation across device timezones so that working from another timezone does not unintentionally change visits or confuse families.

## Proposed direction

Use the configured email IANA timezone as the planning timezone across the portal, team-day grouping, public slot information and confirmation emails.
Viewing or editing from a device in another timezone must not change the intended planning time or reschedule a saved UTC instant.

Use `@js-temporal/polyfill` to interpret entered local date/time values in the planning timezone and convert them to UTC before writing Strapi `datetime` fields.
Label the planning timezone where times are entered or displayed, and retain it alongside the UTC instant where needed to preserve the appointment's local scheduling context.

## Acceptance criteria

- **Given:** An administrator's device timezone differs from the configured email timezone.
  - **When:** A visit is edited and its confirmation is prepared.
  - **Then:** A defined timezone contract keeps the intended appointment unambiguous across portal and mail, beyond merely warning about the difference.
- **Given:** Daily teams and saved UTC appointments viewed by administrators in different device timezones.
  - **When:** A saved plan is opened or an allocation is changed.
  - **Then:** Team-day interpretation is defined consistently; viewing from another timezone alone never reschedules a stored instant.
- **Given:** A family's device timezone differs from the configured email timezone.
  - **When:** The family compares public slot information with its confirmation.
  - **Then:** The relationship between displayed clock times and the same actual appointment is explicit and consistent, with existing UTC data preserved.

<a id="fu-010"></a>

# Task Description

- **FU-010 — Support more configured timezones**
- **Status:** Deferred; initial scope retains the native Strapi enum with 20 zones.
- **Source:** [Email timezone configuration](0014-route-planning-and-team-assignment.md#phase-1-email-timezone-and-browser-mismatch-notice).

As an administrator I want to configure email timezones beyond the initial 20 so that events in additional regions use their intended local time.

## Acceptance criteria

- **Given:** A required IANA timezone outside the initial enum.
  - **When:** Configured timezone support is expanded.
  - **Then:** The additional supported zone can be saved and used consistently in confirmation preview and delivery.
- **Given:** Existing configured zones, saved UTC appointments and team calendar labels.
  - **When:** Expanded support is introduced and the application restarts.
  - **Then:** Existing values and defaults remain unchanged; invalid or runtime-unsupported zones still produce actionable errors rather than silent substitution.

<a id="fu-011"></a>

# Bug Description

- **FU-011 — Diagnose early admin logout and restore short-lived access tokens**
- **Status:** Diagnosis pending; temporary 24-hour access-token workaround implemented in source.
- **Source:** [Backend authentication configuration](../backend/config/plugins.ts) and [portal authentication handling](../frontend/src/lib/server/adminAuth.ts).

## Steps to reproduce

- Use the original ten-minute access-token lifetime in an isolated fixture, sign in with a synthetic portal administrator and continue editing across that lifetime.
- Trigger a protected save or navigation and inspect secret-free refresh, verification and cookie outcomes.

## Faulty behaviour

- The user reports a new login being required after approximately ten minutes despite the configured 24-hour refresh inactivity window.
- The exact cause remains unconfirmed; failed refresh or verification currently clears both authentication cookies.
- The temporary workaround increases access-token and frontend cookie limits to 24 hours, increasing the validity window of a stolen bearer token without repairing refresh.
- Restart the backend and reload the frontend's server code, then sign in again to receive the new limits; existing tokens retain their original expiry.

## Expected behaviour

- Identify and reproduce the actual refresh/session/cookie failure using existing authentication infrastructure.
- Restore transparent renewal during normal editing while preserving authorization, explicit logout, revocation and fail-closed behavior.
- Add focused regression coverage for the reproduced failure, including concurrent requests only if relevant to its cause.
- Restore the ten-minute access-token lifetime and matching frontend cookie limit after verifying the fix.
- Retain the existing 24-hour refresh inactivity and seven-day absolute session limits unless separately approved.

<a id="fu-012"></a>

# Bug Description

- **FU-012 — Describe recorded confirmation sending, not receipt**
- **Former backlog ID:** B001.
- **Status:** Open; pre-existing, separate from task 0012.
- **Source:** [Task 0012 final review](0012-admin-overview-workflow-and-language.md), finding O001.
- **Location:** `frontend/src/routes/admin/assign-slots/+page.svelte`, assignment-change approval warning.

## Steps to reproduce

- Read the assignment-change approval warning for a booking with `confirmation_sent` set.

## Faulty behaviour

- The warning claims that a confirmation email was received; its trigger only checks recorded sending.

## Expected behaviour

- Describe sending in the first sentence, matching the email wizard.
- Preserve approval and successful-save reset behavior.
- Verify the displayed warning and existing cancel/approve cases.

<a id="fu-013"></a>

# Task Description

- **FU-013 — Document assignment-page ownership of autosave feedback**
- **Former backlog ID:** B002.
- **Status:** Open; pre-existing, separate from task 0012.
- **Source:** [Task 0012 final review](0012-admin-overview-workflow-and-language.md), finding O002.

As a maintainer I want the component-hierarchy diagram to show the assignment page owning autosave feedback so that it matches the rendered interface.

## Acceptance criteria

- **Given:** The diagram in `tasks/05-SPEC-admin-booking-management.md` places `AutoSaveIndicator` under `TimeSlotGrid`, while the assignment page renders it outside the gated grid.
  - **When:** The diagram is corrected.
  - **Then:** The edge is `AssignSlots --> AutoSaveIndicator`, verified against the assignment page, with no runtime changes.

<a id="fu-014"></a>

# Bug Description

- **FU-014 — Accept nullable device IDs in native session listings**
- **Former backlog ID:** B004.
- **Status:** Open; pre-existing, separate from task 0014.
- **Location:** `frontend/src/lib/server/adminAuth.ts`, native session-list validation.

## Steps to reproduce

- A synthetic native login without optional `deviceId` created a valid session with `deviceId: null`.
- A subsequent portal login rejected the whole session listing despite successful authentication and a valid current session.
- Logout confirmation also failed validation.

## Faulty behaviour

- Native session-list validation rejects a valid nullable device ID.

## Expected behaviour

- Accept the native nullable field while preserving current-session, identity, expiry and revocation checks.
- Cover a null-device sibling session during portal login and logout without weakening authorization.

<a id="fu-015"></a>

# Task Description

- **FU-015 — Verify observable cell forwarding behavior**
- **Former backlog ID:** B005.
- **Status:** Open; pre-existing, separate from task 0016; not an introduced release blocker.
- **Source:** [Task 0016 independent release review](0016-compact-admin-planning-release.md), finding O001.

As a maintainer I want the two prop-forwarding cases to verify observable behavior so that broken forwarding fails the tests.

## Acceptance criteria

- **Given:** Both cases in `frontend/src/lib/components/admin/TimeSlotCell.svelte.spec.ts` assert only child-group presence, while existing grid/page coverage protects important forwarding behavior.
  - **When:** Their assertions are strengthened.
  - **Then:** Both cases remain and verify visible assignment, loading/hover outcomes and an `onAssign` call carrying the document slot ID.

<a id="fu-016"></a>

# Task Description

- **FU-016 — Separate follow-up for previously confirmed bookings without a slot**
- **Status:** Requested follow-up; implementation pending.
- **Source:** [Confirmation eligibility](../frontend/src/lib/stores/derivedBookingStores.svelte.ts), [assignment changes](../backend/src/api/booking-confirmation/services/assignment.ts) and [confirmation dispatch](../backend/src/api/booking-confirmation/services/booking-confirmation.ts).

As an administrator I want separate attention for bookings whose previously emailed timeslot is no longer assigned so that parents are notified without mixing these notices into ordinary confirmation batches.

## Acceptance criteria

- **Given:** A timeslot confirmation was sent to the parents.
  - **When:** The booking no longer has an assigned timeslot.
  - **Then:** A distinct, actionable admin indication persists across reloads until the required parent notification is sent or a timeslot is reassigned.
- **Given:** A booking needs an unassigned notification.
  - **When:** Administrators prepare or send an ordinary confirmation batch.
  - **Then:** That notification is excluded; it requires separate admin review and an explicit send action explaining that no timeslot is currently assigned.
- **Given:** A booking has never had a timeslot confirmation sent.
  - **When:** It has no assigned timeslot.
  - **Then:** It is not classified as a previously confirmed booking needing an unassigned notification.
- **Given:** The last confirmation sent to parents and its confirmed appointment.
  - **When:** Administrators edit the booking or its assignment.
  - **Then:** Those recorded sent details remain unchanged; only a successfully recorded send updates them, preserving existing uncertain-delivery safeguards.
- **Given:** An unassigned notification was successfully recorded as sent.
  - **When:** The booking remains unassigned and the page reloads.
  - **Then:** The resolved notification is not shown as pending again.

## Notes / risks / open questions

- The current `confirmation_sent` flag resets on family-visible edits; eligibility also requires an assigned slot, so neither preserves the required last-sent state alone.
- Evaluate storing both when the last confirmation was sent and which appointment timestamp it confirmed; a send timestamp alone does not identify the appointment communicated to parents.
- [NEEDS CLARIFICATION] Define treatment of existing bookings without recorded last-sent details; do not infer a confirmed appointment from the current edited assignment.

# Task Description

- **FU-017 — Record missing booking history for sends and team renames**
- A successful [confirmation send](../backend/src/api/booking-confirmation/services/booking-confirmation.ts) updates the sent flag without recording a booking snapshot.
- A [team rename](../backend/src/api/team/services/team.ts) changes assigned bookings’ displayed team name without recording the change.

## Acceptance criteria

- When a successful send changes the flag, record the transition without introducing another email dispatch on history-write failure.
- When a team is renamed, preserve the old and new names in the history of each affected booking, not unrelated bookings.
- Audit other booking, confirmation, slot and team mutation paths, including admin edits and deletions.
- Verify with synthetic data that each material change produces one entry per affected booking and no-op saves do not create duplicate changes.
- Do not infer missing past events or timestamps from current state.
