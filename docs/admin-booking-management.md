# Admin booking management

## The plan owns acceptance and release gates

Track acceptance in [the implementation plan](../tasks/0005-admin-booking-management.md).
The [product specification](../tasks/05-SPEC-admin-booking-management.md) defines the booking workflow.
This guide describes implemented data flows; the plan owns phase status and verification results.
The user deferred the Firefox hostile-whole-response isolation case under the trusted-template/editor threat model; see [FU-001](../tasks/follow-ups.md#bug-description).
The test remains enabled for Chromium desktop/mobile; this deferral does not establish a Firefox no-network guarantee for arbitrary renderer responses or waive the remaining coverage checks.

## Completion rules have one local source

The private `@kjg/booking-completion` package in `shared/booking-completion/` owns field-completion predicates and whitespace/soft-hyphen normalization.
Both applications install it through a local file dependency; nothing is published or downloaded for this package.
Frontend helper paths re-export its functions, preserving existing callers; UI step mapping and presentation remain frontend-owned.
Backend confirmation rendering consumes the same predicates for completion warnings and todo lists.

The frontend bundles the package as a build dependency; the backend retains it in runtime dependencies.
Docker build contexts now start at the repository root, with one root ignore policy and application-specific copies plus the shared source.
Compose, image-build CI, the backend build helper, and README commands use those contexts.
Current acceptance status and verification are maintained in the [implementation plan](../tasks/0005-admin-booking-management.md).
The [frontend build guide](../frontend/README.md#build-locally) describes the runtime commands and production-image limitations.

## Preview and delivery share canonical content

```mermaid
flowchart TB
    Browser[Browser send callback]
    Action[Authenticated send action]
    Send[Native-admin send endpoint]
    Preview[Native-admin preview endpoint]
    Reads[Booking, config and CSS reads]
    Renderer[Pure confirmation renderer]
    Rich[Shared rich-text email renderer]
    Triple[Subject, HTML and text]
    Transport[Email transport]
    Current["Link and assignment still<br>match under planning lock?"]
    Flag["Record the sent flag and any<br>new snapshot atomically"]
    Uncertain[Delivery uncertain]
    Results[Per-booking send results]
    Browser -->|Configured mail zone| Action
    Action --> Send
    Send --> Reads
    Preview --> Reads
    Reads --> Renderer
    Renderer --> Rich
    Rich --> Triple
    Triple -->|Preview: return only| Preview
    Triple -->|Send only| Transport
    Transport --> Current
    Transport -->|Thrown error| Uncertain
    Current -->|No| Uncertain
    Current -->|Yes| Flag
    Flag -->|Either write fails; roll back| Uncertain
    Flag -->|Commit| Results
    Uncertain --> Results
```

`POST /api/booking-confirmations/preview-email` requires native admin authentication and an explicit `timeZone` matching the current `Config.time_zone` before protected rendering.
It returns only `{subject,html,text}` and permits incomplete or unassigned bookings without sending email or writing confirmations/history.
The existing sender retains its assignment eligibility checks and uses the same rendering operation.
Preview and delivery therefore produce equal content for equal inputs; neither freezes data for a later send.

The pure confirmation renderer overlays only supplied customization fields on saved values; `null` clears an appointment override, and an empty string clears a hint.
Shared field-completion checks drive status, warnings, and todos using configured preference counts.
Assigned slots, appointment overrides and configured deadlines use the configured mail zone, never an implicit server zone.
Rich-text blocks preserve supported formatting and generated lists/buttons while scalar/template text and attributes are escaped and URLs are validated.
The verification-email caller shares the replacement/rendering wrapper without sharing confirmation-specific parameters or dispatch effects.
Default confirmations describe approximate planned arrival without a visit duration; populated templates require the [operator wording check](template-placeholders.md#confirmation-times-describe-approximate-arrival) before release rather than an automatic rewrite.

The browser's existing send callback forwards its loaded configured mail zone through the authenticated SvelteKit action, native controller, and service.
Action results use SvelteKit `deserialize`; authentication/permission errors retain 401/403 with fixed guidance, without forwarding upstream error bodies or replaying sends.
The browser preview uses the protected canonical-rendering action; iframe load captures the reviewed mail zone.
A changed mail zone requires refreshed configuration and preview before dispatch; a differing browser zone does not block sending.
Delivery renders saved fields; supplied customization values must agree with those fields or receive a pre-dispatch rejection requiring a save and fresh preview.
After transport returns, the service takes the planning lock and checks whether the confirmation link or any assignment field that resets sent status has changed.
If either changed, the send is uncertain and writes neither the flag nor a snapshot.
Otherwise, the service commits the sent flag and booking snapshot together under that lock.
Only a false-to-true flag transition adds a snapshot; sending again with an already-true flag adds no history.
Known pre-transport failures are ordinary per-booking failures; transport errors and failures to commit the sent flag or snapshot carry `deliveryUncertain: true` and fixed safe guidance.
Neither classification retries transport automatically or promises exactly-once delivery.
The protected status-check action reuses native booking reads without reading template configuration or dispatching email.
It returns only requested sent flags and available confirmation document identities; malformed or missing status is not delivery evidence.
Real SMTP, middleware/grants, and deployed database behavior remain unverified.
The send action validates nested outcomes and projects supported fields before returning success; malformed outcomes use fixed 502 guidance without replay.
See the implementation plan for verification status; historical test totals and intermediate coverage measurements are omitted here to avoid conflicting status records.

## Email configuration does not change browser-local appointments

`Config.time_zone` is a required native Strapi enum, defaulting to `Europe/Berlin`.
The [Config schema](../backend/src/api/config/content-types/config/schema.json) owns the allowed values; provisioning fills missing configuration without replacing valid values or rewriting UTC timestamps.
Missing, unlisted or runtime-unsupported configuration fails actionably before confirmation rendering or delivery.
Requests retain their explicit `timeZone` field, but it cannot override Config.

Public booking uses its existing Config/options load; authenticated pages use the layout's whitelisted Config projection.
One shared notice compares the mounted browser's zone identifier with the configured mail zone and names both when they differ.
It uses existing loaded data, stays absent during SSR and on the public admin login, and does not restrict booking or editing.
Slot labels, grouping, summaries and date/time inputs remain browser-local; only rendered email content uses the configured mail zone.
Deadlines remain absolute instant comparisons.

## Native authentication keeps verification server-side

```mermaid
flowchart TB
    subgraph Browser
        Login[Login form]
        Overview["Admin overview<br>/admin"]
        Assignment[Assignment inventory]
        Email[Confirmation workflow]
        Cookies[HttpOnly token cookies]
        Logout[Logout form]
    end
    subgraph SvelteKit
        LoginAction[Login action]
        Auth[Request-local verification]
        Layout[Authenticated layout]
        Loads[Authorized child loads]
        LogoutAction[Same-origin scoped logout]
    end
    subgraph Strapi
        Native[Native authentication endpoints]
        Sessions[Persistent native sessions]
        User[Verified user and role]
        Data[Bookings and configuration]
        Slots[Time-slot inventory]
    end
    Login --> LoginAction
    LoginAction --> Native
    LoginAction --> User
    LoginAction -->|After role verification| Cookies
    Cookies --> Auth
    Auth <--> Native
    Auth --> User
    Native --> Sessions
    Auth --> Layout
    Auth --> Loads
    Layout --> Data
    Layout -->|Shared page data| Loads
    Loads --> Slots
    Loads -->|Sanitized page data| Overview
    Loads -->|Sanitized page data| Assignment
    Loads -->|Sanitized page data| Email
    Logout --> LogoutAction
    LogoutAction --> Native
    LogoutAction -->|Always clear| Cookies
```

SvelteKit manages frontend-origin access and refresh cookies and forwards credentials only to the configured backend.
Each protected entrypoint verifies authentication independently; a parent layout is not an authorization boundary for its children.
Authentication work may be shared within one request, never through a process-global credential cache.
Strapi owns persistent session records; there is no frontend session database or replacement authentication engine.
The `/admin` overview shows read-only time-slot inventory followed by booking search, filters and the table.
The booking card links to `/admin#bookings`; the former `/admin/dashboard` route returns 404 without a redirect.
Inventory and booking/configuration failures remain distinct so one failed read does not hide the other section.
Overview SSR receives request-local page data rather than populating singleton admin stores.
Shared booking interfaces live in `frontend/src/lib/types/admin.ts`; the unused booking-store runtime is retired.
The authenticated layout owns one paginated booking collection and one whitelisted business-configuration read.
Child loaders authorize independently before awaiting parent data; the overview and assignment loaders retain their separate time-slot reads.
The email loader reuses the parent collection and configuration without a competing read.
Assignment inventory includes every slot page, uses document identifiers, and retains raw timestamps for browser-local presentation.
Assignment interaction state belongs to the page instance; its protected action forwards booking, slot, team and appointment intent using server-owned credentials.

## Shared data drives deadline cards and work hints

Every authenticated admin page shows both deadline cards and, when configured, an `Anmeldestart` card; login does not read protected business data or show the cards.
The configuration projection contains `max_time_slots`, `time_zone`, `usesDefaultTemplates`, the nullable `registration_start`, nullable deadlines (`route_planning_deadline` and `final_deadline`), and the validated, nullable public booking base `external_frontend_url`.
Raw email templates, tokens and transport settings remain server-side.
Missing or invalid dates become unavailable independently, so an unavailable final deadline does not invalidate a known planning cutoff.
Booking and configuration failures retain distinct errors and preserve healthy resources; counts become unknown rather than a successful empty collection.

The planning card groups bookings by street address and the required number of preferred time slots.
The final card groups bookings by all required wizard data, including planning fields.
Each booking belongs to exactly one complete, partial or empty group on each deadline card.
The `Anmeldestart` card shows no booking counts and remains visible as `Anmeldephase begonnen` after the start.
Successful empty collections remain neutral; they do not prove work complete.

The layout owns one mounted, context-scoped clock shared by cards, table phases and existing edit gates.
Dates remain neutral during SSR and use the mounted browser's IANA time zone.
If browser-zone detection is unavailable, deadline dates show a timezone-unavailable/reload message instead of guessing a zone; countdowns, status and permission gates still use UTC instants.
Upcoming deadlines are blue; elapsed deadlines are grey and labelled `abgelaufen`, never green merely because time passed.
Family editing closes at the cutoff; the existing admin assignment gate still opens strictly after the planning cutoff.
The final deadline adds no assignment or email-send restriction.

The table starts with `Adresse` and `Gewählte Zeitfenster`, followed by identity, contact, gift-location and child details, then admin workflow columns.
Planning columns are blue before their cutoff and dark grey with a family-editing-closed cue afterwards.
Final-detail columns are neutral before the planning cutoff, blue between cutoffs and grey after the final cutoff.
Overall status, assigned slots and sent status remain deadline-independent.
Green/orange badges describe field completeness, not editing availability; separate address and gift-location columns preserve the public wizard's combined address-step rules.

Overview work hints distinguish pending planning information from planning gaps needing follow-up after their cutoff.
Remaining family details are not overdue before the final cutoff; incomplete bookings need follow-up after it.
Assignment is recommended only when its existing gate is open and bookings with preferred slots remain unassigned.
The overview uses the grid's preference-aware work classification against saved confirmations, with optional no-preference totals and their unassigned subset shown separately.
Confirmation work is recommended for assigned, unsent bookings, without waiting for full completion or the final deadline.
Several cards may recommend work at once; hints do not redirect users or change permissions.
Completion labels prove only complete required data, assigned slots or recorded sent flags—not human review, route completion or email receipt.

Admin navigation, status labels, warnings and recovery instructions use German.
Names, account identities, saved customizations, configured previews and native diagnostics retain their original content.
The `Versandstatus` column reports the persisted sent flag, not family acceptance or email receipt.
Next to it, `Bestätigungshinweis` shows a single-line preview of the saved confirmation email hint, regardless of sent status or deadlines.
The preview replaces line breaks with spaces and shows an ellipsis when the text does not fit.
Missing or whitespace-only hints leave the cell blank.

## Both admin pages share booking details without sharing edit state

Open a booking from its overview row or its `Details` button; name and email text remain selectable.
The overview selects by document ID and reads the booking and its saved time conflicts from the full loaded collection, even when filters hide conflicting bookings or the separate inventory read fails.
Closing returns focus to the row's `Details` button, or to the booking overview heading when the row is gone.

Both pages render `BookingDetailsContent` inside `ConfirmDialog`, which owns the native dialog lifecycle.
The shared content formats saved appointments, time conflicts and family information in the browser's time zone where applicable.
Both dialogs show four separate fields:

- `Termin` shows the saved override or, if there is none, the assigned slot's start.
  When an assigned slot exists and the override differs from its start, the original slot range appears struck through beside the effective appointment.
  Without an assigned slot, `Termin` still shows a saved override and shows `—` only if there is no override.
- `Team` shows the saved team name and its calendar date.
  Without an assigned team, it shows `—`.
- `Bestätigungshinweis` shows the saved confirmation email hint, separately from the family's `Weitere Hinweise`.
- `Versandstatus` shows `Als gesendet markiert` when the saved sent flag is set, `Bestätigung ausstehend` for an assigned but unsent booking, or `Vor einer Bestätigung ist ein Zeitslot nötig` otherwise.
  The sent flag does not prove email receipt.

Plain-text fields preserve spaces and line breaks and wrap long text.
Empty plain-text fields (including whitespace-only values) and empty preferred-slot or child lists show `—`.
Contact names keep their own formatting and fallback.
If all four address parts are blank, the labeled `Adresse` field shows `—`, while unlabeled addresses in assignment rows, work groups and team routes show `Adresse fehlt`.
Partial addresses keep the same format in both views: `street house number, postal code place`, with `Straße fehlt`, `Hausnummer fehlt`, `PLZ fehlt` or `Ort fehlt` in place of each missing part.

The overview injects a link to the assignment page instead of edit controls.
Opening, inspecting, or closing overview details does not request more data; links load their destinations only when followed.
The assignment page supplies its own scheduling controls and pending feedback, manages approval and focus, and passes acknowledged booking updates into the open details.

```mermaid
flowchart LR
    Env["Backend: EXTERNAL_FRONTEND_URL"] --> Config["Config: external_frontend_url"]
    Config --> Layout["Authenticated layout"]
    Layout --> Details["Overview or assignment details"]
    Details -->|Selected documentId| Rule["Shared booking-link builder"]
    Env -->|Email service| Rule
    Rule -->|In email| Family["Parent booking link"]
    Rule -->|In details| Copy["Admin activates copy"]
    Copy --> Write["Clipboard write"]
    Write -->|Unavailable or rejected| Manual["Selectable link for manual copy"]
```

`Buchungslink kopieren` copies the same parent link used in emails without a request, edit, or email dispatch.
Share it only with the intended family.
If the base is unavailable, set `EXTERNAL_FRONTEND_URL`, restart the backend, and reload; other details remain available.
The shared content owns copy feedback and the manual fallback for the current booking and opening, not the dialog or either page.

## Node deployment separates private and public configuration

The production image runs the existing adapter-node artifact on port 3000; its startup script derives framework `ORIGIN` from `EXTERNAL_FRONTEND_URL` before `exec node build` and does not generate a public configuration file.
`getServerApiConfig()` reads `INTERNAL_API_BASE_URL` afresh on each call and returns server-only `internalApiBaseUrl`, plus `externalApiToken` where needed by the existing SSR request client.
Missing internal configuration fails before dispatch; there is no application URL fallback or process-wide configuration cache.
Compose alone defaults that address to the backend service with its configured port; standalone frontends must set it explicitly.
`PUBLIC_EXTERNAL_API_BASE_URL` is always required, including when it explicitly names the frontend origin for same-origin `/api/` routing.
The backend consumes `EXTERNAL_FRONTEND_URL` for booking links and Config's `external_frontend_url`, and `PUBLIC_EXTERNAL_API_BASE_URL` for Config's `external_api_base_url`.

Root server-load data reads dynamic public runtime values and whitelists only `PUBLIC_EXTERNAL_API_BASE_URL` and optional `PUBLIC_EXTERNAL_API_TOKEN` as `publicConfig.externalApiBaseUrl` and `publicConfig.externalApiToken`.
SvelteKit page-data serialization preserves literal quotes, newlines, backslashes, and HTML delimiters without forwarding the server configuration object.
The public booking initializer owns the browser request settings, using `externalApiBaseUrl` and `externalApiToken` without mutating them during SSR.
An explicit nonempty public token override takes precedence; an empty override adopts `Config.api_token`, including after retries or remounts.
Config supplies a token, never a fallback API URL.
Browser requests require initialized runtime settings, not browser globals, static configuration assets or implicit relative URLs.
URL/token values are not build inputs; the public runtime path does not import server configuration or serialize internal addresses.

The [frontend build guide](../frontend/README.md#build-locally) owns startup commands, environment-file handling, derived `ORIGIN`, and trusted-proxy guidance.
Runtime URL changes require process restart or container recreation, not an asset rebuild.
Artifact-only tests copy `build/`, `package.json`, and the entrypoint without development dependencies; container execution and deployed HTTPS/grants remain separate release gates.

## Native sessions have bounded guarantees

Use the approved [authentication contract](../tasks/0005-admin-booking-management.md#authentication-and-time-zone-contracts) for lifetimes, cookie policy, cleanup scope, and failure handling; [route planning](../tasks/0014-route-planning-and-team-assignment.md#phase-1-email-timezone-and-browser-mismatch-notice) owns the current mail-zone contract.
The temporary [FU-011](../tasks/follow-ups.md#fu-011) exception sets backend access-token issuance and the frontend access-cookie cap to 24 hours (86,400 seconds); the cookie never outlives its token.
This workaround increases bearer-token exposure, does not fix refresh, and leaves the 24-hour refresh inactivity and seven-day absolute session bounds unchanged.
Activation requires updated backend/frontend services and a fresh login; existing tokens retain their original expiry.
FU-011 remains open to diagnose refresh and restore short-lived access tokens.
Native idle activity means successful refresh-token rotation, not continuous user presence.
Already-issued access tokens remain independently valid until their expiry after logout or refresh-session expiry.
Concurrent native refreshes can reject a request or create additional records; there is no custom cross-request rotation coordinator.
After login or refresh, SvelteKit caps the refresh cookie using both token expiry and the original login time from the verified native current-session listing.
Missing or invalid native metadata fails closed rather than creating a frontend session record.

Each login supplies a unique native `deviceId`.
Rejected login verification attempts cleanup of that new group before returning an error, without issuing frontend credentials.
The custom logout POST rejects missing or foreign Origin before native calls or cookie changes, using the request origin supplied by the configured SvelteKit runtime.
Same-origin forms and bodyless requests use the same logout operation.
Later logout resolves its group through verified native session data and supplies explicit device scope to native logout.
The native logout response alone does not prove revocation: check native session listings where possible and report unconfirmed cleanup.
Never fall back to all-user logout when identity is unavailable.
For accepted same-origin logout, clear frontend cookies even when upstream cleanup cannot be confirmed.

## The scheduler owns assignment dirty work

The assignment scheduler retains queued, running, and failed work until the latest edit is acknowledged.
Writes for one booking are serialized; different bookings can save independently.
`flush()` drains queued and running writes, including distinct edits arriving while it waits, then rejects the first observed failure without automatically retrying failed edit identities.
`cancel(bookingIds | null)` discards the selected queued edits but cannot cancel running writes; failed running work remains retryable.
The page owns acknowledged confirmations, separate unsaved input and save feedback; the scheduler alone acknowledges edit identities.
Success and navigation checks combine scheduler work with unfinished or failed input; [assignment retry](#the-assignment-grid-uses-the-browsers-day-boundaries) reevaluates the candidate before staging it again.
Internal route exits consult the same pending state and require confirmation; cancellation retains the page and its edits.
Queued saves can start and running saves can finish while the destination loads; only actual page destruction cancels queued work.

## Table controls and approval dialogs support keyboard use

```mermaid
flowchart LR
    Data["Loaded bookings and<br>preference requirement"]
    Completion["Shared completion states"]
    Hint["Full saved hint"]
    Account["Authenticated account ID"]
    Session["Tab-local sessionStorage"]
    Filters["Overview header filters"]
    History["Ordered sort history"]
    Search["Applied name, email,<br>and hint queries"]
    Match["Match all active filters"]
    Sort["Sort matching rows"]
    Preview["One-line hint preview"]
    Data --> Completion
    Data --> Hint
    Completion --> Match
    Hint -->|Search and presence| Match
    Hint --> Sort
    Hint -->|Flatten and clip| Preview
    Account --> Session
    Session -->|Validate and restore on mount| Filters
    Filters -->|Save raw edits and Reset| Session
    Session -->|Validate and restore on mount| History
    History -->|Save columns and directions| Session
    Filters -->|Checkboxes immediately| Match
    Filters -->|Debounce typing 300 ms;<br>restore and Reset immediately| Search
    Search --> Match
    Match --> Sort
    History --> Sort
    Sort --> Preview
```

The overview places labelled searches and always-visible checkboxes under their column headings, outside the sort buttons.
Name matches the displayed full name and email matches only the email address, using trimmed, case-insensitive substrings.
`Bestätigungshinweis` searches the full hint text the same way, including text clipped in the preview.
Hint search treats whitespace runs, including line breaks, as a single space in both the query and the saved text.
Inputs update immediately; the instance-owned debounce helper applies text queries after 300 ms and cancels replaced queries and timers on unmount.

Choices combine with OR inside one group and AND across groups and searches.
Selecting all or clearing every choice leaves that group unrestricted.
Planning covers street address and preferred slots; Details covers contact, gift location and children.
Assignment and delivery use the saved assigned-slot relation and sent flag, not email receipt.
`Mit Hinweis` and `Ohne Hinweis` combine with hint search and other filters; whitespace-only hints count as absent.
Reset clears all searches and restores every checkbox immediately, including when a search is pending, without changing the sort order.
No matches leave the controls and matching/total count visible.

After mounting, the overview reads separate `sessionStorage` entries for filters and sorting using the authenticated account ID before saving either.
Navigation and reload in the same tab restore the raw search text, even if a typed query had not yet applied, the exact checkbox choices, and the full sort history.
Missing or invalid sorting falls back to Name ascending without discarding saved filters.
Missing or invalid filters use their defaults, and blocked storage shows a notice while leaving both controls usable in memory.
Preferences saved before hint filters were added retain their previous selections and leave hints unrestricted.
Booking details and booking records are not stored.
Search text may contain personal data; session storage is not a secure store.

Sorting never changes filters; the most recently used columns break ties in order and retain their directions.
Select `Bestätigungshinweis` to sort alphabetically by the full hint, not just the visible preview.
Only the primary header shows a directional arrow and exposes its direction through `aria-sort`.
Assigned-slot dates remain neutral during SSR, then use the mounted browser's explicit IANA zone.

The shared confirmation component uses a controlled native modal dialog.
The browser owns initial focus, background inertness, and focus restoration; Escape requests cancellation through the existing callback.
Closing or destroying the dialog does not implicitly confirm or cancel an action.
Initial-send approval composes its existing count, warnings and actions into that same owner; sending disables actions and cancellation without adding another modal lifecycle.

## Preference limits and simultaneous visit capacity are different

`config.max_time_slots` sets how many preferred time slots each family must select.
It also acts as the public preference-overbooking multiplier; it does not describe simultaneous visit capacity.

Each time slot's `max_bookings` sets how many visits can take place simultaneously in that slot.
Public preference capacity is `slot.max_bookings × config.max_time_slots`, counting bookings that selected the slot as a preference, not final assignments.
For example, `max_bookings = 2` and `max_time_slots = 3` allow six preference reservations for a slot representing two simultaneous visits.
Each booking ultimately receives one assigned slot, not three visits.

By default, admin final assignments are capped by the destination slot's `max_bookings`, independently of `config.max_time_slots`.
The capacity warning compares assigned bookings with that slot's simultaneous visit capacity; the row controls, details chooser and backend use the same limit.
Full or over-capacity slots retain existing assignments and permit removal and unchanged-slot edits, but reject additional assignments unless explicitly overridden.
Missing or invalid capacity never falls back to the global preference count.
Invalid capacity makes the assignment inventory unavailable, but backend unchanged-slot edits and unassignment remain allowed so existing bookings can be corrected.
Phase 6 of the [route-planning task](../tasks/0014-route-planning-and-team-assignment.md) retains this cap and explicit overrides while adding advisory conflict review.

The checkbox beside a full slot's warning explicitly allows further assignments to that slot on the current page.
The warning remains visible, and an active checkbox stays available even if occupancy drops below capacity.
The page owns the selected slot IDs; the row controls, details chooser and assignment staging/retry share that state.
Unchecking restores normal blocking without removing saved bookings.
Reload clears all checkbox overrides, not the saved assignments.
The protected assignment request sends the current destination's override explicitly; no override setting is stored or shared with other admins.
Only the occupancy cap is bypassed: capacity validity, authentication, deadline and existing approval rules still apply, and public reservations are unchanged.
The [API reference](../backend/API-DOCUMENTATION.md#create-and-update-share-one-mutation-boundary) defines the request-only flag.

Implementation references:

- Family preference count and explanation: `frontend/src/lib/components/steps/TimeSlotStep.svelte`.
- Public reservation capacity and admission: `backend/src/api/time-slot/services/time-slot.ts` and `backend/src/api/booking/services/booking.ts`.
- Admin slot-capacity checks: `frontend/src/lib/utils/bookingPlanning.ts`, `frontend/src/routes/admin/assign-slots/+page.svelte` and `backend/src/api/booking-confirmation/services/assignment.ts`.

## The assignment grid uses the browser's day boundaries

The grid resolves the browser's IANA time zone on mount, then uses it for day keys, headings, and slot ranges.
SSR emits a waiting state rather than guessing the browser's zone.
Desktop days occupy columns with shared index-aligned rows, including uneven cell heights; mobile completes each day before the next.
Preferred-slot and current-assignment membership, selection, loading, hover, and callbacks use document IDs even when numeric IDs differ.
Public-booking formatting and reservation credits remain unchanged.
Protected slot reads and saved-confirmation acknowledgments require an end strictly after the start, comparing validated instants through one shared positive-duration assertion.
An invalid interval produces fixed guidance to correct the slot in the administration and reload before continuing; the portal neither repairs stored data nor invents a visit duration.
The two boundaries retain their existing timestamp-validation contracts, including valid offset spellings.

Grid rows reuse the loaded `AdminBooking` collection for full addresses and notes cues; missing address parts stay explicit.
`bookingPlanning.ts` owns address presentation and village/street/natural-house-number ordering, with stable name/document-ID ties.
Compact rows place the address beside the name and use centered separators between bookings within a slot.
Copies assigned elsewhere initially show only name, address and an accessible expansion button; expansion restores their inline reassignment, clock/team controls and details action.
Rows, work groups and team visits open the same page-owned dialog, which adds the slot chooser to the [shared booking details](#both-admin-pages-share-booking-details-without-sharing-edit-state).
The deadline warning remains visible before editing opens; individual assignment controls stay disabled while details remain accessible.

The popup's native per-booking slot chooser lists all slots chronologically, marks family preferences and disables full alternatives while retaining the current assignment and unassignment.
It reuses the page's deadline, capacity and booking-scoped scheduling locks, approval owner, saved acknowledgments and retry/restore feedback rather than creating another editor.
Cancellation makes no write and restores the saved selection; stacked approval and popup closure retain native dialog focus handling, with guarded focus recovery when saving temporarily disables the chooser.
Choosing outside a nonempty preference set requires approval before staging; already-sent consequences share that approval.
Families without preferences remain optional, need no preference-exception approval and appear in an initially collapsed supplementary section.
Assigned bookings also appear in their assigned slot, without duplication inside a slot.
Two compact work groups follow all slot rows and precede the optional section: preferred bookings without an assigned slot, then preferred bookings with a slot but no team.
Each group shows unique-booking counts, geographically ordered names/addresses and the same Details action as the grid.
No-preference bookings stay in the optional section rather than appearing again in either group.
Progress counts and reveal actions distinguish both groups, optional totals/unassigned bookings and flagged assignments outside preferences or with team overlaps.
These cues are derived from the existing assignment owner, not stored as another booking status.

Each slot row also has a labelled native team select beside its planned-time input.
The Details popup renders the same `BookingSchedulingControls.svelte` controls without removing them from the rows.
Both locations share pending values, callbacks and save ownership; parent-entered details remain read-only.
Details targets the acknowledged assigned slot, regardless of which row or work group opened it.
Without a saved slot, its team/time controls remain disabled until the existing chooser's assignment is acknowledged.
Selecting a team supplies the booking, row slot and team together; no checkbox selection is needed first.
Chronological `optgroup` labels use teams' fixed calendar dates; dropdowns and the team overview share `compareTeamNames` for alphabetical names within each day, with document-ID ties.
Option visit counts include unique saved bookings, including assigned bookings without preferences.
The saved current team is marked explicitly; other options show occupied/free hints from another acknowledged booking with that exact assigned slot and team, excluding the current booking and including assigned bookings without preferences.
These exact-slot hints neither calculate appointment overlaps nor restrict selection; separate candidate-time conflict cues appear alongside them.
Teams outside the row's displayed browser-local day use the `Anderer Tag: ` prefix, not a comparison with the booking's appointment day.
The assigned row shows its current team value; other copies show an assignment prompt so choosing the same team can assign a different row's slot.
Where membership exists, the select offers removal separately from its assignment prompt.
Supplementary copies offer only their current team and removal, not another assignment flow.

The assignment owner is the page's acknowledged booking confirmations; slot membership, summaries and work counts change only after a successful save response.
Unfinished, approval-pending and failed scheduling input stays separate and explicitly unsaved.
Completed slot/team/time edits submit one atomic partial patch immediately through the existing per-booking serializer.
Their scheduling group locks across repeated rows and Details, while unrelated bookings remain editable; retry reevaluates the candidate and restore discards only that booking's unsaved work.
If a requested team is no longer available, retry retains the failed intent with restore/reselect guidance instead of saving only its slot.
The time-only editor retains the effective browser-local day; returning to the original slot's local date/minute clears the override and restores its exact timestamp.

`planningAssignmentPatch` composes relation changes against the acknowledged confirmation and current browser-local slot clock.
With the current sent flag set, it preserves the full effective instant and materializes an override when a different slot would move it.
Otherwise, it discards the custom time and uses the selected slot's clock on the team's fixed calendar day, or the slot's own date without a team.
Unchanged relations do not reset a custom appointment.
The browser sends a required composed override even when its value is unchanged if omission would trigger backend relation-change cleanup.
Team calendar labels are never interpreted as UTC instants for this composition.
If the sent flag is true but no effective appointment exists, assignment uses the ordinary unsent composition rather than claiming to preserve a nonexistent appointment.
The existing sent-change approval still applies; only its successful save resets the flag, never page loading, cancellation or failure.
Nonempty malformed appointments retain actionable failure/restore behavior; only their known composition error can produce an unavailable option-preview cue, not unrelated calculation failures.
Day changes and team-day mismatches use the existing accessible approval dialog alongside preference and sent-change warnings.
Changed cross-day team selections always require that approval against the source row slot, including first assignments, preserved sent appointments already on the team day and same-team moves from another row.
Staging, retry and dialog wording share the same candidate/source-slot check; no-op selections, clock-only edits, team removal and source-null popup slot changes retain their existing approval rules.

Confirmation cues and the unique pending count reuse `isReadyForConfirmation` against saved confirmations.
The details popup explains that confirmation needs an assigned slot; optional bookings remain optional.
The saved sent flag proves neither delivery nor whether pending work is a first send or resend.
Sent-change approval in both editors shares one family-visible consequence message; cancellation and failed writes leave the saved flag unchanged.
An internal team-only change with unchanged slot and override needs no sent-change warning or new confirmation-pending cue.
Slot identity and override representation still count as family-visible because customized templates can render them separately.

The page and banner share one context-owned clock sample, so enabled controls, status text, and countdown cross the deadline together.
The clock is unavailable during SSR, updates once per second after mount, and is disposed by its owning component.
A standalone admin banner owns its own clock; no mutable time is shared across requests or route instances.

### Team conflicts use effective appointment intervals

`getPlanningInterval` uses the full overridden UTC start when present, otherwise the assigned slot start, and adds that slot's original duration.
Both effective endpoints are reduced to UTC minutes before comparison.
Two intervals conflict only when each starts before the other ends; touching endpoints are compatible.
`getPlanningConflicts` compares unique saved visits for the same team and excludes the candidate booking's previous allocation.
Assigned optional visits and visits outside the nominal team day remain part of that inventory.

Row, Details and chooser scheduling changes combine overlap review with the existing preference, day and sent-change approval.
Fresh, retried and recovered email appointment changes use that same interval review through the wizard's existing customization-warning owner.
Explicit override clearing can also conflict by restoring the original slot; unchanged appointments and hint-only edits do not request overlap approval.
Retry evaluates current acknowledged allocations; cancellation stages no change, and approval does not enable a capacity override.
This is advisory portal review, not a backend rejection rule or a live cross-admin scheduling guarantee.
Native team options evaluate the intended slot/team candidate with the same sent-preservation and unsent-composition rules as an actual selection.

Saved conflicts extend the unique flagged count without making no-preference bookings required work.
Team cards count affected visits, schedules mark conflicts and Details lists the conflicting visits' effective intervals.
The explanation identifies the original-slot-duration basis and states that travel time, availability and breaks are unchecked.
Pending or failed changes never replace the saved conflict map, and family confirmations gain no duration text.

### Team removal retains one conditional intent

Removal is available only when that booking has no unfinished, queued, running or failed scheduling work.
Its option explains the acknowledged sent-flag rule: keep the slot and override when currently sent, otherwise keep the slot and clear the override.
The full saved appointment remains visible.
Removal bypasses relation composition and sends only `assigned_team: null`; the backend applies conditional cleanup atomically.
Candidate feedback includes that cleanup, so a resulting day change still requires the existing approval.
An internal removal that changes no family-visible field needs no sent-change warning or reset.

The existing booking scheduling group stays locked through approval, saving and failure; other bookings and team controls remain independent.
The assignment page has no hint editor and does not coordinate edits on another page.
Failed removal retains its own null-team patch rather than merging a later appointment edit.
Explicit retry first uses the protected `refreshAssignment` action to read only that booking through the existing populated collection owner.
`readAdminBookings` accepts a required document-ID filter or `null` for the existing complete collection reads; both paths share normalization and pagination checks.
The refresh action reuses the saved-confirmation projection and never writes.

Retry adopts the refreshed confirmation and reevaluates the explanation and approval against its current sent flag.
Read failure retains the operation with retry/restore guidance and performs no write.
Cancelling retry approval retains the failed removal; restoring clears it without reverting the newly acknowledged state.
If the read finds membership already absent, it retires that removal without another mutation, history entry or new-save success claim.
A read finishing after page destruction cannot start a removal write.

## Relation declarations match shared targets

Confirmations reference slots and daily teams through unidirectional `manyToOne` relations; history records reference bookings through `manyToOne`.
Booking and confirmation retain their one-to-one link.
Use the [database transition and recovery instructions](../backend/database/README.md) for preservation rehearsals, generated types and native duplicate-create behavior.
The route-planning plan owns verification status; SQLite results do not establish PostgreSQL rollout behavior.

## Confirmation edits share one transaction

```mermaid
flowchart TB
    subgraph Browser
        View["Inline checkbox, team and clock<br>Disclosed row input"]
        Details["Details popup<br>Slot, team and clock controls<br>Saved status, confirmation link"]
        Email["Email date/time edit<br>Fresh, retry or recovery"]
        Saved[Saved confirmations]
        Clock[Scoped deadline clock]
        Capacity["Slot capacity and page-local<br>override checkboxes"]
        Compose["Browser-local composition<br>Current sent-flag rules"]
        Review["Current candidate review<br>Team day, overlaps<br>Sent consequences"]
        Queue[Per-booking pending patches]
        Allocation["Grid, work lists<br>Counts and team routes"]
        Clock --> View
        Clock --> Details
        Saved --> View
        Saved --> Details
        Saved --> Allocation
        View -->|Assignment or clock edit| Compose
        View -->|Toggle slot exception| Capacity
        Capacity -->|Current capacity permission| Compose
        Capacity -->|Current request-only flag| Queue
        Details -->|Slot, team or clock edit| Compose
        View -->|Conditional removal| Review
        Details -->|Conditional removal| Review
        Saved --> Compose
        Compose -->|Assignment candidate| Review
        Saved --> Review
        Email --> Review
        Review -->|Approved partial patch| Queue
    end
    Action[Protected SvelteKit action]
    Entry[Native admin create/upsert]
    Response[Sanitized confirmation]
    Queue --> Action
    Action --> Entry
    subgraph Transaction
        Lock[Lock singleton config row]
        Check["Deadline, ownership<br>Slot capacity, explicit override"]
        Save["Confirmation and applicable<br>sent-flag reset"]
        History[Existing history writer]
        Lock --> Check
        Check -->|Changed fields| Save
        Save --> History
    end
    Entry --> Lock
    Check -->|No change| Response
    History --> Response
    Response --> Action
    Action -->|Safe acknowledgment| Saved
    Action -->|Matching edit only| Queue
```

Existing create/update controller actions call the focused assignment service.
The [application plugin configuration](../backend/config/plugins.ts) disables GraphQL entirely; clients use the [supported REST endpoints](../backend/API-DOCUMENTATION.md#protected-operations-require-a-verified-admin-user).
The service reuses an existing booking confirmation, counts linked bookings rather than detached confirmations, and commits changed assignment/customization, applicable sent-flag reset, and actor/before/after history together.
Any database-write failure rolls back the transaction.
Unchanged confirmation fields retain their sent flag and identity without a change-history entry.
The public booking history path remains unchanged; confirmation content rendering now follows the shared pipeline described above.

Explicit slot unassignment resolves both team and appointment override to `null` inside that same transaction.
A combined clear-slot/nonempty-team-or-override patch is rejected without writes or history.
Without an explicit appointment, a changed slot or team preserves the full effective instant when currently sent and otherwise clears the override.
The backend persists browser-composed UTC values without inferring the device or mail timezone; unchanged relations preserve saved custom times.
Change detection and history use the resolved cleanup fields, so successful cleanup cannot leave an orphaned override or omit its audit effect.

The [API reference](../backend/API-DOCUMENTATION.md#create-and-update-share-one-mutation-boundary) defines wrapped assignment/customization patches and omitted-versus-null override semantics.
The controller derives the actor from authenticated native user state; callers cannot supply actor, sent flag, rich-hint fields, or a replacement booking through this operation.
Native mutation responses use Strapi's sanitized `{data,meta}` envelope with confirmation identity, resolved slot identity/start/end, team identity/name/date, override, hint and sent status.
Missing authentication, non-admin access, invalid input/configuration, missing records, capacity rejection, and unexpected failures have distinct safe responses.

Tests execute actual controllers/services against disposable SQLite with supplied authenticated state, including rollback and native registration after restart.
HTTP/JWT middleware, body-parser ordering, runtime grants, and PostgreSQL row-lock behavior remain unverified.
The browser submits `bookingId` with changed `timeSlotId`, `teamId` and/or JSON `assigned_time_slot_overwrite` fields to `?/saveAssignment`; an explicit empty slot or team represents removal of that relation.
An enabled destination-slot checkbox also supplies the request-only capacity override.
The assignment prompt itself never submits an empty team value.
Relation IDs and any required composed appointment travel in one request; unrelated fields are omitted.
The action authenticates before parsing, invokes the transactional create/upsert operation, and returns the resolved confirmation or a fixed safe failure.
Both save actions reuse one saved-confirmation validator for identity, slot dates, team membership, override, hint and sent status.
It reuses `normalizeTeam` and verifies explicit fields plus authoritative slot-unassignment cleanup before acknowledging a save.
Mutation-time 401/403 responses retain their authentication/permission status with fixed guidance; the action neither forwards upstream bodies nor automatically replays writes.
The browser decodes SvelteKit's action result with `deserialize`, never reads token cookies, and does not choose a confirmation ID or perform a separate sent-flag reset.
Assignment acknowledgments resolve team metadata by the returned document ID against the current acknowledged team catalog, falling back to response metadata when that entry is unavailable.
This keeps an older booking response from undoing a team rename while retaining authoritative relation identity and other confirmation fields.

Dialog approval stages intent only; cancellation restores the controls, failed saves retain unsaved intent and sent status, and successful acknowledgments replace the saved confirmation.
The superseded optimistic assignment store is retired; pending input never acts as a second allocation source.
Grid rows and approval messages share `getBookingName`, preserving partial names and using `Unbenannt` for missing names; email fallback and cancellation behavior are unchanged.
Native disabled controls enforce view-only mode for keyboard and pointer interaction.
The approved obsolete store transport/batch, standalone reset/browser-confirm, and global unload APIs were replaced after behavioral coverage passed.

## Completed customization edits save independently

`EmailCustomizer` retains unfinished datetime/hint input locally and completes valid edits through one change/blur path.
Completed changes save immediately through `EmailWizard`'s existing per-booking scheduler; the protected `saveCustomization` action forwards only the field patch and booking identity to the shared mutation.
The action compares the page's captured `expectedOwnerId` with the authenticated user before forwarding a write; a mismatch returns 409 without revoking the current session.
Per-field edit identities prevent an older acknowledgment from clearing newer input or replaying an already-acknowledged sibling field.
The selection context retains only unsynced customization fields; the page's canonical booking array owns acknowledged fields and sent status through its wizard binding.
Acknowledgments replace the full saved confirmation, including its slot and team membership, without replacing unfinished or queued independent input.
Hint and appointment saves therefore retain the backend's current membership rather than dropping it or copying stale page membership.
Scheduling and hint fields lock independently through approval, saving and failure; the other field and other bookings remain editable.
The datetime editor requires an assigned slot and uses the same original-local-minute reset comparison as assignment.
Failed fields remain unsaved until explicit retry or restore and are excluded from later independent patches.
Retry reevaluates current saved data and required approval; restore retires only that field's edit and draft identity.
Preview/send barriers wait for queued and in-flight writes but do not retry failed fields or complete unfinished input.

Email appointment review uses the same pure candidate and team-day comparison as assignment.
A UTC timestamp outside the current team's browser-local calendar day requires approval even when unsent.
Explicit `null` restores the original slot's appointment and compares that date with the current team day.
Approval retains membership; cancellation leaves the saved appointment and team unchanged.
Same-day edits and edits without a team gain no generic day-change approval.
The configured mail zone remains a notice, not an editing constraint.

Fresh edits, failed-field retries and recovered drafts evaluate the acknowledged booking, not a stored confirmation snapshot.
Currently sent, family-visible changes also show the existing sent-status consequences in that same dialog; unsent day exceptions do not claim a sent-status reset.
An independent hint save uses its own field patch and cannot replay an unapproved appointment.

## Draft recovery is scoped to the verified account

The authenticated layout alone activates the draft owner, using the server-verified user ID.
The wizard backs up unsynced field values and edit versions before network writes under `kjg:admin-customization:` keys scoped to account and booking.
Records contain no credentials, complete bookings, or saved confirmation snapshots.
Same-account login after expiry retains recovery data; explicit logout and account switching purge workflow drafts without touching unrelated storage.
Initialization discovers foreign-account records even after an interrupted purge removed the owner marker.

Recovery reuses the existing field-edit owner and scheduler.
Fresh and recovered appointments share current-data validation.
Missing slots, invalid timestamps, unavailable bookings, closed deadlines and required sent-change, team-day or overlap approval defer affected recovered fields; unrelated editing and dispatch remain usable.
Recovery separates ready hints from deferred appointments before staging.
Recovered scheduling exceptions wait for explicit review against current booking/team allocations; preview, send and backup retries cannot approve or replay them.
Cancelling review retains the field's backed-up value and version for another explicit recovery attempt.
A successful server acknowledgment retires matching in-memory edits independently of browser cleanup.
Failed version-matched cleanup has its own retry and never resends acknowledged network fields.

Logout checks instance-scoped live scheduler callbacks as well as stored drafts before retiring editors, so a failed backup cannot bypass discard approval.
Internal wizard navigation also warns when edits lack a current backup or acknowledged drafts still need cleanup.
Storage events and a native, metadata-only `BroadcastChannel` retire old-owner editors in other open pages; they do not replicate edits or coordinate authentication.
Storage failures remain visible and do not prevent native logout; the UI gives recovery or manual-cleanup guidance rather than claiming a safe backup or complete purge.

## The confirmation workflow starts with the shared booking table

Step 1 uses the overview's columns, sort controls, and filter rules, but applies text searches immediately.
Its delivery filter starts at `Bereit zum Senden`, meaning an assigned slot and no sent flag.
The filter can also show unassigned and sent bookings.
Any unsent booking is eligible for selection, even without an assigned slot.
You can select rows individually or use `Alle sichtbaren auswählen` to add eligible visible rows.
`Auswahl aufheben` clears the entire selection.
Filters keep hidden selections.
The page summary covers the full inventory and selection; the table summary covers only visible bookings and their selections.
In each scope, assigned, with preferred slots, and total count bookings in that scope, not just selected recipients.
While scrolling horizontally, `Name` pins to the left edge in the overview and beside `Auswahl` in Step 1.
The table and stepper use the full page width with normal padding in Step 1; later steps use the narrower wizard layout.

### Confirmation follow-up locates a booking without selecting it

Details on both pages link ready bookings to `/admin/send-emails?bookingId=<documentId>`.
Only the assignment page guards navigation when scheduling changes are pending.
The protected email loader resolves the target against its authorized parent booking collection without another lookup.
Missing targets produce safe guidance; failed collection/config reads retain the existing load error.
The newly mounted selection step filters to the target's delivery status, focuses its row once, and leaves recipient checkboxes unchanged.
Sent and slotless targets retain their normal status and restrictions.
Later filtering, save acknowledgments and returning to selection do not rearm focus.
The link neither previews nor dispatches email; current eligibility, explicit failed-save recovery, reviewed preview and uncertain-delivery safeguards still apply.

## Daily-team writes share the planning boundary

```mermaid
flowchart TB
    Controls[Inline team controls]
    Operation[Per-team input and operation]
    Actions[Protected team actions]
    subgraph Transaction["Team write transaction"]
        Lock["Lock Config row and<br>check planning deadline"]
        Mutation[Write team change]
        History["Snapshot each assigned booking<br>with actor and old/new names"]
        Commit[Commit team and snapshots]
        Rollback[Roll back all writes]
        Lock -->|Planning open| Mutation
        Lock -->|Planning closed| Rollback
        Mutation -->|Material rename| History
        Mutation -->|No material rename| Commit
        History --> Commit
        Mutation -->|Write fails| Rollback
        History -->|Any snapshot fails| Rollback
    end
    Saved[Saved daily teams]
    Reads[Paginated protected read]
    Guards[Existing navigation guards]
    Controls --> Operation
    Operation --> Actions
    Actions --> Lock
    Commit -->|Authoritative acknowledgment| Saved
    Rollback -->|Failure for retry| Controls
    Reads --> Saved
    Saved --> Controls
    Operation --> Guards
```

The `team` collection stores a required name and fixed `YYYY-MM-DD` calendar label, not a timezone-converted instant.
Its protected REST controller reuses confirmation authorization; reads permit admins before the planning cutoff, while create, rename and delete require an open planning gate.
Both mutation owners use the shared Config-row lock inside their transactions.
Team writes do not depend on assignment capacity.
The portal Admin role alone receives team grants; public-token scope stays unchanged.
The [team API reference](../backend/API-DOCUMENTATION.md#daily-teams-use-protected-rest-collection-operations) defines validation, pagination, response shapes and recovery.

The assignment page owns acknowledged teams and separate per-team input, saving and failure state; it does not use the booking serializer for team CRUD.
Creation suggests an available numbered name for that day; completed names save immediately, and only the affected team's conflicting controls lock.
Team acknowledgments also refresh matching saved-membership metadata, so renamed teams appear consistently in booking summaries without a confirmation write or sent-status change.
Cancelling creation returns to that day's creation button; acknowledged name edits restore their control only if focus has not moved elsewhere.
Retry retains failed intent, while cancel or restore discards unsaved input; dirty, running and failed operations participate in existing navigation, unload and logout checks.
Team and slot reads report failures independently and preserve healthy results.
Displayed days combine browser-local slot dates with stored team labels, including team-only dates after a device-zone change.
One shared desktop team row keeps later slot rows aligned; mobile retains day-major ordering.
The shared `isCalendarDate` predicate validates backend team input and frontend reads/actions without converting calendar labels between zones.

### Team routes show acknowledged visits

Each saved team card has an initially collapsed native visit schedule; several schedules can stay open together.
Schedules and counts derive from unique acknowledged booking document IDs and their saved team membership, including assigned bookings without preferences.
Pending or failed edits do not change these lists or counts.
A successful acknowledgment reorders the saved visits; reload reproduces that order.

Visits use the override appointment or the assigned slot's start, ordered by browser-local date and minute, then display name and document ID.
Seconds and milliseconds do not break same-minute ties.
Each visit shows its full effective date/time, family and address, and opens the existing page-owned booking details.
A visit outside its team's day stays under that team with its actual appointment and a team-day cue; the mail-zone notice remains non-blocking.
Routes contain no scheduling controls.

Teams with saved visits have a disabled delete button and a visible explanation.
The backend's empty-team check remains authoritative when another administrator changes membership; existing failure and retry controls handle that race.

## Delivery recovery never automatically resends

```mermaid
flowchart TB
    Outcomes[Projected send outcomes]
    Evidence[Retain delivery evidence]
    Ordinary[Ordinary retry candidates]
    Unresolved[Unresolved delivery]
    Identity[Success awaiting identity]
    Check[Protected status action]
    Native[Native booking inventory]
    Canonical[Canonical booking data]
    Risk[Duplicate-risk confirmation]
    Send[Protected send action]
    Outcomes --> Evidence
    Evidence -->|Known failure, no prior risk| Ordinary
    Evidence -->|Unresolved earlier delivery| Unresolved
    Evidence -->|Success, identity available| Canonical
    Evidence -->|Success, identity unavailable| Identity
    Identity --> Check
    Unresolved -->|Online or manual check| Check
    Check --> Native
    Native -->|Status and identity| Check
    Check -->|Merge available status| Evidence
    Unresolved --> Risk
    Risk -->|Explicit approval| Send
    Ordinary --> Send
    Send --> Outcomes
```

The wizard projects only requested booking outcomes and preserves valid successes when another result is missing or malformed.
Known pre-dispatch rejection permits ordinary retry only without earlier unresolved delivery; a later rejected resend cannot resolve that earlier risk.
Acknowledged success remains protected while missing canonical confirmation identity awaits a status read, including failed or incomplete reads.
Reset and reselection cannot discard either retained uncertainty or that positive delivery evidence.
Reconciliation reads available saved status; a true flag resolves uncertainty without claiming which delivery attempt succeeded.
The results view separates ordinary retry from a duplicate-risk-confirmed resend and disables repeated dispatch while requested saves flush or sending is pending.
Every send path retains the reviewed-zone and successful-autosave requirements.

Delivery outcomes remain in the current wizard instance, not a durable send ledger.
After reloading or opening another page, check saved sent status before manually retrying a potentially interrupted send.
The [implementation plan](../tasks/0005-admin-booking-management.md#phase-4-batch-sending-and-failure-recovery) owns final recovery acceptance.

## Fixtures do not prove deployment behavior

Admin browser fixtures must configure an isolated backend origin before frontend startup, assert expected traffic, and fail on occupied ports rather than use another service.
They must authenticate through application routes and provide nonempty booking data.
Email verification will use deterministic transport doubles for content, rejection, partial failure, and uncertain delivery; no external SMTP delivery is required for those tests.

The [implementation plan](../tasks/0005-admin-booking-management.md) is the source of truth for current acceptance status and verification results.
Tests use synthetic fixtures and transport doubles; they do not establish actual SMTP delivery, deployed HTTPS/cookies, least-privilege runtime grants, PostgreSQL migration/concurrency, or production performance.
Disposable SQLite tests verified real-Strapi persistence across recreation and transaction rollback, but used synthetic configuration and application-level effect guards rather than an OS sandbox.
Production remains PostgreSQL; rehearse its upgrade with representative restored data using the [database guide](../backend/database/README.md).

## Coverage is collected once per environment

The frontend uses standard Vitest blob reports: browser and Node/SSR tests execute once each, then report-only merging enforces the existing per-file gates.
Svelte components and the public reactive stores named in the [verification policy](../tasks/0005-admin-booking-management.md#verification-policy) have browser-owned coverage; shared logic retains credit from both environments.
SSR behavioral assertions still execute, but their component counters do not enter the merge.
No custom provider or counter rewriting is used.
The [frontend test guide](../frontend/README.md#check-and-test) defines the commands; the implementation plan records verification results and remaining gates.
