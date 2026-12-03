# Consolidate email preview browser tests

## Rationale

Keep one real reload journey and move recovery, save, and preview branches to lower layers.

## Acceptance criteria

- [ ] Keep one short desktop Chromium journey proving a real reload restores the latest hint and explicit appointment clear. Preserve its credential-exclusion assertions.
- [ ] Verify the remaining recovery and scheduling variants in mounted tests, including no replay before approval, independent safe writes, and preview gating.
- [ ] Verify held save ordering, both acknowledged fields, retry and restore, and authoritative reassignment without a redundant booking read. Use the existing request-only fixture for exact writes and fresh reads where the mounted tests do not suffice.
- [ ] Hold an older preview response in a mounted test, switch bookings, and prove that the old result cannot replace the current preview even if it arrives late.
- [ ] Verify the replacement assertions before retiring the matching rows from the twelve held preview candidates in Task 0026. Record any row that cannot be retired.

## Out of scope

- Proving network-level cancellation of the old preview request. The replacement proves that late results do not replace the current preview.
- Firefox/mobile repetition of the representative reload journey.
- Separate session, cross-tab, and iframe journeys; deferred Slot 8; production, dependency, and global browser matrix changes.
