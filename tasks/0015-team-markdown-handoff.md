# Team Markdown handoff

## Rationale

Give each daily team a usable saved schedule and all family-entered information needed for its visits.
Deferred from the planning release by user decision.
Implement after Phase 0 and Phases 1–6 of [route planning and team assignment](0014-route-planning-and-team-assignment.md); reuse that plan's effective appointment and chronological-order contract.
Deliver one Markdown file per daily team, without introducing printing or another team portal.

## Concept overview / diagram

```mermaid
flowchart LR
    Card["Daily team card<br>export control"]
    Ready["Export enabled only<br>when page work is saved"]
    Zone["Browser display zone"]
    Download["Protected download route"]
    Reads["Authorized team, booking<br>and Config reads"]
    Contract["Shared appointment<br>and schedule rules"]
    Render["Pure Markdown renderer"]
    File["Private Markdown attachment"]
    Card --> Ready
    Ready --> Download
    Zone --> Download
    Download --> Reads
    Reads --> Render
    Contract --> Render
    Render --> File
```

The download route reads saved data with server-owned admin credentials.
It does not accept client-supplied visit records or render an optimistic browser snapshot.
Markdown rendering is separate from authenticated I/O and uses the same appointment ordering as the planning page.

## Acceptance criteria (AC)

- [ ] Each daily team card enables export only when the page has no queued/running booking or team saves, unfinished input or unresolved save errors, including work on other teams.
- [ ] Export availability and its click handler use the same readiness check; blocked export identifies the outstanding work with completion, retry or restore guidance.
- [ ] The export request reads saved data directly; repeated clicks during a download do not start duplicate requests.
- [ ] A protected download returns one UTF-8 `.md` attachment for the selected daily team, using saved team identity/name/day and only its current assigned visits.
- [ ] The schedule section lists visits in the same chronological effective-time order and deterministic ties as the planning page, with family name, complete available address and links to the corresponding visit sections.
- [ ] The header identifies team/day, the requesting browser's display zone and generation date/time; schedule times are labelled as planned appointment times.
- [ ] A concise warning summary appears near the header, and schedule entries link warning markers to affected visit details; visits outside the nominal team day show their full actual date.
- [ ] Each visit has a separate heading and includes every parent-entered field: contact first/last name, email, phone, full address, preferred slots, gift location, every child's name/identification trait/speech, and additional notes.
- [ ] Visit sections also show original slot, effective appointment, confirmation hints and relevant planning warnings; timestamp overrides appear as readable date/time, never raw ISO text.
- [ ] Parent text and line breaks are preserved while escaped as literal Markdown content; text cannot inject headings, table rows, links, HTML, images or additional visits into the document structure.
- [ ] Missing required details, approved overlaps and out-of-preference/different-day appointments are explicitly marked using Plan 1's rules in the requesting browser's display zone; export does not suppress a visit because its data is incomplete or conflicting.
- [ ] Unassigned bookings and bookings belonging to other teams are excluded; an empty team produces a valid clearly empty schedule.
- [ ] A missing/deleted team, malformed nonempty time override, denied authentication, unavailable/invalid Config or failed/incomplete paginated read returns an actionable failure rather than an empty or partial successful file.
- [ ] The route independently verifies the existing admin identity; public users, ordinary authenticated users and public API tokens cannot download team files.
- [ ] Attachments use `text/markdown; charset=utf-8`, a safely constructed filename and private no-store caching; no export artifacts, public links or raw family content are retained server-side or logged.
- [ ] The download itself only reads data: it does not send email, change assignments/sent flags, create history or mark a handoff complete.
- [ ] Tests verify actual response headers and file contents through the authenticated route, including cross-team isolation, dated header/prominent warnings, ordering, full-date mismatched-day visits, complete field coverage, non-default preference requirements, explicit browser-zone formatting despite a different server/mail zone, missing/invalid zone input, multiline/hostile Markdown, malformed overrides, empty/missing team and failed reads.
- [ ] Readiness tests cover queued/running saves, unrelated-booking failure, in-flight/failed rename, unfinished input, repeated export clicks, download failure and re-enabling export after work is saved or restored.
- [ ] Existing component/action/authorization siblings retain their mapped contracts; implementation adds no parallel appointment parser, sorting rule, booking reader or save queue.
- [ ] Update the assignment/handoff data-flow diagram in `docs/admin-booking-management.md` and add a short user-facing export instruction in the appropriate existing guide, referencing rather than repeating the technical contract.
- [ ] Export controls explain any blocked state and the included family/child information at the point of action.

## Out of Scope

- PDF, print layout, page breaks, combined all-team files and ZIP bundles.
- Automatic email delivery, public/shareable links, team logins and live synchronization.
- Parent-field editing, attachment uploads, route optimization and new scheduling rules.
- Saving export history, completion tracking, frozen/versioned plans and automatic regeneration of previously downloaded files.
- Generic reminders/tutorials about printing, sharing or replacing downloaded files, including an “updating a shared plan” UI.
- Export-triggered saves/retries, page-wide mutation freezing and waiting/draining save barriers.

## Technical details

Follow [Plan 1's administrator-facing guidance](0014-route-planning-and-team-assignment.md#administrator-facing-guidance).

### Dependencies and commit checkpoint

Follow [Plan 1's dependency and installation approval](0014-route-planning-and-team-assignment.md#dependencies-and-installation-approval).
This handoff adds only first-party code using the existing SvelteKit server/runtime and shared package; it needs no Markdown/export package, installer, update command or additional integration access.
Keep the existing pinned inputs and review/approval boundary.

This plan has one independently verifiable delivery step.
Commit the complete handoff behavior, tests and documentation separately after its acceptance criteria, checks and review pass; do not combine it with a Plan 1 phase.

### Download contract

Add `GET /admin/teams/[teamId]/export?timeZone=<browser-IANA-zone>` as a SvelteKit server-only download route.
The portal supplies its detected browser zone; validate that explicit named zone and document identity, without guessing the server zone or substituting the configured mail zone.
Use protected team/booking reads from Plan 1 and `readAdminConfig` rather than add a backend export API.
Pass `config.max_time_slots` into existing completion predicates and the validated browser zone into date projection; an independent download handler cannot rely on a parent layout.
Do not forward upstream token-bearing responses or return credentials in error data.

Derive export readiness from the page's existing booking pending/error state and team saving/input/error state.
Check readiness again in the click handler before issuing the read-only download.
Export never completes inputs, flushes writes, waits for saves or retries failed mutations; the administrator resolves outstanding work first.
Use a download-in-progress flag to prevent duplicate requests and release it on completion/failure.
Normal editing can continue once the download request starts; the file contains the server-read saved data, not a promise to include subsequent edits.
Use confirmed saved records and include the generation date/time.
The download route never replays writes or dispatches email, and export failure never triggers automatic mutation retries.

Place the pure Markdown renderer with the existing frontend server-side admin helpers.
Generate only trusted headings, schedule structure and stable visit anchors.
Encode compact schedule labels as escaped single-line scalars; render full parent-authored values as consistently indented literal blocks, including every line of multiline values.
Project rich hints to text before that same literal path; keep filename construction separate and safe.
Do not introduce a Markdown parser or third-party export package.
Do not reuse the existing rich-block Markdown renderer for arbitrary family text: its heading/list/link generation is a different contract.
If schedule/warning projection is still component-local, extract its existing pure rules without behavior changes before the export becomes the second caller.

### Sibling map

| Changed or new member | Existing sibling | Required alignment and intended difference |
| --- | --- | --- |
| Export control on team cards | Plan 1 booking/team pending/error/input state and existing guarded actions | Disable until saved and recheck in the handler; prevent duplicate downloads without triggering saves or freezing mutations. |
| Protected download route | `frontend/src/routes/admin/logout/+server.ts`, `adminAuth.ts`, assignment and email server entrypoints | Match independent server-side authentication and credential isolation; unlike logout/actions, return a private read-only attachment rather than mutate or dispatch. |
| Team/visit/configuration reads | Plan 1 team reader and `frontend/src/lib/server/adminBookingReads.ts`, including `readAdminConfig` | Reuse complete paginated document-identity reads and safe errors; supply the configured preference requirement, use the request's browser zone for dates, and filter by selected team without treating failed reads as empty. |
| Appointment and warning projection | Plan 1 shared appointment contract and team-schedule derivation | Identical effective times, ordering and warning meanings; render saved state instead of optimistic browser state. |
| Markdown visit content | `AdminBooking`, booking/contact/address/child schemas and `RichTextBlocksToMarkdownRenderer.ts` | Cover every parent field and confirmation hint; literal field blocks intentionally differ from the sibling's rich heading/list/link generation, preserving text without injecting document structure. |

### Validation uses existing infrastructure

Use existing frontend component/server tests and native HTTP fixtures for authorization and actual attachment responses.
Extend browser tests with download-content assertions where the existing application E2E harness supports them; persona review download restrictions do not replace automated file validation.
Run relevant tests, frontend check/lint, the full applicable coverage gate and production build.

With dummy data at `http://localhost:3000`, export a multi-visit team after editing a time and inspect the downloaded file in a Markdown viewer.
Compare the schedule against the saved team card and verify every parent field, warnings and no content from another team.
Also verify export after a save failure does not silently download older assignments.
Record manual checks and unverified behavior.

## Notes / risks / open questions

- Plan 1 is a prerequisite; do not duplicate unfinished appointment or team rules here.
- Newly introduced parent fields must be added to handoff coverage when their schema changes.
- Downloads contain full family and child information; the export control makes that data scope clear.
- [x] Follow-up handoff complete: cross-device timezone consistency moved to [FU-009](follow-ups.md#fu-009) and remains deferred there; export labels its display zone without changing saved instants or team labels.
- Existing multi-admin last-write-wins behavior remains; export is a current read, not a locked multi-request database snapshot.
