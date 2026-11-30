# Unified admin overview, deadlines and German interface

## Rationale

The user requested moving the booking dashboard and table into the main overview below the time-slot inventory.
The user explicitly chose to remove `/admin/dashboard`, without a redirect.
The user also requested the remaining agreed admin improvements: both deadlines, work-focus indicators and consistent German interface text.
Public booking behavior and content remain unchanged.

## Concept overview / diagram

```mermaid
flowchart TD
    Auth[Existing admin authentication] --> Layout[Authenticated admin layout]
    Config[Whitelisted business config] --> Layout
    Bookings[Persisted booking data] --> Layout
    Layout --> Deadlines[Shared two-deadline summary]
    Layout --> Pages[Protected child pages]
    Inventory[Native slot availability] --> Overview["/admin overview"]
    Pages --> Overview
    Overview --> Cards[Work-focus cards]
    Overview --> Slots[Read-only slot inventory]
    Slots --> Table[Booking search and table]
    Rules[Existing domain predicates] --> Cards
    Rules --> Table
```

## Implementation phases

### Phase 1: Consolidate booking management into the overview

Goal: `/admin` contains the existing booking-management tools below the read-only inventory.

#### Acceptance criteria (AC)

- [x] `/admin` shows time slots followed by booking search, filters and the booking table.
- [x] Existing debounce, filtering, sorting, per-step badges, selection counts, assigned-slot display, confirmation status and error handling remain available.
- [x] The booking-management overview card links to the booking section on the same page.
- [x] `/admin/dashboard` is removed and returns not found; no redirect, duplicate page or compatibility route remains.
- [x] Overview navigation, branding, back controls, authentication and pending-work warnings continue to work with the new canonical page.
- [x] Existing dashboard behavior tests are migrated to the overview or its moved booking-management component without deleting behavioral coverage.
- [x] Focused component/server/browser checks, typecheck and scoped formatting/lint pass.

### Phase 2: Present deadlines and outstanding work accurately

Goal: Every authenticated admin page shows both deadlines, while overview cards explain actionable work.

#### Acceptance criteria (AC)

- [x] A compact shared summary shows `Routenplanungsfrist` and `Endgültige Änderungsfrist` on every authenticated admin page, including `/admin`.
- [x] Login does not show the summary; protected pages use the same whitelisted configuration source and mounted clock without process-wide state.
- [x] Upcoming deadlines use neutral/blue styling; passed deadlines use muted grey and `abgelaufen`, not green.
- [x] Missing or invalid deadline information is explicitly unavailable, never complete or actionable by assumption.
- [x] Both deadline cards show mutually exclusive complete, partial and empty booking counts; unavailable booking reads show unknown counts rather than zero.
- [x] Planning counts cover street address and required preferred slots; final-deadline counts cover all required booking data, including planning fields, as explicitly selected by the user.
- [x] The email page no longer labels the final deadline as a route-planning deadline or displays slot-assignment status for it.
- [x] Existing route-planning edit boundaries and server-side permissions remain unchanged; the final deadline adds no new assignment or email-send lock.
- [x] Overview cards show textual, color-supported work indicators derived from actual booking data and existing rules, not dates alone.
- [x] Incomplete bookings remain visible as outstanding work; after the final deadline, remaining incomplete bookings get an actionable warning.
- [x] Missing route-planning data is distinguished from remaining family details: address/preference gaps after the planning cutoff get a planning warning, while incomplete final details are not treated as overdue before their own cutoff.
- [x] Assignment work is recommended when its existing deadline gate is open and bookings lack assigned slots; before that, the card explains that assignment is not yet open.
- [x] Assigned, unsent confirmations are identified using the email workflow's existing readiness meaning; the final deadline does not invent a new send prerequisite.
- [x] Confirmation work is recommended after slot assignment, as explicitly selected by the user, without waiting for full booking completion or the final deadline.
- [x] Green denotes known completed work; empty bookings, failed reads and unavailable configuration do not produce false completion indicators.
- [x] Completion labels describe the proven state (`Angaben vollständig`, `Alle Zeitslots zugewiesen`, `Alle Bestätigungen versendet`), not untracked human review, route completion or actual email receipt.
- [x] Focus indicators do not redirect users, disable navigation or change permissions.
- [x] The mixed address/gift-location step is split into separate `Adresse` and `Geschenkablage` table columns, preserving the wizard's underlying completion rules.
- [x] Columns run left to right by deadline: planning fields first, final-deadline fields next, then deadline-independent admin workflow columns.
- [x] Before the planning cutoff, planning columns are blue and final-detail columns are normal; between cutoffs, planning columns are dark grey/locked and final-detail columns are blue; after the final cutoff, all family-data columns are grey/locked.
- [x] Column-phase colors remain distinct from green/orange completion badges and include textual locked-state cues; they describe family editing, not new admin restrictions.
- [x] Boundary-clock, missing-data, task-count and real-router tests pass with typecheck and scoped formatting/lint.

### Phase 3: Complete German admin wording and final verification

Goal: App-owned admin interface text is consistently German, without changing public booking behavior.

#### Acceptance criteria (AC)

- [x] Admin headings, navigation, table labels, filters, buttons, status text, loading states, accessibility labels and dialogs use consistent German.
- [x] App-owned login, assignment, email, storage/recovery and uncertain-delivery messages use German while retaining their actionable warnings and recovery instructions.
- [x] User-entered booking data, account identities, configured email templates, preview content and native diagnostic content are not blanket-translated or rewritten.
- [x] Existing English identifiers, comments and technical documentation remain English.
- [x] The public booking interface, domain rules, authentication policy, credentials and screenshot baselines remain unchanged.
- [x] Relevant operator/technical guidance describes `/admin` as the consolidated overview and explains deadline colors and work hints.
- [x] Full frontend unit tests and merged coverage gates, configured E2E tests, typecheck, production build and lint/format checks pass, or unavailable checks are explicitly reported.
- [x] Independent final review confirms no unresolved correctness, simplicity, security or test findings.

## Out of Scope

- Redirecting the removed dashboard URL or preserving a second booking-management page.
- Public-site localization, a language switcher, new localization dependencies or partial catalog extraction.
- Changes to backend capacity, completion, assignment, delivery or authorization rules.
- Automatic task execution, speculative priorities, new reminder systems or extra editing capabilities.
- Deployment changes, real environment files, commits or screenshot baseline updates.

## Technical details

Move the existing booking-management presentation rather than cloning it.
A focused component may own its existing search/filter/table state if this keeps the overview and migrated tests simple.
Inventory and booking failures must remain distinguishable; a failed read must not look like a successful empty collection.
Remove obsolete source paths and loading-state references to `/admin/dashboard`, while preserving and migrating tests.

Use the existing admin read helpers and request-scoped authentication.
Extract the configuration read from the combined booking reader as needed so the authenticated layout owns one whitelisted business-configuration result and one paginated booking collection for its child pages.
The deadline-card counts, overview table, work hints and existing assignment/email pages reuse those results instead of fetching competing copies.
Child server loaders retain authentication before protected reads and reuse parent data rather than adding competing configuration owners.
Do not serialize transport settings, tokens or raw private configuration.
Keep template-default warnings available to the email workflow without exposing raw template configuration unnecessarily.
Preserve the existing requirement boundaries of consumers; displaying the final deadline must not make it a new prerequisite for assignment.

Mount the existing context-owned deadline clock at the common layout level so the summary, focus indicators and existing edit gates agree.
Keep timing presentation separate from workflow availability: expired does not mean work is finished.
Reuse existing completion predicates and the assigned-plus-unsent email readiness rule instead of defining a parallel rule set.
The planning summary uses existing street-address and slot-selection completeness; partial means some planning data exists without completing that group.
The final summary uses existing full-booking completeness; partial means some wizard data exists without completing the whole booking.
Empty means no data in the relevant group, using the wizard's existing any-filled semantics.
The two cards classify different groups and must not imply that their complete counts mean the same thing.
Only task data known to have loaded successfully can yield completion counts.
Do not invent a priority score or force exactly one section to be active when several tasks are actionable.
Before the planning cutoff, surface missing address/preference data as pending information; after it, explain that those gaps need follow-up.
Before the final cutoff, remaining child/gift-location details may still be completed by families; after it, unresolved required details need follow-up.
An elapsed date alone is not an actionable warning, and unsent confirmations are not labelled overdue based on the final-change deadline.
The user selected sending after slot assignment, not waiting for all details or for the final deadline.

Map `Adresse` and `Gewählte Zeitfenster` to the planning cutoff.
Map contact details, `Geschenkablage` and `Kinder` to the final cutoff; name/email identity cells follow the contact-data phase.
Overall status, assigned slots and confirmation-sent columns are admin workflow information and do not acquire a family-editing lock.
Column order is `Adresse`, `Gewählte Zeitfenster`, name, email, contact completeness, `Geschenkablage`, `Kinder`, overall status, assigned slot, confirmation sent.
Existing sortable fields retain their behavior at their new positions; this request changes column order, not row-sort semantics.
Split street-address and gift-location presentation without changing the combined address step's public completion behavior.
Reuse or extract the existing street-address any-filled check rather than copying its field list.
At each cutoff, the relevant columns reflect the family's closed editing window; existing admin assignment boundary logic remains unchanged.
The user approved native Svelte class arrays for the table's combined static/deadline classes after generated fallback branches blocked coverage.
This local binding cleanup must preserve CSS output and behavior; coverage thresholds, providers and exclusions remain unchanged.

Follow the repository's current inline-German UI exception and existing message ownership.
Do not introduce a partial translation catalog or duplicate strings into a new configuration layer.
Translate app-owned chrome and recovery instructions, not arbitrary stored content or native diagnostics.

### Sibling map

- Consolidated booking management mirrors the existing dashboard's search/filter/table behavior; only its canonical location changes.
- The overview retains task 0011's read-only time-slot inventory, native availability and no-checkbox presentation.
- The shared deadline summary replaces the admin `DeadlineBanner`; the separate public deadline component remains unchanged.
- Assignment readiness mirrors `canAdminAssignSlots`; full completion mirrors `getBookingStatus` and the wizard predicates.
- Email readiness mirrors the existing `assigned_time_slot` plus unsent filter; no full-completion or final-deadline condition is added.
- Admin message changes preserve existing dialog, unsaved-work, recovery and uncertain-delivery behavior.

## Notes / risks / open questions

The replaced admin banner used green when assignment became editable; the shared summary separates that availability from deadline expiry.
The user chose separate address/gift-location columns and an aggregate final-deadline summary rather than a final-only-field summary.
Removing `/admin/dashboard` deliberately breaks old bookmarks, as selected by the user.
Tests use synthetic backend fixtures and cannot establish the user's deployment health or real email delivery.
No dependency, schema, changelog or version change is required.
Phase 1 passed 716 focused tests, typecheck, production build and scoped formatting/lint.
The corrected overview/email-preview browser run passed 128 cases across three projects with one existing skip; the other four affected suites passed in the preserved broader run.
Overlapping browser-run counts are not additive.
The phase-1 feature review has no findings.
Phase 2 passed 1,010 integrated tests, typecheck, production build and scoped formatting/lint.
The initial targeted browser run had 158 passes and 22 test-setup/text failures; corrected scenarios and portable keyboard-entry checks subsequently passed.
Those overlapping runs are not a single clean full-suite result; phase 3 supplies the final full-suite evidence below.
The phase-2 feature review has no findings.
Phase 3's corrected source passed 2,509 unit tests and all unchanged merged-coverage gates.
`BookingTable` reached 100% line and 92.85% branch coverage, above its unchanged 90% branch requirement.
The full configured E2E suite passed 469 cases across three projects, with five configured skips.
Typecheck, full lint/format and production build passed; CSS bundle hashes and screenshot baselines remained unchanged.
The final whole-feature review is complete: good to go, with comments; no introduced findings or outstanding review checks.
Semgrep was unavailable; no live-deployment or actual email-delivery verification was performed.
- [x] Follow-up handoff complete: pre-existing wording/documentation findings moved to [FU-012](follow-ups.md#fu-012) (B001) and [FU-013](follow-ups.md#fu-013) (B002); fixes remain open there.
