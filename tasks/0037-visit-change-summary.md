# Visit change summary

## Rationale

Show administrators the effective visit time without a second timestamp for the planner slot.

## Acceptance criteria

- [x] In approval and pending feedback, show changed fields on individual lines, for example `Besuchstermin: Freitag 04.12.2026 um 17:00 Uhr → Nicht zugewiesen` and `Team: Team A → Nicht zugewiesen`.
- [x] Omit unchanged fields and do not show a second slot timestamp.
- [x] For slot removal, name the action `Besuchstermin entfernen` and keep the warning when the confirmation was already sent.
- [x] Update existing component and end-to-end coverage to check the relevant contract at each layer without duplicating formatting assertions.

## Test changes

Component tests verify the summary text and effective appointment time; end-to-end tests verify approval, pending feedback, and acknowledgment.
