# Record missing booking history for sends and team renames (FU-017)

## Rationale

A [confirmation send](../backend/src/api/booking-confirmation/services/booking-confirmation.ts) can set `confirmation_sent` without recording the transition.
A [team rename](../backend/src/api/team/services/team.ts) can change the name shown on assigned bookings without leaving a history entry.

## Concept overview

Reuse the [booking snapshot writer](../backend/src/api/booking/services/booking.ts) and the [assignment service’s](../backend/src/api/booking-confirmation/services/assignment.ts) rule: commit a material database change and its history together.
Email dispatch differs because it cannot be rolled back: send first, then commit the flag transition and its snapshot.

## Acceptance criteria (AC)

- [x] First inventory booking, confirmation, slot and team mutations across the portal, REST, GraphQL and native admin interface, including edits and deletions.
- [x] Record findings in this plan: for each path, identify whether it is reachable and whether a material booking change is recorded.
- [x] With synthetic bookings, verify that a successful false-to-true send transition appears once under `Versandstatus`; sending with an already-true flag creates no duplicate transition.
- [x] Inject a flag-write failure and a history-write failure after dispatch: in either case the previously unsent booking stays unsent, no entry commits, and the transport is called only once.
- [x] Route these failures through the wizard’s existing uncertain-delivery flow: no automatic retry; an explicit resend requires confirmation of duplicate-delivery risk.
- [x] Under the existing planning lock, record the authenticated actor and old and new names once per booking assigned to the renamed team; skip unrelated bookings and normalized same-name saves.
- [x] With multiple synthetic bookings, verify that a failure writing a later entry rolls back the rename and every earlier entry.
- [x] A rename alone does not reset sent status or appear as a change under the current history filters; verify the stored names independently of the filtered view.
- [x] Update the affected send and team flow diagrams in the [admin architecture guide](../docs/admin-booking-management.md).
- [x] Finish and verify the agreed fixes before asking the user which newly discovered gaps, if any, to implement.

## Out of Scope

No new team filter or reconstruction of missing past events or timestamps from current booking state.

## Mutation inventory

Reachability below follows the [managed grants](../backend/src/provisioning.ts) and [GraphQL registration](../backend/src/index.ts), not observed deployment permissions.

| Write path | Booking history coverage |
| --- | --- |
| Public booking form → [booking REST create/update](../backend/src/api/booking/controllers/booking.ts) | Snapshots follow saves outside a shared transaction; a history failure can leave a gap and same-value saves can add entries. Verification email does not change the booking. |
| Portal assignment/customization → confirmation REST create/update | Material assignments, removals, hints, overrides and applicable sent resets have transactional history. Creating an all-default confirmation does not record a material change. |
| Portal confirmation send | False-to-true sent flag lacks history at baseline; in scope. Preview does not mutate bookings. |
| Portal team REST create/update/delete | Rename lacks member history at baseline; in scope. New teams have no members; deletion of a linked team is rejected. |
| Core REST booking or confirmation delete; slot mutations | No managed delete or slot-write grant. If separately granted, deletes lack booking history; editing or deleting a linked slot can change preferences or assignments without a snapshot. Unlinked slot creation has no booking effect. |
| GraphQL | Generated booking create/update can bypass REST snapshots with the frontend token where GraphQL is enabled. Booking deletes and slot writes need additional grants. Confirmation mutations and team CRUD are disabled. |
| Native Content Manager | Subject to separate admin permissions, document writes bypass portal controllers: booking and confirmation edits/deletes, linked slot changes and team edits/deletes lack corresponding booking snapshots. |

No identified deletion path explicitly records a booking tombstone; retention of existing entries and deployed permissions were not verified.
History itself is read-only for the managed portal role, not necessarily for other administrators.

## Remaining gaps approved for implementation

- [x] Disable the GraphQL endpoint entirely; verify neither reads nor writes are served and the REST portal still works.
- [x] Record material booking creates and updates atomically across REST and native admin writes, once per booking; ignore same-value saves.
- [x] Cover linked confirmation, slot and team edits, reassignments and deletions through supported write paths, including native admin operations; record each affected booking without duplicating existing writes.
- [x] Record booking deletion and retain its snapshots for authorized admins in both global and booking-scoped history without relying on a surviving booking relation.
- [x] Verify with synthetic data that deletion preserves prior snapshot contents, does not recreate the booking, and does not widen access to historical family data.

## Test changes

Added synthetic persistence cases for send transitions, duplicate booking IDs, concurrent assignment changes, failed writes and team rename rollback.
Added portal coverage for uncertain-send recovery and for visible history across sends and rename-only entries.
GraphQL endpoint absence checks replace the former GraphQL schema, operation and login assertions; REST assertions remain.
Two writer contract cases replace the REST-only reserved-field assertion.
Added native bulk rollback, retained deletion, actor attribution and legacy history coverage.
