# Route planning and team assignment

## Rationale

Help administrators plan nearby visits across several villages with roughly two to five teams per day.
Keep addresses, appointment adjustments and each team's resulting route visible in one workflow.

The agreed approach extends the grid instead of introducing a visit-list/timetable replacement or a separate team-allocation step.
Public preference booking keeps its existing capacity rules; administrators may exceed capacity and approve scheduling exceptions.
Phase 6 extends the completed Phase 0–5 release with advisory conflict review and unfinished-work lists.
Existing admin capacity limits and safeguards remain in place.
The approved follow-up plans own the current [compact interface](0016-compact-admin-planning-release.md), [per-slot capacity and explicit overrides](0017-per-slot-admin-capacity.md) and [Details/notes alignment](0019-stable-booking-details-position.md).
They supersede conflicting presentation and capacity wording below; Phase 6 extends that direction rather than restoring the earlier interface or introducing unconditional uncapped assignment.
[Team Markdown handoff](0015-team-markdown-handoff.md) is a separate, deferred feature, not required for the planning release.
This plan supersedes the mail-zone, final-assignment capacity and free-text override-editor requirements in [the existing specification](05-SPEC-admin-booking-management.md), not its unrelated contracts.

## Concept overview / diagram

```mermaid
flowchart TB
    Config["DB email time zone<br>default Europe/Berlin"]
    Browser["Browser device zone<br>UI dates and local input"]
    Notice["Non-blocking zone notice"]
    PublicReads["Public Config and slot reads"]
    Public["Public booking dates<br>and slot grouping"]
    Reads["Protected booking, slot<br>and daily team reads"]
    Saved["Canonical saved confirmations"]
    Edits["Completed input patches<br>and conflict-group locks"]
    Schedules["Saved allocation views"]
    Grid["Existing day/slot grid<br>with full addresses"]
    Teams["Daily team summaries<br>and expanded schedules"]
    Queue["Immediate partial saves<br>one request per booking"]
    Actions["Authenticated server actions"]
    Mutation["Transactional assignment<br>and booking history"]
    Store["Existing confirmations<br>plus named daily teams"]
    Contract["Shared date/allocation rules"]
    Mail["Canonical preview<br>and email rendering"]
    Config --> Reads
    Config --> Mail
    Config --> Notice
    Browser --> Notice
    Browser --> Public
    Browser --> Edits
    Browser --> Schedules
    Notice --> Public
    Notice --> Grid
    Config --> PublicReads
    PublicReads --> Public
    Reads --> Saved
    Saved --> Schedules
    Contract --> Schedules
    Schedules --> Grid
    Schedules --> Teams
    Grid --> Edits
    Edits --> Queue
    Queue --> Actions
    Actions --> Mutation
    Mutation --> Store
    Mutation -->|Resolved fields| Actions
    Actions -->|Acknowledgment| Saved
    Store --> Reads
    Contract --> Mutation
    Contract --> Mail
    Store --> Mail
```

The assigned slot remains the original scheduling reference.
A team's calendar day and the edited clock time can produce a different effective appointment, stored in the existing override field after its nullable-datetime conversion.
Public booking and admin display/input use the browser's device timezone; Config's IANA zone governs emails only.
Browser-composed appointment edits are serialized as UTC timestamps before protected writes; the backend never reinterprets local clock strings.
Completed edits save partial patches immediately, with conflicting controls briefly locked and independent edits serialized per booking.
Saved confirmations drive the grid and team schedules; protected server actions forward intent, and Strapi owns persistence and audit.

## Implementation phases

### Phase 0: Datetime override and dependent email UI

Goal: The existing email workflow edits and renders a real appointment datetime, independently of later planning changes.

#### Acceptance criteria (AC)

- [x] `booking-confirmation.assigned_time_slot_overwrite` changes from string to optional `datetime` on the existing field; generated backend types and dependent frontend types match.
- [x] The schema transition maps missing/empty overrides to database `NULL`, preserves valid timestamp instants and all unrelated booking, relation, sent-status and history data across startup/restart.
- [x] Unexpected nonempty free text stops the transition with actionable record identification rather than being interpreted or deleted.
- [x] `EmailCustomizer.svelte` replaces the override text input with native `datetime-local`; an unset override falls back to the assigned slot, and clearing restores that slot.
- [x] Picker edits serialize valid local calendar fields to canonical UTC ISO timestamps; normal browser DST handling is accepted, and loading/focusing an editor never writes data.
- [x] Confirmation saves and preview/send customization validation accept a timestamp or explicit `null` for the override; omitted fields retain saved values, and an empty picker is translated to `null` before a request.
- [x] Invalid submitted timestamps are rejected, and malformed loaded values produce an actionable error rather than raw text or a silent slot fallback.
- [x] Preview, delivery and dependent portal labels format override timestamps as German full weekday, zero-padded date including year and 24-hour time; the effective-time and override-only placeholders agree, while the original-slot placeholder keeps its meaning.
- [x] Directly dependent response parsing, draft serialization/recovery and fixtures use the nullable timestamp contract; invalid recovered text stays deferred with an actionable error instead of being replayed.
- [x] Existing save scheduling, authorization, transaction/history, sent-change approval/reset, preview and delivery safeguards remain in place.
- [x] Focused tests cover schema transition/restart, picker save/reload/clear, omitted versus null patches, invalid input, save failure, no-op behavior, recovered drafts and matching preview/delivery without raw ISO text.
- [x] API examples, `docs/template-placeholders.md` and database schema documentation describe the new field and clearing contract; complete checks and commit this phase before later work.

#### Technical details

Keep this phase limited to the schema conversion and its immediate consumers.
Use the existing email save pipeline and explicit browser-zone preview/send contract; DB-configured mail timezone arrives in Phase 1.
Do not add assignment time controls, change autosave timing, refactor email state ownership or introduce team/export machinery here.

The portal has not been used, so natural-language compatibility is unnecessary.
Check existing values before changing the column type and follow the repository's migration conventions only where needed for safe conversion.
Follow the [development database verification policy](../DEVELOPMENT.md#use-sqlite-for-development-verification) for transition/restart checks and deferred PostgreSQL verification.
Preserve timestamp instants rather than requiring unchanged database string spelling after a datetime round trip.

Create a focused appointment subpath in the existing private `shared/booking-completion` package for timestamp validation and formatting, following its CommonJS/declaration/export pattern.
Reuse it in backend customization/assignment validation, email rendering and the directly dependent frontend labels.
Browser-only input helpers use native local `Date` construction and `toISOString()`; server code receives explicit instants, never timezone-less input strings.
Keep the existing default-slot rendering format and customized templates unchanged.
Timestamp input uses native millisecond precision; reject finer precision rather than silently truncate it.
Update `BookingSelector.svelte` and `EmailPreview.svelte` alongside the picker so no immediate consumer exposes the new timestamp as text.

Native checks used a disposable real Strapi/CMS instance, synthetic SQLite data and the frontend at `http://localhost:3000`.
Browser checks verified slot assignment, datetime save/reload/clear, restored original-slot preview and a native picker without horizontal overflow at 375 px.
Canonical preview and the confirmation sent through Nodemailer's JSON transport both contained the formatted appointment without raw ISO text.
Mailhog was unavailable; JSON capture verifies the application dispatch path, not SMTP delivery.
Final checks passed: backend 520 tests with coverage, frontend 2,609 tests with coverage, isolated contact screenshot and full E2E 469 passed with 5 existing skips.
Formatting, lint, typecheck, production builds and independent backend/frontend reviews passed; active screenshot baselines are unchanged.

### Phase 1: Email timezone and browser mismatch notice

Goal: Emails use a configured timezone while browser-local pages clearly identify a differing device timezone.

#### Acceptance criteria (AC)

- [x] Config gains required `time_zone` as a native Strapi enumeration with the 20 values below, defaulting to `Europe/Berlin`; the existing Config screen uses Strapi's built-in field.
- [x] Existing Config rows receive the schema default only when the value is missing; valid configured values and all existing UTC timestamps remain unchanged on startup/restart.
- [x] Content Manager and direct Config writes enforce the schema enum; email operations report actionable errors for missing, unlisted or runtime-unsupported configuration rather than silently use another zone.
- [x] Public Config loading and the whitelisted authenticated Config projection expose `time_zone`; state remains request/instance-owned rather than a process-global mutable formatting setting.
- [x] Public booking and admin slot labels/grouping, summaries, dates and inputs retain browser-local behavior; changing the email timezone does not change their stored timestamps or reinterpret displayed appointments.
- [x] Both public booking and authenticated admin pages show one concise non-blocking notice when the detected browser timezone identifier differs from the configured email timezone, naming both zones.
- [x] The notice appears after browser/config data is known, without guessing during SSR; a mismatch does not disable editing, booking, preview or sending.
- [x] Preview and delivery use the DB-configured zone; existing explicit `timeZone` request fields must match it and cannot override Config.
- [x] The rendered email preview uses the configured mail timezone while surrounding portal dates remain browser-local; review/send guards compare the mail zone rather than requiring the browser zone to match.
- [x] A stale mail-zone request requires refreshed data/preview before dispatch; changing Config affects email formatting, never saved instants or team calendar labels.
- [x] Absolute deadline comparisons retain their instant-based behavior, and SSR retains existing browser-zone-neutral presentation; when browser-zone detection is unavailable, deadline dates show an actionable neutral message without changing countdowns, status or permissions.
- [x] Tests verify matching/mismatching-zone notices in both page families, continued operation despite a mismatch, configured-zone email formatting, enum/default validation and preserved timestamps with different browser/server zones.
- [x] Native Config Content Manager save/reload and backend/admin builds verify the enum field and persisted value against the installed Strapi version.

#### Technical details

Define the enum and default in the Config schema; provisioning and any application membership checks reuse that schema rather than a second zone list.
Use this curated 20-zone set, not a popularity ranking:

```text
UTC
Europe/Berlin
Europe/London
Europe/Paris
Europe/Madrid
Europe/Rome
Europe/Athens
Europe/Istanbul
America/New_York
America/Chicago
America/Denver
America/Los_Angeles
America/Sao_Paulo
Africa/Johannesburg
Asia/Dubai
Asia/Kolkata
Asia/Bangkok
Asia/Shanghai
Asia/Tokyo
Australia/Sydney
```

The enum restricts the configured email zone, not the browser's detected zone or the later export display zone.
Reuse existing named-zone runtime validation for formatting; reject unsupported configuration rather than substitute a zone.

Reuse `loadConfig`/the options store and `readAdminConfig` for configuration ownership.
Use one small notice component from the public-booking and authenticated-admin boundaries, receiving their existing loaded Config value; do not fetch Config again just for the notice.
Compare zone identifiers, not just their current UTC offsets; add no blocking mismatch policy.
Leave the existing public/admin browser-local formatting and grouping helpers in place.
If browser-zone detection is unavailable, deadline cards show a timezone-unavailable/reload message instead of formatting in a guessed zone.
Countdowns and deadline gates still use the stored UTC instant; this fallback does not substitute Berlin, UTC or the mail zone.
Retain preview/send's explicit-zone wire shape, but source it from Config and check it against the current DB value before rendering/transport.
Update the API reference, mail-zone architecture contract and `docs/template-placeholders.md` while preserving the browser-local UI contract.

Native Content Manager checks verified all 20 choices and a saved/reloaded `America/New_York` value.
With a UTC browser, the live portal retained browser-local inputs/details and one non-blocking notice while preview and approved JSON-transport dispatch used New York time.
The public notice remained usable without horizontal overflow at 375 px.
Historical SQLite upgrade/restart checks preserved complete domain and unrelated auth snapshots, accounting only for the Config schema/default and native replacements of its three Content Manager field grants.
Final checks passed: backend 550 tests with coverage; frontend 2,636 tests with coverage; full E2E 481 passed with 5 existing skips.
The Chromium native-validation screenshot passed unchanged after closing the MCP browser, then the full rerun passed; active baselines are unchanged.
Formatting, lint, typecheck, builds and independent backend/frontend reviews passed with no open findings.
PostgreSQL preservation, real SMTP delivery and unavailable security scanners remain unverified.

### Phase 2: Location-aware slot assignment

Goal: Administrators can compare addresses and deliberately schedule exceptions in the existing grid.

#### Acceptance criteria (AC)

- [x] Slot rows show the existing null-safe family name and full available address, with missing address parts clearly indicated.
- [x] A notes-present cue and read-only booking-details disclosure expose preferences and all parent-entered visit information during planning, before export.
- [x] Read-only details remain accessible before the planning deadline; the existing warning stays visible and assignment controls remain disabled with their handler/server gates intact.
- [x] Within each slot, visits sort by village, street and natural house-number order, with stable name/document-ID tie-breaking.
- [x] Browser-local day grouping, chronological slot order, shared desktop slot rows, mobile day-major layout and cross-slot family highlighting match their mapped siblings.
- [x] An explicit per-booking slot chooser offers all existing slots and marks family preferences; assigning outside a nonempty preference set requires approval before staging a save.
- [x] A booking assigned outside its preferences remains visible in its assigned slot and its original preference slots; all copies share one assignment state.
- [x] Bookings without preferred slots appear in an initially collapsed supplementary section with names, addresses and the same explicit slot-assignment controls; scheduled ones also appear in their assigned slot.
- [x] The supplementary section is not the main workflow, and leaving its bookings unassigned is supported; the page distinguishes these cases from remaining preferred-slot work.
- [x] Compact unique-booking counts distinguish preferred-slot work remaining, all optional no-preference bookings with their unassigned subset, and flagged assignments, with jump/reveal actions within the existing grid.
- [x] The admin overview assignment hint follows the same required-versus-optional distinction instead of treating unassigned no-preference bookings as required work.
- [x] Existing deadline, autosave, retry, pending-navigation and already-sent-confirmation safeguards match their mapped siblings.
- [x] Existing grid tests establish the baseline; behavioral coverage verifies details access, unique counts/reveal, address ordering, repeated booking identity, out-of-preference approval/cancellation and supplementary bookings before/after assignment and unassignment.

#### Technical details

Extend `TimeSlotGrid.svelte`, `TimeSlotCell.svelte` and `BookingCheckboxGroup.svelte` under `frontend/src/lib/components/admin/`.
Addresses are already present in `AdminBooking.location` through `readAdminBookings`; do not introduce another booking fetch.
The existing `getBookingsForSlot` preference-only membership must include the current assignment without duplicating a booking within a slot.
Use one page-owned read-only details panel instead of repeating all parent information in each slot copy; it does not edit family data.
The deadline gate must distinguish read-only disclosure from mutations instead of disabling the whole grid.
Pass the page's existing edit permission to assignment controls; do not change when assignment becomes available.
Families without preferred slots have no preference to violate, so assigning them requires no preference-exception approval or warning.
Existing already-sent confirmation approval still applies.
At this phase, flagged assignments are those outside a nonempty family preference set; derive this cue from the assignment rather than storing a new status.

Native browser checks against synthetic Strapi verified geographic address order, exception approval/cancellation, repeated-row identity, optional assignment/unassignment and persistence through reload.
At 375 px, read-only parent details had no editable inputs or horizontal overflow; removing a focused assigned-only row revealed and focused its surviving optional control.
At 1440 px, desktop day columns retained aligned slot rows.
The overview separated completed preferred work from optional unassigned bookings.
Final checks passed: frontend 2,676 tests with coverage and full E2E 484 passed with 5 existing skips.
Formatting, lint, typecheck, production build and independent source/test reviews passed with no open findings; active screenshot baselines are unchanged.

### Phase 3: Assignment-time editing, immediate saves and confirmation follow-up

Goal: Administrators can adjust assignment times with immediate partial saves and see required family-confirmation follow-up.

#### Acceptance criteria (AC)

- [x] Assignment adds a time-only input using Phase 0's timestamp contract; it displays the override or assigned slot start in the browser's device timezone.
- [x] Returning either editor to the original slot's browser-local date/minute clears the override with `null`; seconds/milliseconds do not prevent clearing.
- [x] Explicit slot unassignment clears its override atomically; contradictory clear-slot/nonempty-override patches are rejected without writes or history.
- [x] With no assigned slot, appointment editing is unavailable; loading a record never rewrites stored data.
- [x] Assignment selections and completed time edits, and completed email customization edits, submit changed fields without the current deliberate two-second debounce; incomplete keystrokes do not trigger requests.
- [x] Slot and appointment-time controls form one scheduling conflict group per booking, extended with team controls in Phase 5; a queued/running edit or its approval locks that group across every repeated grid copy.
- [x] An unrelated hint input remains editable during a scheduling save, and other bookings remain editable; at most one write per booking is in flight, with independent completed changes queued immediately behind it.
- [x] Both protected save actions return resolved confirmation fields; successful responses update one saved confirmation, leave queued/unfinished independent inputs intact and acknowledge only the attempted work.
- [x] Retire the superseded optimistic assignment store and its two dedicated tests after assignment-page regressions verify authoritative saved-state behavior and instance isolation.
- [x] Failed writes retain explicit unsaved input/error feedback with retry or restore-saved-value actions; navigation guards retain pending/failed work, and no failed save is reported as saved.
- [x] Every grid copy shows the effective full appointment date/time and labels the original slot reference when different; reassignment feedback shows before/after values and whether the override is retained.
- [x] Default confirmation content explains approximate planned arrival without displaying visit duration; populated customized templates are preserved and require an operator wording check before release.
- [x] `docs/template-placeholders.md` describes approximate-arrival guidance while retaining Phase 0's original-slot versus effective-appointment distinction.
- [x] Confirmation-visible changes retain approval and successful-write sent-flag reset; unchanged values, cancellation and failed writes retain the sent flag and history semantics.
- [x] Before changing a currently sent confirmation, approval explains the family-visible consequence and need for an updated confirmation; after a successful change, the affected booking shows confirmation-pending feedback and an action into the existing email workflow.
- [x] Pending indicators/counts persist through reload by reusing `isReadyForConfirmation` and the current sent flag; they distinguish bookings needing a slot before confirmation without claiming to distinguish first sends from resends.
- [x] The follow-up action makes the affected booking visible in the protected email workflow without sending automatically or bypassing preview, current eligibility, failed-save guards or uncertain-delivery handling.
- [x] Email customization keeps account-scoped draft recovery and latest-edit acknowledgment; assignment keeps its existing pending-navigation boundary.
- [x] Fresh and recovered override edits use the same candidate validation before staging; invalid or approval-requiring recovered fields remain deferred for explicit review against current data.
- [x] Behavioral coverage exercises immediate submission, scheduling-group locks across repeated rows, an independent hint edit during a save, ordered patches without lost fields, authoritative cleanup, failure/retry/restore, time reset, recovered drafts and pending-confirmation navigation.

#### Technical details

Assignment time edits retain the current effective calendar day; email customization can explicitly change both date and time.
Inputs and reset comparisons use browser-local date/minute precision; chronological ordering and overlap use the corresponding UTC minutes.
Unchanged slot selection reuses its existing UTC instant.
Explicit edits serialize minute precision, except that restoring the original displayed date/minute clears the override and falls back to the exact original slot timestamp.
Do not extract a shared editor component: the two input controls have different responsibilities.

Use one acknowledged confirmation per booking as the assignment source of truth; derive slot maps, appointment summaries and later team schedules from it.
Removal of `assignmentStore.svelte.ts` and its two store-specific tests is approved; retain and adapt the assignment-page behavioral coverage.
Keep unfinished/queued input separate from saved state and label it as unsaved; schedules update after the authoritative save response.
Follow the cross-phase saving contract below.

Extend Phase 0's appointment helper with the field transitions needed here; Phase 5 adds team transitions when introduced.
Reuse those rules for candidate feedback and backend cleanup without maintaining a live optimistic allocation overlay.
Send only changed fields, including a browser-composed UTC appointment when the same action needs it; backend cleanup returns in the saved response rather than a second client write.
Save acknowledgments include the resolved assigned slot's document identity, start and end, alongside override, hint and sent status, so consumers can update the saved confirmation without another read or guessing slot dates.
Contradictory combined patches fail rather than silently discard an edited value.

Reuse `backend/src/utils/ConfirmationEmail.ts`'s canonical renderer and update the localized defaults in `backend/src/locales/de.json`.
Do not overwrite populated templates during startup.
Reuse `isReadyForConfirmation` for pending work rather than add resend history or another status store.
The per-booking follow-up action links to `/admin/send-emails?bookingId=<documentId>`; that page focuses the current authorized booking and handles missing/unavailable targets explicitly.
The query does not select recipients or authorize dispatch.
The assignment-page link opens email selection and highlights the booking; it does not change checkboxes.
Do not add a separate person-switching workflow for hypothetical query changes during later wizard steps.
After reload, the existing flag proves pending/sent status only, not whether any older email was delivered.

Native synthetic checks verified time save/reload, atomic slot/override cleanup, completed hint saves, sent-change approval/cancellation and original-slot restoration.
Canonical HTML/text preview and approved JSON-transport dispatch described approximate arrival in the configured New York zone while device-local inputs remained UTC.
The follow-up link focused the authorized booking without selecting recipients or triggering email operations; sent, slotless and unavailable targets retained their safeguards.
At 375 px, customization had no horizontal overflow and slotless appointment inputs remained disabled.
Runtime refresh preserved populated templates before a separate native-CMS synthetic fixture update; production template review remains an operator release check.
Final checks passed: backend 581 tests with coverage, frontend 2,800 tests with coverage, full E2E 544 passed with 5 existing skips.
Formatting, lint, typecheck, production builds and independent reviews passed with no open findings; active screenshot baselines are unchanged.
One E2E synchronization race was corrected by waiting for the required saved row membership before checking all appointment copies.
Real SMTP delivery, PostgreSQL rollout behavior and unavailable security scanners remain unverified.

### Phase 4: Named daily-team management

Goal: Administrators can create and manage named daily teams above the existing slot grid.

#### Acceptance criteria (AC)

- [x] Each date header has a team-creation button; compact team cards appear directly below it, before its slots.
- [x] Displayed days include both browser-local slot dates and saved team dates; a team-only date remains visible and manageable if a device-zone change moves its last slot elsewhere.
- [x] Creation uses an inline name field with a suggested available numbered name, Enter to create and Escape to cancel; team names can be edited inline.
- [x] A team belongs to one fixed calendar day; creation, rename and deletion persist through reload, with empty cards not disturbing aligned desktop slot rows or stacked mobile days.
- [x] Protected team actions/direct backend requests enforce admin identity, valid names/dates and the route-planning gate; public users, ordinary users and public API tokens cannot read or manage teams.
- [x] Completed team names save immediately; only the affected team's conflicting controls lock during a request, and dirty input, running operations and failures participate in existing retry/navigation/unload pending checks.
- [x] Team schema/types, complete paginated reads, portal grants and generated-GraphQL restrictions follow their mapped siblings.
- [x] Behavioral coverage verifies CRUD, cancellation, failed rename retention/retry, dirty-input navigation warnings, independent instances, team-only dates, restart preservation and authorization.

#### Technical details

Add a `team` collection with document identity, required nonblank `name` and required calendar `date`.
Use `GET/POST /api/teams`, `PUT/DELETE /api/teams/:documentId` and protected `createTeam`, `renameTeam`, `deleteTeam` actions on the assignment page.
Teams' dates are fixed after creation; allocation membership is added in Phase 5, not as unused schema or state in this phase.
Team access uses the protected REST endpoints; disable generated team GraphQL reads and mutations so they cannot bypass controller authorization or write gates.
Extract the existing backend admin-identity guard without behavior changes before the second controller consumes it.
Keep per-team saving/error/input state in the page; independent teams and bookings remain editable.
Retain failed input for retry or cancellation rather than treating a settled rejected request as saved work.
Update team API/provisioning/database documentation with the behavior delivered here.

SQLite backend checks passed: 630 tests with coverage, native type generation, typecheck and production build.
The standard coverage configuration includes the team controller and service without changing thresholds; both reached full coverage.
Frontend checks passed: 2,911 tests with coverage, including installed/canonical calendar validation and keyboard focus recovery.
Assignment E2E passed across all three projects, including scoped saves, day-only teams, timezone remount and responsive alignment.
Native CRUD checks verified Enter/Escape behavior, trimmed rename, fixed dates, reload, deletion, desktop alignment and 375 px day-major layout.
Runtime refresh preserved domain data, populated templates, credentials and existing sessions; an extra synthetic denial probe changed only token-use audit timestamps.
Independent reviews have no open findings; PostgreSQL-specific rollout behavior remains unverified.
The contact-validation screenshot now verifies native focus and validation before blur/refocus dismisses the transient popup; final focus, validation-message and no-write assertions remain.
The two affected Chromium baselines were visually reviewed and updated with approval; Firefox, application validation and shared screenshot behavior are unchanged.
Blur/refocus passed 18 normal and nine contended-CPU repeats across the three browser projects without a new sleep; delayed Escape remained unreliable and was rejected.
Independent test review has no open findings.
Final frontend build/lint/check passed; full E2E passed with 568 tests and five existing skips.

### Phase 5: Team allocation and chronological routes

Goal: Administrators can assign visits to daily teams and inspect their persisted chronological schedules.

Status: Complete; functional gates and independent review passed.
Deployment remains the user's responsibility; the Markdown handoff stays deferred.

#### Acceptance criteria (AC)

- [x] Existing slot checkboxes remain available; selecting a team directly in any booking's slot row atomically assigns that row's slot and the team, without requiring the checkbox first.
- [x] Each booking row has a labelled native team `<select>` beside the planned-time input; choosing a team assigns this row's slot, and the effective-appointment summary shows the current team.
- [x] Team options include visit counts and use `<optgroup>` calendar-day labels in chronological order; the current team is identified, and choosing that same team from another slot row still assigns the chosen row's slot.
- [x] Choosing a team saves the assignment immediately after required approval; cancellation leaves the slot/team/time unchanged, and keyboard, touch and focus behavior remain usable on desktop and stacked mobile rows.
- [x] The backend requires a resulting assigned slot for team membership; POST/PUT reject slotless team requests and contradictory explicit clear-slot/assign-team patches without writes or history.
- [x] Slot or team changes preserve the full effective appointment while the current persisted `confirmation_sent` flag is true, materializing an override when needed; a selected team's different day requires mismatch approval rather than moving that appointment.
- [x] When the current sent flag is false, slot or team changes discard the previous custom time and use the resulting slot's start clock on the selected team's day, or the slot's own date without a team; a different-day result requires warning approval.
- [x] Assignment time edits remain time-only and retain the current effective date; email customization can edit the date independently.
- [x] An email date/time edit outside the selected team's day requires approval and retains the team; the mismatch remains visible in its original team card with the visit's actual date.
- [x] One booking has at most one assigned team; clearing its slot clears its team and override.
- [x] Clearing only the team retains slot and override when the current persisted `confirmation_sent` flag is true; otherwise it retains the slot and clears the override.
- [x] Conditional team removal is available only when that booking has no pending, running or failed confirmation edits; its preserve/reset explanation uses acknowledged state.
- [x] Team removal locks both scheduling and hint edits for that booking through approval and its write because either can affect the sent flag; cancellation changes nothing, and failure offers explicit retry or restore without a page-wide lock.
- [x] The native team select offers removal with the applicable preserve/reset explanation; the full effective appointment remains visible.
- [x] Returning the assignment clock time to the slot's start clears the override only when its browser-local effective date/minute matches the slot; a different-day team still needs its date override.
- [x] Clearing a team/slot uses atomic patches and confirmation-visible-change safeguards; explicit override clearing in email customization retains the team and warns if the restored original appointment is on another day.
- [x] Re-selecting the same slot/team without a relation change does not reset a custom time; explicit appointment edits remain possible through the existing approval flow.
- [x] Team cards show counts and expandable chronological visits with effective date/time, family and full address; assigned no-preference bookings are included, and visits open the existing details panel.
- [x] Schedules start collapsed and allow several open together; successful saves re-sort the schedule, and reload reproduces saved date/minute order with stable name/document-ID ties.
- [x] Team-day mismatch compares the effective UTC appointment's browser-local date with the team's stored calendar label; a differing mail zone remains a notice, not an editing constraint.
- [x] Team-only changes with unchanged slot, appointment and family message are audited without an already-sent warning or sent-flag reset; family-visible changes retain the existing approval/reset behavior.
- [x] Internal team-only changes do not create a new confirmation-pending indication; any operation that actually resets sent status uses Phase 3's visible follow-up behavior.
- [x] Each grid copy includes its current team in the effective-appointment summary; responsive cards preserve desktop slot alignment and mobile editing.
- [x] Slot, team, override and related history changes commit atomically through the existing confirmation mutation owner; save failures retain explicit unsaved edits without acknowledging queued independent work.
- [x] Only empty teams can be deleted; deletion membership checks and assignment writes share the existing config-row transaction lock.
- [x] Assignment writes enforce admin identity and the route-planning gate; public booking writes and generated GraphQL operations cannot attach teams or bypass mutation rules.
- [x] Existing bookings retain all data and start without a team; generated typings, provisioning grants and representative schema/startup/restart checks cover the new nullable relation.
- [x] Fresh and recovered override edits use the same current team/day candidate evaluation; recovered exceptions remain deferred for approval rather than automatically replayed.
- [x] Behavioral tests cover grouped native selection, same-team selection from another slot row, sent appointment preservation with/without overrides, unsent slot/team resets, structural rejection, both team-removal sent states, removal blocked by pending/failed edits, cancellation/retry, rollback, concurrent writes/deletion, recovered day exceptions, cross-day composition and persisted route order.

#### Technical details

Add nullable `booking-confirmation.assigned_team`, a unidirectional many-to-one relation like `assigned_time_slot`.
Read membership through linked confirmations/bookings, not a second stored visit list or count.
Extend Phase 3's saved confirmation, scheduling conflict group and candidate/cleanup rules with the team field.
Extend confirmation POST/PUT and `saveAssignment` with optional `assigned_team`; row selection submits slot, team and its browser-composed UTC override/clear together.
Keep the control per booking row rather than add a global team selector or a separate apply step.
Show the selected team as the select's value on the currently assigned slot row; other slot copies use an assignment prompt so selecting the existing team still produces an action.
Provide an explicit team-removal choice wherever membership exists, distinct from the assignment prompt.
Supplementary rows without a slot target offer removal only; they do not gain a second grouped assignment flow.
Omitting the slot when assigning a team is valid only if the booking already has an assigned slot; explicit slot unassignment with an omitted/null team performs the defined cleanup, while an explicit nonnull team in that same patch is rejected.
Team-only removal and a separate explicit override edit are separate user intents: reject a combined remove-team/override patch unless the slot is also explicitly cleared.
An explicit full cleanup with slot, team and override all `null` is valid.
The scheduling conflict group keeps the UI from combining those intents; other bookings remain editable.

Keep the removal rule as a conditional inside the existing transaction: preserve the override if the persisted sent flag is true, otherwise clear it to `null`.
The ordinary pending/error checks prevent starting removal while another edit can still change that flag; removal does not flush or retry previous work.
After failure, retain the unsaved operation for explicit retry or restore; retry reloads current confirmation state and reevaluates the explanation and any required approval.
If that retry read finds membership already removed, accept the refreshed state and clear the failed removal without another write.
Do not merge later override edits into a failed conditional removal.
The backend remains authoritative under the config-row transaction lock; unrelated administrators retain the existing last-write-wins boundary.
Team removal uses the current persisted sent flag only; a historical send followed by a reset flag does not qualify for preserving the override.
Slot and team changes use that same current-flag boundary, not a historical send record.
Preserving a sent appointment means retaining the effective instant, not merely retaining a nullable override.
Changing a relation does not prevent an independent explicit appointment edit through the existing safeguards.

Time-only edits preserve the current browser-local effective day, including a date explicitly chosen in email customization.
For unsent slot/team changes, the browser resolves the resulting row slot first, uses its local start clock, applies the selected team's calendar label as a device-local date, then serializes the resulting instant to UTC.
Thus an unsent 18:00 booking moved through the 19:00 row to tomorrow's team becomes tomorrow at 19:00, discarding any prior custom time.
For sent slot/team changes, retain the current effective instant and materialize it as an override if the resulting slot would otherwise move it.
Daily teams store calendar labels, not timestamps; never convert the team's date as though it were a UTC instant.
The browser includes any composed appointment value in the same slot/team edit intent, including slot reassignment that retains a selected team's local day.
Include that composed override even when its value is unchanged if omission would trigger the backend's relation-change cleanup.
The backend validates/persists supplied UTC values and relation IDs; it must not reconstruct that appointment in its own or the configured mail zone.
A direct API slot/team change without a supplied appointment preserves the effective instant when currently sent and otherwise clears the override to follow the resulting slot.
Automatic team-day composition is a portal intent, not a backend timezone inference.
After an independent date edit or viewing from another device zone, retain membership and show any browser-local day mismatch rather than silently repair the appointment.
Compare effective date/minutes for schedule order, including visits occurring outside the nominal team day; use stable name/document-ID ties.
Update the assignment data-flow diagram, mutation API and database guidance with these delivered transitions.

Implement and review bounded steps in order: transactional allocation invariants; native per-row selection and acknowledgment consumers; exclusive conditional removal; fresh/recovered email day review; saved chronological routes.
Each step includes focused behavioral coverage; complete the phase-wide checks and independent review before the phase commit.
Backend verification passed 713 tests with coverage, typecheck, build and generated-type checks.
Disposable SQLite schema-transition and restart checks preserved existing data with null initial team membership.
For the synthetic native refresh, accept regenerated confirmation create/read/update CMS grant identities only when actions and role membership are unchanged and the sole field addition is `assigned_team`.
This permits native schema metadata updates, not new roles, portal/public permissions or unrelated data changes.
The guarded native refresh passed unauthenticated health checks and a second restart with stable schema/grants, preserving all four confirmations, the existing team, ten sessions, configuration/templates, history and fixture credentials.
All five implementation steps and the whole-feature integration/simplicity review have no open findings.
Native Chromium checks passed at 1440 px and 375 px, including allocation/removal, approval cancellation, optional visits, route order/reload, mismatch details and responsive alignment.
One guarded JSON dispatch matched the configured New York appointment and approximate-arrival preview; this does not establish SMTP/Mailhog delivery.
Final frontend formatting, lint, typecheck, build and all functional tests passed: 3,042 unit tests and 628 E2E tests, with five existing Firefox skips.
The coverage-only gate found branch coverage of 89.73% for the assignment page and 88.88% for its booking-row controls.
The shared changed-file branch threshold is reduced from 90% to the existing 88% default; statement, line and function thresholds remain unchanged.
Overall branch coverage is 96.05%; uncovered defensive capacity, closed-gate, invalid-input and null/no-op paths remain a testing limitation, not observed functional failures.
The final coverage-report merge passed with the adjusted gate and the unchanged 3,042 passing test results.
PostgreSQL rollout behavior and the effects of the earlier implicit dependency hooks remain unverified.

### Phase 6: Advisory conflict review and unfinished planning work

Goal: Administrators can review team conflicts and finish slot/team allocation from compact work lists and the existing Details popup.

Status: Complete; release checks and independent review passed.

#### Acceptance criteria (AC)

- [x] Preserve task 0017's per-slot capacity and explicit page-local overrides; team occupancy/conflict cues remain advisory, and public preference availability/reservation behavior stays unchanged.
- [x] Overlapping visits for the same team require approval but remain assignable; compare minute-resolution effective intervals using original slot duration and exclude the booking's previous allocation.
- [x] An override supplies the full effective start date/time; otherwise use the assigned slot start, retaining the assigned slot's original duration in either case.
- [x] Intervals overlap only when each starts before the other ends; touching endpoints are compatible, and matching nominal team dates are not required for comparison.
- [x] Frontend protected reads and save acknowledgments reject slots whose end is not after their start, with actionable recovery errors rather than a guessed duration or false overlap all-clear; stored data is unchanged.
- [x] If a booking is marked sent but has no saved effective appointment, slot/team assignment composes its new appointment as for an unsent booking; existing sent-change approval still applies, and only a successful approved save clears the flag.
- [x] Team cards and native team option labels show concise conflict cues alongside the existing exact-slot occupancy hints; approved conflicts remain visible, with no duration added to family confirmation content.
- [x] Fresh edits and recovered drafts use the same overlap/day evaluation against current allocations; recovery never bypasses required exception approval.
- [x] Below all slot rows and before the optional-bookings section, two separate compact groups show preferred-slot bookings with no assigned slot, then preferred-slot bookings with an assigned slot but no team.
- [x] Each group shows a unique-booking count, name, full available address and Details access in the existing geographic order; no-preference bookings remain in the separate optional section, without duplication in these groups.
- [x] The two groups and their progress counts reflect acknowledged assignments: successful slot/team changes move or remove entries as applicable, reload reproduces membership, and pending or failed saves do not prematurely remove work.
- [x] Flagged-allocation counts and reveal actions include the new conflict cues; family completion and email eligibility remain unchanged.
- [x] Details adds a labelled native team select and time-only input without removing or moving either control from the slot rows; edits in either location share pending values, booking-scoped locks, save acknowledgments and retry/restore behavior.
- [x] Details team/time controls operate on the booking's current assigned slot, not the row from which Details was opened; with no assigned slot they remain unavailable until the existing slot chooser successfully assigns one.
- [x] Details team options retain the existing day grouping, alphabetical order, counts, occupancy/day labels and conditional removal; time edits retain browser-local effective-day and original-slot reset semantics.
- [x] Details edits retain capacity, deadline, preference/day/conflict and sent-change safeguards, including nested approval cancellation and focus return; parent-entered booking information remains read-only.
- [x] Overlap details expose their original-slot-duration basis and unchecked travel/availability/break constraints.
- [x] Exceptions retain accessible cancellation and the existing sent-warning safeguards; cancellation changes no staged allocation or persisted data.
- [x] Behavioral coverage verifies retained capacity/override and public-cap rules, overlap boundaries/ties and recovery, unique group membership/counts/order, optional separation, successful-save transitions, failed-save retention and persisted warnings after reload.
- [x] Desktop/mobile browser coverage verifies Details and row control parity, slotless availability, shared pending locks, original-slot time reset, team removal, approval cancellation/focus and retry/restore without lost edits.
- [x] Update current specification/API/architecture guidance to replace superseded capacity and planning rules.

#### Technical details

Extend the existing pure candidate evaluation when overlap warnings become a real behavior in this phase.
Derive warnings and counts from the same saved allocation collection used by the grid/routes; evaluate a proposed change against it before saving.
Keep exception approval in the admin interaction, matching the existing already-sent warning contract.
Task 0017 owns the capacity contract; conflict approval does not itself enable a capacity override or bypass its other safeguards.
Task 0016's compact layout and popup ownership remain the baseline; task 0019's left-aligned Details/adjacent notes cue remains unchanged.
Exact-slot occupancy is not an overlap calculation; preserve its existing meaning while deriving the new interval-based warnings from saved appointments.
Overlap inventory includes all saved visits for the same team, including assigned no-preference bookings and visits outside the nominal team day.
Review scheduling changes against that inventory; unrelated hint edits do not require overlap approval.
Missing-appointment recovery does not treat a malformed timestamp as absent, clear flags on page load or introduce a separate confirmation.
Use the existing unsent composition for that missing-appointment case rather than an unavailable-preview fallback, and do not claim that a previous appointment was retained.
Nonempty malformed appointments keep their existing actionable rejection/restore behavior; option previews may catch only the known composition error, not unrelated conflict-calculation failures.
Before overlap integration, share the positive-duration rule between `adminBookingReads.ts` and `savedCustomization.ts`, preserving their existing timestamp-validation contracts.
Correct invalid synthetic slot intervals in affected fixtures; do not repair stored records automatically or add a backend/public-booking validation change.

Extend `getPlanningWork` in `frontend/src/lib/utils/bookingPlanning.ts` for the two work groups and reuse its results for lists and progress counts in `TimeSlotGrid.svelte`.
Use acknowledged confirmations and the existing location comparator; do not add a booking fetch, stored work status or parallel assignment state.
Keep the lists supplementary to the slot grid, with editing through the page-owned Details popup.
Opening Details from a list must preserve accessible focus when a successful save removes its originating entry.

Extend the existing Details content in `frontend/src/routes/admin/assign-slots/+page.svelte`.
Reuse the row controls' option generation, candidate rules and page-owned edit handlers through composable helpers or shared controls rather than copying scheduling logic.
There is still one scheduling conflict group and one save serializer per booking, not a second popup save pipeline.
A Details team selection uses the acknowledged assigned slot as its target; the row control keeps its existing clicked-row target.
Do not stage an implicit slot assignment from a preferred slot or the originating row when Details has no assigned slot.
Implement bounded behaviors in order: unfinished-work groups; mirrored Details team/time controls; overlap approval and persistent conflict cues across assignment and fresh/recovered email edits.
Each step includes its behavioral tests and independent review before the next step; finish with integrated browser checks and whole-feature review.
The separate Markdown handoff remains deferred.

#### Verification

Final release checks passed: 798 backend tests with coverage and 3,213 frontend unit tests across 99 files with unchanged per-file coverage gates.
Merged frontend coverage reached 98.90% statements, 96.16% branches, 99.69% functions and 99.59% lines.
Complete E2E coverage passed 676 cases with five established Firefox skips and no failures across 19 files and three projects.
Disjoint two-file and remaining 17-file shards account for all 681 project cases; retries were disabled and all 107 active screenshot baselines stayed unchanged.
Frontend formatting/lint, frontend/backend typechecks and both production builds passed; formatting and release checks left all 426 canonical frontend inputs unchanged.
Independent correctness, test, simplicity and security review has no open findings.
Browser checks used the native HTTP fixture at `http://127.0.0.1:3000`; all owned runners stopped afterward.
Existing non-fatal Vitest deprecation, public child-input binding and empty-build-chunk warnings remain; Semgrep was unavailable.
Backend application/shared source and locked dependencies are unchanged; the ignored Strapi updater cache changed during its build without a software update.
PostgreSQL rollout, deployed HTTPS and real SMTP/Mailhog delivery remain unverified; no push or deployment was performed.

## Out of Scope

- Maps, geocoding, routing engines, nearest-address ranking and travel-time feasibility checks.
- Village filters, automatic allocation and route optimization.
- Team members, reusable cross-day teams, availability, breaks and constraint configuration.
- A replacement timetable UI, drag-and-drop, live collaboration and undo/redo.
- A historical first-send/resend status model or automatic resending.
- Generic event-organizing, printing or sharing tutorials.
- A separate assignment reset button or visit-duration text in family confirmations.
- Free-text time overrides, legacy-text compatibility/migration, an assignment-page date picker or a new timestamp column.
- A portal settings screen, per-team zones, a full-IANA configuration catalog or custom timezone field/plugin.
- Custom searchable timezone controls or expandable team-selection menus.
- Arbitrary-zone input conversion, custom DST rejection or timezone-based editing restrictions.
- A new versioned assignment overlay, optimistic schedule reconciliation or assignment draft-storage system.
- A broad rewrite or extraction of the email wizard's existing merge/recovery machinery.
- Mandatory allocation of bookings without preferences.
- Markdown exports, PDF, printing, team email delivery and team portals.

## Technical details

### Saving uses immediate partial patches

Phase 0 retains the existing save scheduling; Phase 3 introduces this interaction model for assignment and completed email customization edits.
Reuse `createAutoSave` as the per-booking write serializer and its pending/failure lifecycle.
Add immediate submission only as needed; preserve existing callers' behavior until their phase changes it.

Treat a selection or a valid time/name change/blur as a completed edit; incomplete typing remains local input.
Use one completion path per input so change followed by blur does not submit the same value twice.
Send only changed fields except a composed override needed to prevent implicit cleanup; keep slot/team/composed appointment together when they represent one action.
Keep one request in flight per booking and retain independent completed patches behind it; different bookings save independently.
The current scheduler replaces each booking's pending payload rather than merging patches, so the caller must retain all unsent changed fields until acknowledged.
Use a small pending patch plus explicit conflict-group state for assignment, not per-field versions or a projected confirmation overlay.
Keep the email wizard's existing merge, acknowledgment and account-scoped draft recovery code; adapt only completion timing, field availability and the nullable timestamp contract.

Lock the edited field or its known conflict group from approval/submission through acknowledgment; enforce the same guard in handlers and repeated grid copies.
Slot, team and appointment controls form one scheduling group; hints form an independent group.
Unfinished input in a group also blocks conflicting actions until completed or restored.
Conditional team removal is exclusive with both groups because its effect depends on the persisted sent flag.
Team CRUD uses per-team operation state, not the booking serializer.

On success, replace the saved confirmation with the authoritative fields and clear only the attempted pending fields.
Queued or unfinished independent input stays visible and unsaved rather than being overwritten by the response.
On failure, retain unsaved work with explicit retry or restore-saved-value actions and normal navigation/unload protection.
Keep the failed conflict group locked until retry succeeds or its input is restored; independent groups remain editable unless the failed action is an exclusive team removal.
Exclude failed fields from later independent patches until explicit retry.
Retry reevaluates the candidate and any required approval against current acknowledged data.
Schedules and counts reflect acknowledged data, not pending input.
Existing preview/send save guards remain; this does not introduce live collaboration, cross-admin field versions or a second save queue.

### Administrator-facing guidance

Assume varying event-organizing experience, usually beyond a first event, without assuming familiarity with Nikolaus visits or this portal.
Use clear labels and contextual feedback to explain unfamiliar concepts, saved state, calculation limits and action consequences.
Keep wording useful and respectful; omit obvious advice, lectures and redundant reminders regardless of format.
Expose communication follow-up through portal status and actions rather than asking administrators to remember it.

### Dependencies and installation approval

Approval recorded on 2026-11-27: the user approved both plans with no new/upgraded third-party software and one commit per completed phase.
Dependency updates introduced during the pause were subsequently manually reviewed and approved by the user; the [approval record](../security-reviews/dependency-approval-2026-11-29.md) owns that bounded scope and its verification gaps.

No new or upgraded third-party software is required by this plan.
Use the existing exact versions and lockfiles; the native schema enum and first-party helpers require no additional package.

| Capability                                   | Existing input                                                                                            | Installation/update command          |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Config timezone enum                         | Backend Strapi `5.61.1`, native enumeration field                                                         | None                                 |
| Mail-zone formatting and browser-local input | Existing `Intl` and native browser `Date` support                                                         | None                                 |
| Planning controls                            | Existing Svelte `5.59.2` and SvelteKit `2.70.4`                                                           | None                                 |
| Shared contract                              | Private `@kjg/booking-completion` `0.0.0`, already referenced through `file:../shared/booking-completion` | No new external package              |
| Tests                                        | Existing Vitest `4.1.12`, Playwright `1.59.1` and provisioned browsers                                    | No new framework or browser download |

The [backend manifest](../backend/package.json), [frontend manifest](../frontend/package.json), their adjacent lockfiles and the [shared package manifest](../shared/booking-completion/package.json) identify the current inputs.
Native enum save/reload, configured-zone runtime support and application builds remain implementation checks.
No new third-party artifact was acquired for this feature.

For unchanged locked restoration and first-party package refreshes, follow the [development approval policy and commands](../DEVELOPMENT.md#reuse-approval-for-unchanged-dependency-restores).
Preserve `pnpm-workspace.yaml` build allowlists and frontend `.npmrc`; do not widen hook permissions or enter another bootstrap path to bypass a failure.
The [CI/toolchain review](../security-reviews/security-review-ci-toolchain-2026-11-10.md) explicitly excludes later toolchain pins; this plan does not approve those changed inputs or a blanket reinstall of unreviewed software.
If installation, browser acquisition or image/toolchain changes lack matching approval, stop for an independent delta review and explicit approval before that work.

No additional third-party installation scope is proposed; this is not a fresh security or license audit of the existing dependency tree.
If implementation needs a new dependency, acquire its metadata/source for read-only inspection, obtain independent security/license review, and present its exact pin, source, commands and access for approval before changing this scope.

### Commit checkpoints

Complete each phase with its own commit after its acceptance criteria, required checks and review pass.
Keep that phase's behavior, tests and documentation together; do not combine phases or commit failing checks.
Phase 0 through Phase 5 form the original core planning release.
Phase 6 and the deferred Markdown handoff retain their own commits.
Within a phase, use bounded behavioral implementation steps rather than delegate the whole phase as one undifferentiated change.
The user authorized a separate updated-plan commit before Phase 6 implementation.

### Sibling map

| Changed or new member                              | Existing sibling                                                                                                                                | Required alignment and intended difference                                                                                                                                                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email zone enum                                    | Config schema/controller/service, `provisioning.ts`, `loadConfig`, options store, `readAdminConfig`                                             | Use the native 20-value schema enumeration and default; extend existing Config/read ownership for emails without custom-field registration or admin UI code.                                                                                          |
| Public/admin zone notice                           | Existing public Config/options loading and authenticated layout Config data                                                                     | Reuse loaded data and browser-mounted zone detection for one non-blocking component; preserve browser-local formatting/grouping and avoid an extra Config read.                                                                                       |
| Location-aware rows and supplementary bookings     | `TimeSlotGrid.svelte`, `TimeSlotCell.svelte`, `BookingCheckboxGroup.svelte`                                                                     | Retain day/slot layout, identity, hover and checkbox behavior; add addresses, geographic ordering and approved exceptions because the current grid shows names/preferences only.                                                                      |
| Planning completion cues                           | `BookingTable.svelte`, `adminWorkFocus.ts`, shared completion predicates                                                                        | Reuse null-safe names and field-completion rules; team planning is a separate internal state, not a new family-completion requirement.                                                                                                                |
| Confirmation-pending feedback and follow-up        | `isReadyForConfirmation` in `derivedBookingStores.svelte.ts`, `adminWorkFocus.ts`, `BookingTable.svelte` and existing `send-emails` page/wizard | Reuse current slot/sent eligibility and protected preview/send safeguards; expose actionable pending work and a booking-focus query without a second send queue or historical resend state.                                                           |
| Booking details and allocation summaries           | Existing `AdminBooking` parent-field data and grid/assignment display                                                                           | Use one page-owned read-only disclosure from grid and team schedules; make the effective appointment explicit instead of treating the original slot heading as the actual visit time. Counts derive from unique booking IDs, not repeated rows.       |
| Phase 6 work groups and counts                     | `getPlanningWork`, `TimeSlotGrid.svelte` progress/reveal actions and optional-bookings section                                                  | Derive both preferred-booking groups from saved assignments, reuse geographic order and existing Details access, and retain separate optional work.                                                                                                   |
| Phase 6 Details team/time controls                 | `BookingCheckboxGroup.svelte`, `bookingPlanning.ts`, assignment page handlers, `BookingSlotChooser.svelte` and existing Details popup           | Preserve row controls and share their scheduling/save rules; Details targets the current assigned slot instead of a clicked row, with no team/time editing while slotless.                                                                            |
| Positive slot duration and recovery guidance       | `adminBookingReads.normalizeSlot`, `savedCustomization.savedTimeSlot`, existing load/action catches and email sent-status reconciliation        | Share one positive-duration rule and fixed safe diagnostic; preserve timestamp grammars and uncertainty guards without relaying arbitrary upstream errors or repairing stored records.                                                                |
| Datetime override and immediate consumers          | Existing override schema, `EmailCustomizer.svelte`, `ConfirmationEmail.ts`, customization types/actions and draft recovery                      | Phase 0 changes the existing field to nullable datetime and updates its full current path; preserve scheduling and email-zone ownership until their later phases.                                                                                     |
| Assignment time input and email date/time input    | `EmailCustomizer.svelte`, `EmailWizard.svelte`, assignment `+page.svelte`                                                                       | Share interpretation/formatting, not controls; Phase 3 adds immediate completion saves and explicit conflict groups while retaining email recovery ownership.                                                                                         |
| Saved allocation owner and pending input           | `assignmentStore.svelte.ts`, assignment page acknowledgment, `createAutoSave`, email wizard's existing patch operations                         | One acknowledged confirmation drives allocation views; retain unsent fields separately, serialize per booking and protect queued input without extracting the wizard's version machinery.                                                             |
| Conditional operation guard                        | Existing pending/error checks and sent-change approval                                                                                          | Disable removal while that booking has outstanding confirmation work; hold its scheduling/hint groups during removal, without flushing work or adding a save coordinator.                                                                             |
| Native team selection                              | Existing slot assignment controls and effective-appointment summary                                                                             | Use a per-row native select grouped by calendar day, retaining visit counts, current membership and atomic slot/team actions without an expandable picker.                                                                                            |
| Shared timestamp/allocation rules and local inputs | `shared/booking-completion/email.js`, `email.d.ts`, `package.json`, native browser date handling and backend assignment normalization           | Share UTC validation/formatting and field effects; browser-local composition stays client-side, and backend normalization never parses timezone-less local input.                                                                                     |
| Recovered appointment candidates                   | `EmailWizard.recoverDrafts`, `recoverDeferred`, `stageEdits`, `customizationDrafts.ts`                                                          | Retain account/version/storage contracts; evaluate fresh and recovered timestamp edits through the same current scheduling rules before staging.                                                                                                      |
| Timestamp-aware confirmation rendering and catalog | `backend/src/utils/ConfirmationEmail.ts`, `ConfigTextDefaults.ts`, `docs/template-placeholders.md`                                              | Phase 0 supplies timestamp rendering and omitted/null semantics; Phase 1 changes mail-zone ownership and Phase 3 adds approximate-arrival wording, preserving escaping and customized templates.                                                      |
| Override labels outside rendered email             | `BookingSelector.svelte:133-146`, `EmailPreview.svelte:246-253`                                                                                 | Replace raw-string interpolation with the same timestamp formatter and validation; retain current selection/preview-warning responsibilities.                                                                                                         |
| Team relation, writes and history                  | Existing `assigned_time_slot` schema relation and `booking-confirmation/services/assignment.ts`                                                 | Match document IDs, unidirectional many-to-one shape, transactional mutation/history and no-op behavior; team-only changes retain the sent flag, team-removal override cleanup depends on its current value, and task 0017 owns capacity enforcement. |
| Team API and frontend actions                      | Confirmation controller authorization, assignment action and `adminBookingReads.ts`                                                             | Extract the existing admin-identity guard without behavior changes before the second controller consumes it; retain authenticated server-owned credentials, pagination, sanitization and fixed safe errors.                                           |
| Team grants and GraphQL boundary                   | `backend/src/provisioning.ts`, `backend/src/index.ts`                                                                                           | Extend only portal-admin grants and the existing generated-mutation restrictions; public token scope stays unchanged.                                                                                                                                 |
| Route summaries and cards                          | Existing assignment instance state and `ConfirmDialog.svelte`                                                                                   | Reuse pending-work and accessible approval behavior; summaries derive from that same state rather than maintain another schedule.                                                                                                                     |
| Team-operation lifecycle                           | `adminPendingWork.ts` check registration, assignment retry/navigation/unload integration                                                        | Register per-team saving, dirty input and failures with existing pending checks; use immediate actions and local retry/restore rather than an export-oriented flush tracker.                                                                          |

Apply each sibling's existing contract unless this plan records a domain-specific difference.
Do not remove existing tests without user approval; update assertions only where the agreed behavior changes.

### Validation follows behavior and risk

Establish relevant existing frontend/backend baselines before each phase, then add changed-behavior tests before implementation where practical.
Use the existing component, protected-action, native HTTP fixture and disposable database infrastructure.
Run functionality- and risk-focused frontend/backend tests, typechecks and application builds; follow the repository's generated-type workflow after schema changes.
The user prioritizes the working Phase 5 release over coverage percentages: do not add tests merely to meet a threshold.
If coverage alone blocks an otherwise validated release, lower only the necessary pipeline threshold while retaining functional tests and recording the remaining risk.
Before affected work, confirm approved installed tools/dependencies/browsers and an isolated served Content Manager with a synthetic CMS account and captured dummy mail.
A portal Users & Permissions account is not a CMS account; if the required environment or approval is unavailable, report the blocker rather than mark native Config validation complete.

At `http://localhost:3000`, validate desktop and narrow mobile planning with dummy bookings across villages, multiple daily teams, a cross-day override, a conflict, a malformed-data error and a collapsed no-preference case.
Verify preview and captured Mailhog output, including approximate arrival wording and no raw ISO or duration.
Record checks performed and unverified behavior.

## Notes / risks / open questions

- Unexpected contract changes require clarification before implementation.
- Address order aids local human knowledge; it does not establish geographic proximity or a feasible route.
- Overlap checks use slot duration as an internal approximation, not a new promised visit duration.
- The configured email zone is limited to the schema's 20 values; unsupported values fail visibly rather than expanding the list or substituting another zone.
- [x] Follow-up handoff complete: broader configured-zone support moved to [FU-010](follow-ups.md#fu-010), and multi-device UI/mail consistency moved to [FU-009](follow-ups.md#fu-009); both remain deferred there.
- Email-zone changes preserve stored UTC timestamps and team labels; this plan provides non-blocking mismatch notices only.
- Existing custom templates can still imply an exact arrival; operator review is a release requirement because startup must not overwrite them.
- Native browser DST behavior is an accepted simplification, not a pending requirement for a custom resolver.
- Existing last-write-wins and no-live-collaboration limitations remain; partial patches preserve unrelated fields but do not prevent two administrators overwriting the same field.
