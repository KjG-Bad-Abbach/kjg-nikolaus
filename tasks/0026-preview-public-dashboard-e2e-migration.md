# Move preview, public booking, and dashboard E2E coverage down

## Rationale

The approved 34 candidates accounted for about 175 seconds of case time in the previous green run across three browser projects.
Move only behavior that a lower layer can prove, and add only missing assertions.

## Concept overview

Use unit tests for rules, mounted tests for rendered behavior, and server loader/action tests for mapping.
Use the existing built adapter and synthetic loopback fixture for request-only assertions that need actual HTTP.
Keep real browser journeys for native controls, focus across routes, session transitions, iframe behavior, and screenshots that have no equivalent owner.

## Implementation phases

### Phase 1: Move email preview branches

- [ ] Move failed autosave reload/empty override, completed patch-only clear reset, failed customization retry and restore, held sibling serialization, and authoritative slot acknowledgment with an unfinished hint.
- [ ] Move the two current fresh scheduling exception pairings, the two current recovered pairings, sent team-day combined warnings, and valid recovered appointment without a saved slot.
- [ ] Move older held preview switching, explicit preview retry, and missing-both-template warning/default preview.
- [ ] Verify missing assertions in `EmailWizard.svelte.spec.ts`, the draft utilities, and send-emails page and action specs as applicable. Preserve actual request/acknowledgment and reload contracts with retained sentinels or request-only tests where the action spec cannot prove them.
- [ ] Retain real session expiry/login/logout, storage and independent-page journeys, canonical three-output preview, configured-zone dispatch behavior, and opaque/unknown iframe envelopes.

### Phase 2: Move public booking states

- [ ] Move the nine `ui-states.spec.ts` rows: loading and missing intro, blocked future steps, expired editing, slot removal and below-limit warning, hidden search, route-complete banner, failed slot fetch, failed verification resend, and configured footer links.
- [ ] Verify exact state, copy, controls and transitions with real mounted pages/components plus existing unit owners. Preserve any screenshot assertions unless equivalent visual coverage can be shown.
- [ ] Retain resumed unsaved navigation, native form validation, real HTTP booking and contact flows, and deployment/bootstrap checks.

### Phase 3: Move dashboard variants

- [ ] Move the five keyboard navigation rows other than `branding navigates from overview with keyboard focus`: overview booking section, and branding/back from assignment and email.
- [ ] Move the four bookings failed-read combinations (page 1/2 × 503/disconnect) and config disconnect. Preserve exact request order, distinct errors, healthy sibling state, and the difference between HTTP failure and connection loss.
- [ ] Retain config 503, combined failure/recovery, private pagination, native keyboard sorting, responsive styling across routes, and the overview branding keyboard journey.

### Phase 4: Preserve parallel-feature coverage

- [x] Inventory new and modified E2E cases in the current parent since the previous migration, including changes to shared fixtures that alter their assertions.
- [x] Evaluate the new 320 × 256 assignment manual-link journey and the dashboard read-only inspection and persisted table-view coverage. Move each proven contract to existing mounted, unit, or request-only owners and retain any native behavior that cannot be shown there.
- [x] Keep parallel-feature production and fixture changes intact. Verify replacement assertions before retiring any matching E2E case.

### Phase 5: Verify, commit, and rank again

- [x] Check the current parent for parallel-feature changes to each retirement candidate. Transfer any new assertions to an equivalent passing owner before deleting the E2E row; retain it if any assertion lacks parity.
- [x] Prune only redundant tests introduced by this migration, not parallel-feature tests or unique coverage.
- [x] Independently review final owners, scope, and browser matrix. Record exact retired rows and passing owners.
- [x] Format, run the complete default suites before committing, compare coverage, and report any limitations.
- [ ] Commit the verified batch, then measure the resulting suites and rank further migrations by observed case time and replacement cost.

The final gate passed in 19m 33s: backend 4m 19s, Playwright 12m 29s, frontend unit 2m 29s, and tooling 16s.
The first gate exposed three UTC-sensitive picker expectations; the corrected tests passed in UTC and Berlin before the final gate.
Compared with the previous green round, backend aggregate statement/branch coverage remained 99.64%/98.96%; frontend moved from 98.98%/96.26% to 98.75%/96.44%.
Parallel feature changes landed between measurements, so these aggregate deltas cannot be attributed to the migration or used to establish per-file parity.

## Out of scope

- Production behavior changes, worker/concurrency changes, dependencies, and screenshot baseline updates.
- Deferred Slot 8, the upgrade rehearsal, and the manual real-stack smoke.
- Other E2E retirements.

## Test changes

- Deleted `sent team-day exception combines both warnings in one dialog and drops the sent warning after acknowledgment`, covered by `Customize_SentTeamDayException`, the appointment-only action and `sent team-day email customization` request check, and retained native preview/send journeys.
- Deleted `failed preview blocks confirmation until an explicit retry renders successfully`, covered by `Preview_UpstreamStatus503_Expect_FixedSafeFailureWithoutReplay` and `HandlePreviewEmail_unavailable upstreamAction_Expect_VisibleFailureAndExplicitRetryWithoutReplay`.
- Deleted `missing both template warns without blocking a nonempty canonical default preview`, covered by the blank-template loader case, `HandlePreviewEmail_DefaultTemplatesWithoutOverride_Expect_WarningAndCanonicalPreview`, and retained canonical three-output preview.
- Deleted `shows loading spinner and skips intro when introduction text missing`, covered by `Initialization_PendingConfigWithoutIntro_Expect_LoadingThenContactForm`, the empty-intro unit rule, and the identical settled screenshot in `prevents jumping to later steps before booking is created`.
- Deleted overview bookings page 1 and page 2 (`503` and disconnect) and config disconnect, covered by the five matching `overview read` request cases and mounted layout and bookings error/recovery checks.
- Shortened `overview loads all paginated documents and nested relations through private server requests`; the mounted bookings page owns settled email empty/clear and combined filter reset. The browser case still covers private reads, native storage, navigation before debounce, hard reload, and reset persistence.
- Added mounted 320 × 256 manual-link interaction and exact URL loader checks; retained the authenticated cross-browser journey and dashboard read-only inspection.

The other 25 original candidates remain because they cover native preview or reload behavior, distinct screenshots, or keyboard and navigation contracts.
