import { constants } from "node:fs";
import { createHash } from "node:crypto";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Core, Data } from "@strapi/strapi";
import { describe, expect, it, vi } from "vitest";
import { createDisposableStrapi } from "../integration/disposableStrapi";
import { readRecords, seedRecords } from "../integration/bookingPersistence";
import defaults from "../../src/locales/de.json";
import configSchema from "../../src/api/config/content-types/config/schema.json";

const rehearsalTimeout_ms = 120000;
const rehearsalTime_ms = Date.parse("2026-11-16T12:00:00.000Z");
const syntheticPassword = "Synthetic-rehearsal-password-42!";
const appointmentOverrides = [
  {
    before: "2026-12-06T19:30:00.123+01:00",
    after: "2026-12-06T18:30:00.123Z",
  },
  { before: "", after: null },
  { before: null, after: null },
] as const;
const requiredPortalActions = [
  "api::config.config.find",
  "api::booking.booking.find",
  "api::time-slot.time-slot.find",
  "api::booking-confirmation.booking-confirmation.find",
  "api::booking-confirmation.booking-confirmation.create",
  "api::booking-confirmation.booking-confirmation.update",
  "api::booking-confirmation.booking-confirmation.previewEmail",
  "api::booking-confirmation.booking-confirmation.sendEmails",
  "plugin::users-permissions.user.me",
  "plugin::users-permissions.role.find",
  "plugin::users-permissions.auth.getSessions",
  "plugin::users-permissions.auth.logout",
];

interface Snapshot {
  records: Awaited<ReturnType<typeof readRecords>>;
  objects: {
    type: string;
    name: string;
    tbl_name: string;
    sql: string | null;
  }[];
  rows: Record<string, Record<string, unknown>[]>;
}

interface ExistingAuthentication {
  userId: number;
  userRefreshToken: string;
  adminRefreshToken: string;
}

async function seedUpgradeRecords(
  app: Core.Strapi,
): Promise<ExistingAuthentication> {
  await seedRecords(app);
  const confirmations = await app
    .documents("api::booking-confirmation.booking-confirmation")
    .findMany({ sort: "id:asc" });
  for (const [index, confirmation] of confirmations.entries()) {
    await app
      .documents("api::booking-confirmation.booking-confirmation")
      .update({
        documentId: confirmation.documentId,
        data: {
          assigned_time_slot_overwrite: appointmentOverrides[index].before,
        },
      });
  }
  const config = await app.documents("api::config.config").findFirst();
  const blocks: Data.ContentType<"api::config.config">["confirmation_email_body_template"] =
    [
      {
        type: "paragraph",
        children: [{ type: "text", text: "Preserved {{first_name}}" }],
      },
    ];
  await app.documents("api::config.config").update({
    documentId: config.documentId,
    data: {
      max_time_slots: 3,
      show_search_for_time_slots: true,
      verification_email_body_template: [],
      confirmation_email_body_template: blocks,
      introduction_text: blocks,
      privacy_policy_link: "https://example.invalid/privacy",
      legal_notice_link: "https://example.invalid/legal",
    },
  });
  await app.documents("api::booking.booking").create({
    data: {
      contact_person: {
        first_name: "Incomplete",
        last_name: "Example",
        email: "incomplete@example.invalid",
      },
      additional_notes: "Unassigned and incomplete",
    },
  });
  await app.documents("api::booking-confirmation.booking-confirmation").create({
    data: {
      additional_hint_type: "text",
      additional_hint_text: "Detached preserved confirmation",
      confirmation_sent: true,
    },
  });
  const role = await app.db.query("plugin::users-permissions.role").create({
    data: {
      name: "Admin",
      description: "Synthetic existing admin",
      type: "admin",
    },
  });
  for (const action of [
    "api::booking.booking.find",
    "api::booking-confirmation.booking-confirmation.update",
  ]) {
    await app.db
      .query("plugin::users-permissions.permission")
      .create({ data: { action, role: role.id } });
  }
  const user = await app.plugin("users-permissions").service("user").add({
    username: "preserved-admin",
    email: "preserved-admin@example.invalid",
    password: syntheticPassword,
    provider: "local",
    confirmed: true,
    blocked: false,
    role: role.id,
  });
  const adminRole = await app.db
    .query("admin::role")
    .findOne({ where: { code: "strapi-super-admin" } });
  const admin = await app.admin.services.user.create({
    firstname: "Synthetic",
    lastname: "Administrator",
    email: "admin@example.invalid",
    password: syntheticPassword,
    isActive: true,
    roles: [adminRole.id],
  });
  await app.admin.services["api-token"].create({
    name: "Preserved service token",
    description: "Synthetic content API credential",
    kind: "content-api",
    type: "custom",
    lifespan: null,
    permissions: ["api::booking.booking.find"],
  });
  expect(app.sessionManager.hasOrigin("admin")).toBe(true);
  const adminSession = await app
    .sessionManager("admin")
    .generateRefreshToken(String(admin.id), "synthetic-existing-admin-device");
  // Legacy login does not issue refresh tokens, but the installed baseline's native
  // session manager supports this origin; exercise existing persisted records too.
  const userSession = await app
    .sessionManager("users-permissions")
    .generateRefreshToken(String(user.id), "synthetic-existing-user-device");
  return {
    userId: user.id,
    userRefreshToken: userSession.token,
    adminRefreshToken: adminSession.token,
  };
}

async function readSnapshot(app: Core.Strapi): Promise<Snapshot> {
  const connection = app.db.connection;
  const objects = await connection("sqlite_master")
    .select("type", "name", "tbl_name", "sql")
    .orderBy("type")
    .orderBy("name");
  const tables = objects
    .filter(({ type }) => type === "table")
    .map(({ name }) => name);
  for (const metadata of app.db.metadata.values()) {
    expect(tables).toContain(metadata.tableName);
    for (const attribute of Object.values(metadata.attributes)) {
      if ("joinTable" in attribute && attribute.joinTable)
        expect(tables).toContain(attribute.joinTable.name);
    }
  }
  const rows: Snapshot["rows"] = {};
  for (const table of tables) {
    rows[table] = (await connection(table).select("*")).sort((left, right) =>
      JSON.stringify(left).localeCompare(JSON.stringify(right)),
    );
  }
  expect(await connection.raw("PRAGMA integrity_check")).toEqual([
    { integrity_check: "ok" },
  ]);
  expect(await connection.raw("PRAGMA foreign_key_check")).toEqual([]);
  return { records: await readRecords(app), objects, rows };
}

function applySchemaTransitions(expected: Snapshot): void {
  expect(expected.records.confirmations).toHaveLength(
    appointmentOverrides.length,
  );
  for (const [
    index,
    confirmation,
  ] of expected.records.confirmations.entries()) {
    const { before, after } = appointmentOverrides[index];
    expect(confirmation.assigned_time_slot_overwrite).toBe(before);
    confirmation.assigned_time_slot_overwrite = after;
    const row = expected.rows.booking_confirmations.find(
      ({ id }) => id === confirmation.id,
    );
    expect(row.assigned_time_slot_overwrite).toBe(before);
    row.assigned_time_slot_overwrite = after;
    const booking = expected.records.bookings.find(
      ({ confirmation: linked }) =>
        linked?.documentId === confirmation.documentId,
    );
    if (booking) {
      expect(booking.confirmation.assigned_time_slot_overwrite).toBe(before);
      booking.confirmation.assigned_time_slot_overwrite = after;
    }
  }

  const table = expected.objects.find(
    ({ type, name }) => type === "table" && name === "booking_confirmations",
  );
  const oldColumn = "`assigned_time_slot_overwrite` varchar(255) NULL";
  expect(table.sql).toContain(oldColumn);
  table.sql = table.sql.replace(
    oldColumn,
    "`assigned_time_slot_overwrite` datetime NULL",
  );
  const configTable = expected.objects.find(
    ({ type, name }) => type === "table" && name === "configs",
  );
  expect(configTable.sql).not.toContain("`time_zone`");
  expect(configTable.sql).toContain(", CONSTRAINT ");
  configTable.sql = configTable.sql.replace(
    ", CONSTRAINT ",
    ", `time_zone` varchar(255) null, CONSTRAINT ",
  );

  expect(expected.rows.strapi_database_schema).toHaveLength(1);
  const stored = expected.rows.strapi_database_schema[0];
  const schema = JSON.parse(stored.schema as string);
  const columns = schema.tables.find(
    ({ name }) => name === "booking_confirmations",
  ).columns;
  const appointment = columns.find(
    ({ name }) => name === "assigned_time_slot_overwrite",
  );
  const datetime = columns.find(({ name }) => name === "created_at");
  expect(appointment).toMatchObject({ type: "string", args: [] });
  expect(datetime.type).toBe("datetime");
  appointment.type = datetime.type;
  appointment.args = structuredClone(datetime.args);
  const configColumns = schema.tables.find(
    ({ name }) => name === "configs",
  ).columns;
  expect(configColumns.slice(0, 2).map(({ name }) => name)).toEqual([
    "id",
    "document_id",
  ]);
  expect(configColumns.some(({ name }) => name === "time_zone")).toBe(false);
  configColumns.splice(2, 0, {
    name: "time_zone",
    type: "string",
    args: [],
    defaultTo: null,
    notNullable: false,
    unsigned: false,
  });
  stored.schema = JSON.stringify(schema);
  stored.hash = createHash("sha256")
    .update(
      JSON.stringify({
        ...schema,
        tables: schema.tables.toSorted((left, right) =>
          left.name.localeCompare(right.name),
        ),
      }),
    )
    .digest("hex");
  const sequence = expected.rows.sqlite_sequence.find(
    ({ name }) => name === "strapi_database_schema",
  );
  stored.id = (sequence.seq as number) + 1;
  sequence.seq = stored.id;

  expect(expected.rows.strapi_migrations).toEqual([]);
  expect(
    expected.rows.sqlite_sequence.some(
      ({ name }) => name === "strapi_migrations",
    ),
  ).toBe(false);
  expected.rows.strapi_migrations.push({
    id: 1,
    name: "2026.11.27T00.00.00.appointment-timestamps.js",
    time: rehearsalTime_ms,
  });
  expected.rows.sqlite_sequence.push({ name: "strapi_migrations", seq: 1 });
}

function applyConfigManagerTransition(
  expected: Snapshot,
  upgraded: Snapshot,
): void {
  const uid = "api::config.config";
  const actions = ["create", "read", "update"].map(
    (action) => `plugin::content-manager.explorer.${action}`,
  );
  const permissions = expected.rows.admin_permissions;
  const links = expected.rows.admin_permissions_role_lnk;
  const permissionSequence = expected.rows.sqlite_sequence.find(
    ({ name }) => name === "admin_permissions",
  );
  const linkSequence = expected.rows.sqlite_sequence.find(
    ({ name }) => name === "admin_permissions_role_lnk",
  );
  const permissionId = permissionSequence.seq as number;
  const linkId = linkSequence.seq as number;
  const superAdmin = expected.rows.admin_roles.find(
    ({ code }) => code === "strapi-super-admin",
  );
  const permissionOrder = Math.max(
    ...links
      .filter(({ role_id }) => role_id === superAdmin.id)
      .map(({ permission_ord }) => permission_ord as number),
  );
  const configGrants = (
    rows: Snapshot["rows"][string],
    roleLinks: Snapshot["rows"][string],
  ): Snapshot["rows"][string] =>
    rows.filter(
      ({ id, action, subject }) =>
        subject === uid &&
        actions.includes(action as string) &&
        roleLinks.some(
          ({ permission_id, role_id }) =>
            permission_id === id && role_id === superAdmin.id,
        ),
    );
  const previousGrants = configGrants(permissions, links);
  expect(previousGrants).toHaveLength(3);
  expect(
    configGrants(
      upgraded.rows.admin_permissions,
      upgraded.rows.admin_permissions_role_lnk,
    ),
  ).toHaveLength(3);
  expect(
    new Set(
      upgraded.rows.admin_permissions.map(({ document_id }) => document_id),
    ).size,
  ).toBe(upgraded.rows.admin_permissions.length);
  for (const [index, action] of actions.entries()) {
    const previous = previousGrants.find(
      (row) => row.action === action && row.subject === uid,
    );
    expect(
      upgraded.rows.admin_permissions.some(({ id }) => id === previous.id),
    ).toBe(false);
    const previousLinks = links.filter(
      ({ permission_id }) => permission_id === previous.id,
    );
    expect(previousLinks).toHaveLength(1);
    expect(previousLinks[0].role_id).toBe(superAdmin.id);
    const properties = JSON.parse(previous.properties as string);
    expect(Object.keys(properties)).toEqual(["fields"]);
    expect(properties.fields).toEqual(
      Object.keys(configSchema.attributes).filter(
        (field) => field !== "time_zone",
      ),
    );
    const id = permissionId + index + 1;
    const inserted = upgraded.rows.admin_permissions.filter(
      (row) => row.id === id && row.action === action && row.subject === uid,
    );
    expect(inserted).toHaveLength(1);
    // Native schema synchronization replaces only these Config field grants.
    expect(inserted[0].document_id).toMatch(/^[a-z0-9]{24}$/);
    expect(
      permissions.some(
        ({ document_id }) => document_id === inserted[0].document_id,
      ),
    ).toBe(false);
    expected.rows.admin_permissions = expected.rows.admin_permissions.filter(
      (row) => row.id !== previous.id,
    );
    expected.rows.admin_permissions.push({
      ...previous,
      id,
      document_id: inserted[0].document_id,
      properties: JSON.stringify({
        fields: ["time_zone", ...properties.fields],
      }),
    });
    expected.rows.admin_permissions_role_lnk =
      expected.rows.admin_permissions_role_lnk.filter(
        (row) => row.id !== previousLinks[0].id,
      );
    expected.rows.admin_permissions_role_lnk.push({
      ...previousLinks[0],
      id: linkId + index + 1,
      permission_id: id,
      permission_ord: permissionOrder + index + 1,
    });
  }
  permissionSequence.seq = permissionId + actions.length;
  linkSequence.seq = linkId + actions.length;

  const settings = expected.rows.strapi_core_store_settings.find(
    ({ key }) =>
      key === `plugin_content_manager_configuration_content_types::${uid}`,
  );
  const metadata = JSON.parse(settings.value as string);
  expect(metadata.metadatas).not.toHaveProperty("time_zone");
  const { id, ...fields } = metadata.metadatas;
  metadata.metadatas = {
    id,
    time_zone: {
      edit: {
        label: "time_zone",
        description: "",
        placeholder: "",
        visible: true,
        editable: true,
      },
      list: { label: "time_zone", searchable: true, sortable: true },
    },
    ...fields,
  };
  metadata.layouts.edit.push([{ name: "time_zone", size: 6 }]);
  settings.value = JSON.stringify(metadata);
}

function expectedLatestSnapshot(
  baseline: Snapshot,
  upgraded: Snapshot,
): Snapshot {
  const expected = structuredClone(baseline);
  applySchemaTransitions(expected);
  applyConfigManagerTransition(expected, upgraded);
  expect(expected.rows.configs).toHaveLength(1);
  const config = expected.rows.configs[0];
  expect(config).not.toHaveProperty("time_zone");
  config.time_zone = configSchema.attributes.time_zone.default;
  expect(config.verification_email_body_template).toBe("[]");
  config.verification_email_body_template = JSON.stringify(
    defaults.verification_email_body_template,
  );
  // Strapi persists its source schema in the core store, independently of SQLite
  // DDL. Only the relation/appointment/Config declarations and their __schema__ copies change.
  const schemaRow = expected.rows.strapi_core_store_settings.find(
    (row) => row.key === "strapi_content_types_schema",
  );
  const schemas = JSON.parse(schemaRow.value as string);
  for (const [uid, attribute] of [
    ["api::booking-confirmation.booking-confirmation", "assigned_time_slot"],
    ["api::booking-history.booking-history", "booking"],
  ]) {
    for (const schema of [schemas[uid], schemas[uid].__schema__]) {
      expect(schema.attributes[attribute].relation).toBe("oneToOne");
      schema.attributes[attribute].relation = "manyToOne";
    }
  }
  const confirmationUid = "api::booking-confirmation.booking-confirmation";
  for (const schema of [
    schemas[confirmationUid],
    schemas[confirmationUid].__schema__,
  ]) {
    expect(schema.attributes.assigned_time_slot_overwrite.type).toBe("string");
    schema.attributes.assigned_time_slot_overwrite.type = "datetime";
  }
  for (const schema of [
    schemas["api::config.config"],
    schemas["api::config.config"].__schema__,
  ]) {
    expect(schema.attributes).not.toHaveProperty("time_zone");
    schema.attributes = {
      time_zone: structuredClone(configSchema.attributes.time_zone),
      ...schema.attributes,
    };
  }
  schemaRow.value = JSON.stringify(schemas);

  const admins = baseline.rows.up_roles.filter(({ type }) => type === "admin");
  expect(admins).toHaveLength(1);
  const adminLinks = baseline.rows.up_permissions_role_lnk.filter(
    ({ role_id }) => role_id === admins[0].id,
  );
  const existingActions = baseline.rows.up_permissions
    .filter(({ id }) =>
      adminLinks.some(({ permission_id }) => permission_id === id),
    )
    .map(({ action }) => action);
  const missingActions = requiredPortalActions.filter(
    (action) => !existingActions.includes(action),
  );
  expect(existingActions).toHaveLength(2);
  expect(missingActions).toHaveLength(10);
  const permissionSequence = expected.rows.sqlite_sequence.find(
    ({ name }) => name === "up_permissions",
  );
  const linkSequence = expected.rows.sqlite_sequence.find(
    ({ name }) => name === "up_permissions_role_lnk",
  );
  const permissionId = permissionSequence.seq as number;
  const linkId = linkSequence.seq as number;
  const permissionOrder = Math.max(
    ...adminLinks.map(({ permission_ord }) => permission_ord as number),
  );
  expect(
    new Set(upgraded.rows.up_permissions.map(({ document_id }) => document_id))
      .size,
  ).toBe(upgraded.rows.up_permissions.length);
  for (const [index, action] of missingActions.entries()) {
    const id = permissionId + index + 1;
    const inserted = upgraded.rows.up_permissions.filter(
      (row) => row.id === id && row.action === action,
    );
    expect(inserted).toHaveLength(1);
    // Only this native-generated identity is captured; every other field is predicted.
    expect(inserted[0].document_id).toMatch(/^[a-z0-9]{24}$/);
    const permission = {
      id,
      document_id: inserted[0].document_id,
      action,
      created_at: rehearsalTime_ms,
      updated_at: rehearsalTime_ms,
      published_at: rehearsalTime_ms,
      created_by_id: null,
      updated_by_id: null,
      locale: null,
    };
    const link = {
      id: linkId + index + 1,
      permission_id: id,
      role_id: admins[0].id,
      permission_ord: permissionOrder + index + 1,
    };
    for (const [table, row] of [
      ["up_permissions", permission],
      ["up_permissions_role_lnk", link],
    ] as const) {
      const columns = Object.keys(baseline.rows[table][0]);
      expect([...columns].sort()).toEqual(Object.keys(row).sort());
      expected.rows[table].push(
        Object.fromEntries(columns.map((column) => [column, row[column]])),
      );
    }
  }
  permissionSequence.seq = permissionId + missingActions.length;
  linkSequence.seq = linkId + missingActions.length;
  for (const table of [
    "admin_permissions",
    "admin_permissions_role_lnk",
    "up_permissions",
    "up_permissions_role_lnk",
    "sqlite_sequence",
  ]) {
    expected.rows[table].sort((left, right) =>
      JSON.stringify(left).localeCompare(JSON.stringify(right)),
    );
  }
  return expected;
}

async function checkExistingAuthentication(
  app: Core.Strapi,
  { userId, userRefreshToken, adminRefreshToken }: ExistingAuthentication,
): Promise<void> {
  const user = await app.db
    .query("plugin::users-permissions.user")
    .findOne({ where: { id: userId }, populate: ["role"] });
  expect(user.role.type).toBe("admin");
  expect(user.password).not.toBe(syntheticPassword);
  expect(
    await app
      .plugin("users-permissions")
      .service("user")
      .validatePassword(syntheticPassword, user.password),
  ).toBe(true);
  for (const [origin, token] of [
    ["users-permissions", userRefreshToken],
    ["admin", adminRefreshToken],
  ]) {
    expect(
      await app.sessionManager(origin).validateRefreshToken(token),
    ).toMatchObject({ isValid: true });
  }
}

describe("Actual main to latest preservation rehearsal", () => {
  it(
    "Upgrade_ClosedMainDatabaseInIndependentLatestApp_Expect_AllExistingDataPreserved",
    async () => {
      // Arrange
      const baselineDirectory = process.env.BASELINE_BACKEND_DIRECTORY;
      if (!baselineDirectory || !path.isAbsolute(baselineDirectory))
        throw new Error(
          "BASELINE_BACKEND_DIRECTORY must identify the absolute inert main backend directory",
        );
      const handoffDirectory = await mkdtemp(
        path.join(tmpdir(), "booking-upgrade-handoff-"),
      );
      let baseline:
        Awaited<ReturnType<typeof createDisposableStrapi>> | undefined;
      let latest:
        Awaited<ReturnType<typeof createDisposableStrapi>> | undefined;
      try {
        // Stabilize upload's wall-clock cron metadata without changing native timers.
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(rehearsalTime_ms);
        baseline = await createDisposableStrapi({
          sourceBackendDirectory: baselineDirectory,
        });
        // The historical source uses the URL names that preceded the current runtime contract.
        process.env.BASE_URL = process.env.EXTERNAL_FRONTEND_URL;
        process.env.API_BASE_URL = process.env.PUBLIC_EXTERNAL_API_BASE_URL;
        let app = await baseline.load();
        // A fresh DB's second boot normalizes component ID metadata and records the
        // upload plugin's one-time media-library notice, before preservation fixtures.
        app = await baseline.load();
        expect(
          app.config.get("plugin::users-permissions.jwtManagement"),
        ).not.toBe("refresh");
        const authentication = await seedUpgradeRecords(app);
        const { userId } = authentication;
        const expected = await readSnapshot(app);
        expect(expected.records.bookings).toHaveLength(3);
        expect(expected.records.confirmations).toHaveLength(3);
        expect(expected.records.history).toHaveLength(4);
        expect(expected.records.confirmations[2].booking).toBeNull();
        expect(expected.records.bookings[2]).toMatchObject({
          contact_person: { first_name: "Incomplete" },
          children: [],
          location: null,
          time_slots: [],
          confirmation: null,
          present_location: null,
        });
        for (const booking of expected.records.bookings.slice(0, 2)) {
          expect(booking.children.map(({ name }) => name)).toEqual([
            "Robin",
            "Taylor",
          ]);
          expect(
            booking.time_slots.map(({ documentId }) => documentId),
          ).toEqual(expected.records.slots.map(({ documentId }) => documentId));
        }
        await checkExistingAuthentication(app, authentication);
        app = await baseline.load();
        expect(await readSnapshot(app)).toEqual(expected);

        // Act
        await baseline.stop();
        const databaseName = "bookings.sqlite";
        expect(
          (await readdir(baseline.directory)).filter(
            (name) => name.startsWith(databaseName) && name !== databaseName,
          ),
        ).toEqual([]);
        const snapshot = path.join(handoffDirectory, databaseName);
        await copyFile(
          path.join(baseline.directory, databaseName),
          snapshot,
          constants.COPYFILE_EXCL,
        );
        await baseline.destroy();
        baseline = undefined;
        latest = await createDisposableStrapi({ databaseSnapshot: snapshot });
        app = await latest.load();

        // Assert
        expect(app.config.get("plugin::users-permissions.jwtManagement")).toBe(
          "refresh",
        );
        const upgraded = await readSnapshot(app);
        const upgradedExpected = expectedLatestSnapshot(expected, upgraded);
        expect(upgraded).toEqual(upgradedExpected);
        await checkExistingAuthentication(app, authentication);
        app = await latest.load();
        expect(await readSnapshot(app)).toEqual(upgradedExpected);
        const booking = expected.records.bookings[0];
        const confirmation = expected.records.confirmations.find(
          (entry) => entry.booking?.documentId === booking.documentId,
        );
        const saved = await app
          .service("api::booking-confirmation.assignment")
          .mutate({
            confirmationId: confirmation.documentId,
            data: { assigned_time_slot: expected.records.slots[1].documentId },
            actor: { id: userId },
            now: new Date("2026-12-01T00:00:00.000Z"),
          });
        expect(saved.confirmation_sent).toBe(false);
        expect(saved.assigned_time_slot.documentId).toBe(
          expected.records.slots[1].documentId,
        );
        const session = await app
          .sessionManager("users-permissions")
          .generateRefreshToken(String(userId), "synthetic-new-device");
        const afterWrite = await readSnapshot(app);
        expect(
          afterWrite.records.confirmations.find(
            (entry) => entry.documentId === confirmation.documentId,
          ),
        ).toMatchObject({
          documentId: confirmation.documentId,
          assigned_time_slot: {
            documentId: expected.records.slots[1].documentId,
          },
          confirmation_sent: false,
        });
        expect(afterWrite.records.history).toHaveLength(
          expected.records.history.length + 1,
        );
        expect(afterWrite.records.history.slice(0, 4)).toEqual(
          expected.records.history,
        );
        expect(afterWrite.records.history[4]).toMatchObject({
          booking: { documentId: booking.documentId },
          change: {
            actor: { id: userId },
            before: {
              assigned_time_slot: expected.records.slots[0].documentId,
              confirmation_sent: true,
            },
            after: {
              assigned_time_slot: expected.records.slots[1].documentId,
              confirmation_sent: false,
            },
          },
        });
        app = await latest.load();
        expect(await readSnapshot(app)).toEqual(afterWrite);
        expect(
          await app
            .sessionManager("users-permissions")
            .validateRefreshToken(session.token),
        ).toMatchObject({ isValid: true });
        console.info(
          "Preservation rehearsal: unchanged baseline restart; closed independent database handoff; latest load/restart; confirmation/history write; native session restart; SQLite schema/integrity/foreign keys verified",
        );
        console.info(
          "Raw table counts:",
          Object.fromEntries(
            Object.entries(expected.rows).map(([name, rows]) => [
              name,
              rows.length,
            ]),
          ),
        );
      } finally {
        vi.useRealTimers();
        try {
          await latest?.destroy();
        } finally {
          try {
            await baseline?.destroy();
          } finally {
            await rm(handoffDirectory, { recursive: true, force: true });
          }
        }
      }
    },
    rehearsalTimeout_ms,
  );
});
