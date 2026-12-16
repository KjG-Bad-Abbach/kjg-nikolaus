# Tailwind admin styling

## Rationale

Replace manually expanded Tailwind styles and removed Tailwind 3 utilities in the identified admin components and routes.
The user approved correcting all identified locations, not only the scrollbar components.

## Concept overview / diagram

```mermaid
flowchart LR
    Theme[Tailwind application theme] --> Scroll[Shared admin scrollbar rule]
    Scroll --> Lists[Three admin scroll containers]
    Markers[Admin and email-page markers] --> Layout[Body and main utilities]
    Variants[Tailwind state variants] --> Dialog[Native dialog presentation]
```

## Acceptance criteria (AC)

- [x] Booking selection, customization and results lists use one shared, application-scoped scrollbar style composed from Tailwind utilities, without copied palette values or repeated scrollbar rules.
- [x] Body resets and email-page background/responsive main layout use Tailwind utilities; admin styling does not leak into public booking or other admin routes after navigation.
- [x] Native-dialog closed visibility and transparent native backdrop use Tailwind variants; the existing modal lifecycle, focus, cancellation, busy state and callbacks remain unchanged.
- [x] Removed `bg-opacity-50`, `ring-opacity-5` and both `flex-shrink-0` uses are replaced by their Tailwind 4 equivalents, with the intended opacity and non-shrinking behavior verified.
- [x] Existing component/browser cases, comments and active screenshot baselines are preserved; focused browser checks and full frontend check/lint/test pass with existing coverage gates.

## Out of Scope

- Backend, authentication, draft/save ownership, delivery behavior, dependencies and performance-harness changes.
- Firefox enablement and backend testing/coverage follow-ups FU-006–FU-008.
- New UI components, JavaScript styling state, theme redesign, arbitrary replacement color values, or silent baseline recapture.
- Commits, pushes, deployment, new software, external delivery or production data changes.

## Technical details

- Production scope: `frontend/src/app.css`, `frontend/src/app.html`, `BookingSelector.svelte`, `EmailCustomizer.svelte`, `ResultsSummary.svelte`, `ConfirmDialog.svelte`, `DeadlineGate.svelte`, and the admin layout/login/send-emails Svelte routes.
- The body in `app.html` already carries public-booking margins and background utilities; removing admin resets without replacing their effect would change admin layout.
- Use an `.app` marker on the existing admin wrapper and an email-page marker on its existing root, with Tailwind `has` variants for the owning body/main elements rather than new routing state or global page CSS.
- Keep the shared scrollbar rule in `app.css`, scoped beneath `.app` and attached explicitly to the three actual scroll containers; use Tailwind theme utilities for width, radius and colors.
- Keep existing comments when moving their associated styles, placing them beside the corresponding markup or shared rule where appropriate.
- Theme-driven scrollbar colors and repaired removed utilities follow the installed Tailwind 4 theme; preserve dimensions, responsive breakpoints and intended presentation, and review any resulting visual difference rather than updating baselines automatically.
- Extend existing browser specs for changed computed styles and native-dialog behavior; preserve every existing case/assertion except selectors that must follow an explicitly replaced class.
- Context7 supplied Tailwind scoped-style and removed-utility guidance; its subsequent quota limit requires official documentation or installed-source reads for further library verification, without acquisition.

### Sibling map

| Family              | Existing siblings                                           | Required consistency                                                                                     |
| ------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Scroll containers   | BookingSelector, EmailCustomizer, ResultsSummary            | One shared Tailwind-backed scrollbar rule, explicit container targeting and unchanged scrolling behavior |
| Route presentation  | Existing admin wrapper/main and public body utilities       | Admin-only overrides, email-only main sizing, public defaults restored after navigation                  |
| Dialog presentation | Default ConfirmDialog and rich SendConfirmation composition | Same native modal owner and callbacks; only presentation utilities change                                |
| Flex icons          | ResultsSummary and DeadlineGate                             | Tailwind 4 `shrink-0` for intended non-shrinking icons                                                   |

## Notes / risks / open questions

- Styling-only correction; existing behavior tests provide the baseline, with regressions added for broken removed utilities and route/style boundaries.
- Focused verification: 279 baseline cases, seven component and two route-boundary failures reproduced, then 284 component/page and 24 Chromium browser cases passed.
- Independent bounded source, architecture, security and test reviews report no open findings.
- Full `pnpm check && pnpm lint && pnpm test` passes: zero type errors/warnings, formatting/lint clean, 2,312 unit tests and 388 browser tests with the same five existing skips.
- Browser and Node collections run once each, followed by the standard report-only merge; every configured coverage gate passes across 97 sources, with no coverage configuration changes.
- The production build and all six standalone Node-artifact executions pass across Chromium, Firefox and mobile; all 107 active baseline hashes and the ten send-email browser cases remain unchanged.
- Seven generated red-run PNGs are archived in ignored review evidence and removed from source directories; no failure PNGs are recreated by the final run.
- Final source/test hashes match the inputs used by the full suite; no backend or domain behavior changes, software acquisition, commits, pushes or deployment.
- Native validation screenshot intermittency from task 0005 remains a known verification risk; retain failure evidence if it recurs.
- Production release gates and accepted FU-001 deferral remain unchanged.
- [x] Follow-up handoff complete: [FU-006–FU-008](follow-ups.md) own Firefox enablement and backend testing/coverage work; implementation remains open there.
