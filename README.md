# 🚀 Getting started with KjG Nikolaus Buchung

## Initial setup runs on backend startup

The backend creates the `Config` record, a browser-public API token with limited permissions, and Public access to `Config.find` without replacing other role permissions.
It fills missing, empty or whitespace-only introduction text and verification/confirmation email templates from the [localized defaults](backend/src/locales/de.json).
Meaningful Config content and populated token keys are preserved, including older defaults and surrounding whitespace.
Time slots are never generated.

Complete these steps before opening bookings:

1. Replace the placeholder secrets and database settings in [`.env.example`](.env.example), then start the backend and create your first Strapi administrator.
2. Supply `EXTERNAL_FRONTEND_URL` and `PUBLIC_EXTERNAL_API_BASE_URL` to the backend and restart it after changing them.
   `EXTERNAL_FRONTEND_URL` is the browser-reachable booking origin used for email links, without a path or trailing slash; `PUBLIC_EXTERNAL_API_BASE_URL` is the browser-reachable API origin, without `/api` or a trailing slash.
   Use absolute HTTP(S) URLs without credentials.
   URLs are environment-owned, not saved or editable in Config; the Config API exposes them as `external_frontend_url` and `external_api_base_url`.
   In Compose, set both external URLs in the root `.env`; neither has a silent localhost default.
   `INTERNAL_API_BASE_URL` is the frontend server's Strapi address, not the browser URL; Compose defaults it to the backend service with the configured backend port.
   Outside Compose, set it explicitly to an address reachable from the frontend server; missing configuration fails before a server request.
   Always set `PUBLIC_EXTERNAL_API_BASE_URL`, including to the frontend origin when routing `/api/` through that origin.
   The browser loads `/api/config` through this explicit API origin; Config supplies no URL fallback.
   URL/token changes require restarting processes or recreating containers, not rebuilding browser assets.
   Optional `PUBLIC_EXTERNAL_API_TOKEN` is browser-public; an empty override adopts `Config.api_token`, never an admin token or backend secret.
3. Set both `route_planning_deadline` and `final_deadline` in Config.
   Booking creation and editing remain closed while either deadline is unset; startup warnings identify the missing setup.
   To schedule when new registrations open, set `registration_start` in Config.
   Leave it blank to allow registration as soon as both deadlines are configured and the route-planning deadline is still in the future.
   New registrations close at the route-planning deadline.
   Families with an existing booking can still use their email link to complete the remaining details until the final deadline.
4. Review Config and the email templates, configure the [SMTP settings](backend/config/plugins.ts), and [create this season's time slots](#-create-the-time-slots).
   Set `SMTP_DEFAULT_FROM` and `SMTP_DEFAULT_REPLY_TO` in your root `.env` for Compose (see [`.env.example`](.env.example)) or in the standalone backend environment.
   To copy outgoing emails, also set `SMTP_DEFAULT_CC` and/or `SMTP_DEFAULT_BCC` there.
   Enter one or more comma-separated email addresses per setting, or leave it blank to disable those copies.
   Recreate the Compose backend container or restart the standalone backend to apply changes.
   CC addresses are visible to other recipients; BCC addresses are hidden from the message headers.
   Use only trusted mailboxes: copies can contain private information and account or booking links.
5. Test booking creation, verification email delivery, and booking reload before sharing the booking site.
   For the development stack, inspect email in Mailhog at <http://localhost:8025>.

Before upgrading an existing installation, follow the [database backup and rehearsal guide](backend/database/README.md).
Missing or invalid external URLs have no database fallback.

## Set up the Svelte admin portal

The backend creates the Users & Permissions role `Admin` (`type: admin`) and synchronizes its grants exactly with the [portal allowlist](backend/src/provisioning.ts) on every startup.
Missing Admin grants are added and extra Admin grants are removed; other roles keep their existing grants.
No users, passwords or user-role assignments are created or changed by provisioning.
Manual Admin permission changes are temporary: remove a user's Admin membership or block the account to revoke portal access.
Never make Admin the default registration role.

1. Open the **Strapi** administration panel at your backend URL followed by `/admin`.
2. In **Content Manager → User**, create a user with a username, email and strong password, or edit an existing user.
   Assign the provisioned **Admin** role (an existing role may retain its previous name), enable **Confirmed**, disable **Blocked**, and save.
   This is a Users & Permissions user, separate from the account under **Settings → Administration Panel → Users**.
3. Open your **frontend** URL followed by `/admin/login` and sign in with that user's email or username and password.

After signing in, use `/admin` to inspect time slots and search bookings.
Its overview cards lead to time-slot assignment and confirmation-email review and sending.
See the [admin workflow guide](docs/admin-booking-management.md#shared-data-drives-deadline-cards-and-work-hints) for deadline colors, completion counts and work hints.

### Access containers from another machine

Use your browser-reachable HTTPS URLs, not `localhost` or Docker service names.
For Compose, set these values in the repository-root `.env`, replacing the example domains:

```dotenv
NODE_ENV=production
EXTERNAL_FRONTEND_URL=https://booking.example.org
PUBLIC_EXTERNAL_API_BASE_URL=https://api.example.org
INTERNAL_API_BASE_URL=http://backend:1337
PUBLIC_EXTERNAL_API_TOKEN=
```

`EXTERNAL_FRONTEND_URL` must match the frontend address's scheme, hostname and port exactly, without `/admin` or a trailing slash.
Compose derives the framework's `ORIGIN` from that value; do not configure it independently.
The backend receives the public API origin; only frontend server requests use `http://backend:1337`.
Allow the frontend origin in backend CORS when the origins differ.
Keep HTTPS and `NODE_ENV=production`: portal session cookies are Secure.
See the [frontend deployment guide](frontend/README.md#build-locally) for trusted reverse-proxy settings.

Apply URL-only environment changes from the repository root without rebuilding:

```sh
docker compose up -d --force-recreate backend frontend
```

If login returns `403` with `Cross-site POST form submissions are forbidden`, correct `EXTERNAL_FRONTEND_URL` and recreate the frontend container; do not disable CSRF protection.
If the login form instead reports rejected credentials, verify the Users & Permissions user's password, confirmation, blocked status and Admin role.
Complete the Config deadlines and time-slot setup above before using assignment and email workflows.

## Review the Config values

- `api_token`: generated automatically with the [frontend permissions](#-create-an-api-token); publicly readable by design, not a private credential
- `max_time_slots`: this is the number of concurrent reservations per available slot booking
  - Example:
    - A Time-slot from `17:00-17:30` has `max_bookings = 4` (there are 4 Nikolaus, they can visit 4 families in parallel at the same time)
    - `max_time_slots = 3` means that for every Time-slot for every booking there can be 3 reservations
    - That means the Time-slot `17:00-17:30` can be reserved by `4 * 3 = 12` bookings. This seems strange but let me explain.
    - Now we have `12` reservations for the Time-Slot `17:00-17:30` but each of the reservation has another `2` reservations of other Time-slots, that means that every reservation only takes `1/3 (one third)` of a single booking. Let's say it in other words: each reservation has reserved 3 Time-slots but needs only 1 of them.
    - Therefore if every family has reserved 3 Time-slots it is possible to assign each family one Time-slot and optimize the route of each Nikolaus at least a bit, by switching around the Time-slots between the families.
    - In rare cases there might be a constellation where the last family maybe cannot select 3 Time-slots anymore, then it can be possible that this family does not get any Time-slot and gets no visit by the Nikolaus. But this only happens if the sum of `max_bookings` of all Time-slots can not be divided by `max_time_slots`.
  - In 2024 we testet the tool with `max_time_slots = 3`
- `show_search_for_time_slots`: if there are many Time-slots you can enable the search box for them
- Deadlines: initially unset; configure both to enable booking and editing
  - Example for 2024: Nikolaus visits are planned for 5. and 6. December
  - `route_planning_deadline`: a good value is one week before the first Nikolaus visit will happen (so for 2024 we used: `27.11.2024 23:59`)
  - `final_deadline`: a good value is one week before the first Nikolaus visit will happen (so for 2024 we used: `01.12.2024 23:59`)
- `privacy_policy_link`: [optional] enter a link to a privacy policy (i. e. `https://kjg-bad-abbach.de/datenschutz/`)
- `legal_notice_link`: [optional] enter a link to a legal notice / imprint / Impressum (i. e. `https://kjg-bad-abbach.de/impressum/`)
- `introduction_text`: shown to visitors without a booking; initialized automatically as described [above](#initial-setup-runs-on-backend-startup), editable in Config

Use the central [template placeholder reference](docs/template-placeholders.md) for supported names, subject/body availability and examples.

- Verification Email
  - Once the contact details are filled out and saved to the server, the user will get an email to verify their email address and to get the personal link to edit the booking at any time.
  - `verification_email_subject_template` and `verification_email_body_template`: initialized automatically; edit them in Config if needed
- Confirmation Email
  - Once an admin has assigned a time-slot to each booking, the admin can send a confirmation email for each booking. This Email will contain the assigned time-slot and any fields that need to be filled until the final deadline.
  - `confirmation_email_subject_template` and `confirmation_email_body_template`: initialized automatically; edit them in Config if needed

## ⏰ Create the Time-slots

- `start`: the start time of the Time-slot
- `end`: the end time of the Time-slot
- `max_bookings`: the maximum number of bookings allowed for this Time-slot, this is the number of Nikolauses that can visit families at this specific Time-slot in parallel

### Using the Strapi backend

Create the Time-slots using the Strapi backend `Content Manager` -> `Collection Types` -> `Time Slot`.

### Using HTTP-POST requests

Create an [API Token](#-create-an-api-token) that is allowed to create Time-slots. A token with this rights must not be used for the API Token in the Config, so be careful who can create the Time-slots.

Then send the HTTP-POST requests to the server. Keep in mind that the timestamp with `...Z` uses the universal UTC timezone and you must convert it to your timezone i. e. Europe/Berlin. During conversion keep in mind, that we have a timezone switch from summer to winter in October, so the time-offset at your current time may not apply in December.

- `start`: the start time of the Time-slot is in ISO 8601 format (YYYY-MM-DDTHH:MM+01:00), for example: `2024-12-05T19:30+01:00` in CET (German winter time is `+01:00` from UTC)
- `end`: the end time of the Time-slot is in ISO 8601 format (YYYY-MM-DDTHH:MM+01:00), for example: `2024-12-05T20:00+01:00` in CET (German winter time is `+01:00` from UTC)

```rest
POST http://localhost:1337/api/time-slots
Authorization: Bearer {{$dotenv REST_CREATE_API_TOKEN}}
Content-Type: application/json

{
    "data": {
        "start": "2024-12-05T19:30+01:00",
        "end": "2024-12-05T20:00+01:00",
        "max_bookings": 3
    }
}
```

Or create multiple at once:

```rest
POST http://localhost:1337/api/time-slots
Authorization: Bearer {{$dotenv REST_CREATE_API_TOKEN}}
Content-Type: application/json

{
    "data": [
        {
            "start": "2024-12-05T19:30+01:00",
            "end": "2024-12-05T20:00+01:00",
            "max_bookings": 3
        },
        {
            "start": "2024-12-05T20:00+01:00",
            "end": "2024-12-05T20:30+01:00",
            "max_bookings": 3
        }
    ]
}
```

## 🔖 Query history

Create an [API Token](#-create-an-api-token) that is allowed to `findOne` and `find` for both Booking-history and Booking. A token with this rights must not be used for the API Token in the Config, so be careful who can query all history entries with all details.

```rest
GET http://localhost:1337/api/booking-histories?populate[booking][fields]=documentId&fields=timestamp,change&sort=timestamp
Authorization: Bearer {{$dotenv REST_HISTORY_API_TOKEN}}
```

## 🔑 Create an API Token

The backend manages only the content API token named `Booking frontend`, creating it if missing.
On every startup it enforces the custom token type and exact permissions from [the provisioning code](backend/src/provisioning.ts), adding missing grants and removing extras.
No booking-list, history, delete, or time-slot write access is granted.
New tokens have no expiry; existing keys, expiry and lifespan are preserved without automatic rotation.
An empty or whitespace-only `Config.api_token` receives the managed token's key when available; a populated value is never overwritten, even if it references a different token.
Such a mismatch produces a warning; the referenced token's permissions are not changed.

If an existing key cannot be recovered, startup warns and continues without inventing or rotating a key.
If Config is also missing, its creation is deferred because `api_token` is required.
Restore the original key from your credential store, or manually regenerate the managed token in Strapi, then create or update Config and any frontend token overrides together.
A name collision with an administration API token also warns without changing that token; rename it manually before retrying provisioning.
Other tokens, including Strapi's built-in defaults, are not changed.
Audit existing installations separately; never put a Full Access token or an administrative token in Config or frontend environment variables.

For the separate administrative operations above, create a token under `Settings` -> `Global Settings` -> `API Tokens` -> `New`, choose `Custom`, and grant only the permissions needed for that operation.
Never reuse those administrative tokens for the frontend.

## Screenshots

### Desktop

![Step 0](imgs/Step0.png)

![Step 1.1](imgs/Step1.1.png)

![Step 1.2](imgs/Step1.2.png)

![Step 1.3](imgs/Step1.3.png)

If the email client does not support HTML there is a plain text also provided in the email:

```
# E-Mail erfolgreich verifiziert!

Hallo John Doe,

vielen Dank für die Verifizierung deiner E-Mail-Adresse. Du kannst jetzt deine Buchung vervollständigen, indem du alle erforderlichen Informationen eingibst.

Nutze den untenstehenden Link, um deine Buchung jederzeit aufzurufen, zu überprüfen und zu bearbeiten:



[Buchung vervollständigen/bearbeiten](http://localhost:3000/?id=xxxxxxxxxxxxxxxxxxxxxxxx)



Bitte stelle sicher, dass du alle erforderlichen Felder für eine erfolgreiche Buchung ausfüllst.

Deine KjG Bad Abbach.
```

![Step 2](imgs/Step2.png)

![Step 3](imgs/Step3.png)

![Step 3.1](imgs/Step3.1.png)

![Step 4.1](imgs/Step4.1.png)

![Step 4.2](imgs/Step4.2.png)

![Step 5.1](imgs/Step5.1.png)

![Step 5.2](imgs/Step5.2.png)

![Step 5.3](imgs/Step5.3.png)

![Step 5.4](imgs/Step5.4.png)

### Mobile

![Step 1.1 Mobile](imgs/Step1.1-Mobile.png)

![Step 2 Mobile](imgs/Step2-Mobile.png)

## UI testing

See the [frontend testing guide](frontend/README.md#check-and-test) for current browser commands and the [screenshot provenance guide](frontend/e2e/__screenshots__/PROVENANCE.md) for baseline updates and review.

## Nix flake maintenance

Run `nix --extra-experimental-features 'nix-command flakes' flake update` regularly to keep dependencies current and secure.

## Dev container maintenance

Run `devcontainer upgrade --workspace-folder .` regularly to keep feature versions current and secure.
