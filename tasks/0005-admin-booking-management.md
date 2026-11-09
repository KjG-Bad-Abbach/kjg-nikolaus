# Admin booking management

## Rationale

Finish the existing admin workflow so authorized admins can review bookings, assign final slots, and send accurate confirmation emails.
Reuse working implementation and tests rather than restart the feature.

[Admin booking management requirements](05-SPEC-admin-booking-management.md) remain authoritative for product behavior.
This file replaces the implementation sequencing and completion claims in that document, [the old status report](../plan-and-status.md), and the phase implementation reports.
Existing code is not proof of completion; mark each criterion complete only after verifying its observable outcome.

## Concept overview / diagram

```mermaid
flowchart TB
    Admin[Admin browser] --> Server[Authenticated server routes]
    Server --> API[Strapi API and permissions]
    API --> Data[Bookings and confirmations]
    Data --> Dashboard[Booking dashboard]
    Dashboard --> Assignment[Final slot assignment]
    Assignment --> Preview[Customization and preview]
    Preview --> Server
    Server --> Email[Confirmation email service]
    Email --> Delivery[Mailhog or configured SMTP]
    Email --> Results[Per-booking send results]
    Results --> Admin
```

The browser owns interaction state; the server owns admin credentials and authorized API calls.
Booking data and configuration feed the dashboard, assignment grid, and preview.
Sending uses the reviewed selections and customizations, then reports each booking's delivery outcome.

## Implementation phases

### Phase 1: Authenticated booking overview

Goal: Authorized admins can log in and inspect all bookings through protected server requests.

#### Acceptance criteria (AC)

- [ ] Login verifies the Strapi Users & Permissions user and custom admin role before establishing a session; logout clears it.
- [ ] Protected requests fail closed before accessing protected data: direct actions return 401 for missing, expired, or invalid sessions and 403 for authenticated non-admins; unauthenticated page navigation redirects to login.
- [ ] JWTs remain in HttpOnly cookies and server-owned requests, never page data, browser-readable storage, or logs; cookie and CSRF protections follow the requirements.
- [ ] Dashboard loads all bookings and required relations across pagination using actual backend field names and document identifiers.
- [ ] Required columns, search, sorting, filters, status indicators, deadline countdown, loading, empty, and failure states work; completion status matches the public booking rules.
- [ ] Login, logout, authorization, dashboard, and request-failure tests exercise real application paths with isolated HTTP fixtures and nonempty booking data, without application-side authentication bypasses.

#### Technical details

Start with `frontend/src/routes/admin/+layout.server.ts`, `login/+page.server.ts`, `logout/+server.ts`, and `dashboard/`.
Do not rely on a parent layout to authenticate independent page loads or form actions.
Centralize verification for the callers used in this phase; later phases apply it to their own requests.
Reconcile `getBookingStatus` in `derivedBookingStores.svelte.ts` with the existing public completion predicates instead of maintaining a second rule set.

### Phase 2: Persistent slot assignment and reassignment

Goal: Admins can safely assign final slots and recover from failed saves.

#### Acceptance criteria (AC)

- [ ] Grid groups slots by day, lists bookings that selected each slot, and preserves the specified desktop and mobile ordering.
- [ ] One final slot is assigned per booking; each slot permits at most `max_time_slots` checked bookings, reassignment frees the previous slot, and highlighting and gray-out behavior match the requirements.
- [ ] Editing is disabled before the route-planning deadline and enabled afterward; direct server writes enforce the same boundary.
- [ ] Assignment, reassignment, and unassignment use server-authenticated writes and persist across reloads, including bookings that have no confirmation record yet.
- [ ] Autosave uses the specified 2-second debounce with loading, success, and actionable failure feedback; failed writes retain recoverable dirty state and tab-close warnings reflect unsaved work.
- [ ] Changing an already-confirmed assignment requires approval; successful approved changes reset `confirmation_sent`, while failed or cancelled changes leave the sent flag unchanged.
- [ ] Successful assignment changes record the actor, timestamp, booking, previous and new assignment, and sent-flag change in `booking-history`; failed or cancelled changes create no successful-change entry.
- [ ] Browser and server scenarios verify deadline boundaries, capacity, reassignment, confirmation cancellation, save failures, retries, and persisted reload outcomes.

#### Technical details

Reuse `assign-slots/`, `assignmentStore.svelte.ts`, the grid components, and existing autosave and warning utilities.
Replace browser cookie parsing and direct admin-token writes without making the HttpOnly cookie readable.
Keep identifiers consistent from fetched relations through selection state to backend writes.
Do not clear the sent flag merely because the warning was accepted if the requested write subsequently fails.

### Phase 3: Confirmation customization and accurate preview

Goal: Admins can review the intended confirmation for each selected booking before sending.

#### Acceptance criteria (AC)

- [ ] Individual selection and select-all-visible respect search and filters; counters distinguish selected bookings, selected assigned bookings, visible bookings with preferences, and all bookings.
- [ ] Selecting already-sent bookings is prevented or requires the specified warning.
- [ ] Per-booking time-slot overrides and plain-text hints work; changes to confirmed data follow the Phase 2 approval and sent-flag rules, extended through shared logic rather than duplication.
- [ ] Preview safely renders HTML for every supported simple and complex placeholder, matching the backend template, completion, escaping, date, override, and newline rules.
- [ ] Missing templates use the required defaults with a visible warning; empty values, missing children, missing assignments, and preview-booking changes render correctly.
- [ ] Preview tests compare meaningful rendered output with delivery rendering; malicious text, attributes, and URLs cannot execute script while supported formatting remains intact.

#### Technical details

Reuse `BookingSelector`, `EmailCustomizer`, `EmailPreview`, and `emailSelectionStore`.
Treat the email body configuration as Strapi rich-text blocks rather than inventing a string-only backend contract.
Resolve placeholders and render content at their existing domain boundaries; do not keep independent browser and backend template engines with divergent rules.
The current text-only preview is a known gap, not a requirement to preserve in this phase.

### Phase 4: Batch sending and failure recovery

Goal: Admins can send reviewed confirmations and retry failures without losing successful results.

#### Acceptance criteria (AC)

- [ ] Direct send actions independently authenticate and authorize the caller before parsing or dispatching protected work; unauthorized callers cause no email-send requests.
- [ ] Browser action handling and server/backend serialization preserve the existing `bookingIds`, per-booking `customizations`, and per-booking `results` contract.
- [ ] Confirming dispatch sends the selected reviewed payload; cancelling sends nothing, and pending sends expose loading state and prevent repeated dispatch.
- [ ] Successful sends update `confirmation_sent` on the confirmation record; missing assignments, invalid bookings, and partial delivery failures produce actionable per-booking outcomes.
- [ ] Retrying failed bookings preserves prior successes, does not resend them, and presents the combined results accurately.
- [ ] Automated sending, permission, partial-failure, and retry scenarios pass; actual admin-generated messages reach Mailhog with the expected content and booking links.

#### Technical details

Reuse the send-emails page/action, `EmailWizard`, `SendConfirmation`, `ResultsSummary`, and the booking-confirmation controller/service.
Preserve `POST /api/booking-confirmations/send-emails`; its routed controller action is `sendEmails`, distinct from the service method `sendConfirmationEmails`.
Use SvelteKit's action response contract rather than treating serialized action data as ordinary backend JSON.

### Phase 5: Deployed admin operation

Goal: The complete admin workflow operates safely in the intended deployment.

#### Acceptance criteria (AC)

- [ ] Node frontend deployment, browser/server API origins, runtime settings, secure cookies, and least-privilege Strapi grants support the complete admin workflow.
- [ ] Existing bookings and confirmation relations survive the required schema transition; verify using representative existing data and document migration or recovery steps.
- [ ] Measured performance meets the requirements: initial load below 2 seconds with 200 bookings, grid rendering below 500 milliseconds for the stated dataset, assignment request below 300 milliseconds excluding debounce, and a 50-booking email batch below 5 seconds.
- [ ] Full frontend/backend checks, production builds, and integrated browser scenarios pass with the agreed coverage gates enforced; active screenshots remain unchanged unless a visual change is explicitly approved.
- [ ] Obsolete admin mock/debug scaffolding is removed only after approval and replacement coverage is verified; no remaining test silently depends on an unrelated live service or accepts empty data instead of exercising its stated behavior.
- [ ] Deployment instructions, architecture data-flow documentation, verification evidence, monitoring, and rollback instructions describe the implemented admin workflow without claiming unperformed checks.

## Out of Scope

- Reopening completed Svelte migration, public-booking parity, or its completed live verification.
- Real-time collaboration, optimistic locking, assignment undo/redo, CSV operations, advanced analytics, and a rich-text hint editor.
- New frameworks, speculative extension points, or a second booking state machine.
- VCS mutations, software acquisition, dependency changes, or new integrations without separate authorization and applicable security approval.

## Technical details

Implement phases in order, with each phase's behavioral tests and relevant coverage included in that phase.
Assess existing code and tests first; implement only missing or incorrect behavior, and do not add code solely for a later phase.
Keep domain rules separate from HTTP, framework, and presentation concerns.
Extend an existing helper when another real caller needs the same rule; avoid parallel implementations and pass-through abstractions.

Maintain the implemented request and data-flow diagram in `docs/admin-booking-management.md` as each phase changes the workflow.
Use repository test commands from the frontend/backend guides; never lower coverage, conditionally skip meaningful assertions, or recapture screenshots to hide failures.

Retain the existing per-file coverage floors of 90% lines/statements, 85% functions, and 88% branches, preserving any stricter existing gates.
Every admin production file changed by this work must meet at least 90% branch coverage, verified within its phase.

### Sibling map

| Changed family member                               | Existing sibling                                                                                    | Required match and intended difference                                                                                                                                   |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Admin status and email completeness warnings        | Public `derivedStores.svelte.ts`, `stepNavigation.ts`, and booking validation                       | Same completion predicates and domain field meanings; admin labels and presentation differ because admins review multiple bookings.                                      |
| Protected dashboard, assignment, and email requests | Admin login/session verification                                                                    | Same verified role, server-owned JWT, and fail-closed rule; read and write response formats follow their route purpose.                                                  |
| Customization changes on confirmed bookings         | Assignment confirmation warning and sent-flag handling                                              | Same approval, cancellation, and successful-write safeguards; editable fields differ by workflow.                                                                        |
| Confirmation rendering and preview                  | Existing verification-email pipeline, `ParameterReplacer.ts`, and `RichTextBlocksToHtmlRenderer.ts` | Reuse template conventions and escaping rules; confirmation adds assigned slots, hints, and completion warnings, while browser preview must also prevent active content. |
| Admin HTTP/browser fixtures                         | Existing public-booking HTTP-contract fixtures and scenario helpers                                 | Same deterministic data and strict request assertions; admin fixtures model sessions and private writes separately from public-token requests.                           |

Existing siblings may contain defects; preserve intended behavior, not known inconsistencies.
Record and resolve any required contract differences before implementing them.

## Notes / risks / open questions

- The latest stabilization run passed all 1,301 frontend unit assertions; the command still failed per-file coverage gates in 13 files.
  Lint passed and type checking reported zero errors with eight existing warnings; only focused booking browser regressions were rerun, not the complete admin workflow.
- Authentication/JWT forwarding, browser cookie parsing for assignment writes, action response handling, schema mismatches, and text-only preview remain known implementation gaps.
- Public-booking live verification is complete as confirmed by the user; new admin delivery and deployment checks remain within this plan.
- Runtime role grants and the availability of populated role data must be verified; do not broaden permissions merely to make tests pass.
- Template defaults and missing-assignment behavior must follow the requirements; security fixes must preserve supported email formatting without treating regex tag stripping as sanitization.
- New public APIs, persisted schema changes, rendering dependencies, or integrations require explicit agreement before implementation.
