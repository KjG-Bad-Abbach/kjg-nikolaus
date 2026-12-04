# Record missing booking history for sends and team renames (FU-017)

## Rationale

A [confirmation send](../backend/src/api/booking-confirmation/services/booking-confirmation.ts) can set `confirmation_sent` without recording the transition.
A [team rename](../backend/src/api/team/services/team.ts) can change the name shown on assigned bookings without leaving a history entry.

## Concept overview

Reuse the [booking snapshot writer](../backend/src/api/booking/services/booking.ts) and the [assignment service’s](../backend/src/api/booking-confirmation/services/assignment.ts) rule: commit a material database change and its history together.
Email dispatch differs because it cannot be rolled back: send first, then commit the flag transition and its snapshot.

## Acceptance criteria (AC)

- [ ] First inventory booking, confirmation, slot and team mutations across the portal, REST, GraphQL and native admin interface, including edits and deletions.
- [ ] Record findings in this plan: for each path, identify whether it is reachable and whether a material booking change is recorded.
- [ ] With synthetic bookings, verify that a successful false-to-true send transition appears once under `Versandstatus`; sending with an already-true flag creates no duplicate transition.
- [ ] Inject a flag-write failure and a history-write failure after dispatch: in either case the previously unsent booking stays unsent, no entry commits, and the transport is called only once.
- [ ] Route these failures through the wizard’s existing uncertain-delivery flow: no automatic retry; an explicit resend requires confirmation of duplicate-delivery risk.
- [ ] Under the existing planning lock, record the authenticated actor and old and new names once per booking assigned to the renamed team; skip unrelated bookings and normalized same-name saves.
- [ ] With multiple synthetic bookings, verify that a failure writing a later entry rolls back the rename and every earlier entry.
- [ ] A rename alone does not reset sent status or appear as a change under the current history filters; verify the stored names independently of the filtered view.
- [ ] Update the affected send and team flow diagrams in the [admin architecture guide](../docs/admin-booking-management.md).
- [ ] Finish and verify the agreed fixes before asking the user which newly discovered gaps, if any, to implement.

## Out of Scope

No new team filter or reconstruction of missing past events or timestamps from current booking state.
