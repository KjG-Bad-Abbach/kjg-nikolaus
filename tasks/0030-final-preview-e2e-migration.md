# Move three email preview cases down

## Rationale

Retire three remaining preview variants without losing their assignment display or no-reread assertions.

## Implementation phases

### Phase 1: Move the two fresh scheduling variants

- [ ] Prove both timestamp/team-day and clear/overlap paths with mounted wizard and action tests: warning, cancellation without replay, exact approved intent, and restored hint and appointment.
- [ ] Prove the saved team selection, collapsed row, and exact Details appointment and team text with mounted assignment tests. Preserve exact writes and rereads using existing request-only coverage where needed.
- [ ] Retire only those two E2E rows after their replacements pass.

### Phase 2: Move the authoritative acknowledgment variant

- [ ] Prove the held save, independent booking save, preserved unfinished hint, and flush to canonical preview in the mounted wizard or send-emails page.
- [ ] Observe the booking-read boundary from the initial loaded state through acknowledged preview, not just during a single server action. Preserve exact writes and saved state with existing action or request-only tests as needed.
- [ ] Retire the authoritative slot acknowledgment E2E only after the replacements pass.

### Phase 3: Verify the batch

- [ ] Independently review the assertion mappings and scope. Report any E2E retained for an uncovered contract.
- [ ] Run the default suites before committing, then measure and rank the next candidates.

## Out of scope

- Production behavior, dependencies, new services, runner settings, and other E2E retirements.
- The representative reload, session, cross-tab, and iframe journeys.
