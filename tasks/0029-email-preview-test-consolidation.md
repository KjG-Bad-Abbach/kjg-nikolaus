# Consolidate email preview browser tests

## Rationale

Keep one real reload journey and move recovery, save, and preview branches to lower layers.

## Acceptance criteria

- [x] Keep one short desktop Chromium journey proving a real reload restores the latest hint and explicit appointment clear. Preserve its credential-exclusion assertions.
- [x] Verify the recovery and scheduling variants in mounted tests, including no replay before approval, independent safe writes, and preview gating. Retain the two fresh scheduling E2Es for assignment-grid and Details assertions.
- [x] Verify held save ordering, both acknowledged fields, retry and restore. Use the existing request-only fixture for exact writes and fresh reads, and retain the authoritative reassignment E2E for the full no-reread interval.
- [x] Hold an older preview response in a mounted test, switch bookings, and prove that the old result cannot replace the current preview even if it arrives late.
- [x] Verify the replacement assertions before retiring the matching rows from the twelve held preview candidates in Task 0026. Record any row that cannot be retired.

## Out of scope

- Proving network-level cancellation of the old preview request. The replacement proves that late results do not replace the current preview.
- Firefox/mobile repetition of the representative reload journey.
- Separate session, cross-tab, and iframe journeys; deferred Slot 8; production, dependency, and global browser matrix changes.

## Test changes

- Deleted patch-only clears, covered by `Customize_UnfinishedThenCompleted`, `Customize_UnchangedCompletion`, `Customize_RestoreOriginalMinute`, and request-only acknowledgments and fresh reads.
- Deleted recovered timestamp/overlap and clear/team-day, covered by `DraftRecovery_SchedulingException` and retained configured-zone and canonical journeys.
- Deleted retry and restore, covered by the settled-unsent `Autosave_FailedGroup` rows and request-only retry and reread checks.
- Deleted held sibling serialization, covered by `Autosave_SecondFieldEditedDuringWrite` and request-only held-write acknowledgments and fresh reads of both fields.
- Deleted slotless recovery and held preview switching, covered by `DraftRecovery_UnconfirmedAppointment` and `Preview_SwitchBookingWhilePending`, respectively.
