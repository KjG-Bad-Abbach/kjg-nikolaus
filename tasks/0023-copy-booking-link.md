# Copy the parent booking link from admin details

## Rationale

Let admins copy a booking's existing parent link and send it to the intended family again.
Extend the shared details popup from [0022 Phase 2](0022-admin-column-filters-and-booking-details.md#phase-2-open-shared-booking-details-from-overview-rows) on both the overview and assignment pages.
That shared popup is a prerequisite; keep 0022 unchanged.

## Concept overview / diagram

```mermaid
flowchart LR
    Env["Backend environment"]
    Config["Existing Config response<br>external_frontend_url"]
    Layout["Authenticated layout<br>whitelisted public base URL"]
    Rules["Shared URL validation<br>and booking-link builder"]
    Email["Existing email links"]
    Popup["Shared booking details<br>selected documentId"]
    Copy["Explicit Copy booking link"]
    Clipboard["System clipboard"]
    Manual["Selectable link<br>and manual-copy guidance"]
    Env --> Rules
    Rules --> Config
    Config --> Layout
    Rules --> Email
    Layout --> Popup
    Rules --> Popup
    Popup --> Copy
    Copy -->|Write succeeds| Clipboard
    Copy -->|Unavailable or rejected| Manual
```

## Acceptance criteria (AC)

- [x] Both details popups offer a labelled Copy booking link button for the selected booking.
      It is available regardless of completion, assignment, delivery state or elapsed deadlines.
      It copies the same public parent URL used in booking emails, using `documentId`, not the numeric ID, admin route, current browser origin or internal API address.
- [x] URL behavior matches the existing backend contract: trim the configured base, remove trailing slashes, preserve supported base paths and encode the booking identifier once.
      Missing or invalid public configuration disables copying and shows guidance to set `EXTERNAL_FRONTEND_URL`, restart the backend and reload.
      It does not invalidate otherwise healthy admin configuration or hide booking details.
- [x] Only explicit activation writes to the clipboard.
      Show accessible Link copied feedback only after a successful write.
      If clipboard writing is unavailable or rejected, show the exact link in a labelled, read-only selectable field with manual-copy instructions and allow retry.
- [x] Feedback and fallback belong to the current popup opening and booking.
      Closing, reopening or changing bookings clears them; a late clipboard result cannot show stale feedback for another opening or booking.
      Copying does not close or recreate the dialog, move focus unnecessarily, change filters/sorting or disturb assignment controls and existing close/focus restoration.
      Controls and fallback remain keyboard- and touch-usable on narrow screens.
- [x] Copying performs no network request, navigation, booking mutation or email dispatch.
      It does not change confirmation flags, booking links or existing parent access/deadline rules.
      UI wording follows the existing German admin language and briefly warns to share only with the intended family.
      Do not log or persist copied links in application storage.
- [x] Existing verification and confirmation emails retain identical URLs and configuration-error behavior after sharing URL logic.
      Other Config fields, private-data exclusions and both popup callers retain their existing behavior.

## Out of Scope

- Sending or resending email, new backend endpoints, schema/authentication changes, link rotation or new access tokens.
- Changes to 0022 filters, persistence, booking information, assignment rules or modal lifecycle.
- New dependencies, a generic clipboard framework, clipboard reads, permission preflight requests or deprecated automatic-copy fallbacks.
- Deployment and VCS operations.

## Technical details

The Config controller already appends `external_frontend_url` from the backend environment, even to field-limited responses.
Extend `AdminBusinessConfig` and `bookingConfig` in `frontend/src/lib/server/adminBookingReads.ts` to project that public field as a validated nullable string.
Reuse the existing authenticated layout read; add no request or persisted Config attribute.
Pass the base URL as a booking-information input to the shared content introduced by 0022.

Extract the existing pure public HTTP(S) URL validation and booking-link construction from `backend/src/api/config/services/config.ts` into a small `booking-link` subpath of the existing private `@kjg/booking-completion` package.
Follow its `.js`/`.d.ts`, exports and packaged-files conventions; keep environment reads and the existing actionable configuration exception backend-owned.
The backend service and shared popup consume the same builder, while the admin projection reuses the same validator.
Preserve the current accepted-input policy rather than adding origin-only restrictions or changing unrelated URL behavior.
Use the approved first-party refresh procedure in [DEVELOPMENT.md](../DEVELOPMENT.md) if installed local package copies need updating.

Keep clipboard I/O and transient feedback inside the shared details content, not duplicated in page owners or added to `ConfirmDialog`.
Call native `navigator.clipboard.writeText` directly from the button activation; see its [secure-context and rejection contract](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText).
Use one local copy-status value and a booking/opening identity guard for asynchronous completion.
Do not add timers, a retry controller, permission state, cancellation machinery, another modal controller or a shared store.

Update the shared-popup responsibilities, public configuration projection and corresponding data-flow diagram in [admin-booking-management.md](../docs/admin-booking-management.md) during implementation.

### Sibling map

| Changed/new member | Existing sibling and shared contract | Intended difference |
| --- | --- | --- |
| Parent-link builder | Backend `getBookingUrl`, verification emails and confirmation emails | Browser details reuse the canonical rule for copying, not sending |
| Nullable admin public URL | Config controller's `getPublicUrls` output and layout's whitelisted `AdminBusinessConfig` projection | Add only the public booking base; unavailable links do not fail the rest of the projection |
| Copy action in shared details | 0022 overview and assignment popup content inside `ConfirmDialog` | Identical copy behavior; existing read-only versus editable page composition remains unchanged |
| Shared URL module | `shared/booking-completion/appointment.js` and `.d.ts` subpath | Pure URL rules, without environment, clipboard or framework dependencies |

### Verification follows behavior and risk

Follow [testing standards](../docs/TESTING_STANDARDS.md), [DEVELOPMENT.md](../DEVELOPMENT.md) and the existing [frontend gates](../frontend/README.md#check-and-test).
Establish the existing backend URL/config and both popup test baselines first; retain their behavioral assertions.

Extend backend `tests/services/config.test.ts` and frontend `src/lib/server/adminBookingReads.spec.ts` for preserved URL/error behavior, nullable public configuration and private-field exclusions.
Exercise the shared rule with existing trailing-slash, base-path and reserved/non-ASCII identifier cases; cover missing and invalid bases.
Test successful, rejected and unavailable clipboard writes, retry, manual selection, current-booking feedback and delayed completion after close/reopen once in the shared-popup component suite.
Add one wiring check per page at an existing route/browser seam for the selected booking's copied link and unchanged request snapshots.
Retain existing dialog/focus regression coverage; do not repeat the clipboard case matrix across component, route and E2E suites.
Stub clipboard writes rather than requiring clipboard-read permission; mocked success is not proof of deployed browser permission.

After focused checks, run frontend typechecks, lint, build, full unit coverage and the existing E2E suite serially.
Manually check desktop/narrow layouts at `http://localhost:3000`; verify actual clipboard writing in an approved secure browser context when available.
Record deployed HTTPS clipboard behavior as unverified if it was not exercised; no notification or SMTP verification is expected.

## Notes / risks / open questions

- A parent booking link grants existing access to family data; application storage/log exclusions do not prevent clipboard history or a recipient from retaining it.
- Clipboard availability and browser permissions vary; the manual-copy path remains necessary even with valid configuration.
- Automated checks cover narrow layouts and simulated clipboard results; manual localhost review and deployed HTTPS clipboard permission remain unverified.

## Test changes

Extended the existing Config and route tests; added shared URL, clipboard, and narrow-screen focus and scrolling tests.
No tests deleted or merged.
