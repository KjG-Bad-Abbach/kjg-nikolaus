# Booking confirmation and daily-team API reference

Use these endpoints to manage named daily teams, save assignments/customization, preview confirmation content, and dispatch confirmations.
This reference describes local source contracts, not deployed permissions or delivery verification.
The [confirmation plan](../tasks/0005-admin-booking-management.md) and [route-planning plan](../tasks/0014-route-planning-and-team-assignment.md#phase-4-named-daily-team-management) own acceptance status and release gates.

## Protected operations require a verified admin user

Create, update, preview, and send require a native Users & Permissions access JWT for a verified user whose role has `type: admin`.
Use `Authorization: Bearer <access-jwt>`; API/service tokens and Administration Panel accounts are not this admin identity.
SvelteKit forwards the server-owned JWT rather than exposing credentials to browser JavaScript.

The controller rejects missing Users & Permissions identity with 401 and authenticated non-admins with 403 before protected work.
Native route permissions must also permit the operation; [startup provisioning](src/provisioning.ts) creates the portal's Admin role and synchronizes its grants exactly with the portal allowlist.
Native permission middleware can return 403 for an ungranted public-role request before the controller's missing-identity guard runs.
The routed actions are `api::booking-confirmation.booking-confirmation.create`, `update`, `previewEmail`, and `sendEmails` (with the same UID prefix).
`sendConfirmationEmails` is a service method, not the send route's permission action.
See the [upgrade and grant checks](database/README.md#existing-users-remain-but-human-sessions-change) before deployment.

Generated GraphQL `createBookingConfirmation`, `updateBookingConfirmation`, and `deleteBookingConfirmation` mutations are disabled, even when the native user has the corresponding write grants.
Use the protected REST operations below for confirmation edits; external clients using those GraphQL mutations must migrate before rollout.
Confirmation queries and unrelated GraphQL operations retain their existing permission behavior.

## Daily teams use protected REST collection operations

All team operations require the same native Users & Permissions admin identity described above.
The [shared identity guard](src/utils/authorizeAdmin.ts) retains the confirmation controller's authentication behavior; API/service tokens are rejected even when granted team CRUD scopes.
Public and ordinary authenticated users cannot read or manage teams, even with native action grants.
[Provisioning](src/provisioning.ts) adds only `api::team.team.find`, `create`, `update`, and `delete` to the portal Admin role's managed grants.
The managed `Booking frontend` token scope remains unchanged.

| Operation            | Endpoint                        | Result                                                    |
| -------------------- | ------------------------------- | --------------------------------------------------------- |
| List teams           | `GET /api/teams`                | 200 with sanitized `{data:[...],meta:{pagination:{...}}}` |
| Create a team        | `POST /api/teams`               | 201 with sanitized `{data,meta:{}}`                       |
| Rename a team        | `PUT /api/teams/:documentId`    | 200 with sanitized `{data,meta:{}}`                       |
| Delete an empty team | `DELETE /api/teams/:documentId` | 204 with an empty body                                    |

There is no single-team GET route.
Use native `documentId` values, not numeric database IDs.
List reads remain available to admins before the planning deadline.
They use native query validation, sanitization and pagination; fetch every page using `meta.pagination` rather than assuming the first page is the complete inventory.
For example, request `GET /api/teams?pagination[page]=1&pagination[pageSize]=25&sort=id:asc`.

Create requires both fields inside `data`:

```json
{
  "data": {
    "name": "Team 1",
    "date": "2026-12-06"
  }
}
```

Rename accepts only `{"data":{"name":"Evening team"}}`.
Names must be strings and remain nonblank after trimming; saves store the trimmed value.
Dates must be real calendar dates in exact `YYYY-MM-DD` form, not timestamps, and remain fixed after creation.
Unknown fields and any update containing `date`, even its current value, return 400.
Team membership is the nullable `booking-confirmation.assigned_team` relation; teams store no separate visit list or count.
There is no unique-name, team-count or team-capacity rule.
The [native schema](src/api/team/content-types/team/schema.json) uses required string/date fields and `draftAndPublish: false`.
Calendar labels are not UTC instants and must not be converted between timezones.

The [team mutation owner](src/api/team/services/team.ts) permits create, rename and delete only strictly after a valid `route_planning_deadline`.
Before or exactly at the deadline, or with missing/invalid deadline configuration, writes fail closed with 403.
It uses the same [Config-row lock owner](src/utils/planningConfig.ts) as confirmation assignment, inside the write transaction; failures roll back the mutation.
Deletion checks linked bookings under that lock and returns 409 while any booking belongs to the team.
Detached confirmations do not count as booking membership.
Team CRUD does not depend on `max_time_slots`.
Once the gate permits writes, missing update/delete targets return 404.
Invalid fields return 400; unexpected failures return a bounded 500 response with reload/retry guidance, without raw database errors or request secrets.
Authentication failures follow the status rules above and use Strapi's error envelope.

The entire generated team GraphQL `shadowCRUD` is disabled, including single, collection and connection reads and all mutations.
Use REST for team access; this does not expand the confirmation restriction beyond its existing three disabled mutations.
See the [database prerequisites and verification limits](database/README.md#daily-teams-use-nullable-confirmation-membership) before rollout.

## Create and update share one mutation boundary

| Operation                                        | Endpoint                                     | Result                           |
| ------------------------------------------------ | -------------------------------------------- | -------------------------------- |
| Create or reuse a booking's current confirmation | `POST /api/booking-confirmations`            | 201 with sanitized `{data,meta}` |
| Update an existing confirmation                  | `PUT /api/booking-confirmations/:documentId` | 200 with sanitized `{data,meta}` |

Wrap mutation fields in `data`.
Use document IDs, not numeric database IDs, for booking, confirmation, slot and team identity.
Create requires `booking`; update derives the booking from the confirmation and rejects a replacement `booking` field.

```json
{
  "data": {
    "booking": "booking-1",
    "assigned_time_slot": "slot-1",
    "assigned_team": "team-1",
    "assigned_time_slot_overwrite": "2026-12-06T18:30:00.000Z",
    "additional_hint_text": "Use the side entrance.\nPlease ring the bell."
  }
}
```

Only `assigned_time_slot`, `assigned_team`, `assigned_time_slot_overwrite`, and `additional_hint_text` are accepted as saved fields besides create's booking identity.
The optional boolean `allow_capacity_override` is a request-only control in the same `data` object, not a saved confirmation field.
`true` allows an authenticated administrator to exceed the destination slot's occupancy cap for that request; omitted or `false` enforces the cap, and other value types return 400.
It does not bypass valid slot capacity, authentication, the planning deadline or other assignment validation.
`assigned_time_slot_overwrite` accepts an ISO timestamp with seconds, an explicit `Z` or numeric UTC offset, and at most millisecond precision, or `null` to clear it.
Saves normalize timestamps to canonical UTC ISO strings; timezone-less input, empty strings, impossible calendar dates and free text are rejected.
`additional_hint_text` accepts plain strings, not HTML, blocks, or `null`; `""` clears the hint.
The resulting slot and team must exist; a team requires an assigned slot.
An omitted slot is valid when assigning a team only if the booking already has a slot.
Slot unassignment clears both team and override in the same transaction.
Combining slot unassignment with a nonnull team or override returns 400 without writes or history.
A full-clear patch with all three fields explicitly `null` is valid.

Without an explicit appointment value, a slot or team relation change preserves the effective appointment when the current persisted `confirmation_sent` flag is true.
Changing the slot materializes an override when the previous slot start would otherwise move.
When that flag is false, a relation change clears the old override and follows the resulting slot start.
Historical sends do not affect this rule.
Re-selecting unchanged relations does not reset an override.
Independent explicit appointment edits, including `null`, remain supported alongside relation assignment.
The API validates UTC instants and does not infer a browser timezone or compose an appointment from a team's calendar date.

Submitting `assigned_team: null` without clearing the slot removes only the team.
It retains the slot and preserves the override only when the current persisted sent flag is true; otherwise it clears the override.
Combining that team-only removal with any explicit override value, including `null`, returns 400; submit those intents separately.
Other omitted fields retain saved values.
Clients cannot set the actor, `confirmation_sent`, `additional_hint_type`, or `additional_hint_rich`.

For example, clear a saved override while retaining assignment and hint:

```json
{
  "data": {
    "assigned_time_slot_overwrite": null
  }
}
```

To unassign a slot and clear its override together:

```json
{
  "data": {
    "assigned_time_slot": null
  }
}
```

Both endpoints call the [transactional mutation owner](src/api/booking-confirmation/services/assignment.ts).
It permits writes only strictly after a valid `route_planning_deadline`; at the deadline or with a missing/invalid deadline it fails closed.
New or changed destination slots must provide a positive integer `max_bookings`.
Changed slot assignments count linked bookings against that slot's simultaneous visit capacity unless `allow_capacity_override` is explicitly true; team membership does not remove the cap.
Existing assignments remain removable, and unchanged-slot edits remain allowed when the slot is full or over capacity.
Missing or invalid stored capacity also does not block unchanged-slot edits or unassignment.
The global preference setting `max_time_slots` does not supply assignment capacity; see the [limit semantics](../docs/admin-booking-management.md#preference-limits-and-simultaneous-visit-capacity-are-different).
Create reuses an existing confirmation instead of detaching it through native one-to-one replacement.

A changed slot, override or family hint, including automatic cleanup, commits together with `confirmation_sent: false` and actor/before/after history through the existing booking-history writer.
Slot identity and override representation remain family-visible because customized templates can use their individual placeholders, even when the effective instant is unchanged.
Team-only changes with unchanged slot, override and hint are audited without resetting the sent flag.
A database-write failure rolls back that operation; an unchanged existing confirmation retains its identity and sent flag without a change-history entry.
Approval for editing an already-sent confirmation belongs to the admin interaction; this API does not accept or verify an approval flag.
Team-overlap review also belongs to the portal interaction, not a backend capacity rule; it neither bypasses slot limits nor persists an approval flag.
See the [effective-interval calculation and its limits](../docs/admin-booking-management.md#team-conflicts-use-effective-appointment-intervals).
Accepting a dialog or requesting preview does not reset sent status.

Successful mutation responses include confirmation `documentId`, `confirmation_sent`, saved customization fields, the populated assigned slot's `documentId`, `start` and `end`, and the populated team's `documentId`, `name` and `date`.
Each absent relation is `null`.
Changed writes and no-ops return the same authoritative projection, including any override cleanup; use these saved fields rather than reconstructing the result from the submitted patch.
Do not assume a full populated booking is returned.
The portal rejects protected read data and save acknowledgments when a returned slot's end is not after its start, with correction/reload guidance.
This frontend interval check does not repair stored slots or add a new backend mutation rule.

For example, a saved assigned confirmation has this response shape (native numeric IDs may also be present):

```json
{
  "data": {
    "documentId": "confirmation-1",
    "confirmation_sent": false,
    "assigned_time_slot_overwrite": null,
    "additional_hint_text": "Please ring the bell.",
    "assigned_time_slot": {
      "documentId": "slot-1",
      "start": "2026-12-06T18:00:00.000Z",
      "end": "2026-12-06T18:30:00.000Z"
    },
    "assigned_team": {
      "documentId": "team-1",
      "name": "Team 1",
      "date": "2026-12-06"
    }
  },
  "meta": {}
}
```

After slot unassignment, `assigned_time_slot`, `assigned_team` and `assigned_time_slot_overwrite` are `null` in this response.

## Preview returns canonical content without saving or sending

`GET /api/config` exposes `time_zone` alongside existing public Config fields.
The native Config schema defines the 20 permitted identifiers and default `Europe/Berlin`; choose the email timezone in Content Manager > Config.
Native Content Manager and document writes reject null, blank and unlisted values.
Startup fills only missing values from the schema default and preserves valid settings and existing appointment/deadline instants.
Browser-local page dates and inputs remain independent of this email setting.

`POST /api/booking-confirmations/preview-email` accepts an unwrapped body:

```json
{
  "bookingId": "booking-1",
  "timeZone": "Europe/Berlin",
  "customization": {
    "assigned_time_slot_overwrite": "2026-12-06T18:30:00.000Z",
    "additional_hint_text": "Please ring the bell."
  }
}
```

- `bookingId`: required booking document ID.
- `timeZone`: required explicit IANA identifier matching the current DB `Config.time_zone`; it cannot override Config or fall back to the server/browser zone.
- `customization`: optional object containing only the nullable appointment timestamp and plain-text hint described above.

Preview/send identifiers accept letters, digits, underscores, and hyphens; unknown body/customization fields are rejected.
Preview overlays supplied customization in memory using the same omitted/null rules as saved customization.
Override timestamps render with the full German weekday, zero-padded date including year, and 24-hour time in the configured email zone.
An unset override falls back to the original slot's existing format; malformed stored overrides require repair rather than appearing as raw text or silently falling back.
Incomplete or unassigned bookings are allowed; a missing booking returns 404.
The operation reads booking/configuration/CSS and returns the canonical renderer's output, without email dispatch or confirmation/history writes.

```json
{
  "subject": "Confirmation for Alex",
  "html": "<html><body><p>Hello Alex.</p></body></html>",
  "text": "Hello Alex."
}
```

This response illustrates the three string fields, not exact generated markup.
Equal rendering inputs produce equal subject, HTML, and text for preview and delivery.
Preview is informational, not a snapshot or content lock: later dispatch rereads current saved booking, assignment, customization, and configuration.
The admin UI captures the reviewed preview's mail zone and requires refreshed data/preview if that setting changes.
The backend rereads Config for every operation, checks enum membership and runtime support, and requires request-zone equality before booking reads or transport.
Missing, unlisted or runtime-unsupported `Config.time_zone` produces actionable repair guidance; a stale request requires refreshed configuration and preview.
Malformed or runtime-unsupported request zones return 400.
With a valid request zone, Config/stale-zone failures return 400 for preview and an ordinary failure for every requested booking on send, without transport or sent/history writes.
The backend does not bind requests to a prior preview.

## Send returns one outcome per booking

`POST /api/booking-confirmations/send-emails` routes to controller action `sendEmails`.
It accepts an unwrapped body with a nonempty `bookingIds` array and explicit valid `timeZone`:

```json
{
  "bookingIds": ["booking-1", "booking-2", "booking-3"],
  "timeZone": "Europe/Berlin",
  "customizations": {
    "booking-1": {
      "additional_hint_text": "Please ring the bell."
    }
  }
}
```

`customizations` is optional, keyed by booking document ID, with the same two-field patch contract.
Every supplied field must agree with its current saved value; timestamps compare by instant, while missing/null overrides agree with `null`.
Missing or null saved hint text agrees with an empty string.
A mismatch returns an ordinary per-booking failure before dispatch, requiring a save and fresh preview.
Delivery renders current saved values; only preview permits an in-memory overlay.

```sh
curl -X POST http://localhost:1337/api/booking-confirmations/send-emails \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ADMIN_ACCESS_JWT" \
  -d '{"bookingIds":["booking-1"],"timeZone":"Europe/Berlin"}'
```

Use only a synthetic booking and local deterministic transport or Mailhog when testing; this endpoint dispatches email.
The service processes each booking independently and requires a confirmation with an assigned slot.
It renders through the preview's canonical renderer, sends to the booking contact's email, then persists `confirmation_sent: true`.

```json
{
  "results": {
    "booking-1": { "success": true },
    "booking-2": { "success": false, "error": "No time slot assigned" },
    "booking-3": {
      "success": false,
      "error": "Email delivery could not be confirmed. Check sent status before retrying.",
      "deliveryUncertain": true
    }
  }
}
```

An HTTP 200 can contain partial failures; inspect every entry in `results`.
`success: true` means the transport call and sent-flag update completed, not that the recipient received the email.
Missing booking, missing confirmation, missing assignment, customization mismatch, and other known pre-transport failures produce ordinary per-booking failures.
Errors after invoking transport, including unconfirmed sent-flag persistence, add `deliveryUncertain: true` with the fixed guidance shown above.
SMTP acceptance cannot be rolled back if sent-flag persistence fails, and a lost response does not prove no delivery occurred.
Do not automatically replay an interrupted send; check sent status and the duplicate-delivery risk first.
The [Phase 4 plan](../tasks/0005-admin-booking-management.md#phase-4-batch-sending-and-failure-recovery) tracks frontend classification, reconciliation, and separately confirmed resend acceptance.

## Failures retain HTTP status and operation-specific outcomes

| Status | Boundary                                                                                      |
| ------ | --------------------------------------------------------------------------------------------- |
| 400    | Invalid body, fields, identifiers, time zone, or mutation capacity configuration              |
| 401    | Missing/invalid native user authentication                                                    |
| 403    | Non-admin identity or mutation before/at a valid deadline, including missing/invalid deadline |
| 404    | Missing mutation record/slot/team/booking, or missing preview booking                         |
| 409    | Changed assignment targets a full slot, or deletion targets a nonempty team                   |
| 500    | Unexpected operation failure, including unavailable preview configuration                     |

HTTP failures use Strapi's framework error responses, not the per-booking send `results` envelope.
Do not depend on invented `{status,message}` payloads or raw provider errors.
For request failures, handle HTTP status; for accepted batches, handle each booking's result.

## Templates use rich-text blocks, not a conditional engine

Configure `confirmation_email_subject_template` as a string and `confirmation_email_body_template` as Strapi rich-text blocks.
For example, this body template greets the contact and inserts the generated summary:

```json
[
  {
    "type": "paragraph",
    "children": [{ "type": "text", "text": "Hello {{first_name}}." }]
  },
  {
    "type": "paragraph",
    "children": [{ "type": "text", "text": "{{booking_summary}}" }]
  }
]
```

Use the [product placeholder catalog](../tasks/05-SPEC-admin-booking-management.md#email-template-placeholders) rather than maintaining another list here.
There is no conditional template engine; use supported generated warning/todo placeholders instead of block conditions.
Missing/empty templates use built-in defaults and emit a backend warning; preview returns only the content triple, not warning metadata.

Configuration also supplies `external_frontend_url` for booking links from backend `EXTERNAL_FRONTEND_URL`, positive integer `max_time_slots` for completion rules, and `route_planning_deadline`/`final_deadline` for displayed deadlines.
The Config API supplies `external_api_base_url` from backend `PUBLIC_EXTERNAL_API_BASE_URL`.
Assigned-slot, override and deadline dates use `Config.time_zone`; stored timestamp instants are unchanged.
See [canonical rendering, escaping, and preview isolation](../docs/admin-booking-management.md#preview-and-delivery-share-canonical-content) for rendering and security boundaries.
Untrusted scalar text is escaped, hint newlines remain line breaks, generated structural placeholders retain supported formatting, and URLs are validated.
Render preview HTML only inside the documented isolated sandbox, not directly in the admin document.

## Verification and deployment instructions stay in their owning guides

- [Backend setup/build guide](README.md) and [backend test commands](database/README.md#verify-changes-with-the-disposable-tests).
- [Actual controller/service/rendering pipeline tests](tests/api/booking-confirmation/confirmationPipeline.test.ts), using controlled data and email transport doubles.
- [Actual controller/mutation tests with disposable SQLite](tests/api/booking-confirmation/deadlineEnforcement.test.ts), including rollback and history behavior.
- [Daily-team integration coverage](tests/integration/teams.test.ts): routed CRUD/authentication, native pagination, validation, strict deadline boundaries, rollback, bounded errors and restart preservation.
- [GraphQL boundary coverage](tests/integration/confirmationGraphql.test.ts): disabled team reads/mutations and existing confirmation mutation restrictions with native grants.
- [Database upgrade, backup, grant, and recovery guide](database/README.md).
- [Admin architecture and verification limits](../docs/admin-booking-management.md) and [current acceptance plan](../tasks/0005-admin-booking-management.md).

These coverage descriptions are not final verification results.
Disposable tests do not prove deployed HTTP/JWT middleware, runtime grants, PostgreSQL locking, real SMTP delivery, hosted CI, or production behavior.
Historical mock-only tests are not evidence of actual service execution.
