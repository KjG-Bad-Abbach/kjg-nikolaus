import { access, copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, type TestContext, vi } from "vitest";
import { provision } from "../../src/provisioning";
import { createDisposableStrapi } from "./disposableStrapi";
import { readRecords, seedRecords } from "./bookingPersistence";
import defaults from "../../src/locales/de.json";
import configSchema from "../../src/api/config/content-types/config/schema.json";
import { historyRows } from "../../../frontend/src/routes/admin/history/history";
import { projectHistory } from "../../../frontend/src/routes/admin/history/history.server";

const integrationTimeout_ms = 60000;
const tokenLifespan_ms = 86400000;
const expectedTokenActions = [
  "api::config.config.find",
  "api::booking.booking.sendVerificationEmail",
  "api::booking.booking.create",
  "api::booking.booking.update",
  "api::booking.booking.findOne",
  "api::time-slot.time-slot.find",
  "api::time-slot.time-slot.findOne",
];

describe("Disposable Strapi persistence", () => {
  let snapshotDirectory: string | undefined;
  let databaseSnapshot: Promise<string> | undefined;

  async function createDatabaseSnapshot(): Promise<string> {
    // Only the startup-default tests need an empty database. The other cases
    // copy this closed baseline before their own real load and reloads.
    snapshotDirectory = await mkdtemp(path.join(tmpdir(), "booking-baseline-"));
    const databaseName = "bookings.sqlite";
    const snapshot = path.join(snapshotDirectory, databaseName);
    const fixture = await createDisposableStrapi();
    try {
      await fixture.load();
      await fixture.stop();
      expect(
        (await readdir(fixture.directory)).filter(
          (name) => name.startsWith(databaseName) && name !== databaseName,
        ),
      ).toEqual([]);
      await copyFile(path.join(fixture.directory, databaseName), snapshot);
    } finally {
      await fixture.destroy();
    }
    return snapshot;
  }

  function createPersistenceFixture({
    signal,
    onTestFinished,
  }: Pick<TestContext, "signal" | "onTestFinished">): ReturnType<
    typeof createDisposableStrapi
  > {
    const acquisition = (databaseSnapshot ??= createDatabaseSnapshot()).then(
      async (snapshot) => {
        signal.throwIfAborted();
        const fixture = await createDisposableStrapi({
          databaseSnapshot: snapshot,
        });
        if (signal.aborted) {
          await fixture.destroy();
          signal.throwIfAborted();
        }
        return fixture;
      },
    );
    // The test watchdog does not cancel acquisition or release the harness guards.
    onTestFinished(async () => {
      await acquisition.catch(() => undefined);
    }, integrationTimeout_ms);
    return acquisition;
  }

  afterAll(async () => {
    // A test timeout does not cancel snapshot creation.
    await databaseSnapshot?.catch(() => undefined);
    if (snapshotDirectory)
      await rm(snapshotDirectory, { recursive: true, force: true });
  }, integrationTimeout_ms);

  it(
    "Config_NativeEnumAndMissingDefault_Expect_PublicExposureAndUnchangedInstantsAcrossRestart",
    async () => {
      // Arrange
      const fixture = await createDisposableStrapi();
      try {
        let app = await fixture.load();
        const uid = "api::config.config";
        const config = await app.documents(uid).findFirst();
        const timeZone = configSchema.attributes.time_zone;
        const manager = app
          .plugin("content-manager")
          .service("document-manager");
        await seedRecords(app);
        await provision(app);
        const records = await readRecords(app);
        const original = await app.documents(uid).findFirst();
        // Act / Assert
        expect(app.getModel(uid).attributes.time_zone).toMatchObject(timeZone);
        expect(timeZone.enum).toEqual([
          "UTC",
          "Europe/Berlin",
          "Europe/London",
          "Europe/Paris",
          "Europe/Madrid",
          "Europe/Rome",
          "Europe/Athens",
          "Europe/Istanbul",
          "America/New_York",
          "America/Chicago",
          "America/Denver",
          "America/Los_Angeles",
          "America/Sao_Paulo",
          "Africa/Johannesburg",
          "Asia/Dubai",
          "Asia/Kolkata",
          "Asia/Bangkok",
          "Asia/Shanghai",
          "Asia/Tokyo",
          "Australia/Sydney",
        ]);
        expect(config.time_zone).toBe("Europe/Berlin");
        for (const zone of timeZone.enum) {
          await app.documents(uid).update({
            documentId: config.documentId,
            data: { time_zone: zone },
          });
          expect(
            (await manager.findOne(config.documentId, uid)).time_zone,
          ).toBe(zone);
          await manager.update(config.documentId, uid, {
            data: { time_zone: zone },
          });
          expect((await app.documents(uid).findFirst()).time_zone).toBe(zone);
        }
        for (const zone of [null, "", "Europe/Zurich", "Not/AZone", "+03:00"]) {
          await expect(
            app.documents(uid).update({
              documentId: config.documentId,
              data: { time_zone: zone },
            }),
          ).rejects.toThrow();
          await expect(
            manager.update(config.documentId, uid, {
              data: { time_zone: zone },
            }),
          ).rejects.toThrow();
        }
        // Arrange
        await app.db.query(uid).update({
          where: { id: config.id },
          data: { time_zone: null },
        });
        // Act
        app = await fixture.load();
        const backfilled = await app.documents(uid).findFirst();
        app = await fixture.load();
        // Assert
        expect(backfilled).toEqual({
          ...original,
          time_zone: timeZone.default,
          updatedAt: expect.any(String),
          publishedAt: expect.any(String),
        });
        expect(await app.documents(uid).findFirst()).toEqual(backfilled);
        expect(await readRecords(app)).toEqual(records);
        // Act
        await app.documents(uid).update({
          documentId: config.documentId,
          data: { time_zone: "Asia/Tokyo" },
        });
        const saved = await app.documents(uid).findFirst();
        app = await fixture.load();
        const response = await app
          .controller(uid)
          .find({ query: {}, state: {} });
        // Assert
        expect(await app.documents(uid).findFirst()).toEqual(saved);
        expect(response.data.time_zone).toBe("Asia/Tokyo");
        expect(await readRecords(app)).toEqual(records);
        expect(app.server.httpServer.listening).toBe(false);
      } finally {
        await fixture.destroy();
      }
    },
    integrationTimeout_ms,
  );

  it(
    "Provision_BlankAndMeaningfulDefaults_Expect_LocalizedBackfillAndExactPreservationAcrossRestart",
    async () => {
      // Arrange
      const fixture = await createDisposableStrapi();
      try {
        let app = await fixture.load();
        const configs = app.documents("api::config.config");
        const fresh = await configs.findFirst();
        expect(fresh).toMatchObject(defaults);
        await seedRecords(app);
        const records = await readRecords(app);
        const blank = [
          { type: "paragraph", children: [{ type: "text", text: " \t\n " }] },
        ];
        await app.db.query("api::config.config").update({
          where: { id: fresh.id },
          data: {
            introduction_text: blank,
            verification_email_subject_template: " \t\n ",
            verification_email_body_template: blank,
            confirmation_email_subject_template: null,
            confirmation_email_body_template: [],
          },
        });
        const before = await configs.findFirst();
        const update = vi.spyOn(configs, "update");

        // Act
        await provision(app);
        const filled = await configs.findFirst();
        await provision(app);

        // Assert
        expect(update).toHaveBeenCalledExactlyOnceWith({
          documentId: fresh.documentId,
          data: defaults,
        });
        expect(filled).toEqual({
          ...before,
          ...defaults,
          updatedAt: expect.any(String),
          publishedAt: expect.any(String),
        });
        expect(await readRecords(app)).toEqual(records);
        update.mockRestore();

        // Arrange
        const image = [
          {
            type: "image",
            image: { url: " /uploads/custom.png " },
            children: [{ type: "text", text: "" }],
          },
        ];
        const custom = {
          introduction_text: image,
          verification_email_subject_template: " \t Custom verification \n ",
          verification_email_body_template: image,
          confirmation_email_subject_template: "Buchungsbestätigung",
          confirmation_email_body_template: [
            {
              type: "paragraph",
              children: [
                { type: "text", text: " Previous populated default " },
              ],
            },
          ],
        };
        await app.db
          .query("api::config.config")
          .update({ where: { id: fresh.id }, data: custom });
        const preserved = await configs.findFirst();
        const preserveUpdate = vi.spyOn(configs, "update");

        // Act
        await provision(app);

        // Assert
        expect(preserveUpdate).not.toHaveBeenCalled();
        expect(await configs.findFirst()).toEqual(preserved);
        preserveUpdate.mockRestore();

        // Act
        app = await fixture.load();

        // Assert
        expect(await app.documents("api::config.config").findFirst()).toEqual(
          preserved,
        );
        expect(await readRecords(app)).toEqual(records);
      } finally {
        await fixture.destroy();
      }
    },
    integrationTimeout_ms,
  );

  it.for([
    { type: "custom", kind: "content-api", drift: true },
    { type: "full-access", kind: "content-api", drift: true },
    { type: "read-only", kind: "content-api", drift: true },
    { type: "full-access", kind: null, drift: true },
    { type: "custom", kind: null, drift: false },
  ])(
    "Provision_ManagedGrantState%j_Expect_ExactGrantsWithUnmanagedStateAndCredentialsPreserved",
    { timeout: integrationTimeout_ms },
    async ({ type, kind, drift }, { signal, onTestFinished }) => {
      // Arrange
      const fixture = await createPersistenceFixture({
        signal,
        onTestFinished,
      });
      try {
        let app = await fixture.load();
        const tokens = app.service("admin::api-token-content-api");
        const token = await tokens.getByName("Booking frontend");
        await tokens.update(token.id, {
          description: "Preserved managed description",
          type,
          permissions:
            type === "custom"
              ? drift
                ? [
                    ...expectedTokenActions.slice(0, -1),
                    "api::booking.booking.delete",
                  ]
                : expectedTokenActions
              : [],
        });
        await app.db.query("admin::api-token").update({
          where: { id: token.id },
          data: {
            kind,
            lifespan: tokenLifespan_ms,
            expiresAt: "2099-12-01T00:00:00.000Z",
            lastUsedAt: "2026-01-01T00:00:00.000Z",
          },
        });
        await tokens.create({
          name: "Unmanaged content token",
          type: "custom",
          permissions: ["api::booking.booking.delete"],
          lifespan: null,
        });
        const roles = app.db.query("plugin::users-permissions.role");
        const role = await roles.findOne({ where: { type: "admin" } });
        const publicRole = await roles.findOne({ where: { type: "public" } });
        const permissions = app.db.query(
          "plugin::users-permissions.permission",
        );
        const originalRoleGrants = await permissions.findMany({
          where: { role: role.id },
          orderBy: { id: "asc" },
        });
        await permissions.delete({
          where: {
            role: role.id,
            action:
              "api::booking-confirmation.booking-confirmation.previewEmail",
          },
        });
        for (const roleId of [role.id, publicRole.id]) {
          await permissions.create({
            data: { role: roleId, action: "api::booking.booking.delete" },
          });
        }
        await app.plugin("users-permissions").service("user").add({
          username: "preserved-role-member",
          email: "member@example.invalid",
          password: "Synthetic-password-42!",
          provider: "local",
          confirmed: true,
          blocked: false,
          role: role.id,
        });
        const originalUsers = await app.db
          .query("plugin::users-permissions.user")
          .findMany({ populate: ["role"] });
        const originalOtherGrants = await permissions.findMany({
          where: { role: { $ne: role.id } },
          orderBy: { id: "asc" },
        });
        const originalTokens = await app.db
          .query("admin::api-token")
          .findMany({ orderBy: { id: "asc" } });
        const originalTokenGrants = await app.db
          .query("admin::api-token-permission")
          .findMany({ orderBy: { id: "asc" } });
        const extraManagedTokenGrants = await app.db
          .query("admin::api-token-permission")
          .findMany({
            where: {
              token: token.id,
              action: { $notIn: expectedTokenActions },
            },
          });
        const update = vi.spyOn(tokens, "update").mockClear();

        // Act
        try {
          await provision(app);
          await provision(app);
          // Assert
          expect(update).toHaveBeenCalledTimes(drift ? 1 : 0);
        } finally {
          update.mockRestore();
        }
        const repairedTokens = await app.db
          .query("admin::api-token")
          .findMany({ orderBy: { id: "asc" } });
        const repairedTokenGrants = await app.db
          .query("admin::api-token-permission")
          .findMany({ orderBy: { id: "asc" } });
        const repairedRoleGrants = await permissions.findMany({
          where: { role: role.id },
          orderBy: { id: "asc" },
        });

        // Assert
        expect(repairedTokens).toEqual(
          originalTokens.map((row) =>
            row.id === token.id && drift
              ? {
                  ...row,
                  type: "custom",
                  kind: "content-api",
                  updatedAt: expect.any(String),
                }
              : row,
          ),
        );
        expect(
          repairedTokenGrants.filter((row) =>
            originalTokenGrants.some(({ id }) => id === row.id),
          ),
        ).toEqual(
          originalTokenGrants.filter(
            ({ id }) =>
              !extraManagedTokenGrants.some((grant) => grant.id === id),
          ),
        );
        expect(
          (await tokens.getByName("Booking frontend")).permissions.sort(),
        ).toEqual([...expectedTokenActions].sort());
        expect(repairedRoleGrants.map(({ action }) => action).sort()).toEqual(
          originalRoleGrants.map(({ action }) => action).sort(),
        );
        expect(repairedRoleGrants).toEqual(
          expect.arrayContaining(
            originalRoleGrants.filter(
              ({ action }) =>
                action !==
                "api::booking-confirmation.booking-confirmation.previewEmail",
            ),
          ),
        );
        expect(await roles.findOne({ where: { id: role.id } })).toEqual(role);
        expect(
          await permissions.findMany({
            where: { role: { $ne: role.id } },
            orderBy: { id: "asc" },
          }),
        ).toEqual(originalOtherGrants);
        expect(
          await app.db
            .query("plugin::users-permissions.user")
            .findMany({ populate: ["role"] }),
        ).toEqual(originalUsers);

        // Act
        app = await fixture.load();

        // Assert
        expect(
          await app.db
            .query("admin::api-token")
            .findMany({ orderBy: { id: "asc" } }),
        ).toEqual(repairedTokens);
        expect(
          await app.db
            .query("admin::api-token-permission")
            .findMany({ orderBy: { id: "asc" } }),
        ).toEqual(repairedTokenGrants);
        expect(
          await app.db
            .query("plugin::users-permissions.permission")
            .findMany({ where: { role: role.id }, orderBy: { id: "asc" } }),
        ).toEqual(repairedRoleGrants);
        expect(
          await app.db
            .query("plugin::users-permissions.user")
            .findMany({ populate: ["role"] }),
        ).toEqual(originalUsers);
        expect(app.server.httpServer.listening).toBe(false);
      } finally {
        await fixture.destroy();
      }
    },
  );

  it.for([
    {
      name: "create with empty Config",
      tokenMissing: true,
      configMissing: false,
      configKey: null,
      recoverable: true,
    },
    {
      name: "create without replacing another key",
      tokenMissing: true,
      configMissing: false,
      configKey: "other",
      recoverable: true,
    },
    {
      name: "recover empty Config",
      tokenMissing: false,
      configMissing: false,
      configKey: null,
      recoverable: true,
    },
    {
      name: "retain empty Config without original key",
      tokenMissing: false,
      configMissing: false,
      configKey: null,
      recoverable: false,
    },
    {
      name: "retain matching legacy key without decryption",
      tokenMissing: false,
      configMissing: false,
      configKey: "managed",
      recoverable: false,
    },
    {
      name: "recover missing Config",
      tokenMissing: false,
      configMissing: true,
      configKey: null,
      recoverable: true,
    },
    {
      name: "skip missing Config without original key",
      tokenMissing: false,
      configMissing: true,
      configKey: null,
      recoverable: false,
    },
    {
      name: "preserve mismatching key",
      tokenMissing: false,
      configMissing: false,
      configKey: "other",
      recoverable: true,
    },
    {
      name: "recover whitespace key",
      tokenMissing: false,
      configMissing: false,
      configKey: " ",
      recoverable: true,
    },
    {
      name: "retain whitespace key without original key",
      tokenMissing: false,
      configMissing: false,
      configKey: " \t\n ",
      recoverable: false,
    },
  ])(
    "Provision_$name_Expect_EmptyOnlyAssignmentWithoutRotation",
    { timeout: integrationTimeout_ms },
    async (
      { tokenMissing, configMissing, configKey, recoverable },
      { signal, onTestFinished },
    ) => {
      // Arrange
      const fixture = await createPersistenceFixture({
        signal,
        onTestFinished,
      });
      try {
        let app = await fixture.load();
        const tokens = app.service("admin::api-token-content-api");
        const managed = await tokens.getByName("Booking frontend", {
          includeDecryptedKey: true,
        });
        const other = await tokens.create({
          name: "Other Config credential",
          type: "full-access",
          lifespan: null,
        });
        const originalOther = await app.db
          .query("admin::api-token")
          .findOne({ where: { id: other.id } });
        const config = await app.documents("api::config.config").findFirst();
        const savedKey =
          configKey === "other"
            ? other.accessKey
            : configKey === "managed"
              ? managed.accessKey
              : configKey;
        if (configMissing)
          await app
            .documents("api::config.config")
            .delete({ documentId: config.documentId });
        else
          await app.db.query("api::config.config").update({
            where: { id: config.id },
            data: {
              api_token: savedKey,
              confirmation_email_subject_template: null,
            },
          });
        if (tokenMissing) await tokens.revoke(managed.id);
        else if (!recoverable)
          await app.db.query("admin::api-token").update({
            where: { id: managed.id },
            data: { encryptedKey: null },
          });
        const originalManaged = await app.db
          .query("admin::api-token")
          .findOne({ where: { id: managed.id } });
        const publicRole = await app.db
          .query("plugin::users-permissions.role")
          .findOne({ where: { type: "public" } });
        const publicPermissions = app.db.query(
          "plugin::users-permissions.permission",
        );
        const skippedConfig = configMissing && !recoverable;
        if (skippedConfig) {
          await publicPermissions.delete({
            where: { role: publicRole.id, action: "api::config.config.find" },
          });
          await publicPermissions.create({
            data: {
              role: publicRole.id,
              action: "api::time-slot.time-slot.find",
            },
          });
        }
        const retainedPublicGrants = await publicPermissions.findMany({
          where: { role: publicRole.id },
          orderBy: { id: "asc" },
        });
        const warnings = vi.spyOn(app.log, "warn").mockImplementation(() => {});

        // Act
        await provision(app);
        const afterConfig = await app
          .documents("api::config.config")
          .findFirst();
        const afterToken = await tokens.getByName("Booking frontend", {
          includeDecryptedKey: true,
        });
        const afterRawToken = await app.db
          .query("admin::api-token")
          .findOne({ where: { id: afterToken.id } });

        // Assert
        expect(afterToken.type).toBe("custom");
        expect(afterToken.permissions.sort()).toEqual(
          [...expectedTokenActions].sort(),
        );
        if (!tokenMissing) expect(afterRawToken).toEqual(originalManaged);
        if (configMissing && !recoverable) {
          expect(afterConfig).toBeNull();
          expect(warnings).toHaveBeenCalledWith(
            expect.stringContaining("Config was not created"),
          );
        } else {
          expect(afterConfig.api_token).toBe(
            savedKey?.trim()
              ? savedKey
              : recoverable
                ? afterToken.accessKey
                : savedKey,
          );
          expect(afterConfig.confirmation_email_subject_template).toBe(
            defaults.confirmation_email_subject_template,
          );
          if (!configMissing)
            expect(afterConfig.documentId).toBe(config.documentId);
        }
        if (!recoverable && !savedKey?.trim())
          expect(warnings).toHaveBeenCalledWith(
            expect.stringContaining("cannot be recovered"),
          );
        else
          expect(warnings).not.toHaveBeenCalledWith(
            expect.stringContaining("cannot be recovered"),
          );
        if (savedKey?.trim() && savedKey !== managed.accessKey)
          expect(warnings).toHaveBeenCalledWith(
            expect.stringContaining("does not match"),
          );
        expect(
          await app.db
            .query("admin::api-token")
            .findOne({ where: { id: other.id } }),
        ).toEqual(originalOther);
        const role = await app.db
          .query("plugin::users-permissions.role")
          .findOne({ where: { type: "admin" }, populate: ["permissions"] });
        const historyFind = "api::booking-history.booking-history.find";
        expect(role.permissions).toHaveLength(17);
        expect(role.permissions).toContainEqual(
          expect.objectContaining({ action: historyFind }),
        );
        const restoredPublicGrants = await publicPermissions.findMany({
          where: { role: publicRole.id },
          orderBy: { id: "asc" },
        });
        expect(restoredPublicGrants).toEqual(
          expect.arrayContaining(retainedPublicGrants),
        );
        expect(restoredPublicGrants).toHaveLength(
          retainedPublicGrants.length + (skippedConfig ? 1 : 0),
        );
        expect(restoredPublicGrants).not.toContainEqual(
          expect.objectContaining({ action: historyFind }),
        );
        expect(
          restoredPublicGrants.filter(
            ({ action }) => action === "api::config.config.find",
          ),
        ).toHaveLength(1);
        const messages = warnings.mock.calls.flat().join(" ");
        for (const secret of [
          managed.accessKey,
          other.accessKey,
          afterToken.accessKey,
          originalManaged?.accessKey,
          originalManaged?.encryptedKey,
        ].filter(Boolean))
          expect(messages).not.toContain(secret);
        warnings.mockRestore();

        // Act
        app = await fixture.load();

        // Assert
        expect(
          await app.db
            .query("admin::api-token")
            .findOne({ where: { id: afterToken.id } }),
        ).toEqual(afterRawToken);
        expect(await app.documents("api::config.config").findFirst()).toEqual(
          afterConfig,
        );
        expect(
          await app.db.query("plugin::users-permissions.permission").findMany({
            where: { role: publicRole.id },
            orderBy: { id: "asc" },
          }),
        ).toEqual(restoredPublicGrants);
        expect(app.server.httpServer.listening).toBe(false);
      } finally {
        await fixture.destroy();
      }
    },
  );

  it.for([false, true])(
    "Provision_AdminKindCollisionConfigPresent%s_Expect_OnlyWarningWithoutForeignTokenOrUserChanges",
    { timeout: integrationTimeout_ms },
    async (configPresent, { signal, onTestFinished }) => {
      // Arrange
      const fixture = await createPersistenceFixture({
        signal,
        onTestFinished,
      });
      try {
        const app = await fixture.load();
        const tokens = app.service("admin::api-token-content-api");
        const managed = await tokens.getByName("Booking frontend");
        await tokens.revoke(managed.id);
        const config = await app.documents("api::config.config").findFirst();
        if (!configPresent)
          await app
            .documents("api::config.config")
            .delete({ documentId: config.documentId });
        const role = await app.db
          .query("admin::role")
          .findOne({ where: { code: "strapi-super-admin" } });
        const admin = await app.admin.services.user.create({
          firstname: "Synthetic",
          lastname: "Owner",
          email: "collision@example.invalid",
          password: "Synthetic-password-42!",
          isActive: true,
          roles: [role.id],
        });
        const collision = await app
          .service("admin::api-token-admin")
          .create(
            { name: "Booking frontend", adminPermissions: [], lifespan: null },
            { ...admin, roles: [role] },
          );
        const publicRole = await app.db
          .query("plugin::users-permissions.role")
          .findOne({ where: { type: "public" } });
        const permissions = app.db.query(
          "plugin::users-permissions.permission",
        );
        if (!configPresent) {
          await permissions.delete({
            where: { role: publicRole.id, action: "api::config.config.find" },
          });
          await permissions.create({
            data: {
              role: publicRole.id,
              action: "api::time-slot.time-slot.find",
            },
          });
        }
        const originalTokens = await app.db
          .query("admin::api-token")
          .findMany({ populate: ["adminUserOwner"], orderBy: { id: "asc" } });
        const originalGrants = await app.db
          .query("plugin::users-permissions.permission")
          .findMany({ orderBy: { id: "asc" } });
        const originalUsers = await app.db
          .query("admin::user")
          .findMany({ populate: ["roles"] });
        const warnings = vi.spyOn(app.log, "warn").mockImplementation(() => {});

        // Act
        await provision(app);
        await provision(app);

        // Assert
        expect(await tokens.getByName("Booking frontend")).toBeNull();
        expect(
          await app.db
            .query("admin::api-token")
            .findMany({ populate: ["adminUserOwner"], orderBy: { id: "asc" } }),
        ).toEqual(originalTokens);
        const restoredGrants = await permissions.findMany({
          orderBy: { id: "asc" },
        });
        expect(
          restoredGrants.filter(({ id }) =>
            originalGrants.some((grant) => grant.id === id),
          ),
        ).toEqual(originalGrants);
        expect(restoredGrants).toHaveLength(
          originalGrants.length + (configPresent ? 0 : 1),
        );
        expect(
          await permissions.findMany({
            where: { role: publicRole.id, action: "api::config.config.find" },
          }),
        ).toHaveLength(1);
        expect(
          await app.db.query("admin::user").findMany({ populate: ["roles"] }),
        ).toEqual(originalUsers);
        expect(
          await app.db.query("plugin::users-permissions.user").count(),
        ).toBe(0);
        expect(await app.documents("api::config.config").findFirst()).toEqual(
          configPresent ? config : null,
        );
        expect(warnings).toHaveBeenCalledWith(
          expect.stringContaining("admin API token"),
        );
        expect(warnings.mock.calls.flat().join(" ")).not.toContain(
          collision.accessKey,
        );
        warnings.mockRestore();
        expect(app.server.httpServer.listening).toBe(false);
      } finally {
        await fixture.destroy();
      }
    },
  );

  it.for(["existing", "fresh"])(
    "Provision_%sGrantFailure_Expect_AtomicRollbackAndSuccessfulRestartRepair",
    { timeout: integrationTimeout_ms },
    async (scenario, { signal, onTestFinished }) => {
      // Arrange
      const fixture = await createPersistenceFixture({
        signal,
        onTestFinished,
      });
      try {
        let app = await fixture.load();
        const roles = app.db.query("plugin::users-permissions.role");
        const permissions = app.db.query(
          "plugin::users-permissions.permission",
        );
        const role = await roles.findOne({ where: { type: "admin" } });
        const originalGrants = await permissions.findMany({
          where: { role: role.id },
          sort: "id:asc",
        });
        expect(originalGrants.length).toBeGreaterThan(0);
        const configs = app.documents("api::config.config");
        const config = await configs.findFirst();
        const tokens = app.service("admin::api-token-content-api");
        const token = await tokens.getByName("Booking frontend");
        if (scenario === "fresh") {
          await permissions.deleteMany({ where: { role: role.id } });
          await roles.delete({ where: { id: role.id } });
          await configs.delete({ documentId: config.documentId });
          await tokens.revoke(token.id);
        } else {
          await permissions.delete({
            where: {
              role: role.id,
              action:
                "api::booking-confirmation.booking-confirmation.previewEmail",
            },
          });
          await permissions.create({
            data: { role: role.id, action: "api::booking.booking.delete" },
          });
          await tokens.update(token.id, {
            type: "full-access",
            permissions: [],
          });
          await app.db.query("api::config.config").update({
            where: { id: config.id },
            data: {
              introduction_text: null,
              verification_email_subject_template: " \t ",
              verification_email_body_template: [],
              confirmation_email_subject_template: null,
              confirmation_email_body_template: [],
            },
          });
        }
        await permissions.deleteMany({
          where: { action: "api::config.config.find" },
        });
        const before = await configs.findFirst();
        const savedRoles = await roles.findMany({ sort: "id:asc" });
        const savedGrants = await permissions.findMany({ sort: "id:asc" });
        const savedTokens = await app.db.query("admin::api-token").findMany();
        const savedTokenPermissions = await app.db
          .query("admin::api-token-permission")
          .findMany();
        const failure = new Error("Synthetic portal grant failure");
        const createPermission = permissions.create.bind(permissions);
        const create = vi
          .spyOn(permissions, "create")
          .mockImplementation(async (params) => {
            if (
              params.data.action ===
              "api::booking-confirmation.booking-confirmation.previewEmail"
            )
              throw failure;
            return createPermission(params);
          });

        // Act
        try {
          await expect(provision(app)).rejects.toBe(failure);
        } finally {
          create.mockRestore();
        }

        // Assert
        expect(await configs.findFirst()).toEqual(before);
        expect(await roles.findMany({ sort: "id:asc" })).toEqual(savedRoles);
        expect(await permissions.findMany({ sort: "id:asc" })).toEqual(
          savedGrants,
        );
        expect(await app.db.query("admin::api-token").findMany()).toEqual(
          savedTokens,
        );
        expect(
          await app.db.query("admin::api-token-permission").findMany(),
        ).toEqual(savedTokenPermissions);

        // Act
        app = await fixture.load();
        const restored = await app.db
          .query("plugin::users-permissions.role")
          .findOne({
            where: { type: "admin" },
            populate: ["permissions", "users"],
          });

        // Assert
        expect(restored.name).toBe("Admin");
        expect(restored.users).toEqual([]);
        expect(restored.permissions.map(({ action }) => action).sort()).toEqual(
          originalGrants.map(({ action }) => action).sort(),
        );
        const restoredConfig = await app
          .documents("api::config.config")
          .findFirst();
        expect(restoredConfig).toMatchObject(defaults);
        if (scenario === "existing") {
          expect(restoredConfig.api_token).toBe(before.api_token);
          expect(await app.db.query("admin::api-token").findMany()).toEqual(
            savedTokens.map((row) =>
              row.id === token.id
                ? { ...row, type: "custom", updatedAt: expect.any(String) }
                : row,
            ),
          );
        } else {
          expect(restoredConfig.api_token).toEqual(expect.any(String));
          expect(await app.db.query("admin::api-token").count()).toBe(
            savedTokens.length + 1,
          );
        }
        expect(app.server.httpServer.listening).toBe(false);
      } finally {
        await fixture.destroy();
      }
    },
  );

  it(
    "SendEmails_Matrix_Expect_IndependentOutcomesAndFlagsAcrossRestart",
    async ({ signal, onTestFinished }) => {
      // Arrange
      const fixture = await createPersistenceFixture({
        signal,
        onTestFinished,
      });
      try {
        let app = await fixture.load();
        const scenarios = [
          {
            name: "success",
            requestBookingIndexes: [0, 1],
            expectedDispatchIndexes: [0, 1],
            uncertainBookingIndexes: [],
            expectedUpdateIndexes: [0, 1],
            fault: null,
            cleared: false,
          },
          {
            name: "cleared",
            requestBookingIndexes: [0, 1],
            expectedDispatchIndexes: [0, 1],
            uncertainBookingIndexes: [],
            expectedUpdateIndexes: [0, 1],
            cleared: true,
            fault: null,
          },
          {
            name: "transport",
            requestBookingIndexes: [0, 1],
            expectedDispatchIndexes: [0, 1],
            uncertainBookingIndexes: [0],
            expectedUpdateIndexes: [1],
            fault: "transport",
            cleared: false,
          },
          {
            name: "flag-write",
            requestBookingIndexes: [0, 1],
            expectedDispatchIndexes: [0, 1],
            uncertainBookingIndexes: [0],
            expectedUpdateIndexes: [0, 1],
            fault: "flag-write",
            cleared: false,
          },
          {
            name: "history-write",
            requestBookingIndexes: [0, 1],
            expectedDispatchIndexes: [0, 1],
            uncertainBookingIndexes: [0],
            expectedUpdateIndexes: [0, 1],
            fault: "history-write",
            cleared: false,
          },
          {
            name: "duplicate-history-write",
            requestBookingIndexes: [0, 0],
            expectedDispatchIndexes: [0],
            uncertainBookingIndexes: [0],
            expectedUpdateIndexes: [0],
            fault: "history-write",
            cleared: false,
          },
        ];
        for (const _scenario of scenarios) await seedRecords(app);

        const confirmationUid =
          "api::booking-confirmation.booking-confirmation";
        const configUid = "api::config.config";
        const confirmations = app.documents(confirmationUid);
        const history = app.documents("api::booking-history.booking-history");
        const updateConfirmation = confirmations.update.bind(confirmations);
        const createHistory = history.create.bind(history);
        const config = await app.documents(configUid).findFirst();
        await app.documents(configUid).update({
          documentId: config.documentId,
          data: {
            time_zone: "Asia/Tokyo",
            verification_email_body_template:
              defaults.verification_email_body_template,
            confirmation_email_subject_template: "Confirmation {{first_name}}",
            confirmation_email_body_template: [
              {
                type: "paragraph",
                children: [
                  {
                    type: "text",
                    text: "{{assigned_time_slot}}|{{assigned_time_slot_original}}|{{additional_hint}}|{{booking_url}}",
                  },
                ],
              },
            ],
          },
        });
        const savedConfig = await app.documents(configUid).findFirst();
        const { bookings } = await readRecords(app);
        expect(bookings).toHaveLength(scenarios.length * 2);
        const matrix = scenarios.map((scenario, index) => {
          const pair = bookings.slice(index * 2, index * 2 + 2);
          const bookingIndexes = [...new Set(scenario.requestBookingIndexes)];
          const testedBookings = bookingIndexes.map(
            (bookingIndex) => pair[bookingIndex],
          );
          return {
            scenario,
            pair: testedBookings,
            bookingIds: scenario.requestBookingIndexes.map(
              (bookingIndex) => pair[bookingIndex].documentId,
            ),
            confirmationIds: testedBookings.map(
              ({ confirmation }) => confirmation.documentId,
            ),
          };
        });
        for (const { scenario, confirmationIds } of matrix) {
          for (const [bookingIndex, confirmationId] of confirmationIds.entries()) {
            await confirmations.update({
              documentId: confirmationId,
              data: {
                confirmation_sent: false,
                ...(scenario.cleared && bookingIndex === 0
                  ? {
                      assigned_time_slot_overwrite: null,
                      additional_hint_text: null,
                    }
                  : {}),
              },
            });
          }
        }

        const send = vi.mocked(app.plugin("email").provider.send);
        const secret = new Error(
          "Provider/DB secret-token personal@example.invalid",
        );
        let before = await readRecords(app);
        expect(before.history).toHaveLength(bookings.length * 2);
        expect(before.rawHistory).toHaveLength(before.history.length);
        for (const {
          scenario,
          pair,
          bookingIds,
          confirmationIds,
        } of matrix) {
          // Arrange
          expect(
            confirmationIds.map(
              (id) =>
                before.confirmations.find(({ documentId }) => documentId === id)
                  ?.confirmation_sent,
            ),
            scenario.name,
          ).toEqual(confirmationIds.map(() => false));
          send.mockClear();
          const log = vi.spyOn(app.log, "error").mockImplementation(() => {});
          const update = vi.spyOn(confirmations, "update");
          const create = vi.spyOn(history, "create");
          const logHistoryError = vi
            .spyOn(console, "error")
            .mockImplementation(() => {});
          if (scenario.fault === "transport") send.mockRejectedValueOnce(secret);
          if (scenario.fault === "flag-write") {
            update.mockImplementationOnce(async (input) => {
              await updateConfirmation(input);
              throw secret;
            });
          }
          if (scenario.fault === "history-write") {
            create.mockImplementationOnce(async (input) => {
              await createHistory(input);
              throw secret;
            });
          }
          const request = new IncomingMessage(new Socket());
          const ctx = app.server.app.createContext(
            request,
            new ServerResponse(request),
          );
          ctx.state = {
            user: { id: 42, role: { type: "admin" } },
            auth: { strategy: { name: "users-permissions" } },
          };
          ctx.request.body = {
            bookingIds,
            timeZone: "Asia/Tokyo",
            customizations: {
              [bookingIds[0]]: {
                assigned_time_slot_overwrite: scenario.cleared
                  ? null
                  : "2026-12-06T18:30:00.000Z",
                additional_hint_text: scenario.cleared
                  ? ""
                  : "Ring twice\nUse the side entrance",
              },
            },
          };

          try {
            // Act
            await app.controller(confirmationUid).sendEmails(ctx);

            // Assert
            expect(ctx.body, scenario.name).toEqual({
              results: Object.fromEntries(
                pair.map((booking, bookingIndex) => [
                  booking.documentId,
                  scenario.uncertainBookingIndexes.includes(bookingIndex)
                    ? {
                        success: false,
                        error:
                          "Email delivery could not be confirmed. Check sent status before retrying.",
                        deliveryUncertain: true,
                      }
                    : { success: true },
                ]),
              ),
            });
            expect(send, scenario.name).toHaveBeenCalledTimes(
              scenario.expectedDispatchIndexes.length,
            );
            for (const [dispatchIndex, bookingIndex] of
              scenario.expectedDispatchIndexes.entries()) {
              const booking = pair[bookingIndex];
              const email = send.mock.calls[dispatchIndex][0];
              expect(email).toMatchObject({
                to: booking.contact_person.email,
                subject: `Confirmation ${booking.contact_person.first_name}`,
              });
              const clearedBooking = scenario.cleared && bookingIndex === 0;
              const originalSlot = "Montag 7.12. um 02:00 Uhr";
              const overwrittenSlot = "Montag 07.12.2026 um 03:30 Uhr";
              const assignedSlot = clearedBooking
                ? originalSlot
                : overwrittenSlot;
              const bookingUrl = `https://booking.example.invalid/?id=${booking.documentId}`;
              for (const [content, lineBreak] of [
                [email.html, "<br />"],
                [email.text, "\n"],
              ]) {
                const hint = clearedBooking
                  ? ""
                  : `Ring twice${lineBreak}Use the side entrance`;
                expect(content).toContain(
                  [assignedSlot, originalSlot, hint, bookingUrl].join("|"),
                );
                if (clearedBooking) {
                  expect(content).not.toContain(overwrittenSlot);
                  expect(content).not.toContain("Ring twice");
                }
                expect(content).not.toContain("Unsaved hint");
                expect(content).not.toContain("2026-12-06T18:30:00.000Z");
                expect(content).not.toContain("Preserved rich hint");
              }
            }
            const expectedUpdateIds = scenario.expectedUpdateIndexes.map(
              (bookingIndex) => confirmationIds[bookingIndex],
            );
            expect(
              update.mock.calls.map(([params]) => params.documentId),
              scenario.name,
            ).toEqual(expectedUpdateIds);
            const writeOrders = update.mock.invocationCallOrder;
            for (const [writeIndex, order] of writeOrders.entries()) {
              expect(order).toBeGreaterThan(
                send.mock.invocationCallOrder[
                  scenario.expectedUpdateIndexes[writeIndex]
                ],
              );
            }
            expect(log.mock.calls, scenario.name).toEqual(
              scenario.uncertainBookingIndexes.length > 0
                ? Array.from(
                    { length: scenario.uncertainBookingIndexes.length },
                    () => ["Confirmation email processing failed."],
                  )
                : [],
            );
            expect(logHistoryError.mock.calls, scenario.name).toEqual(
              scenario.fault === "history-write"
                ? [["History entry failed."]]
                : [],
            );
          } finally {
            update.mockRestore();
            create.mockRestore();
            log.mockRestore();
            logHistoryError.mockRestore();
          }

          const after = await readRecords(app);
          const sentIds = confirmationIds.filter(
            (_, bookingIndex) =>
              !scenario.uncertainBookingIndexes.includes(bookingIndex),
          );
          const changedBookingIds = pair
            .filter(
              (_, bookingIndex) =>
                !scenario.uncertainBookingIndexes.includes(bookingIndex),
            )
            .map(({ documentId }) => documentId);
          expect(after.history.slice(0, before.history.length)).toEqual(
            before.history,
          );
          expect(after.rawHistory.slice(0, before.rawHistory.length)).toEqual(
            before.rawHistory,
          );
          const addedHistory = after.history.slice(before.history.length);
          expect(
            addedHistory.map(({ booking, state, change }) => ({
              booking: booking.documentId,
              state,
              change,
            })),
            scenario.name,
          ).toEqual(
            changedBookingIds.map((documentId) => ({
              booking: documentId,
              state: expect.objectContaining({
                documentId,
                confirmation: expect.objectContaining({ confirmation_sent: true }),
              }),
              change: expect.objectContaining({
                before: { confirmation_sent: false },
                after: { confirmation_sent: true },
              }),
            })),
          );
          expect(after.rawHistory).toHaveLength(
            before.rawHistory.length + changedBookingIds.length,
          );
          const sentFlag = {
            confirmation_sent: true,
            updatedAt: expect.any(String),
            publishedAt: expect.any(String),
          };
          expect(after, scenario.name).toEqual({
            ...before,
            history: after.history,
            rawHistory: after.rawHistory,
            bookings: before.bookings.map((booking) =>
              sentIds.includes(booking.confirmation.documentId)
                ? {
                    ...booking,
                    confirmation: { ...booking.confirmation, ...sentFlag },
                  }
                : booking,
            ),
            confirmations: before.confirmations.map((confirmation) =>
              sentIds.includes(confirmation.documentId)
                ? { ...confirmation, ...sentFlag }
                : confirmation,
            ),
          });
          expect(await app.documents(configUid).findFirst()).toEqual(
            savedConfig,
          );
          before = after;

          if (scenario.name === "success") {
            // Arrange
            // The sibling has a recorded unsent baseline; the lead was reset directly.
            const [, documentId] = bookingIds;
            const versions = after.history
              .filter(({ booking }) => booking.documentId === documentId)
              .map((entry) => ({
                documentId: entry.documentId,
                at: entry.timestamp,
                state: entry.state,
                assignment: entry.change?.after?.assigned_time_slot,
              }));
            const [{ history: projected }] = projectHistory(versions);
            send.mockClear();
            ctx.request.body = {
              bookingIds: [documentId],
              timeZone: "Asia/Tokyo",
            };

            // Act
            await app.controller(confirmationUid).sendEmails(ctx);

            // Assert
            expect(
              historyRows(projected, "", true, ["Versandstatus"]),
            ).toEqual([
              {
                id: versions[2].documentId,
                beforeId: versions[1].documentId,
                afterId: versions[2].documentId,
                at: versions[2].at,
                fields: ["Versandstatus"],
              },
            ]);
            expect(ctx.body).toEqual({
              results: { [documentId]: { success: true } },
            });
            expect(send).toHaveBeenCalledExactlyOnceWith(
              expect.objectContaining({ to: pair[1].contact_person.email }),
            );
            before = await readRecords(app);
            expect(before.history).toEqual(after.history);
            expect(before.rawHistory).toEqual(after.rawHistory);
            expect(
              before.bookings.find((item) => item.documentId === documentId)
                ?.confirmation.confirmation_sent,
            ).toBe(true);
          }
        }

        // Act
        app = await fixture.load();

        // Assert
        expect(await readRecords(app)).toEqual(before);
        expect(await app.documents(configUid).findFirst()).toEqual(savedConfig);
        expect(app.server.httpServer.listening).toBe(false);
      } finally {
        await fixture.destroy();
      }
    },
    integrationTimeout_ms,
  );

  it(
    "Booking_ReloadAndFailedTransaction_Expect_PersistedStateUnchanged",
    async ({ signal, onTestFinished }) => {
      // Arrange
      const fixture = await createPersistenceFixture({
        signal,
        onTestFinished,
      });
      try {
        let app = await fixture.load();
        const config = await app.documents("api::config.config").findFirst();
        await app.documents("api::config.config").update({
          documentId: config.documentId,
          data: {
            api_token: "synthetic-public-token",
            route_planning_deadline: "2026-01-01T00:00:00.000Z",
            final_deadline: "2026-12-31T00:00:00.000Z",
            verification_email_subject_template: "Synthetic verification",
            verification_email_body_template: [
              {
                type: "paragraph",
                children: [{ type: "text", text: "{{booking_url}}" }],
              },
            ],
            confirmation_email_subject_template: "Synthetic confirmation",
          },
        });
        const send = vi
          .spyOn(app.plugin("email").provider, "send")
          .mockResolvedValueOnce(undefined);
        const slot = await app.documents("api::time-slot.time-slot").create({
          data: {
            start: "2026-12-06T17:00:00.000Z",
            end: "2026-12-06T17:30:00.000Z",
          },
        });
        const booking = await app.documents("api::booking.booking").create({
          data: {
            contact_person: {
              first_name: "Alex",
              last_name: "Example",
              email: "alex@example.invalid",
            },
            additional_notes: "Persisted notes",
            time_slots: [slot.documentId],
          },
        });
        const query = {
          documentId: booking.documentId,
          populate: ["contact_person", "time_slots", "confirmation"],
        };
        const original = await app
          .documents("api::booking.booking")
          .findOne(query);
        expect(send).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            to: "alex@example.invalid",
            subject: "Synthetic verification",
            text: expect.stringContaining(
              `https://booking.example.invalid/?id=${booking.documentId}`,
            ),
          }),
        );

        // Act
        app = await fixture.load();
        const reloaded = await app
          .documents("api::booking.booking")
          .findOne(query);
        const failure = new Error("Synthetic failure after database writes");
        await expect(
          app.db.transaction(async () => {
            await app.documents("api::booking.booking").update({
              documentId: booking.documentId,
              data: { additional_notes: "Uncommitted notes" },
            });
            await app
              .documents("api::booking-confirmation.booking-confirmation")
              .create({
                data: {
                  booking: booking.documentId,
                  assigned_time_slot: slot.documentId,
                  confirmation_sent: true,
                },
              });
            await app
              .service("api::booking.booking")
              .addHistoryEntry(booking.documentId, {
                reason: "rollback probe",
              });
            expect(
              await app.documents("api::booking.booking").findOne(query),
            ).toMatchObject({
              additional_notes: "Uncommitted notes",
              confirmation: { confirmation_sent: true },
            });
            expect(
              await app
                .documents("api::booking-history.booking-history")
                .count(),
            ).toBe(1);
            throw failure;
          }),
        ).rejects.toBe(failure);
        const afterRollback = await app
          .documents("api::booking.booking")
          .findOne(query);
        expect(
          await app
            .documents("api::booking-confirmation.booking-confirmation")
            .count(),
        ).toBe(0);
        expect(
          await app.documents("api::booking-history.booking-history").count(),
        ).toBe(0);
        app = await fixture.load();

        // Assert
        expect(original).toMatchObject({
          documentId: booking.documentId,
          additional_notes: "Persisted notes",
          contact_person: { email: "alex@example.invalid" },
          time_slots: [{ documentId: slot.documentId }],
          confirmation: null,
        });
        expect(reloaded).toEqual(original);
        expect(afterRollback).toEqual(original);
        expect(
          await app.documents("api::booking.booking").findOne(query),
        ).toEqual(original);
        expect(await app.documents("api::booking.booking").count()).toBe(1);
        expect(
          await app
            .documents("api::booking-confirmation.booking-confirmation")
            .count(),
        ).toBe(0);
        expect(
          await app.documents("api::booking-history.booking-history").count(),
        ).toBe(0);
        expect(app.server.httpServer.listening).toBe(false);
      } finally {
        await fixture.destroy();
      }
      await expect(access(fixture.directory)).rejects.toMatchObject({
        code: "ENOENT",
      });
    },
    integrationTimeout_ms,
  );
});
