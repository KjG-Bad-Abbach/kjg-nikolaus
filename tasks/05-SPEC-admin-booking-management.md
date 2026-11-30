# SPEC-admin-booking-management

## Summary

Build an admin interface within the existing SvelteKit frontend to manage bookings after the route planning deadline. Admins can view booking completion status, assign final time slots using an interactive grid UI, customize confirmation text, and send confirmation emails to families. Authentication uses Strapi's Users & Permissions plugin with a custom "admin" role. The system uses HTTP-only cookies via SvelteKit server routes with `adapter-node`.

The [core implementation plan](0005-admin-booking-management.md) defines authentication, assignment and delivery contracts.
The [overview and language plan](0012-admin-overview-workflow-and-language.md) defines the consolidated admin interface and its verification.
The [route-planning plan](0014-route-planning-and-team-assignment.md) and its approved follow-ups define current appointment, team and capacity behavior.

## Context

- The public booking flow allows families to select up to `max_time_slots` time preferences (overbooking)
- After the `route_planning_deadline`, admins need to assign one final time slot per booking
- The backend represents `booking-confirmation` as a collection type with assignment, customization, and sent-state fields.
- The SvelteKit frontend uses `@sveltejs/adapter-node` for server-side authentication and protected admin routes.
- The current runtime, schema, and deployment-rehearsal state is tracked in the [implementation plan](0005-admin-booking-management.md).

## Goals (Acceptance criteria)

### Admin Authentication

- Admins log in via Strapi Users & Permissions with custom "admin" role
- Role has permissions: `booking` (find, findOne), `booking-confirmation` (find, findOne, create, update), `time-slot` (find, findOne), `config` (find), and the custom send/preview controller actions; `sendEmails` is the routed send action, while `sendConfirmationEmails` is a service method
- Native Strapi refresh sessions own persistent session state; access/refresh tokens are held in frontend-origin HTTP-only cookies managed by SvelteKit, without a separate frontend session database
- Each protected server entrypoint validates JWT and role; a parent layout alone does not authorize independent loads or actions
- Client-side stores cache sanitized user/status data for UI reactivity, never credentials or authorization decisions
- Native post-login role rejection and logout follow the current plan's explicitly scoped, best-effort cleanup contract; no all-session fallback, custom session manager, or claim of immediate access-token revocation

### Admin Overview

- `/admin` contains work-focus cards, read-only time-slot availability and the booking table, in that order
- Booking search and filters appear with the table below the time slots
- Display all bookings with separate street-address, selected-slot, contact, gift-location and child completion columns alongside name, email, overall status, assigned slot and confirmation status
- Data-step badges are green when complete, orange when partial and absent when empty; selected slots retain the configured selected/required count
- Family-data columns run left to right by deadline: address and preferred slots first, then name, email, contact completeness, gift location and children; admin workflow columns follow
- Status computed using existing `derivedStores.isRoutePlanningFilled` and `derivedStores.isEverythingFilled` logic
- Overall-status indicators: ✓ (green), ⚠ (yellow), ✗ (red); data-step badges retain their separate complete/partial meaning
- Search/filter capabilities by name, email, status
- Load the complete paginated booking collection with required relations through the shared authenticated layout read
- The removed dashboard route has no redirect or duplicate booking page

### Shared Deadlines and Work Focus

- Both route-planning and final-change deadlines appear in one compact summary on every authenticated admin page
- Each card shows complete, partial and empty booking counts: planning data for the planning card, all required booking data for the final card
- Upcoming deadlines are neutral/blue; passed deadlines are muted grey and explicitly marked as expired
- Green denotes completed work, not deadline expiry; orange indicates an actionable warning or outstanding work
- Family-data column tints distinguish the active deadline from fields already closed to family editing; completion badges retain their independent meaning
- Overview cards derive recommendations from existing deadline and booking-state rules without changing permissions or action eligibility
- All app-owned admin interface text is German; public booking behavior and stored content remain unchanged

### Time Slot Assignment UI

- **View-only mode before deadline**: Grid visible but editing disabled
- **Edit mode after `route_planning_deadline`**: Editing enabled (enforced client and server-side)
- **Warning system**: Confirmation-visible changes require approval when the current sent flag is true; successful changed writes reset it, while cancellation, failure and unchanged values retain it. Internal team-only changes retain the flag.
- Grid layout showing all time slots (grouped by day); rows = timeslots by index; columns = days (on mobile there will only by a single column and the next day should be shown after all timeslots of the previous day)
- Each slot lists its preferred bookings and current assignments without duplicating a booking inside that slot.
- Each booking has at most one assigned slot and one daily team. Slot `max_bookings` limits simultaneous final assignments; explicit page-local per-slot overrides permit extra assignments without changing public preferences or stored capacity.
- Hovering over a checkbox of one booking will highlight all checkboxes of that booking in all other timeslots
- When a booking is assigned: it is grayed out in all other slots (but still selectable); if reassigned, the previous slot is freed
- **Auto-save**: Completed slot/team/time changes save immediately through one per-booking serializer, with saved acknowledgments, scheduling-group locks and explicit retry/restore feedback.
- **Tab close warning**: Browser warns if unsaved changes exist
- **Loading indicator**: Spinner shows during save operations
- Visual feedback: assigned = `confirmation.assigned_time_slot !== null`
- The shared summary distinguishes route planning from the final-change deadline; assignment editability still follows the route-planning gate
- Two compact groups below the slots distinguish preferred bookings without a slot from those with a slot but no team; optional no-preference bookings remain separate.
- Details opens from rows, work groups and team routes, retaining read-only family information alongside the slot chooser and mirrored team/time controls; row controls remain available.
- Details team/time edits target the acknowledged assigned slot and remain unavailable while slotless. Shared controls retain the same approvals, pending work and save lifecycle.
- Same-team appointment overlaps require advisory approval and retain visible saved conflict cues; flagged counts include affected optional visits without making them required planning work.
- Frontend protected reads and save acknowledgments reject non-positive slot durations with correction/reload guidance, without repairing stored data.
- [The technical guide](../docs/admin-booking-management.md#the-assignment-grid-uses-the-browsers-day-boundaries) owns the detailed layout, assignment transitions and browser-local appointment rules.

### Confirmation Email Workflow

- Admin selects bookings individually or "select all visible" (respects current filter)
- **Selection counter**: "X selected (Y assigned / Z with slots / W total)"
  - X = number of selected bookings
  - Y = selected bookings with assigned_time_slot
  - Z = visible bookings with time_slots selected (any preferences)
  - W = grand total of all bookings (regardless of filter)
- **Already-sent warning**: Prevent selecting bookings with `confirmation_sent = true` (or show warning)
- Before sending, admin can customize **per booking**:
  - Set or clear a nullable appointment datetime (`assigned_time_slot_overwrite`), serialized from browser-local input to a UTC timestamp
  - Add additional text hints (`additional_hint_text`) - v1 uses plain text with newlines converted to `<br />` in HTML
- POST endpoint sends emails to selected bookings using existing email pipeline (ParameterReplacer + RichTextBlocksToHtmlRenderer)
- `confirmation_sent` flag set to `true` in `booking-confirmation` (NOT booking) after successful send
- UI shows which confirmations have been sent
- Email preview available before sending
- Preview is informational under last-write-wins; dispatch uses current saved data, not a frozen preview snapshot
- Autosave completion, account-scoped draft recovery, and interrupted-dispatch recovery follow Phases 2–4 of [the current plan](0005-admin-booking-management.md#implementation-phases)

### UI Constraints

- Desktop-only (≥1280px width), mobile/tablet on best effort using responsive design
- Reuse existing SvelteKit + Tailwind stack

## Non-goals

- Real-time collaboration (no WebSocket/live updates)
- Bulk CSV import/export of assignments
- Rich text editor for `additional_hint` in v1 (defer to v2; v1 uses plain text only)
- Advanced analytics or reporting dashboards
- Undo/redo functionality for assignments
- Optimistic locking for concurrent edits (v1 uses "last write wins")

## Decision

### Architecture

**Frontend**:

- The existing SvelteKit frontend serves protected admin routes (`/admin/*`) with `@sveltejs/adapter-node`.
- SvelteKit server routes validate sessions and manage HTTP-only cookies; each protected entrypoint enforces authorization.
- Component and context instances own mutable client interaction state; credentials and authorization decisions stay server-side.

**Backend**:

- Strapi requires a configured custom admin role; verify least-privilege grants in the deployment environment.
- The booking-confirmation API provides protected preview, send, create, and update operations.
- Assignment mutations enforce the deadline and transactional history rules in the [current implementation plan](0005-admin-booking-management.md).
- The shared confirmation renderer serves preview and delivery; email transport is not required for deterministic rendering tests.

**Why This Approach**:

- **SvelteKit reuse**: Avoids separate admin app (React/Vue) which would add maintenance overhead
- **adapter-node**: Enables HTTP-only cookies (more secure than localStorage)
- **Separate collection type**: `booking-confirmation` as collection (not component) enables fine-grained permissions and better audit trail
- **Checkboxes over drag-drop**: User requested checkboxes for clarity; simpler to implement and test

### Email Template Placeholders

The [central template placeholder reference](../docs/template-placeholders.md) defines supported names, verification/confirmation and subject/body availability, generated content, and examples.

### Data Schemas

**booking-confirmation** (collection type):

```
{
  booking: Relation<oneToOne, Booking>,
  assigned_time_slot: Relation<manyToOne, TimeSlot>,
  assigned_time_slot_overwrite: string | null,
  additional_hint_type: Enum<'text' | 'rich'>,  // Default: 'text'
  additional_hint_text: string | null,
  additional_hint_rich: RichTextBlocks | null,
  confirmation_sent: boolean  // Default: false
}
```

**booking** (updated relation):

```
{
  confirmation: Relation<oneToOne, BookingConfirmation>  // MappedBy 'booking'
}
```

**config** (updated):

```
{
  confirmation_email_subject_template: string,  // Required
  confirmation_email_body_template: RichTextBlocks  // Required
}
```

### API Contracts

**Endpoint: `POST /api/booking-confirmations/send-emails`**

The [canonical send contract](../backend/API-DOCUMENTATION.md#send-returns-one-outcome-per-booking) owns request examples, nullable timestamp customizations and per-booking outcomes.
Preview and send requests use the configured `Config.time_zone`; surrounding portal display/input stays browser-local.

**Endpoint: `PUT /api/booking-confirmations/:documentId`**

- Applies the shared authorization and transactional mutation/history rules in Phase 2 of [the current plan](0005-admin-booking-management.md#phase-2-persistent-slot-assignment-and-reassignment), also used for confirmation creation.
- Returns 403 until strictly after `route_planning_deadline`; missing or invalid deadline configuration fails closed.

**Endpoint: `POST /api/booking-confirmations/preview-email`**

- Protected, side-effect-free rendering; request and response defined in Phase 3 of [the current plan](0005-admin-booking-management.md#phase-3-confirmation-customization-and-accurate-preview).
- The explicit request `timeZone` must match the current configured mail zone; see the [canonical preview contract](../backend/API-DOCUMENTATION.md#preview-returns-canonical-content-without-saving-or-sending).
- Send results retain `success` and `error` and may add `deliveryUncertain: true`; such outcomes require an explicit duplicate-risk warning before resend.
- Lost dispatch responses with unknown outcomes use the same uncertainty policy; reconcile available sent status before offering warned resend of unresolved bookings.

**Existing Endpoints** (Strapi built-in):

- `POST /api/auth/local` - Login (returns JWT)
- `GET /api/users/me` - Get current user
- `GET /api/auth/sessions` - Identify and inspect the authenticated user's native sessions
- `POST /api/auth/logout` - Attempt explicitly device-scoped native logout; verification and concurrency limits follow the current plan
- `GET /api/bookings?populate=*` - Fetch all bookings with relations
- `GET /api/time-slots` - Fetch all time slots
- `GET /api/config` - Fetch config

**SvelteKit Routes** (new):

- `POST /admin/login` - Login handler (sets HTTP-only cookie)
- `POST /admin/logout` - Logout handler (clears cookie)
- All protected `/admin/*` entrypoints enforce the shared authentication policy in the current plan

### SvelteKit Route Structure

```
frontend/src/routes/
  +layout.svelte                          - Public layout
  +page.svelte                            - Public booking form
  admin/
    +layout.svelte                        - Admin layout (client UI shell)
    +layout.server.ts                     - Auth and shared booking/config reads
    +page.svelte                          - Overview, inventory and booking table
    +page.server.ts                       - Protected overview reads
    login/
      +page.svelte                        - Login form (client)
      +page.server.ts                     - Login handler (server sets cookie)
    assign-slots/
      +page.svelte                        - Time slot assignment grid
      +page.server.ts                     - Read slots; reuse parent bookings/config
    send-emails/
      +page.svelte                        - Confirmation email workflow
      +page.server.ts                     - Reuse parent data; protected email actions
```

### Component Hierarchy

```mermaid
flowchart TD
    AdminLayoutServer["/admin/+layout.server.ts<br/>(Auth and shared reads)"] --> AdminLayout["/admin/+layout.svelte<br/>(UI shell)"]
    AdminLayout --> DeadlineSummary["DeadlineSummary.svelte"]
    AdminLayout --> LoginPage["/admin/login/+page.svelte"]
    AdminLayout --> Overview["/admin/+page.svelte"]
    AdminLayout --> AssignSlots["/admin/assign-slots/+page.svelte"]
    AdminLayout --> SendEmails["/admin/send-emails/+page.svelte"]

    Overview --> Inventory[Read-only slot inventory]
    Overview --> BookingTable["BookingTable.svelte"]
    BookingTable --> StatusBadge["StatusBadge.svelte"]

    AssignSlots --> DeadlineGate["DeadlineGate.svelte<br/>(blocks if before deadline)"]
    DeadlineGate --> TimeSlotGrid["TimeSlotGrid.svelte"]
    TimeSlotGrid --> TimeSlotCell["TimeSlotCell.svelte (repeatable)"]
    TimeSlotCell --> BookingCheckboxGroup["BookingCheckboxGroup.svelte"]
    TimeSlotGrid --> AutoSaveIndicator["AutoSaveIndicator.svelte<br/>(spinner)"]

    SendEmails --> EmailWizard["EmailWizard.svelte"]
    EmailWizard --> BookingSelector["BookingSelector.svelte"]
    EmailWizard --> EmailCustomizer["EmailCustomizer.svelte"]
    EmailWizard --> EmailPreview["EmailPreview.svelte"]
```

### State ownership

SvelteKit owns credential cookies and server-side session verification.
Protected loads use request-scoped data; mutable assignment, selection, and customization state belongs to component or context instances, not process-global stores.
The current implementation plan defines which proposed state helpers remain and the required autosave, recovery, and navigation behavior.

## Performance and Complexity

**Data Volume Expectations**:

- 50-200 bookings per season
- 20-50 time slots (5 days × 4-10 slots per day)
- Grid complexity: ~450 cells (150 bookings × 3 avg slots per booking)

**Performance Budgets**:

- **Initial Load**: <2s (bookings + time slots fetched server-side)
- **Grid Render**: <500ms (450-600 cells)
- **Assignment Update**: <300ms per booking (auto-saved)
- **Email Send**: <5s for batch of 50 bookings

**Complexity Targets**:

- Grid rendering: O(n) where n = total booking-slot pairs
- Search/filter: O(n) with 300ms debouncing
- State updates: O(1) for assignment changes

**Optimizations**:

- Server-side data fetching in `+page.server.ts`
- Debounced search (300ms); completed edits use immediate per-booking saves.
- Virtual scrolling if grid exceeds 1000 cells (unlikely but available)

## Compatibility and Platforms

**Browsers**:

- 97% of all currently used browsers
- Good layout for Desktop (≥1280px width); mobile possible with less layout capabilities

**Stack**:

- Backend: Strapi 5.x, Node.js v22 LTS
- Frontend: SvelteKit with `@sveltejs/adapter-node`, Node.js v22 LTS
- Email: Nodemailer → Mailhog (dev), configured SMTP (prod)

**Deployment**:

- Docker stack updated to use `adapter-node` build
- Runtime variables: `EXTERNAL_FRONTEND_URL`, `PUBLIC_EXTERNAL_API_BASE_URL`, `INTERNAL_API_BASE_URL` and optional `PUBLIC_EXTERNAL_API_TOKEN`; Compose derives framework `ORIGIN` and the default internal service address
- Standalone Node deployments supply the internal API URL explicitly; no static configuration or localhost fallback

## Security, Privacy, and Compliance

**Threat Model**:

- **Unauthorized Access**: Mitigated by JWT in HTTP-only cookies + server-side role checks
- **CSRF**: Mitigated by SameSite cookie attribute + SvelteKit CSRF protection
- **XSS**: Mitigated by Svelte's automatic escaping; `additional_hint_text` is plain text → HTML with safe `<br />` replacement
- **Data Leakage**: Admin role access to all bookings is expected; role tightly controlled

**Security Measures**:

- Session lifetime and rotation policy: [shared authentication contract](0005-admin-booking-management.md#authentication-and-time-zone-contracts); native compatibility and lifecycle behavior verified in Phase 1
- Logout attempts scoped native refresh-session revocation and clears frontend cookies; failed or unconfirmed cleanup is reported, and issued access tokens retain their native validity
- HTTP-only cookies prevent JavaScript cookie reads, not all XSS attacks
- SameSite=Strict cookie attribute
- HTTPS required in production
- Server-side deadline enforcement in controller
- Input sanitization: HTML entities escaped except `<br />` for newlines

**Privacy**:

- Admins see PII (names, emails, addresses) - expected for admin functions
- Email sending logs success/failure (consider storing in `booking-history` for audit trail)

**Compliance**:

- GDPR: Ensure admin users authorized to process PII
- Retention: Per organization policy (not specified in requirements)

## Test Plan

**Development Methodology**: Test-Driven Development (TDD)

- Red → Green → Refactor cycle for all components, stores, and services
- Post-implementation: verifier-profiler agent to achieve 90% branch coverage

**Test Infrastructure**:

- Backend: Vitest with mocked Strapi services
- Frontend: Vitest + Svelte Testing Library with mocked SvelteKit environment
- E2E: Playwright
- Coverage policy: [current implementation plan](0005-admin-booking-management.md#verification-policy); retain existing global gates and require at least 90% branch coverage for changed admin production files

**Current coverage**:

- Frontend component and server tests live beside their sources; browser regressions live in `frontend/e2e/`.
- Backend API and service tests live under `backend/tests/api/` and `backend/tests/services/`.
- The [current implementation plan](0005-admin-booking-management.md#verification-policy) owns required coverage gates and outstanding scenarios.

**E2E Scenarios** (Playwright):

1. Admin login (valid/invalid credentials, HTTP-only cookie)
2. Booking dashboard (display, status badges, search, filter)
3. Time slot assignment (view-only before deadline, interactive after, confirmation-sent warning, auto-save, tab close warning, reassignment)
4. Confirmation emails (selection, counter, customization, preview, send, deterministic transport-double verification; unavailable Mailhog delivery remains unverified)

**Edge Cases**:

- No bookings, all incomplete bookings
- Booking with no time slots
- Network error during auto-save
- Email send partial failure
- Concurrent admin updates (last write wins)
- Before route planning deadline
- Booking without assigned slot
- Email template missing

**Test Data**:

- Seed script: 3 admin users (admin, authenticated, public), 50 bookings (mix complete/incomplete), 20 time slots, some pre-assigned, some with `confirmation_sent = true`, config with email templates

## Rollout and Monitoring

Use the [current implementation plan](0005-admin-booking-management.md) for remaining deployment acceptance criteria and verification.
Before rollout, rehearse schema synchronization and data preservation on a restored PostgreSQL copy using the [database guide](../backend/database/README.md).
Retain matching previous application artifacts and configuration for rollback; do not assume schema changes are backward-compatible.

## Risks and Mitigations

| Risk                                  | Impact | Mitigation                                                                                                                                                                   |
| ------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin credentials compromised         | High   | HTTP-only cookies, JWT expiration, audit logs, HTTPS, strong password policy                                                                                                 |
| Email send failures                   | Medium | Per-booking error reporting, retry mechanism, deterministic transport tests, and separate verification of real delivery                                                      |
| Grid UI performance                   | Medium | Performance budgets, per-booking write serialization, virtual scrolling if needed                                                                                            |
| Concurrent assignment conflicts       | Low    | Document "last write wins", add "Last edited" indicator in v2                                                                                                                |
| Deadline misconfiguration             | Medium | Validate deadlines in Strapi admin, countdown in UI, server-side enforcement                                                                                                 |
| `additional_hint_text` XSS            | Medium | Plain text only, safe `<br />` replacement, no raw HTML                                                                                                                      |
| Auto-save data loss                   | Medium | Immediate partial saves, visible pending/failure states, tab close warning, and account/booking-scoped unsynced customization drafts; see the route-planning saving contract |
| Email template placeholders incorrect | Medium | Preview and deterministic rendering tests; verify real delivery separately in an approved environment                                                                        |

## Remaining deployment decision

Exercise schema synchronization and data preservation against a restored PostgreSQL database matching the deployment version before rollout.
SQLite tests do not establish PostgreSQL migration, locking, or concurrency behavior.
Follow the [database rehearsal and recovery guide](../backend/database/README.md); no automatic-migration guarantee is assumed.

## References

- [Current admin implementation plan](0005-admin-booking-management.md)
- [Database rehearsal and recovery guide](../backend/database/README.md)
- [SvelteKit Adapter Node Docs](https://kit.svelte.dev/docs/adapter-node)
- [SvelteKit Hooks Docs](https://kit.svelte.dev/docs/hooks)
- [Svelte Migration Spec](04-SPEC-svelte-migration.md)
- [Admin routes and components](../frontend/src/routes/admin/)
- [Booking confirmation API](../backend/src/api/booking-confirmation/)
- [Strapi Users & Permissions Docs](https://docs.strapi.io/dev-docs/plugins/users-permissions)
- [Strapi Node Requirements](https://docs.strapi.io/dev-docs/installation/cli#preparing-the-installation)

## Implementation Phases

Follow [the current implementation plan](0005-admin-booking-management.md#implementation-phases) for implementation order, phase acceptance criteria, and completion tracking.
The requirements above remain authoritative for product behavior.
