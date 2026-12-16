# Consolidate public booking visual tests

## Rationale

Use mounted tests for booking behavior and keep two representative visual checks against the built app.

## Acceptance criteria

- [x] Prove the eight current behaviors in mounted tests before retiring or shortening their E2E journeys: blocked future steps, expired editing, slot removal and below-limit warning, hidden search, route-complete and missing-details banners, slot-fetch error, repeated resend error, and configured footer links.
- [x] Preserve the slot removal and return-to-step warning, editable versus expired state, error details and codes, dismiss destinations, repeated resend, and exact configured footer destinations.
- [x] Keep short desktop Chromium checks using the existing expired screen (`ui-deadline-lock.png`) and expanded slot-fetch error modal (`ui-error-time-slot.png`) baselines.
- [x] Leave the unsaved-navigation, native validation, and real HTTP journeys unchanged.

## Out of scope

- Dedicated pixel comparisons for the other six states and Firefox/mobile visual comparisons for the two retained states. These are approved coverage reductions.
- Production, dependencies, global browser matrix, and screenshot baseline changes.

## Test changes

- Deleted the blocked-step, slot-removal, hidden-search, summary-banner, resend-error, and footer journeys, covered by the corresponding mounted cases in `frontend/src/routes/page.svelte.spec.ts`.
- Shortened expired editing and slot-fetch failure to two passing desktop Chromium screenshot checks. The mounted page now owns their behavioral assertions.
