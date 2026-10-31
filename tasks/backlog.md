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
