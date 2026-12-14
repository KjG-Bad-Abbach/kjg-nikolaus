# Round edited visit times on blur

## Rationale

Native pickers can offer minute values that fail five-minute validation.

## Concept overview / diagram

Keep native stepping and round edited off-grid minutes before validation and autosave.

## Acceptance criteria (AC)

- [x] Step 2, booking details and assignment use native five-minute steps without custom arrow handling.
- [x] Only round off-grid edits on blur: 17:02 becomes 17:00, 17:03 becomes 17:05, and 23:59 becomes midnight the next day.
- [x] No premature error or save for off-grid edits; save the displayed result once if changed.
- [x] Preserve unchanged values, empty-field behavior, confirmation and retry flows.
- [x] In Details, report incomplete native date input on blur even without a draft, without saving or flagging an untouched empty field.

## Test changes

No tests deleted or merged.
