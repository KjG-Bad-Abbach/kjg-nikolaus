# Admin booking management

## Rationale

Finish the existing admin workflow so authorized admins can review bookings, assign final slots, and send accurate confirmation emails.
Reuse working implementation and tests rather than restart the feature.

[Admin booking management requirements](05-SPEC-admin-booking-management.md) remain authoritative for product behavior.
This file replaces the implementation sequencing and completion claims in that document and the removed historical status and phase reports.
Existing code is not proof of completion; mark each criterion complete only after verifying its observable outcome.
The current overview location, deadline presentation and German interface follow [task 0012](0012-admin-overview-workflow-and-language.md); the domain and security contracts below remain unchanged.

## Concept overview / diagram

```mermaid
flowchart TB
    subgraph Browser
        UI[Dashboard and admin workflow]
        Draft[Unsynced customization drafts]
        Cookies[HttpOnly token cookies]
        UI <--> Draft
    end
    subgraph SvelteKit
        Auth[Session and role verification]
        Actions[Protected loads and actions]
        Auth --> Actions
    end
    subgraph Strapi
        Sessions[Native session lifecycle]
        SessionData[Persistent session records]
        Read[Booking and config reads]
        Mutation[Confirmation mutation owner]
        Database[Bookings and confirmations]
        History[Booking history]
        Render[Side-effect-free rendering]
        Send[Email dispatch and results]
        Sessions --> SessionData
        Mutation --> Database
        Mutation --> History
        Send --> Render
        Send --> Database
    end
    UI --> Auth
    Cookies --> Auth
    Auth --> Cookies
    Auth <--> Sessions
    Actions --> Read
    Read --> Database
    Actions --> Mutation
    Actions --> Render
    Render --> Actions
    Actions --> Send
    Send --> SMTP[Mailhog or configured SMTP]
    Send --> Actions
    Actions --> UI
```

The browser owns interaction state; the server owns admin credentials and authorized API calls.
Strapi owns persistent session records in its backend database; SvelteKit handles token cookies and native session calls with request-local state, not a second session database.
Booking data and configuration feed the dashboard, assignment grid, and preview.
Autosave commits customization changes separately from side-effect-free preview rendering.
Sending uses the selected bookings, current saved data, and reviewed browser time zone, then reports each booking's delivery outcome.
Confirmation mutation, sent-flag reset, and audit persistence form one backend database transaction; SMTP delivery is a separate external effect.

## Implementation phases

### Phase 1: Authenticated booking overview

Goal: Authorized admins can log in and inspect all bookings through protected server requests.

#### Acceptance criteria (AC)

- [x] Login independently verifies the Strapi Users & Permissions user and custom admin role before issuing frontend session cookies; rejected or failed post-login verification attempts explicitly scoped native logout for the new login and reports/logs failed or unconfirmed cleanup without exposing credentials.
- [x] Dashboard entrypoints enforce the shared authentication and credential policy; login remains public and same-origin logout idempotently clears the session, while missing/foreign logout Origin is rejected before native or cookie effects.
- [x] Native Strapi refresh-session support and the required login/refresh/logout contracts are verified against the pinned version before enabling them, including the approved native limitations below; unsupported behavior outside that contract blocks implementation rather than introducing custom authentication or a session store.
- [x] Native refresh sessions use rotating tokens with 10-minute access validity, a 24-hour refresh-idle window, and a 7-day absolute refresh-family limit; rotation preserves that original absolute limit, while already-issued access tokens may remain valid until their own expiry.
- [x] Valid sessions refresh transparently through SvelteKit when access tokens expire; expired or revoked refresh sessions require login again without clearing unrelated client data.
- [x] Logout explicitly targets only the current login's native device group and clears frontend token cookies; repeated logout is safe, failed or unconfirmed revocation is reported, and unrelated logins remain usable; already-issued access tokens retain their native validity.
- [x] Authentication status comes from server verification, not a client store flag; login/refresh/logout, refresh-idle/absolute expiry, invalid sessions, and native parallel-refresh limitations have isolated behavioral coverage without custom cross-request rotation coordination.
- [x] Login throttling covers proxied and direct authentication paths, failure messages avoid account enumeration, and authentication/session lifecycle events are logged without passwords or raw tokens.
- [x] Retrying login hides the previous error while the submission and any subsequent redirect are pending; a failed retry still shows its own error.
- [x] After opening the portal from another site and signing in, reloading the dashboard keeps the admin signed in without changing the existing cookie policy.
- [x] Dashboard loads all bookings and required relations across pagination using actual backend field names and document identifiers.
- [x] Dashboard SSR consumes request-supplied page data without mutating module-global admin data stores; independent requests and component instances cannot share mutable booking state.
- [x] Required columns, 300-ms debounced search, sorting, filters, status indicators, deadline countdown, loading, empty, and failure states work; status follows the explicit completion contracts below.
- [x] Login, logout, authorization, dashboard, and request-failure tests exercise real application paths with isolated HTTP fixtures and nonempty booking data, without application-side authentication bypasses.
- [x] The admin HTTP fixture starts before frontend server configuration is read, uses an isolated origin with strict request assertions, and closes after the run; unexpected traffic or an occupied port cannot fall back to an unrelated service.
- [x] Native login fixtures cover non-admin rejection, failed role lookup, and cleanup failure; logout fixtures cover revocation failure and two sessions, proving the other session remains usable.
- [x] The three admin-home navigation links use SvelteKit's native path resolver without suppressing the internal-navigation lint rule; existing destinations, labels and behavior remain unchanged.

#### Technical details

Start with `frontend/src/routes/admin/+layout.server.ts`, `login/+page.server.ts`, `logout/+server.ts`, and the overview's `+page.server.ts`.
Do not rely on a parent layout to authenticate independent page loads or form actions.
Centralize verification for the callers used in this phase; later phases apply it to their own requests.
Admin overview, booking-section, assignment and email links use `resolve` from `$app/paths`; remove paired lint-disable/enable directives rather than weakening the rule.
Preserve the separate CMS URL exceptions in public booking and rich-text rendering; this correction introduces no URL wrapper or deployment-base configuration change.
Verify the existing admin-home component cases before and after, then run scoped formatting/lint and frontend typecheck; no artificial failing test is required for unchanged root-deployment behavior.
The resolver correction passes both existing cases before and after, scoped formatting/lint and typecheck with zero errors/warnings; only the three href expressions, native import and paired suppression directives change.
Extract or reuse pure public completion rules for `getBookingStatus` in `derivedBookingStores.svelte.ts`; preserve the completed public flow.
Route-planning completion means the public `derivedStores.isRoutePlanningFilled` rule: street, house number, ZIP code, place, and at least the configured number of preferences.
Full completion means `getFirstIncompleteStep(booking, maxTimeSlots) === 4`, including contact, gift location, and all required child details.
Save validation remains distinct from completion; deferred fields may still be saved incomplete as in the public flow.

| Incomplete field, with all other fields complete | Route planning complete | Fully complete |
| ------------------------------------------------ | ----------------------- | -------------- |
| Contact detail                                   | Yes                     | No             |
| Gift location                                    | Yes                     | No             |
| Too few slot preferences                         | No                      | No             |
| Required child detail                            | Yes                     | No             |

Use `INTERNAL_API_BASE_URL` for admin requests, supplied before server startup in tests.
Read server configuration without a process-wide cache or static/localhost fallback; keep it separate from the explicitly initialized browser API configuration.
Admin authorization uses the verified user JWT, never the public API token.
Reuse Strapi's native Users & Permissions session management rather than introducing another authentication framework, Redis, or a SvelteKit session table.
SvelteKit must explicitly handle frontend-origin access/refresh cookies and native login/refresh/logout responses; backend-origin `Set-Cookie` headers do not automatically establish the intended frontend cookies.
Native login creates an upstream session before the application's role check; frontend cookies are issued only after independently verified role data, not an assumed role in the login response.
Use the explicitly scoped native logout contract below for rejected-login cleanup as well as logout.
Do not return token-bearing upstream responses as action/page data or blindly forward upstream cookie domain/path attributes.
Deduplicate authentication work within a request and test native rotation behavior for simultaneous requests/tabs and multiple frontend instances.
Do not add cross-request token caches, locks, or replacement rotation logic; native races may require login again or create additional native records.
Never keep user credentials or session records in a process-global cache.
Use trusted deployment configuration for client identity/rate limiting; do not trust arbitrary forwarded-IP headers supplied by callers.

Native authentication and dashboard behavior pass independent review with no introduced findings.
Table corrections cover full-name search, keyboard sorting, neutral SSR dates, browser-zone rendering, and isolated negative fixtures.
Native compatibility tests execute installed Strapi code with database doubles, while browser fixtures exercise real SvelteKit routes against strict HTTP doubles; neither proves deployed database behavior or runtime grants.

### Phase 2: Persistent slot assignment and reassignment

Goal: Admins can safely assign final slots and recover from failed saves.

#### Acceptance criteria (AC)

- [x] Grid groups slots by day, lists bookings that selected each slot, and preserves the specified desktop and mobile ordering.
- [x] One final slot is assigned per booking; each slot permits at most `max_time_slots` checked bookings, reassignment frees the previous slot, and highlighting and gray-out behavior match the requirements.
- [x] Editing is disabled before the route-planning deadline and enabled afterward; direct server writes enforce the same boundary.
- [x] Assignment, reassignment, and unassignment use server-authenticated writes and persist across reloads, including bookings that have no confirmation record yet.
- [x] Confirmation-to-slot and history-to-booking relations support many source records referencing one target; booking-to-confirmation remains one-to-one.
- [x] Required schema migration, representative-data checks, and generated-type updates are completed in this phase; two bookings can share one slot and repeated history entries survive for one booking.
- [x] Autosave uses the specified 2-second debounce with loading, success, and actionable failure feedback; failed writes retain recoverable dirty state, stale acknowledgments cannot clear newer edits, and tab-close warnings reflect unsaved work.
- [x] Internal assignment-route exit warns before discarding queued, running, or failed saves; cancelled navigation retains the edits, while approved discard preserves the existing scheduler/instance boundary without adding assignment draft storage.
- [x] Autosave flush waits for queued and in-flight assignment writes and propagates failures; pending state includes in-flight work, and retries preserve edits newer than any acknowledgment.
- [x] Assignment SSR follows the Phase 1 state-ownership boundary; independent requests and route instances cannot share mutable booking or assignment state.
- [x] Changing an already-confirmed assignment requires approval; successful approved changes reset `confirmation_sent`, while failed or cancelled changes leave the sent flag unchanged.
- [x] The shared confirmation component uses a native modal dialog with initial focus, Tab containment, Escape cancellation, and focus restoration, preserving existing appearance and callback contracts.
- [x] Successful assignment changes record the actor, timestamp, booking, previous and new assignment, and sent-flag change in `booking-history`; failed or cancelled changes create no successful-change entry.
- [x] One backend mutation operation owns validation, confirmation create/update, assignment changes, sent-flag reset, and history commit; a failure in any database write rolls back the whole operation.
- [x] Browser and server scenarios verify direct create/update authorization, deadline boundaries, capacity, reassignment, confirmation cancellation, missing confirmations, history-write failure, failed/in-flight flushes, save failures, retries, and persisted reload outcomes.
- [x] Complete paginated slot inventory uses document IDs consistently; later-page slots, different numeric/document IDs, and browser-local day boundaries preserve assignment identity and grouping.
- [x] The unused global admin-booking store and its API-only tests are retired; shared booking interfaces and meaningful route/component isolation coverage remain intact.
- [x] Approval dialogs and grid rows share null-safe booking-name formatting for missing, nullable, and partial names, with existing email fallback and cancellation behavior preserved.

#### Technical details

Reuse `assign-slots/`, `assignmentStore.svelte.ts`, the grid components, and existing autosave and warning utilities.
The native confirmation dialog passes all 20 retained/extended cases in Chromium, Firefox, and Chromium Pixel 5 contexts (60 executions), covering focus, keyboard traversal, Escape, callbacks, restoration, and unmount.
The internal-route guard passes focused and cross-browser verification, including all seven navigation browser cases; independent review has no open findings.
Navigation approval does not immediately cancel queued work: saves may start or finish while the destination loads, and the prompt states that limitation.
Repair scheduler completion/error semantics for assignment now; generalize its slot-ID payload only when customization becomes a real second caller in Phase 3.
The scheduler, protected action, and instance-owned page integration pass independent review and behavioral verification.
Replace assignment initialization's module-global store mutation with page-prop and component/context-owned state under the shared ownership contract.
Replace browser cookie parsing and direct admin-token writes without making the HttpOnly cookie readable.
The protected assignment action may use the existing create operation for every booking/slot request because that operation now reuses an existing confirmation transactionally; the browser need not choose create versus update or supply a confirmation ID.
Use the scheduler as the source of truth for queued, running, and failed edits; component-owned assignment values and save feedback must not introduce a competing queue or independently acknowledge newer work.
Keep identifiers consistent from fetched relations through selection state to backend writes.
Do not clear the sent flag merely because the warning was accepted if the requested write subsequently fails.
Use the same backend mutation boundary for creation and update; generated REST routes must not bypass authorization, deadline, capacity, or audit rules.
Keep assignment mutation in a focused service within the existing booking-confirmation API; create/update both consume it, while the unrelated sending/rendering service stays unchanged until its phase.
Apply the changed-file coverage floor to that operation and the changed controller without exempting a partly covered sending service or pulling dispatch tests into this phase.
Resolve a booking's current confirmation inside that transaction before creation; reuse it instead of invoking native one-to-one link replacement and detaching its saved confirmation.
Use the same strictly-after-deadline predicate in the UI and backend; missing or invalid deadline configuration fails closed.
The shared deadline summary and assignment page consume one instance/context-owned clock timestamp so status text and editable controls cross the boundary together.
A standalone admin banner creates its own lifecycle-owned clock; never share mutable clock state across route instances or introduce configurable clock modes.
Derive the actor from the authenticated Users & Permissions user, not request-body identity or Strapi Administration Panel metadata.
Extend the existing booking service's `addHistoryEntry` writer and its `change` payload with actor and before/after confirmation data; retain timestamp, booking, snapshot, and existing storage representation rather than creating a second audit pipeline.
Unlike the existing public controller's post-write history call, admin confirmation history participates in the mutation transaction.
Keep that intentional difference local to the admin operation; do not redesign public booking persistence as a prerequisite.
The schema transition and official generated types pass integration tests and independent review.
Representative SQLite data and links survive the transition; identical generated schema metadata required no custom SQL migration in that test.
See [database rehearsal and recovery instructions](../backend/database/README.md); PostgreSQL deployment rehearsal remains owned by Phase 5 and unverified.
Independent review cleared transactional mutation behavior and emitted diagnostics with no open findings.
Actual-controller/SQLite tests verify rollback, capacity, no-op behavior, actor audit, and visible bounded diagnostics; HTTP/JWT middleware, runtime grants, and PostgreSQL locking remain unverified.

Share transport-independent identity normalization and pagination with the public inventory path where applicable.
Protected assignment reads and the shared dashboard reader pass behavioral coverage and independent review.
Independent action, UI/state, and HTTP-fixture reviews cleared the workflow and both user-approved follow-ups with no open findings.
The unused store's 19 API-only tests were removed with approval; six added name/cancellation cases cover the shared null-safe formatter.
Public preference loading credits persisted reservations; admin final assignment does not inherit those credits and keeps the requirements' `max_time_slots` per-slot limit.
Group and label admin slots using the browser-local time-zone contract below, not UTC keys paired with local labels.
Grid/cell/checkbox verification covers mixed identities, Tokyo-local day boundaries, shared desktop rows at 1280px, and day-major mobile order.
The review records pre-existing deprecated test imports and older test naming/Arrange-Act-Assert conventions; no introduced rendering defects remain.

### Phase 3: Confirmation customization and accurate preview

Goal: Admins can review the intended confirmation for each selected booking before sending.

#### Acceptance criteria (AC)

- [x] One shared completion package preserves current public/admin behavior and helper import contracts; both application builds and package-consumption checks pass.
- [x] Individual selection and select-all-visible respect search and filters; counters distinguish selected bookings, selected assigned bookings, visible bookings with preferences, and all bookings.
- [x] Selecting already-sent bookings is prevented or requires the specified warning.
- [x] Per-booking overrides and plain-text hints autosave after a 2-second debounce through the Phase 2 mutation boundary, applying its authorization, confirmation approval, deadline, rollback, and sent-flag rules.
- [x] Unsynced customization drafts survive connection loss, reload, accidental navigation, and session expiry followed by same-account login; recovery restores the latest edits for that admin and booking, with no cross-account exposure.
- [x] Starting another batch clears selection without hiding or discarding unacknowledged customization overlays for unselected bookings; running/failed saves, newer edit versions, and explicit empty values remain represented in the controls through reselection and acknowledgment.
- [x] Saving, saved, offline/pending, and failed states are visible; retries follow the Phase 2 latest-edit safeguards and navigation toward dispatch waits for pending changes to save.
- [x] Omitted customization fields retain saved values; explicit empty values clear them, and reload, preview, and sending use the resulting saved values.
- [x] Preview safely renders HTML for every supported simple and complex placeholder, matching the backend template, completion, escaping, date, override, and newline rules.
- [x] Missing templates use the required defaults with a visible warning; empty values, missing children, missing assignments, and preview-booking changes render correctly.
- [x] A protected preview operation uses the canonical side-effect-free delivery renderer and performs no email dispatch or confirmation writes; tests compare subject, HTML, and plain-text output without requiring actual delivery.
- [x] Preview and customization entrypoints enforce the shared authentication policy; malicious text, attributes, and URLs cannot execute script, navigate the parent page, or trigger automatic external requests while supported formatting remains intact.
- [x] Customization/selection state follows the shared SSR ownership boundary; one request or component instance cannot expose another's mutable state.
- [x] The selection store's unused sending/results fields and setters are retired; wizard behavior tests and selection/customization reset coverage remain intact.
- [x] Preview is labeled informational: it reflects its rendering inputs, while current saved booking, assignment, customization, and template data at dispatch wins under last-write-wins.
- [x] Recovery (including expiry → same-account login), failed/in-flight flushes, autosave failures, cancelled confirmation approval, explicit field clearing, and missing/invalid time-zone scenarios have behavioral coverage.
- [x] Standard Vitest blob collection runs each browser and Node/SSR test once; report-only merging preserves cross-environment logic coverage, measures Svelte components from browser execution only, and enforces all existing file-level gates.

#### Technical details

Reuse `BookingSelector`, `EmailCustomizer`, `EmailPreview`, and `emailSelectionStore`.
Keep the existing disabled selection of already-sent bookings; select-all-visible must apply the same eligibility rule rather than bypassing it.
Treat the email body configuration as Strapi rich-text blocks rather than inventing a string-only backend contract.
Resolve placeholders and render content at their existing domain boundaries; do not keep independent browser and backend template engines with divergent rules.
Separate content preparation/rendering from the existing send loop in this phase; both preview and the existing sender use that operation immediately.
Use shared field-level completion checks from Phase 1 for status, missing-info warnings, and todo lists.

The user approved a private, dependency-free `@kjg/booking-completion` package under `shared/booking-completion/` as the prerequisite for cross-application reuse.
Move the existing pure completion and string-normalization implementation with Bash moves where possible; retain frontend helper imports through supported exports, with UI step mapping and presentation remaining frontend-owned.
Use CommonJS JavaScript with TypeScript declarations, a local `file:../shared/booking-completion` reference in each application, and no publication, lifecycle hooks, generated duplicate implementation, or workspace migration.
The frontend bundles this build dependency; the backend includes it as a runtime dependency.
The existing public booking persistence caller also imports the same unchanged whitespace/soft-hyphen normalizer rather than retaining an identical local implementation.
Preserve current third-party versions, integrity records, public-booking rules, and persisted data; local dependency installation must not acquire new third-party inputs.

Both development and production Dockerfiles use repository-root build contexts and copy only their application's inputs plus the shared package.
Align Compose, image-build CI, the backend build helper, and documented Docker commands with those contexts.
Replace the two application-specific Docker ignore policies with one root policy excluding secrets, private uploads, dependencies, and generated artifacts.
This prerequisite changes build inputs, not deployment permissions, image versions, or the Phase 5 production-frontend conversion.
Verify shared-source coverage with the existing test toolchain, current frontend completion/status regressions, package consumption, type checking, and both production builds.
Docker and hosted CI execution remain unverified unless exercised in an approved environment; Docker is unavailable locally.
Shared-source review, baseline differential, isolated package consumption, both application builds, and public/admin browser regressions pass without dependency or screenshot-baseline changes.
Docker images and hosted CI still require release verification.

The Phase 3 implementation sequence is:

1. Extract canonical safe confirmation rendering and expose the protected backend preview operation.
   The existing sender uses that renderer immediately; update its browser callback, SvelteKit action, controller, and service together to require and forward the browser's validated IANA time zone.
   Correct action decoding with `deserialize` and authenticate the touched send action before parsing; preserve the existing send envelope and per-booking results.
   Preview permits incomplete or unassigned bookings without side effects; delivery retains its assignment eligibility checks.
   This step does not claim reviewed-preview-zone binding or completion of Phase 4 sending/recovery behavior.
2. Replace browser placeholder rendering with the protected canonical preview, isolated rendering, instance-owned selection state, and successful-preview zone capture.
   Repair the send page's protected inventory/configuration load through the shared reader here, alongside replacing its string-only browser template contract; do not introduce a temporary rich-text-to-string adapter.
   Dispatch uses the reviewed zone; a changed browser zone requires preview refresh.
   Share template-presence and matching safe-URL predicates through a focused submodule of the existing private package when both applications consume them, rather than duplicating these rules or adding another package.
   The user approved removing the selection store's unused sending/results fields, three setter methods, and five API-only tests during instance migration; retain actual wizard sending/loading/results/retry tests and the meaningful selection/customization parts of its reset test.
3. Extend the existing transactional mutation and autosave scheduler for customization, including account/booking-scoped unsynced draft backup and explicit clearing.
4. Complete recovery lifecycle, logout/account-switch cleanup, selection restrictions, and counter/filter behavior with end-to-end coverage.

Each step must preserve its mapped siblings, existing meaningful tests, coverage thresholds, and screenshot baselines.
Shared renderer changes require verification-email regression coverage; keep side effects outside canonical content rendering and never add a second template engine or an implicit server-zone fallback.
Canonical rendering, verification-email compatibility, protected preview, nested action projection, and shared readers pass independent review without introduced findings.
The standard blob-report workflow preserves every required source gate, browser-owned component/public-store maps, and cross-environment logic credit without custom providers or counter rewriting.
Selection coverage verifies that select-all cannot bypass disabled sent bookings.
Transactional customization tests cover omitted/empty patches, rollback, history, sent resets, latest-field acknowledgments, and input/textarea caret preservation.
Recovery review cleared live logout warnings, cleanup-only retry, interrupted purges, per-booking recovery, and unrelated-ACK result preservation.
All retained email cases and recovery/navigation scenarios pass cross-browser acceptance; current aggregate results are recorded in Phase 4 and final Phase 5 verification.

Autosave is the normal save interaction; do not add a separate mandatory Save button.
Customization saves reuse the existing confirmation create/update operation: supplied assignment or customization fields change, omitted fields retain their saved values, and explicit empty customization strings clear them.
The protected send page exposes a `saveCustomization` action accepting a booking ID and the customization field patch; its acknowledgment returns saved customization and confirmation metadata, never credentials.
Generalize only the existing scheduler's payload and completion/error plumbing for assignment and customization; keep domain validation and persistence separate rather than cloning the scheduler.
Persist only unsynced field values and recovery metadata in browser localStorage, scoped to authenticated user and booking, before attempting network saves.
Do not store JWTs, credentials, or complete booking snapshots there.
Clear acknowledged drafts only when their edit version still matches; clear deliberately discarded drafts and purge the current account's drafts on explicit logout/account switch.
Consume successful server acknowledgments even when local backup cleanup fails; retrying that cleanup must not resend acknowledged fields.
Warn before deliberately discarding pending work; if browser draft persistence fails, expose the failure rather than claim edits are safe.
Logout consults live edit-owner pending state before teardown, including assignment edits and customization edits that could not be backed up.
Local drafts may contain personal hint text; they must not be displayed or restored under another account.
Derive the draft owner from the server-verified user ID, never from a browser authentication flag or stored identity claim.
Customization actions compare the edit's expected owner with the authenticated user before forwarding writes, so an older open page cannot save one account's draft under another account's session.
Recovery of an already-sent booking must follow the same confirmed-change approval rule before saving; session expiry and visiting login alone must not purge drafts.
Restore valid same-account unsynced fields into the existing edit owner when editing is allowed, with visible recovery feedback; preserve deferred drafts while the deadline or confirmation approval prevents saving.
Deferred recovery blocks only affected bookings, not unrelated editing or dispatch.
Browser cleanup touches only this workflow's draft namespace, and storage failures must not prevent the native logout route from clearing credentials.
Account initialization must recover interrupted foreign-account purges across reloads while retaining same-account expiry recovery.
Logout/account-switch cleanup also retires active old-owner draft displays and queued work in other open admin pages; this does not introduce cross-tab edit replication, locks, or authentication coordination.
Approved changes to already-sent confirmations reset the flag only when autosave commits, not when a preview is requested or an unsaved draft is staged.

Protected preview contract, forwarded by a SvelteKit action using the server-owned JWT:

```text
POST /api/booking-confirmations/preview-email
Request: { bookingId, customization?, timeZone }
Response: { subject, html, text }
```

`customization` uses the existing override/hint field names and omitted/empty semantics; the preview applies it in memory without persisting it.
Shared rendering guarantees equal output for equal inputs, not a snapshot bound to later dispatch; no content fingerprint or optimistic locking is introduced.
Plain scalar values must be escaped before entering HTML, with generated structural placeholders distinguished from untrusted text.
Reuse the safe browser rich-text family's permitted URL/content rules, but do not feed generated HTML through text bindings and lose its structure.
Display backend-rendered HTML in an isolated, sandboxed preview with an explicit restrictive content policy, not unrestricted `{@html}` in the admin document.
Template/configuration editors are trusted staff; untrusted booking fields must remain escaped through the actual renderer.
The user deferred the Firefox-only hostile-whole-response isolation case, retaining the test and its Chromium desktop/mobile coverage; track re-enablement in [FU-001](follow-ups.md#bug-description).
This exception does not waive authentication, input escaping, other Firefox cases, or changed-file coverage floors.
Reuse the existing verification-email rendering helpers where their responsibilities match; shared helper changes require verification-email regression checks, not a new template engine.

### Phase 4: Batch sending and failure recovery

Goal: Admins can send reviewed confirmations and retry failures without losing successful results.

#### Acceptance criteria (AC)

- [x] Direct send and retry actions enforce the shared authentication policy before parsing or dispatching protected work; unauthorized callers cause no email-send requests.
- [x] Browser action handling and server/backend serialization retain `bookingIds`, per-booking `customizations`, and per-booking `results`, with the approved time-zone and uncertain-delivery additions below.
- [x] Confirming dispatch sends the selected bookings using current saved data and the reviewed preview's time zone; cancelling sends nothing, and pending sends expose loading state and prevent repeated dispatch.
- [x] Initial-send approval uses the shared native-dialog owner, preserving count, warnings, busy presentation, appearance, and callbacks; keyboard focus stays modal, Escape cancels without dispatch, and closing restores focus.
- [x] Successful sends update `confirmation_sent` on the confirmation record; missing assignments, invalid bookings, and partial delivery failures produce actionable per-booking outcomes.
- [x] Retrying failed bookings preserves prior successes, does not resend them, and presents the combined results accurately.
- [x] SMTP acceptance followed by sent-flag persistence failure, or a lost/interrupted dispatch response with unknown outcomes, is reported as uncertain delivery rather than ordinary failure; reconnect reconciles available sent status, and unresolved bookings require an explicit duplicate-risk warning and admin confirmation before resend.
- [x] Automated sending, permission, partial-failure, retry, and response-loss-after-dispatch scenarios pass; deterministic email-transport doubles verify expected content and booking links without external delivery, and unavailable Mailhog delivery is explicitly recorded as unverified.

#### Technical details

Reuse the send-emails page/action, `EmailWizard`, `SendConfirmation`, `ResultsSummary`, and the booking-confirmation controller/service.
Preserve `POST /api/booking-confirmations/send-emails`; its routed controller action is `sendEmails`, distinct from the service method `sendConfirmationEmails`.
Use SvelteKit's action response contract rather than treating serialized action data as ordinary backend JSON.
Before dispatch, flush pending autosaves and require their success; retain the existing `customizations` envelope for compatibility, but any supplied values must agree with saved values or require a fresh save and preview.
Use the same canonical rendering operation and browser-reported `timeZone` as the reviewed preview.
Reread current saved data at dispatch; informational preview does not freeze assignments or templates changed by another admin.
An uncertain result retains `success` and `error` and adds `deliveryUncertain: true`; the UI excludes it from ordinary retry-all-failures behavior and offers a separately confirmed resend.
Failures known to occur before invoking email transport remain ordinary per-booking failures; errors after transport invocation are conservatively uncertain because rejection alone does not prove non-delivery.
Apply that same UI classification when the transport yields no per-booking results after possible dispatch; distinguish known pre-dispatch rejection from unknown delivery and never automatically replay interrupted sends.
Reconciliation is a protected, read-only SvelteKit action over existing native booking reads, not a new backend endpoint.
Return only requested booking sent flags and the existing confirmation document identity when available, not full booking snapshots; a confirmed true flag resolves its uncertain outcome, while false or unavailable status remains unresolved.
Reconnect and an explicit status-check control use the same read operation; neither sends email.
Unresolved resend uses a separate duplicate-risk confirmation and rechecks current eligible targets so acknowledged successes are never replayed.
Keep unresolved outcomes across in-page selection changes and wizard reset; reselecting a booking cannot downgrade its resend to ordinary initial-send approval.
An ordinary rejection of a later resend does not resolve an earlier uncertain delivery; retain that risk until acknowledged success or confirmed sent status.
If successful dispatch needs a missing local confirmation identity refreshed, failed or incomplete refresh must preserve success evidence and prevent duplicate dispatch across reset/reselection.
Update visible sent status, filters, and subsequent selection from acknowledged send/reconciliation results without allowing an older customization acknowledgment to mask newer sent status.
An email already accepted by SMTP cannot be rolled back with database writes; this workflow does not promise exactly-once delivery or add a queue/outbox.

The backend certainty/agreement implementation passes independent review without introduced defects; final regression and build evidence is recorded in Phase 5.
Duplicate-ID dispatch regression coverage and raw verification-provider logging are tracked as FU-002 and FU-003 in [follow-ups](follow-ups.md).
Frontend classification, read-only reconciliation, and separately confirmed resend pass independent review with no introduced findings.
Final frontend regression, browser acceptance, production build, and unchanged screenshot results are recorded in Phase 5.
The earlier blob-ownership audit verified 53 browser-owned maps and no Node component maps; collection configuration remains unchanged.
No real SMTP/Mailhog delivery is claimed.

### Phase 5: Deployed admin operation

Goal: The complete admin workflow operates safely in the intended deployment.

Local completion prepares this deployment but does not claim production verification.
The user will push the changes, inspect CI, and update production after the local handoff.

#### Acceptance criteria (AC)

- [ ] Node frontend deployment, browser/server API origins, runtime settings, secure cookies, and least-privilege Strapi grants support the complete admin workflow.
- [ ] The Phase 2 migration and recovery instructions are exercised in the intended deployment using representative existing data; implementation of the relation changes remains owned by Phase 2.
- [x] The upgrade from `main` preserves existing bookings and their component/relation data in a disposable local rehearsal; deployment instructions include backups, before/after validation, rollback prerequisites, and any unverified PostgreSQL-specific behavior.
- [ ] Measured performance meets the requirements: initial load below 2 seconds with 200 bookings, grid rendering below 500 milliseconds for the stated dataset, assignment request below 300 milliseconds excluding debounce, and a 50-booking email batch below 5 seconds.
- [x] Full frontend/backend checks, production builds, and integrated browser scenarios pass with the agreed coverage gates enforced; active screenshots remain unchanged unless a visual change is explicitly approved.
- [x] Obsolete admin mock/debug scaffolding is removed only after approval and replacement coverage is verified; no remaining test silently depends on an unrelated live service or accepts empty data instead of exercising its stated behavior.
- [x] Deployment instructions, architecture data-flow documentation, verification evidence, monitoring, and rollback instructions describe the implemented admin workflow without claiming unperformed checks.

#### Technical details

Production frontend deployment reuses the existing Node adapter and already-used Node image family; no replacement server or new runtime dependency is needed.
The user approved replacing the obsolete Nginx/startup-JSON comments alongside this conversion; preserve other existing comments.
Keep server `INTERNAL_API_BASE_URL` separate from browser-public `PUBLIC_EXTERNAL_API_BASE_URL` and `PUBLIC_EXTERNAL_API_TOKEN`; public page data must never copy the private server origin or credentials.
Serialize explicit runtime public configuration safely and derive framework `ORIGIN` from `EXTERNAL_FRONTEND_URL`.
Initialize browser requests from `externalApiBaseUrl` and `externalApiToken`; when the token override is empty, adopt the provisioned Config token.
Missing API origins fail before dispatch; neither browser globals nor static/localhost/relative defaults supply configuration.
Whitelist the two public runtime settings in root server-load data and use SvelteKit's page-data serialization, rather than the pinned dynamic-public inline serializer or a second generated-config owner.
Verify the built Node artifact without ambient development dependencies, and test public configuration containing quotes, backslashes, newlines, and HTML delimiters without leaking private environment values.
Docker, PostgreSQL, real SMTP, hosted CI, and production-only checks remain release gates when unavailable locally; do not acquire additional software to complete them.

The Node runtime and public-configuration implementation pass independent review with no open findings.
Final checks pass with zero type errors/warnings and formatting/lint success.
Canonical browser and Node collection runs once each, passing 2,307 unit tests (1,225 browser and 1,082 Node/SSR); the standard report-only merge passes every configured coverage gate across 97 sources.
The production Node build and all six updated standalone Node-artifact executions pass across Chromium, Firefox and mobile, including same-origin and rejected bodyless logout.
Browser acceptance passes 381 cases with five existing skips but fails one Chromium public-contact screenshot: the native validation bubble is absent from the received image.
The complete browser-only rerun passes 382 cases with the same five skips, including the unchanged contact screenshot; the first failed run and its evidence remain recorded.
No baselines, tolerances or tests changed, and unit coverage was not recollected for the browser rerun.
All 107 active baseline hashes remain unchanged.
These artifact checks do not establish container execution or deployed HTTPS, proxy, and role-grant behavior.

The final artifact audit removes 24 proven unused unit-test failure PNGs; all tests/assertions and 107 active E2E screenshot baselines remain unchanged.
The three affected component suites pass all 190 tests after cleanup without recreating the artifacts.

The user approved retiring proven redundant literal/mock-only cases and their unused setup in `permissions.test.ts`, `sendConfirmationEmails.test.ts`, and `sendEmailsEndpoint.test.ts` under `backend/tests/api/booking-confirmation/`.
Map each retired scenario to existing executed application coverage first; preserve meaningful cases and repair genuinely uncovered required behavior instead of deleting it.
This approval does not cover other test retirement, active screenshots, lowered coverage gates, or the ten retained admin-send-emails browser cases.
All 72 approved backend scaffolds are retired; all 20 meaningful candidate cases and 135 original pipeline cases remain, with two meaningful pipeline additions and an editor guard row.
Focused verification passes 161 cases before the final retirement and 157 after; scoped types/formatting and independent preservation review pass with zero findings.
After reviewing the mapping, the user also approved retiring the nine unsupported literal-only find/delete-grant, role-matrix, and obsolete-action assertions without introducing a new permission policy.
Native grant verification remains a deployment gate; protected dispatch remains human-admin-only regardless of API-token scopes.
Retirement repairs retain the current names-only `children_list` contract (the child schema has no age field), add isolated placeholder and actual 50-booking coverage where missing, and extend the existing non-admin role coverage to an editor.
Results remain keyed by booking identity; no new result-object enumeration-order contract is introduced.
The user separately approved retiring the misnamed result-order scaffold after confirming that it only checks keys in a fabricated local object, not application ordering.
Final review corrections also replace the admin-home shortcuts to nonexistent configuration routes with the existing assignment and email routes; the user approved replacing only their obsolete placeholder-route comments.
The user approved focused authentication maintenance: share the private-request options policy and inject the clock used for credential-expiry calculations, preserving the native-session contracts and current behavioral coverage.
The user also approved composing initial-send approval with the shared native-dialog owner instead of retaining its separate non-modal overlay.
Final correctness corrections preserve dirty unselected field overlays across batch reset, replace repeated selection-store subscription snapshots with Svelte's existing synchronous reader, and apply the specified 300-ms search debounce to dashboard/send-page text queries through one instance-owned helper.
Keep persistence scheduling, filters, input responsiveness, selection semantics, and public-booking behavior unchanged; do not introduce a second edit owner or global search state.
Both pages share `useDebouncedSearchQuery(getQuery)` from the existing utility family: an instance-owned readonly applied value, fixed trailing 300-ms delay, and replacement/unmount timer cleanup.
Keep direct `BookingTable` prop filtering immediate; only the two page text-query adapters debounce, without normalizing their existing matching rules or delaying status/inventory updates.
Search verification passes 115 baseline cases, reproduces three timing failures, then passes all 118 cases; the shared helper has complete focused coverage and independent source/test review reports zero findings.
The reset correction passes 125 baseline cases, reproduces two stale-control failures, and passes all 127 cases after restoring only dirty field overlays following the existing reset.
Independent rechecks close all corrective source findings without introduced issues; final local browser acceptance and performance evidence are complete, with release gates retained below.
Reject missing/foreign Origin on the custom logout POST before native revocation or cookie clearing, retaining both legitimate same-origin forms and bodyless requests.
The Origin regression passes 155 baseline cases, reproduces three native-effect failures, and passes all 161 focused cases after correction; independent security review closes the finding without introduced issues.
All six rebuilt Node-artifact executions pass in final canonical browser verification.

Final security review found generated GraphQL confirmation mutations calling Document Service directly, bypassing the REST mutation owner and its audit/rules.
The user approved disabling generated create/update/delete GraphQL mutations for `booking-confirmation` through the existing GraphQL extension service.
Keep confirmation queries, unrelated GraphQL operations, and supported REST writes unchanged; do not redesign auditing around lifecycle hooks or add replacement GraphQL resolvers.
Verify the loaded native GraphQL schema rejects those writes without confirmation/history/transport effects, while retained queries and unrelated operations remain available.
Existing disabled-GraphQL test/startup paths must still work; preserve all external-effect guards and installed dependency versions.
This backend application change requires fresh backend checks/build and the actual-main upgrade rehearsal before final handoff.
The targeted disable is implemented and its independent security recheck closes the GraphQL blocker.
The native regression reproduces all three writes succeeding before correction, then proves their schema rejection despite native admin grants, unchanged domain/history/transport state, retained reads/login operations, supported REST edits, and disabled-plugin restart compatibility.
All 74 focused tests pass; the final full backend run passes 338 tests with 100% configured statements, branches, functions and lines, including application registration.
The production build and final actual-main SQLite upgrade rehearsal also pass after the GraphQL correction and approved scaffold retirement.

Initial local frontend measurements use the built Node artifact, Chromium, 25 slots across five days, and three preferences per booking.
One preflight precedes 20 warm-process samples per dataset; routing disables HTTP cache and the maintained fixture forces two records per page (100 booking pages for 200 records, 75 for 150, and 13 slot pages).
Navigation includes authentication, fixture reads, hydration, inventory/layout validation, and two animation frames; it excludes login, server startup, native Strapi/database, SMTP, WAN, and production infrastructure.
The post-response grid metric additionally includes module loading and whole-page hydration, not isolated grid CPU.

| Initial local probe                         | Samples | Mean (ms) | Median (ms) | p95 (ms) | Maximum (ms) |
| ------------------------------------------- | ------- | --------- | ----------- | -------- | ------------ |
| 200-booking overview navigation             | 20      | 572.4     | 551.2       | 707.6    | 739.0        |
| 150-booking / 450-pair grid, after response | 20      | 503.6     | 466.3       | 693.7    | 749.7        |
| 200-booking / 600-pair grid, after response | 20      | 498.5     | 482.4       | 632.5    | 689.9        |
| Native assignment HTTP request              | 20      | 47.7      | 43.8        | 47.4     | 138.2        |
| Native 50-booking HTTP batch                | 10      | 856.0     | 810.4       | 1242.0   | 1242.0       |

p95 uses the nearest-rank method; even-sized medians average the middle two samples.
The overview stays below the local 2-second bound; the broader grid probe exceeds 500 milliseconds in its tail and does not establish the grid-render acceptance criterion.
The native backend probe includes HTTP routing, JWT/role/grants, SQLite transactions/history/sanitization, canonical rendering, and sent-flag writes; one warmup precedes each metric.
Assignment excludes debounce and SvelteKit actions; batch transport is a zero-latency deterministic double, not SMTP.
All backend samples stay below their local 300-ms/5-second bounds; one permitted bind/connection and normal fixture cleanup are verified.
Frontend cleanup also completes normally.
The separate warm-client supplement uses the corrected real admin-home assignment link and final rebuilt artifact, returning through browser history between samples.
It retains the same Document, requires zero measured script requests, and measures the exact assignment data-fetch Resource Timing `responseEnd` to the existing inventory/layout readiness timestamp plus two frames.
This interval includes remaining parsing, rendering, inventory validation and automation delay; it excludes initial document/module loading and is not isolated grid CPU.

| Warm-client grid supplement | Samples | Mean (ms) | Median (ms) | p95 (ms) | Maximum (ms) |
| --------------------------- | ------- | --------- | ----------- | -------- | ------------ |
| 150 bookings / 450 pairs    | 20      | 179.5     | 168.3       | 257.2    | 304.3        |
| 200 bookings / 600 pairs    | 20      | 211.5     | 206.3       | 272.5    | 293.6        |

All 40 supplemental samples stay below 500 milliseconds; the runner succeeds and reports completed cleanup.
The first supplemental preflight produced no timings because an additional unbounded Playwright completion wait stalled until cancellation.
Removing only that redundant wait leaves the exact completed Resource Timing proof, timestamps, metric and all guards unchanged; static checks and independent recheck pass before the successful rerun.
The underlying completion-event/transport cause remains unproven.
The original broader results and report remain unchanged; these warm-client results do not turn their tail misses into passes or establish production performance.
Production performance remains unverified.

Rehearse the actual `main` source/configuration transition against a disposable database, not only the two relation declaration changes.
Preserve domain, component, join, configuration, and existing authentication records; inspect actual SQLite schema objects and integrity as well as generated metadata.
Keep the baseline inputs inert until the isolated harness compiles them with the same installed Strapi version, synthetic secrets, deterministic email transport, and external-effect guards.
Do not duplicate baseline production implementations in committed fixtures or require repository-history tools in ordinary CI test runs.
Retain existing secrets, database/upload storage, and previous application artifacts in the release procedure.
Document expected human reauthentication after the native session-mode transition and explicit verification of existing role grants.
Do not assume production uses Compose paths or that successful SQLite tests prove PostgreSQL startup, locking, or concurrency.
The actual-source SQLite rehearsal passes caller verification and independent review with no findings.
All 55 SQLite tables and physical schema objects survive baseline restart, closed database handoff, and latest startup/restart; only four explicitly checked stored source-schema relation strings change.
Representative components/joins, configuration/templates, incomplete and detached records, users/password hashes/roles/grants, API tokens, and native session records are preserved.
Post-upgrade assignment/history writes and native session restart persistence pass.
The final actual-main rehearsal passes again after application registration changes; the backend regression passes 338 tests at 100% configured coverage after approved scaffold retirement.
Ordinary CI tests do not run the explicit baseline-dependent rehearsal implicitly; rerun it if backend implementation changes before rollout.

Release handoff stays user-owned:

1. Review and push the working-copy changes; inspect the required frontend checks and image builds in hosted CI.
2. Retain the previous application artifacts and back up PostgreSQL, uploads, and deployment configuration using the [database guide](../backend/database/README.md); rehearse on a restored copy before production writes.
3. Configure the Node frontend on port 3000, separate server/browser API origins, external HTTPS `ORIGIN`, and a trusted sanitizing proxy using the [frontend guide](../frontend/README.md#build-locally).
4. Verify existing Users & Permissions users, `type: admin` role grants, native-session login/logout, and public-booking access without broadening public permissions.
5. Smoke-test preserved booking/assignment/history data, customization/recovery, browser-zone preview, and controlled email delivery; inspect SMTP/provider output before treating delivery as verified.
6. Monitor authentication failures, actionable save errors, and uncertain-delivery outcomes; investigate sent status before resend, never replay an interrupted batch automatically.
7. On failed preservation or rollout, stop writes and restore matching database/uploads/application artifacts together before reopening, following the database guide's rollback prerequisites.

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

### Authentication and time-zone contracts

Each phase applies the same authentication policy to its own protected entrypoints: fail closed before accessing protected data, return 401 for missing/expired/invalid sessions and 403 for authenticated non-admins on direct actions, and redirect unauthenticated page navigation to login.
Login is public; native authentication creates an upstream session, then the application verifies the role before issuing frontend cookies.
Rejected or failed verification cleans up that new upstream session; logout idempotently clears frontend credentials even when backend authentication cannot be restored.
Missing or expired access tokens alone do not end a session when a valid refresh session can renew them; return 401 only when authentication cannot be restored under the native session policy.
Keep access/refresh tokens in frontend-origin HttpOnly cookies and server-owned requests, never page data, JavaScript-readable storage, or logs.
In production, use HTTPS and Secure, host-only, SameSite=Strict cookies, preferably with the `__Host-` prefix, `Path=/`, and no Domain attribute; preserve SvelteKit's CSRF/origin protections on state-changing operations.
HttpOnly prevents JavaScript from reading cookies; it does not make the application XSS-proof or replace server-side authorization.
No phase relies on another route's layout load to authorize its own operation.

| State                                                              | Owner and lifetime                                                                                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Access and refresh token cookies                                   | Browser cookie jar; HttpOnly and managed by SvelteKit responses; expiry bounded by the native token/session limits.             |
| Session identity, refresh rotation, expiry, and revocation records | Strapi's persistent native session store in the backend database.                                                               |
| Credentials and verified user for the current request              | SvelteKit request-local variables/locals only; no persistent session database, disk files, or process-global credential cache.  |
| Displayed signed-in state                                          | Sanitized server-supplied user/status in the UI; not an authorization source.                                                   |
| Booking, assignment, and selection data during SSR                 | Request-supplied page data; mutable interaction state belongs to component/context instances, never module-global admin stores. |
| Unsynced customization edits                                       | Per-account browser draft backup defined in Phase 3; never an authentication credential store.                                  |

Approved native lifetimes: access-token validity of 10 minutes (600 seconds), refresh-idle expiry of 24 hours (86,400 seconds), and absolute refresh-family expiry of 7 days (604,800 seconds) from login.
The cookie lifetime must not exceed its backing token's validity; refresh cookies must also be bounded by the original refresh-family deadline.
Rotation must preserve the original absolute refresh-family deadline.
After native login or refresh, read the verified current session's `loginAt` from the native session listing and cap the refresh cookie at the earlier of its token expiry and `loginAt` plus 7 days.
Fail closed if that current-session metadata is missing or invalid; do not create frontend persistence to replace it.
The pinned native refresh JWT's `exp` can extend beyond the family deadline even though native database validation still enforces that deadline.
Native access tokens are independently valid until their own expiry, including for up to 10 minutes after refresh-session expiry or revocation.
Idle activity means successful refresh-token rotation, not continuous browser activity; do not add background refresh heartbeats solely to prevent expiry.
If displaying native session metadata, distinguish login time and last refresh activity from continuous user presence; no online-user tracker or session-management screen is required.
Logout clears browser credentials even if native revocation fails, while surfacing and logging that failure without exposing tokens.
Generate a unique native `deviceId` for each login, so the device group represents that login rather than all logins on a physical device.
Use native `POST /api/auth/logout` only with an explicit, identified `deviceId`; never use its all-user or missing-identity fallback.
For login rejection, use the server-generated ID supplied to that native login.
For later logout, resolve the current group through verified native session facilities, not an unverified token payload or request-body identity.
The pinned native logout controller swallows revocation errors; its `{ ok: true }` response is not proof of revocation.
Verify cleanup through the native session listing when possible, and report failed or unconfirmed cleanup rather than claiming success.
If current-login identity cannot be established, clear frontend cookies and report that backend revocation could not be confirmed.
Native concurrent refresh may reject one request or create separate active child records; no race-free rotation, immediate access-token revocation, or atomic logout-versus-refresh guarantee is claimed.
Device-scoped logout targets that login's records without intentionally revoking unrelated logins, but does not replace those native concurrency limitations.
API tokens remain least-privilege service credentials for programmatic access, not a shared identity for human admin actions; existing public-booking token behavior is unchanged.

Native behavior is a compatibility gate, not a claim about the current runtime configuration.
Use the current [Strapi session documentation](https://docs.strapi.io/cms/features/users-permissions/rest-api#session-management), [SvelteKit authentication guidance](https://svelte.dev/docs/kit/auth), and [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) when validating the pinned implementation.
If behavior outside these approved native limitations is unavailable, stop rather than introduce custom authentication, a compatibility wrapper, an upgrade, or custom persistence.

Use the browser's current IANA time zone, obtained from its date/time formatter, for admin display, grouping, preview, and delivery rendering.
Include that zone as `timeZone` in preview and send requests; validate it on the server and reject missing or invalid values rather than silently using the server's local zone.
At dispatch, use the zone captured for the reviewed preview; a changed browser zone requires refreshing that preview before sending.
Stored timestamps remain unchanged instants; public-booking presentation and its completed verification remain unchanged.
Short versus long German labels may differ by UI purpose, but the displayed day and time must agree for the same slot and zone.

### Verification policy

Maintain the implemented request and data-flow diagram in `docs/admin-booking-management.md` as each phase changes the workflow.
Use repository test commands from the frontend/backend guides; never lower coverage, conditionally skip meaningful assertions, or recapture screenshots to hide failures.

Retain the existing per-file coverage floors of 90% lines/statements, 85% functions, and 88% branches, preserving any stricter existing gates.
Every admin production file changed by this work must meet at least 90% branch coverage, verified within its phase.

The approved frontend coverage workflow uses the existing Vitest provider and blob reporter, with one browser execution and one Node/SSR execution.
Browser collection measures Svelte components and browser/shared logic; Node collection measures server/shared logic without Svelte component counters.
Merge those collected reports using standard Vitest report-only merging, without executing the tests again.
Shared logic retains coverage credit from either environment; each Svelte component has browser-owned coverage while its SSR behavioral tests still execute.
The public `derivedStores.svelte.ts` and `optionsStore.svelte.ts` reactive stores also have browser-owned coverage: their behavior is exercised by browser suites, and unexecuted Node transforms add duplicate initializer statements.
Keep these stores in the final inventory and preserve all existing tests; other shared rune modules retain cross-environment credit.
Every previously required source file, including changed admin route files, must retain a final coverage gate; do not omit uncovered files from the inventory.
Keep collectors' generated outputs separate and prevent stale blobs from satisfying the final gate.
The normal unit/CI command must fail on a collection/test error or a final threshold violation; do not require partial collectors to satisfy final cross-environment thresholds before merging.
Keep existing tests, assertions, dependencies, screenshot baselines, and the FU-001 exception unchanged by this configuration-only step.

### Sibling map

| Changed family member                                       | Existing sibling                                                                                | Required match and intended difference                                                                                                                                                                                                             |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin route-planning and full status                        | Public `derivedStores.svelte.ts`, `stepNavigation.ts`, and booking validation                   | Preserve the distinct route-planning/full predicates and looser save validation specified in Phase 1; only admin labels differ.                                                                                                                    |
| Email completeness warnings                                 | Phase 1 completion predicates                                                                   | Same field-level requirements; warnings explain missing values instead of presenting a dashboard status.                                                                                                                                           |
| Protected dashboard, assignment, preview, and send requests | Admin login/session verification                                                                | Same verified role, server-owned JWT, and fail-closed policy; each phase owns authorization of its entrypoints. Login is public and logout clears sessions idempotently by design.                                                                 |
| Native session lifecycle and UI status                      | Strapi Users & Permissions refresh-session endpoints and SvelteKit request-local authentication | Strapi owns durable sessions; SvelteKit owns frontend cookies and refresh/logout forwarding. UI status is derived, not a second session authority.                                                                                                 |
| Admin login rejection cleanup                               | Native local login and frontend role verification                                               | Native login creates its session before custom-admin verification; rejection attempts scoped cleanup without issuing frontend cookies and reports failed or unconfirmed cleanup.                                                                   |
| Current-login logout and rejected-login cleanup             | Native device-scoped logout and session-listing endpoints                                       | Use a unique device group per login, explicit scope, and best-effort verification; report swallowed or unconfirmed failures and accept native access-token validity and concurrency limitations.                                                   |
| Admin SSR and interactive state                             | Dashboard page props, assignment initialization, public `onMount` initialization                | Admin SSR uses request data and component/context-owned state; public browser-mounted initialization stays unchanged.                                                                                                                              |
| Admin server configuration                                  | Server-only API configuration and browser-owned runtime configuration                           | Read explicit internal configuration per call; public page data contains only external settings, and admin authentication uses the verified user JWT.                                                                                              |
| Inventory normalization and pagination                      | Public `bookingApi.loadTimeSlots` and `normalizeTimeSlots`                                      | Share identity/order/pagination rules where applicable; public-only reservation credits do not apply to final assignments.                                                                                                                         |
| Final-assignment relations                                  | Booking preference and booking-confirmation relations                                           | Preferences remain many-to-many; confirmations are many-to-one toward slots and one-to-one toward bookings, reflecting one final assignment per booking.                                                                                           |
| Assignment history                                          | Public booking create/update and `addHistoryEntry`                                              | Same history collection, snapshot/change representation, and booking identity; admin changes add actor/before/after metadata and transactionally commit history with mutation. History entries are many-to-one toward booking.                     |
| Customization autosave                                      | Assignment autosave and confirmed-change handling                                               | Same approval, version-aware persistence, rollback, and sent-flag rules; customization additionally backs up unsynced field drafts because accidental navigation/connection loss must not discard edits.                                           |
| Autosave scheduling and flush completion                    | `autoSave.svelte.ts` assignment scheduler                                                       | Preserve Phase 2 identity-aware pending tracking and failure-propagating flush; Phase 3 generalizes payload plumbing for customization, not domain persistence rules.                                                                              |
| Admin date grouping and rendering                           | Public `dateFormat.ts`, `TimeSlotStep`, and backend confirmation formatters                     | Use explicit browser-local IANA zone for admin/server email consistency; preserve public behavior. Label length may differ, not the represented instant/day.                                                                                       |
| Confirmation content preparation and delivery               | Verification-email pipeline, `ParameterReplacer.ts`, HTML/Markdown renderers                    | Share matching template, link-normalization, escaping, wrapper, and formatting responsibilities; confirmation-specific parameters and separate dispatch effects are intentional.                                                                   |
| Safe browser preview                                        | `RichText.svelte` and `getSafeRichTextUrl`                                                      | Same untrusted-text and URL safety principles; generated email HTML requires isolated rendering rather than the public component's text-node presentation.                                                                                         |
| Preview and dispatch freshness                              | Shared confirmation renderer and send service's live data reads                                 | Equal inputs render equally, but informational preview does not bind dispatch to a snapshot; current saved data wins to preserve last-write-wins.                                                                                                  |
| Admin HTTP/browser fixtures                                 | Public HTTP-contract fixtures and scenario helpers                                              | Same deterministic scenarios, strict traffic checks, and cleanup; admin fixture configures server origin before startup and verifies private requests, not browser Origin/public-token assertions.                                                 |
| Uncertain delivery recovery                                 | Ordinary per-booking send failure/retry and browser dispatch transport                          | Preserve success/error reporting; post-SMTP persistence failure and lost dispatch responses share uncertainty handling because either may follow actual delivery. Reconcile available status; unresolved resend requires warning and confirmation. |

Existing siblings may contain defects; preserve intended behavior, not known inconsistencies.
Record and resolve any required contract differences before implementing them.

## Notes / risks / open questions

- Frozen-feature audits and all corrective source rechecks are complete, with no introduced open findings.
  Local regression, builds, SQLite rehearsal, supplemental grid timing and release-document reconciliation are complete; deployment and production-performance criteria remain open.
  The observed native-validation screenshot intermittency and first supplemental preflight failure remain disclosed in verification evidence.
- [x] Follow-up handoff complete: [FU-001–FU-005](follow-ups.md) own the deferred preview-isolation case and pre-existing dispatch, logging and HTTP-fixture findings; implementation remains open there.
- Complete work verifiable locally; do not run hosted CI, deploy, send real email, or write remote data as part of local completion.
  Production rollout requires a restored PostgreSQL rehearsal with representative records and matching application artifacts; see [database recovery and rehearsal guidance](../backend/database/README.md).
- Final canonical unit collection preserves all configured thresholds and source inventory under the [verification policy](#verification-policy); the complete browser rerun passes without source, baseline or tolerance changes.
- Verify runtime role grants and populated role data without broadening permissions to make tests pass.
  Native session behavior was checked against installed Strapi and database doubles; deployed-session and real-database behavior remain unverified.
- Email tests use deterministic transport doubles; actual SMTP delivery remains unverified.
- The user approved the `better-sqlite3` test driver and its reviewed, unsandboxed native execution scope; see the [independent report](../security-reviews/better-sqlite3-13.2.0-2026-11-15.md).
  Integration tests use synthetic configuration, disposable SQLite data, external-effect guards, and per-run cleanup; application guards are not an OS sandbox.
  SQLite results do not establish PostgreSQL locking, concurrency, or deployment migration behavior.
- Existing user decisions and accepted limitations are incorporated into the authentication, assignment, preview, and dispatch contracts above.
  MFA/SSO, new public APIs, persisted schema changes, dependencies, or integrations require a separate scope decision.
