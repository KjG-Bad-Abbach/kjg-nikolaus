# Move three email preview cases down

## Rationale

Retire three remaining preview variants without losing their assignment display or no-reread assertions.

## Implementation phases

### Phase 1: Move the two fresh scheduling variants

- [x] Prove both timestamp/team-day and clear/overlap paths with mounted wizard and action tests: warning, cancellation without replay, exact approved intent, and restored hint and appointment.
- [x] Prove the saved team selection, collapsed row, and exact Details appointment and team text with mounted assignment tests. Preserve exact writes and rereads using existing request-only coverage where needed.
- [x] Retire only those two E2E rows after their replacements pass.

### Phase 2: Move the authoritative acknowledgment variant

- [x] Prove the held save, independent booking save, preserved unfinished hint, and flush to canonical preview in the mounted wizard or send-emails page.
- [x] Observe the booking-read boundary from the initial loaded state through acknowledged preview, not just during a single server action. Preserve exact writes and saved state with existing action or request-only tests as needed.
- [x] Retire the authoritative slot acknowledgment E2E only after the replacements pass.

### Phase 3: Verify the batch

- [x] Independently review the assertion mappings and scope. Report any E2E retained for an uncovered contract.
- [ ] Run the default suites before committing, then measure and rank the next candidates.

## Out of scope

- Production behavior, dependencies, new services, runner settings, and other E2E retirements.
- The representative reload, session, cross-tab, and iframe journeys.

## Test changes

- Deleted fresh timestamp/team-day and clear/overlap scheduling journeys, covered by `Customize_FreshSchedulingException`, `AssignmentPage_LoadedEmailAppointment`, and the corresponding `fresh … email customization persists exactly three writes through both rereads` request tests. `SaveCustomization_OverlapClear` also verifies the approved explicit-null action.
- Deleted `authoritative slot acknowledgment preserves unfinished hints while another booking saves independently`, covered by the mounted send-emails acknowledgment-to-preview test and the request-only test for ordered writes, persisted confirmations, and no booking rereads.
