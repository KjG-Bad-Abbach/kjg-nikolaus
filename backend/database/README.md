# Database development

## Preserve relation and history invariants

`booking-confirmation.assigned_time_slot`, `booking-confirmation.assigned_team` and `booking-history.booking` are `manyToOne` relations.
Both assignment relations are unidirectional and nullable.
Booking and confirmation remain linked one-to-one.

Use the [assignment service](../src/api/booking-confirmation/services/assignment.ts) for confirmation edits; see the [API contract](../API-DOCUMENTATION.md).
Native one-to-one relation replacement can detach an existing confirmation, so the schema alone does not prevent duplicate creation.
Preserve record/document identifiers, component data, preference ordering, assignments, sent flags and history links when changing schemas.
Keep history serialization in the [booking history writer](../src/utils/bookingHistory.ts), preserving its stored JSON representation.

## Appointment overrides are nullable datetimes

`booking-confirmation.assigned_time_slot_overwrite` stores an optional appointment instant.
Without an assigned slot, the timestamp is the direct visit's appointment.
A direct visit can have a team and stores its planning duration separately from the appointment.
Loading or restarting does not rewrite valid direct appointments.
See the [API contract](../API-DOCUMENTATION.md#create-and-update-share-one-mutation-boundary) for timestamp syntax, assignment and sent-status rules.

The [startup migration](migrations/2026.11.27T00.00.00.appointment-timestamps.js) runs before Strapi's automatic schema synchronization, not during application bootstrap.
It validates existing rows before updating any override, maps missing/empty values to `NULL`, and normalizes valid instants to UTC before the column conversion.
Unexpected nonempty text aborts startup with the table, numeric ID and document ID.
Repair that record with an explicit timestamp or `NULL`, then restart; the migration does not guess an appointment from prose.
All unrelated booking, relation, sent-status and raw history data must remain unchanged.

## Direct visit duration is a snapshot

The nullable `booking-confirmation.assigned_visit_duration_ms` column is added by schema synchronization without a custom migration or backfill.
When an assignment becomes a direct visit, its first save snapshots the median of positive, valid configured slot durations inside the assignment transaction.
For an even count, take the midpoint and round a half millisecond up.
The assignment service stores only positive safe integer milliseconds or `null`; the numeric column can hold the full safe integer range without losing precision.
No valid duration means `null`, not a zero-length visit or proof that no conflict exists.
Later edits to that direct visit keep its duration, including unknown or legacy `null`, even if configured slots change.
Clearing the direct appointment or linking a slot clears the snapshot.
Native confirmation writes cannot set the snapshot.
They retain it while the visit is direct, clear it when a slot is linked or the appointment is removed, and do not copy it to a cloned confirmation.

<a id="existing-users-remain-but-human-sessions-change"></a>

## Startup provisioning owns managed grants

[Provisioning](../src/provisioning.ts) runs from the application bootstrap and keeps Config, token and grant writes in one transaction.
Its Admin-role and `Booking frontend` token allowlists are authoritative; the Public Config grant remains additive.
Daily-team provisioning extends only the portal Admin role with `api::team.team.find`, `create`, `update` and `delete`; the managed public token scope remains unchanged.
Test grant additions and removals, restart idempotency and rollback without changing users, role assignments or existing token keys.
Authentication changes can invalidate sessions; preserve user records, password hashes and signing secrets rather than recreating accounts.
Keep account and deployment setup instructions in the [project setup guide](../../README.md#set-up-the-svelte-admin-portal).

## Config owns the email timezone

`Config.time_zone` is a required native enumeration, with its permitted identifiers and default defined in the [Config schema](../src/api/config/content-types/config/schema.json).
Schema synchronization adds the field; existing provisioning fills only missing (`null`/absent) values with the schema default.
It does not replace valid configured values or reinterpret UTC appointment, slot or deadline instants.
Config backfill can update Config's own modification/publication timestamps, as other default backfills do; unrelated booking and history data must remain unchanged.
No separate timezone migration or dependency is needed.

Use Content Manager > Config to select the email timezone.
Confirmation operations reject missing, unlisted or runtime-unsupported values with repair guidance rather than falling back to another zone.
Clients must refresh configuration and preview after a timezone change; browser-local page dates and inputs keep their existing behavior.
The [persistence tests](../tests/integration/persistence.test.ts) exercise native document/Content Manager validation, public Config exposure, missing-value backfill and valid-value/timestamp preservation across restart.

## Registration start is an optional Config datetime

Deploy and restart the backend before deploying the new frontend: the frontend requests `registration_start`, and older backends reject that field.
Strapi adds the nullable `Config.registration_start` column on startup through native schema synchronization.
No custom migration or backfill is needed; an unset value preserves the existing booking window.
Wait until both upgrades are complete before setting the opening instant in Content Manager > Config.
Clear the field to remove the start restriction.
After changing or clearing the start, reload any open public booking page to pick up the new schedule.
Public booking creation opens at that instant only if the existing deadlines allow it; the route-planning cutoff still takes precedence.
The start does not affect edits to existing bookings.
When [validating the deployment](#validate-schema-changes-before-deployment), check that the new field is unset on existing Config and that the configured deadlines are unchanged.

## Daily teams use nullable confirmation membership

The [team schema](../src/api/team/content-types/team/schema.json) adds a native `teams` collection with document identity, required string `name`, required calendar `date` and `draftAndPublish: false`.
The nullable unidirectional `assigned_team` relation targets this collection from confirmations, matching the slot relation's native shape.
Schema synchronization adds the relation without a custom migration; existing confirmations start with no team.
Preserve all prior domain data, identifiers and raw history.
Dates are fixed calendar labels, not timestamp instants.
The [team API contract](../API-DOCUMENTATION.md#daily-teams-use-protected-rest-collection-operations) owns REST validation, authorization and pagination.

Restart Strapi after adding the schema so native schema synchronization registers the collection.
Regenerate schema typings with the command below before checking consumers; do not edit generated types manually.
Verify startup and a second restart preserve team document IDs, names and dates alongside existing domain data, Config, users and sessions.
Review the four intentional portal Admin grant additions separately; public/ordinary-role grants and managed token permissions must not expand.

Team writes share the [transaction lock](../src/utils/planningConfig.ts) with confirmation assignment and commit inside a transaction.
Deletion checks linked-booking membership under that same lock and permits only empty teams; detached confirmations are not active membership.
Confirmation writes validate resulting slot/team existence and commit relation, appointment, sent status and history changes atomically.
They fail closed unless the current time is strictly after a valid planning deadline; reads do not require an open planning gate.

## PostgreSQL writers serialize even without Config

The [shared lock helper](../src/utils/planningConfig.ts) takes the PostgreSQL transaction advisory lock `(1263159040, 1212765012)` before the Config row lock.
Reserve that key for booking history and planning writes; portal and native writers must acquire it in the same order within their write transaction.
The Config row lock still coordinates existing Config edits when the row is present.
The advisory lock needs no additional database grant or schema change.

Verify on an isolated PostgreSQL restore using the deployment role, `READ COMMITTED`, two Strapi instances, synthetic bookings, and email delivery disabled:

1. In a separate database session, run `BEGIN; SELECT pg_advisory_xact_lock(1263159040, 1212765012);`.
2. From the two Strapi instances, submit the same material native booking update concurrently.
   While the lock is held, neither request should finish or change the booking or its history.
   Commit the holding session; both requests should finish and exactly one new snapshot should record the changed value.
3. Repeat with no Config row, using a fresh booking value and rolling back the holding session instead of committing.
   Native writes must still succeed, with exactly one new snapshot; Config-dependent portal writes must retain their existing unavailable-Config behavior.
4. Restore the synthetic Config and overlap a portal assignment or team rename with a native edit of the same linked record.
   Confirm completion without a deadlock and compare the stored snapshot sequence to the committed mutations.

SQLite tests and the mocked PostgreSQL lock-order test do not verify PostgreSQL concurrency or schema preservation.

## Verify changes with the disposable tests

Run from `backend/`:

```sh
pnpm exec vitest run tests/integration/relationTransition.test.ts --pool=forks --maxWorkers=1
pnpm exec vitest run tests/integration/appointmentTransition.test.ts --pool=forks --maxWorkers=1
pnpm exec vitest run tests/integration/persistence.test.ts --pool=forks --maxWorkers=1
pnpm exec vitest run tests/integration/teams.test.ts tests/integration/confirmationGraphql.test.ts --pool=forks --maxWorkers=1
pnpm test
pnpm exec tsc --noEmit --incremental false
```

Regenerate schema typings after schema changes; do not edit generated types manually:

```sh
pnpm strapi ts:generate-types --silent
```

The [test harness](../tests/integration/disposableStrapi.ts) uses disposable SQLite databases, synthetic configuration and email doubles.
Its external-effect guards are application-level checks, not an OS sandbox.
Set `TMPDIR` to a writable scratch directory if your environment requires one.
Follow the [testing standards](../../docs/TESTING_STANDARDS.md) when extending coverage.

[Team integration coverage](../tests/integration/teams.test.ts) exercises routed CRUD and native authentication/permissions, fixed-date and trimmed-name validation, paginated reads before the deadline, strict write boundaries, empty-team deletion, concurrent assignment/deletion, transaction rollback, bounded failures and nullable-relation startup/restart preservation.
[Endpoint and portal coverage](../tests/integration/confirmationGraphql.test.ts) exercises the absent `/graphql` route under the application's plugin settings and checks that portal REST operations still work.
These describe test behavior, not completed verification or release approval.

## Rehearse upgrades with a compatible baseline

The [upgrade rehearsal](../tests/rehearsal/mainUpgrade.check.ts) models a specific schema and provisioning transition, not arbitrary previous releases.
Check its baseline fixtures and expected changes before selecting source; the fixtures require initial Config provisioning, legacy Users & Permissions JWT mode and the original one-to-one slot/history relations.
When extending the transition, predict intentional changes explicitly instead of excluding tables or normalizing unrelated differences.
Validate newly generated identifiers and require the complete expected snapshot to remain unchanged after restart.

Export the trusted baseline's `backend/src/`, `backend/config/` and `backend/package.json` into a separate directory.
Include `backend/database/migrations/` when present; older exports without that optional directory remain valid.
Do not copy `.env`, production databases, uploads or `node_modules`, and do not install baseline dependencies.
The harness executes both source versions using the installed runtime; missing inputs or incompatible versions fail the check.

Run from the current `backend/`:

```sh
BASELINE_BACKEND_DIRECTORY=/absolute/path/to/baseline/backend \
TMPDIR=/absolute/path/to/scratch \
pnpm exec vitest run --config vitest.upgrade.config.ts --pool=forks --maxWorkers=1
```

This separate command compares populated records, raw tables and SQLite schema objects across startup and restart, then checks assignment/history writes and native sessions.
Ordinary `pnpm test` does not run the baseline-dependent rehearsal.
SQLite tests do not establish PostgreSQL migration safety, deployed HTTP authorization, upload preservation or real email delivery.

## Validate schema changes before deployment

Strapi can synchronize schemas during startup; a successful build is not evidence that a database upgrade preserves data.
Before rollout:

1. Back up the complete database, uploads and matching application artifacts/configuration; keep backups and credentials outside version control.
   Preserve PostgreSQL cluster roles separately when needed; see the [PostgreSQL backup guide](https://www.postgresql.org/docs/current/backup-dump.html).
2. Restore into an isolated instance matching the deployed PostgreSQL version.
   Preserve `APP_KEYS`, JWT secrets and token salts, and disable real email delivery.
3. Compare identifiers, populated relations, raw history and authentication records before and after startup and restart, not just row counts.
   Include incomplete bookings, missing assignments and detached records; verify shared-slot assignment, repeated history, rollback and concurrency.
   Review intentional managed-grant changes separately from data-preservation checks.
4. Coordinate a write pause and verify database preservation, authentication and deployed runtime configuration before reopening writes.

If data or links are lost, stop writes and restore the complete database, affected uploads and matching application/configuration artifacts.
Restoration discards later writes; plan their recovery separately.
Reverting a relation declaration cannot reconstruct lost records or links, and there is no automatic down-migration or code-only rollback guarantee.
