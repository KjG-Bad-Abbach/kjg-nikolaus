# Backlog

## B001: Describe recorded confirmation sending, not receipt

- Status: open; pre-existing, separate from task 0012.
- Source: task 0012 final review, finding O001.
- Location: `frontend/src/routes/admin/assign-slots/+page.svelte`, assignment-change approval warning.
- Current wording claims that a confirmation email was received; its trigger only checks `confirmation_sent`.
- Change the first sentence to describe sending, matching the email wizard.
- Preserve approval and successful-save reset behavior.
- Verify the displayed warning and existing cancel/approve cases.

## B002: Document assignment-page ownership of autosave feedback

- Status: open; pre-existing, separate from task 0012.
- Source: task 0012 final review, finding O002.
- Location: component-hierarchy diagram in `tasks/05-SPEC-admin-booking-management.md`.
- The diagram places `AutoSaveIndicator` under `TimeSlotGrid`; the assignment page renders it outside the gated grid.
- Change the edge to `AssignSlots --> AutoSaveIndicator`.
- Verify the diagram against the assignment page; no runtime changes needed.

## B003: Compare transition schema tables independently of discovery order

- Status: open; pre-existing, separate from task 0014.
- Source: task 0014 Phase 0 backend review, finding O003.
- Location: `backend/tests/integration/relationTransition.test.ts`, complete schema comparison after restart.
- Independent review reproduced preserved records but different component-table ordering, failing the ordered-array assertion before later checks.
- Compare tables keyed or sorted by name while retaining complete definitions and all preservation assertions.
- Verify repeated transition/restart runs; no production behavior changes needed.

## B004: Accept nullable device IDs in native session listings

- Status: open; pre-existing, separate from task 0014.
- Location: `frontend/src/lib/server/adminAuth.ts`, native session-list validation.
- A synthetic native login without optional `deviceId` created a valid session with `deviceId: null`.
- Subsequent portal login rejected the whole session listing despite successful authentication and a valid current session; logout confirmation also failed validation.
- Align validation with the native nullable field while preserving current-session, identity, expiry and revocation checks.
- Cover a null-device sibling session during portal login and logout without weakening authorization.

## B005: Verify observable cell forwarding behavior

- Status: open; pre-existing, separate from task 0016.
- Source: task 0016 independent release review, finding O001.
- Location: `frontend/src/lib/components/admin/TimeSlotCell.svelte.spec.ts`, the two prop-forwarding cases.
- Both cases assert only child-group presence, so missing assignment, loading/hover or callback forwarding would not fail them.
- Retain both cases and strengthen their assertions with visible assignment/loading/hover outcomes and an `onAssign` call carrying the document slot ID.
- Existing grid/page coverage protects important forwarding behavior; this is not an introduced release blocker.
