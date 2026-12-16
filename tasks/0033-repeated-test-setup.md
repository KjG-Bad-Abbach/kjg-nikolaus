# Remove repeated setup from remaining slow suites

## Acceptance criteria

- [x] Measure remaining Strapi startups and distinguish tests of real restart behavior from repeated setup. Keep isolated state and every distinct persisted outcome.
- [x] Measure mounted email wizard setup. Move pure rule variants to existing units or use smaller fixtures for the same observable interactions without bypassing the behavior under test.
- [ ] Compare focused timings and coverage, then measure the exhaustive root hook before and after commit. Reject changes that merely shift cost or weaken a contract.

## Out of scope

Production, dependencies, scheduling, deferred Slot 8, rehearsal and manual smoke.

## Test changes

No cases deleted or merged.
Independent SQLite copies reduced the persistence suite from 111.70s to 56.65s with all 24 same-database restarts intact.
The smaller wizard fixture showed no repeatable saving and was reverted.
