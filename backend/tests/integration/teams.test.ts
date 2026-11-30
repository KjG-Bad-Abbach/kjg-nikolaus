import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { createRequire } from "node:module";
import path from "node:path";
import { readFile, rename, writeFile } from "node:fs/promises";
import type { Core } from "@strapi/strapi";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createDisposableStrapi } from "./disposableStrapi";
import { readRecords, seedRecords } from "./bookingPersistence";
import { provision } from "../../src/provisioning";
import createTeamController from "../../src/api/team/controllers/team";
import * as teamService from "../../src/api/team/services/team";
import * as planningConfig from "../../src/utils/planningConfig";

const backendRequire = createRequire(__filename);

const uid = "api::team.team";
const configUid = "api::config.config";
const deadline = "2026-11-16T12:00:00.000Z";
const afterDeadline_ms = Date.parse(deadline) + 1;
const integrationTimeout_ms = 60000;
const actions = ["find", "create", "update", "delete"];

async function preservedState(app: Core.Strapi): Promise<unknown> {
  return {
    records: await readRecords(app),
    config: await app.documents(configUid).findFirst(),
    users: await app.db.query("plugin::users-permissions.user").findMany(),
    sessions: await app.db.connection("strapi_sessions").select("*"),
  };
}

describe("Protected daily teams", () => {
  let fixture: Awaited<ReturnType<typeof createDisposableStrapi>>;
  let app: Core.Strapi;
  let configId: string;
  let adminToken: string;
  let ordinaryToken: string;
  let apiToken: string;

  async function request(
    method: string,
    path: string,
    data: unknown,
    token: string,
  ): Promise<any> {
    const req = new IncomingMessage(new Socket());
    if (token) req.headers.authorization = `Bearer ${token}`;
    const ctx = app.server.app.createContext(req, new ServerResponse(req));
    ctx.method = method;
    ctx.url = path;
    ctx.request.body = { data };
    // Exercise the mounted route, including native authentication and permission checks.
    await app.get("middlewares").get("strapi::errors")({}, { strapi: app })(
      ctx,
      async () => {
        ctx.state.route = { info: { type: "content-api" } };
        await app.auth.authenticate(ctx, async () => {});
        await app.server.router.routes()(ctx, async () => {});
      },
    );
    return { status: ctx.status, body: ctx.body };
  }

  async function createTeam(): Promise<any> {
    const result = await request(
      "POST",
      "/api/teams",
      { name: "  Team 1  ", date: "2026-12-06" },
      adminToken,
    );
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    return result.body.data;
  }

  async function allocationBooking(): Promise<{
    booking: string;
    slot: string;
  }> {
    vi.spyOn(app.plugin("email").provider, "send").mockResolvedValue(undefined);
    const booking = await app.documents("api::booking.booking").create({
      data: {
        contact_person: {
          first_name: "Alex",
          last_name: "Example",
          email: "alex@example.invalid",
        },
      },
    });
    const slot = await app.documents("api::time-slot.time-slot").create({
      data: {
        start: "2026-12-06T18:00:00.000Z",
        end: "2026-12-06T18:30:00.000Z",
      },
    });
    return { booking: booking.documentId, slot: slot.documentId };
  }

  beforeAll(async () => {
    fixture = await createDisposableStrapi();
    // Retain native registration while exposing the executed source to coverage.
    backendRequire(
      path.join(fixture.directory, "src/api/team/controllers/team.js"),
    ).default = createTeamController;
    Object.assign(
      backendRequire(
        path.join(fixture.directory, "src/api/team/services/team.js"),
      ),
      teamService,
    );
    Object.assign(
      backendRequire(
        path.join(fixture.directory, "src/utils/planningConfig.js"),
      ),
      planningConfig,
    );
    app = await fixture.load();
    configId = (await app.documents(configUid).findFirst()).documentId;
    const roles = app.db.query("plugin::users-permissions.role");
    for (const [type, username] of [
      ["admin", "team-admin"],
      ["authenticated", "team-ordinary"],
    ]) {
      const role = await roles.findOne({ where: { type } });
      const user = await app
        .plugin("users-permissions")
        .service("user")
        .add({
          username,
          email: `${username}@example.invalid`,
          password: "Synthetic-team-password-42!",
          provider: "local",
          confirmed: true,
          blocked: false,
          role: role.id,
        });
      const token = await app
        .plugin("users-permissions")
        .service("jwt")
        .issue({ id: user.id });
      if (type === "admin") adminToken = token;
      else ordinaryToken = token;
    }
    apiToken = (
      await app.service("admin::api-token-content-api").create({
        name: "Adversarial team token",
        type: "custom",
        lifespan: null,
        permissions: actions.map((action) => `${uid}.${action}`),
      })
    ).accessKey;
    app.server.mount();
  }, integrationTimeout_ms);

  beforeEach(async () => {
    if (app.contentTypes[uid]) {
      for (const team of await app.documents(uid).findMany()) {
        await app.documents(uid).delete({ documentId: team.documentId });
      }
    }
    await app.documents(configUid).update({
      documentId: configId,
      data: { route_planning_deadline: deadline },
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(afterDeadline_ms);
  });

  afterEach(() => vi.useRealTimers());
  afterAll(async () => fixture?.destroy());

  it("Crud_ValidCalendarLabel_Expect_TrimmedNameFixedDayNativeEnvelopeAndDeletion", async () => {
    // Arrange
    const team = await createTeam();
    // Act
    const renamed = await request(
      "PUT",
      `/api/teams/${team.documentId}`,
      { name: "  Evening team  " },
      adminToken,
    );
    const refused = await request(
      "PUT",
      `/api/teams/${team.documentId}`,
      { name: "Wrong", date: "2026-12-07" },
      adminToken,
    );
    const read = await request("GET", "/api/teams", undefined, adminToken);
    const removed = await request(
      "DELETE",
      `/api/teams/${team.documentId}`,
      undefined,
      adminToken,
    );
    // Assert
    expect(team).toMatchObject({
      documentId: expect.any(String),
      name: "Team 1",
      date: "2026-12-06",
    });
    expect(renamed).toMatchObject({
      status: 200,
      body: {
        data: { ...team, name: "Evening team", updatedAt: expect.any(String) },
        meta: {},
      },
    });
    expect(refused.status).toBe(400);
    expect(read.body.data).toEqual([renamed.body.data]);
    expect(removed).toMatchObject({ status: 204 });
    expect(await app.documents(uid).count()).toBe(0);
  });

  it.each([false, true])(
    "FindOne_AdversarialGrant_%s_Expect_NoSingleTeamRoute",
    async (grant) => {
      // Arrange
      const team = await createTeam();
      const permissions = app.db.query("plugin::users-permissions.permission");
      const role = await app.db
        .query("plugin::users-permissions.role")
        .findOne({
          where: { type: "admin" },
        });
      const teamGrants = await permissions.findMany({
        where: { role: role.id, action: { $startsWith: `${uid}.` } },
      });
      expect(teamGrants.map(({ action }) => action).sort()).toEqual(
        actions.map((action) => `${uid}.${action}`).sort(),
      );
      const extra = grant
        ? await permissions.create({
            data: { role: role.id, action: `${uid}.findOne` },
          })
        : null;
      try {
        // Act
        const single = await request(
          "GET",
          `/api/teams/${team.documentId}`,
          undefined,
          adminToken,
        );
        const collection = await request(
          "GET",
          "/api/teams",
          undefined,
          adminToken,
        );
        // Assert
        expect(single.status).toBe(404);
        expect(collection.status).toBe(200);
        expect(collection.body.data).toContainEqual(team);
      } finally {
        if (extra) await permissions.delete({ where: { id: extra.id } });
      }
    },
  );

  it.each(
    [
      undefined,
      null,
      [],
      {},
      { name: " " },
      { name: 42, date: "2026-12-06" },
      ...[
        "",
        "2026-2-01",
        "2026-02-29",
        "2026-04-31",
        "2026-13-01",
        "2026-00-01",
        "2026-12-00",
        "2026-12-06T00:00:00Z",
        null,
      ].map((date) => ({ name: "Team", date })),
      { name: "Team", date: "2026-12-06", actor: 42 },
    ].map((data) => ({ data })),
  )(
    "Create_InvalidInput_%j_Expect_Safe400WithoutPersistence",
    async ({ data }) => {
      // Arrange
      const original = await app.documents(uid).findMany();
      // Act
      const result = await request("POST", "/api/teams", data, adminToken);
      // Assert
      expect(result.status).toBe(400);
      expect(result.body.error.message).toBeTruthy();
      expect(await app.documents(uid).findMany()).toEqual(original);
    },
  );

  it.each(
    [
      undefined,
      null,
      [],
      {},
      { name: "" },
      { name: " \t " },
      { name: 42 },
      { name: "Changed", date: "2026-12-06" },
    ].map((data) => ({ data })),
  )(
    "Rename_InvalidInput_%j_Expect_OriginalNameAndFixedDateRetained",
    async ({ data }) => {
      // Arrange
      const team = await createTeam();
      const original = await app
        .documents(uid)
        .findOne({ documentId: team.documentId });
      // Act
      const result = await request(
        "PUT",
        `/api/teams/${team.documentId}`,
        data,
        adminToken,
      );
      // Assert
      expect(result.status).toBe(400);
      expect(
        await app.documents(uid).findOne({ documentId: team.documentId }),
      ).toEqual(original);
    },
  );

  it.each(["GET", "POST", "PUT", "DELETE"])(
    "%s_InvalidQuery_Expect_SafeNativeValidationFailureWithoutWrites",
    async (method) => {
      // Arrange
      const team = await createTeam();
      const original = await app.documents(uid).findMany();
      // Act
      const result = await request(
        method,
        `/api/teams${["GET", "POST"].includes(method) ? "" : `/${team.documentId}`}?fields[0]=unknown`,
        {
          name: "Changed",
          ...(method === "POST" ? { date: "2026-12-06" } : {}),
        },
        adminToken,
      );
      // Assert
      expect(result.status).toBe(400);
      expect(result.body.error.message).toMatch(/invalid.*query/i);
      expect(await app.documents(uid).findMany()).toEqual(original);
    },
  );

  it.each(
    [
      new TypeError("SQL secret JWT body"),
      { message: "SQL secret JWT body" },
    ].map((error) => ({ error })),
  )("Find_UnexpectedFailure_%j_Expect_NoRawErrorLeak", async ({ error }) => {
    // Arrange
    const failure = vi
      .spyOn(app.documents(uid), "findMany")
      .mockRejectedValueOnce(error);
    const log = vi.spyOn(app.log, "error");
    // Act
    let result: any;
    try {
      result = await request("GET", "/api/teams", undefined, adminToken);
    } finally {
      failure.mockRestore();
    }
    // Assert
    expect(result.status).toBe(500);
    expect(result.body.error.message).toMatch(/reload.*retry/i);
    expect(JSON.stringify([result.body, log.mock.calls])).not.toMatch(
      /SQL|secret|JWT|body/,
    );
    log.mockRestore();
  });

  it("Create_LeapDayAndDuplicateNames_Expect_NoInventedUniquenessOrCapacityLimit", async () => {
    // Arrange
    await app.db
      .query(configUid)
      .update({ where: { documentId: configId }, data: { max_time_slots: 0 } });
    // Act
    const results = [];
    for (let index = 0; index < 3; index++) {
      results.push(
        await request(
          "POST",
          "/api/teams",
          { name: "Same", date: "2028-02-29" },
          adminToken,
        ),
      );
    }
    // Assert
    expect(results.map(({ status }) => status)).toEqual([201, 201, 201]);
    expect(new Set(results.map(({ body }) => body.data.documentId)).size).toBe(
      3,
    );
  });

  it.each(["PUT", "DELETE"])(
    "%s_MissingTeam_Expect_Safe404",
    async (method) => {
      // Arrange
      const original = await app.documents(uid).findMany();
      // Act
      const result = await request(
        method,
        "/api/teams/missing",
        { name: "Updated" },
        adminToken,
      );
      // Assert
      expect(result.status).toBe(404);
      expect(result.body.error.message).toMatch(/team.*not found/i);
      expect(await app.documents(uid).findMany()).toEqual(original);
    },
  );

  it.each(["POST", "PUT", "DELETE"])(
    "%s_DeadlineBoundary_Expect_StrictCutoffAndReadOnlyInventory",
    async (method) => {
      // Arrange
      const team = await createTeam();
      const path = `/api/teams${method === "POST" ? "" : `/${team.documentId}`}`;
      const data =
        method === "POST"
          ? { name: "New", date: "2026-12-07" }
          : { name: "Renamed" };
      const original = await app.documents(uid).findMany();
      for (const value of [
        null,
        "invalid",
        deadline,
        "2026-11-16T12:00:00.001Z",
      ]) {
        await app.db
          .connection("configs")
          .where({ document_id: configId })
          .update({ route_planning_deadline: value });
        vi.setSystemTime(Date.parse(deadline));
        // Act
        const result = await request(method, path, data, adminToken);
        const read = await request("GET", "/api/teams", undefined, adminToken);
        // Assert
        expect(result.status).toBe(403);
        expect(result.body.error.message).toMatch(/deadline/i);
        expect(read.status).toBe(200);
        expect(await app.documents(uid).findMany()).toEqual(original);
      }
      await app.documents(configUid).delete({ documentId: configId });
      expect((await request(method, path, data, adminToken)).status).toBe(403);
      await app.documents(configUid).create({
        data: {
          api_token: "synthetic",
          route_planning_deadline: deadline,
          verification_email_subject_template: "Synthetic verification",
          confirmation_email_subject_template: "Synthetic confirmation",
        },
      });
      configId = (await app.documents(configUid).findFirst()).documentId;
    },
  );

  it.each(["GET", "POST", "PUT", "DELETE"])(
    "%s_NonAdminWithNativeGrants_Expect_NoControllerBypass",
    async (method) => {
      // Arrange
      const team = await createTeam();
      const original = await app.documents(uid).findMany();
      const roles = await app.db
        .query("plugin::users-permissions.role")
        .findMany({ where: { type: { $in: ["public", "authenticated"] } } });
      for (const role of roles) {
        for (const action of actions) {
          await app.db
            .query("plugin::users-permissions.permission")
            .create({ data: { role: role.id, action: `${uid}.${action}` } });
        }
      }
      // Act
      for (const [token, status] of [
        ["", 401],
        [ordinaryToken, 403],
        [apiToken, 401],
      ] as const) {
        const result = await request(
          method,
          `/api/teams${["GET", "POST"].includes(method) ? "" : `/${team.documentId}`}`,
          { name: "Forbidden", date: "2026-12-06" },
          token,
        );
        // Assert
        expect(result.status).toBe(status);
        expect(result.body.error.message).toMatch(/admin/i);
        expect(await app.documents(uid).findMany()).toEqual(original);
      }
    },
  );

  it("Find_MultipleNativePages_Expect_CompleteInventoryBeforeDeadline", async () => {
    // Arrange
    for (let index = 0; index < 3; index++) await createTeam();
    vi.setSystemTime(Date.parse(deadline) - 1);
    // Act
    const pages = [];
    for (let page = 1; page <= 2; page++) {
      pages.push(
        await request(
          "GET",
          `/api/teams?pagination[page]=${page}&pagination[pageSize]=2&sort=id:asc`,
          undefined,
          adminToken,
        ),
      );
    }
    // Assert
    expect(pages.map(({ status }) => status)).toEqual([200, 200]);
    expect(pages[0].body.meta.pagination).toEqual({
      page: 1,
      pageSize: 2,
      pageCount: 2,
      total: 3,
    });
    expect(pages[1].body.meta.pagination).toEqual({
      page: 2,
      pageSize: 2,
      pageCount: 2,
      total: 3,
    });
    expect(
      new Set(
        pages.flatMap(({ body }) =>
          body.data.map(({ documentId }) => documentId),
        ),
      ).size,
    ).toBe(3);
  });

  it.each(["create", "update", "delete"] as const)(
    "Mutation_%sWriteThenFailure_Expect_TransactionRollbackAndBoundedError",
    async (operation) => {
      // Arrange
      const team = await createTeam();
      const original = await app.documents(uid).findMany();
      const documents = app.documents(uid);
      const originalWrite = documents[operation].bind(documents);
      const failure = vi
        .spyOn(documents, operation)
        .mockImplementationOnce(async (...args: any[]) => {
          await originalWrite(...args);
          throw new Error("SQL secret JWT body");
        });
      const log = vi.spyOn(app.log, "error");
      // Act
      let result: any;
      try {
        result = await request(
          operation === "create"
            ? "POST"
            : operation === "update"
              ? "PUT"
              : "DELETE",
          `/api/teams${operation === "create" ? "" : `/${team.documentId}`}`,
          {
            name: "Changed",
            ...(operation === "create" ? { date: "2026-12-06" } : {}),
          },
          adminToken,
        );
      } finally {
        failure.mockRestore();
      }
      // Assert
      expect(result.status).toBe(500);
      expect(result.body.error.message).toMatch(/reload.*retry/i);
      expect(JSON.stringify([result.body, log.mock.calls])).not.toMatch(
        /SQL|secret|JWT|body/,
      );
      log.mockRestore();
      expect(await app.documents(uid).findMany()).toEqual(original);
    },
  );

  it.each([false, true])(
    "Delete_MembershipDetached(%s)_Expect_OnlyEmptyTeamsDeleted",
    async (detached) => {
      // Arrange
      const team = await createTeam();
      const { booking, slot } = await allocationBooking();
      await app
        .documents("api::booking-confirmation.booking-confirmation")
        .create({
          data: {
            booking,
            assigned_time_slot: slot,
            assigned_team: team.documentId,
          },
        });
      if (detached) {
        await app
          .documents("api::booking-confirmation.booking-confirmation")
          .create({
            data: { booking },
          });
      }
      const original = await preservedState(app);
      // Act
      const result = await request(
        "DELETE",
        `/api/teams/${team.documentId}`,
        undefined,
        adminToken,
      );
      // Assert
      expect(result.status).toBe(detached ? 204 : 409);
      expect(await app.documents(uid).count()).toBe(detached ? 0 : 1);
      if (!detached) {
        expect(result.body.error.message).toMatch(/empty|assigned/i);
        expect(await preservedState(app)).toEqual(original);
      }
    },
  );

  it("Assignment_SentCombinedSlotAndTeamChangeWithoutOverride_Expect_ExactSavedOverrideAndMembershipAfterNativeReread", async () => {
    // Arrange
    const team = await createTeam();
    const { booking, slot } = await allocationBooking();
    const nextTeam = await app.documents(uid).create({
      data: { name: "Tomorrow", date: "2026-12-07" },
    });
    const nextSlot = await app.documents("api::time-slot.time-slot").create({
      data: {
        start: "2026-12-06T19:00:00.000Z",
        end: "2026-12-06T19:30:00.000Z",
        max_bookings: 1,
      },
    });
    const appointment = "2030-12-08T20:45:43.987Z";
    const confirmation = await app
      .documents("api::booking-confirmation.booking-confirmation")
      .create({
        data: {
          booking,
          assigned_time_slot: slot,
          assigned_team: team.documentId,
          assigned_time_slot_overwrite: appointment,
          additional_hint_type: "text",
          confirmation_sent: true,
        },
      });

    // Act
    const saved = await request(
      "POST",
      "/api/booking-confirmations",
      {
        booking,
        assigned_time_slot: nextSlot.documentId,
        assigned_team: nextTeam.documentId,
      },
      adminToken,
    );

    // Assert
    const expected = {
      documentId: confirmation.documentId,
      assigned_time_slot: { documentId: nextSlot.documentId },
      assigned_team: { documentId: nextTeam.documentId, date: nextTeam.date },
      assigned_time_slot_overwrite: appointment,
      confirmation_sent: false,
    };
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    expect(saved.body.data).toMatchObject(expected);

    // Act
    const reloaded = await request(
      "GET",
      `/api/booking-confirmations?filters[documentId][$eq]=${confirmation.documentId}&populate=*`,
      undefined,
      adminToken,
    );

    // Assert
    expect(reloaded.status, JSON.stringify(reloaded.body)).toBe(200);
    expect(reloaded.body.data).toHaveLength(1);
    expect(reloaded.body.data[0]).toMatchObject({
      ...expected,
      booking: { documentId: booking },
    });
  });

  it.each([false, true])(
    "Delete_ConcurrentAssignment_DeleteFirst(%s)_Expect_NoDeletedTeamMembership",
    async (deleteFirst) => {
      // Arrange
      const team = await createTeam();
      const { booking, slot } = await allocationBooking();
      const remove = (): Promise<any> =>
        request(
          "DELETE",
          `/api/teams/${team.documentId}`,
          undefined,
          adminToken,
        );
      const assign = (): Promise<any> =>
        app.service("api::booking-confirmation.assignment").mutate({
          confirmationId: null,
          data: {
            booking,
            assigned_time_slot: slot,
            assigned_team: team.documentId,
          },
          actor: { id: 42 },
          now: new Date(),
        });
      // Act
      const results = await Promise.allSettled(
        deleteFirst ? [remove(), assign()] : [assign(), remove()],
      );
      const savedTeam = await app
        .documents(uid)
        .findOne({ documentId: team.documentId });
      const savedBooking = await app.documents("api::booking.booking").findOne({
        documentId: booking,
        populate: { confirmation: { populate: ["assigned_team"] } },
      });
      // Assert
      const removal = results[deleteFirst ? 0 : 1];
      const assignment = results[deleteFirst ? 1 : 0];
      if (!savedTeam) {
        expect(removal).toMatchObject({
          status: "fulfilled",
          value: { status: 204 },
        });
        expect(assignment).toMatchObject({
          status: "rejected",
          reason: { response: "notFound" },
        });
        expect(savedBooking.confirmation).toBeNull();
      } else {
        expect(assignment).toMatchObject({
          status: "fulfilled",
          value: { assigned_team: { documentId: team.documentId } },
        });
        expect(removal).toMatchObject({
          status: "fulfilled",
          value: { status: 409 },
        });
        expect(savedTeam.documentId).toBe(team.documentId);
        expect(savedBooking.confirmation.assigned_team.documentId).toBe(
          team.documentId,
        );
      }
    },
  );

  it(
    "Restart_SavedTeams_Expect_DomainConfigurationIdentityAndSessionPreservation",
    async () => {
      // Arrange
      await seedRecords(app);
      await provision(app);
      const team = await createTeam();
      const original = {
        preserved: await preservedState(app),
        teams: await app.documents(uid).findMany(),
      };
      vi.useRealTimers();
      // Act
      app = await fixture.load();
      app.server.mount();
      // Assert
      expect({
        preserved: await preservedState(app),
        teams: await app.documents(uid).findMany(),
      }).toEqual(original);
      expect(
        (await request("GET", "/api/teams", undefined, adminToken)).body.data,
      ).toContainEqual(team);
      expect(app.server.httpServer.listening).toBe(false);
    },
    integrationTimeout_ms,
  );
});

it.each([false, true])(
  "TeamSchema_AddToPopulatedDatabase_ExistingTeams(%s)_Expect_PriorDomainConfigAndNativeSessionPreserved",
  async (existingTeams) => {
    // Arrange
    const fixture = await createDisposableStrapi();
    try {
      const teamDirectory = path.join(fixture.directory, "src/api/team");
      const heldDirectory = path.join(fixture.directory, "held-team-api");
      const confirmationSchemaPath = path.join(
        fixture.directory,
        "src/api/booking-confirmation/content-types/booking-confirmation/schema.json",
      );
      const currentSchema = await readFile(confirmationSchemaPath, "utf8");
      const previousSchema = JSON.parse(currentSchema);
      delete previousSchema.attributes.assigned_team;
      await writeFile(confirmationSchemaPath, JSON.stringify(previousSchema));
      if (!existingTeams) await rename(teamDirectory, heldDirectory);
      let app = await fixture.load();
      await seedRecords(app);
      await provision(app);
      if (existingTeams) {
        await app.documents(uid).create({
          data: { name: "Preserved Phase 4 team", date: "2026-12-07" },
        });
      }
      const originalTeams = existingTeams
        ? await app.documents(uid).findMany()
        : [];
      const role = await app.db
        .query("plugin::users-permissions.role")
        .findOne({ where: { type: "admin" } });
      const user = await app.plugin("users-permissions").service("user").add({
        username: "preserved-team-admin",
        email: "preserved-team-admin@example.invalid",
        password: "Synthetic-team-password-42!",
        provider: "local",
        confirmed: true,
        blocked: false,
        role: role.id,
      });
      const token = await app
        .plugin("users-permissions")
        .service("jwt")
        .issue({ id: user.id });
      const original = await preservedState(app);
      const originalRecords = await readRecords(app);
      const expected = {
        ...(original as Record<string, unknown>),
        records: {
          ...originalRecords,
          confirmations: originalRecords.confirmations.map((confirmation) => ({
            ...confirmation,
            assigned_team: null,
          })),
        },
      };
      await fixture.stop();
      if (!existingTeams) await rename(heldDirectory, teamDirectory);
      await writeFile(confirmationSchemaPath, currentSchema);
      // Act
      app = await fixture.load();
      // Assert
      expect(await preservedState(app)).toEqual(expected);
      expect(await app.documents(uid).findMany()).toEqual(originalTeams);
      expect(
        await app.plugin("users-permissions").service("jwt").verify(token),
      ).toMatchObject({ id: user.id });
      expect(app.getModel(uid)).toMatchObject({
        kind: "collectionType",
        options: { draftAndPublish: false },
        attributes: {
          name: { type: "string", required: true },
          date: { type: "date", required: true },
        },
      });
      expect(
        app.getModel("api::booking-confirmation.booking-confirmation")
          .attributes.assigned_team,
      ).toEqual({ type: "relation", relation: "manyToOne", target: uid });
      // Act
      const team = await app.documents(uid).create({
        data: { name: "Saved through restart", date: "2026-12-06" },
      });
      app = await fixture.load();
      // Assert
      expect(await preservedState(app)).toEqual(expected);
      expect(await app.documents(uid).findMany()).toEqual([
        ...originalTeams,
        team,
      ]);
      expect(
        await app.documents(uid).findOne({ documentId: team.documentId }),
      ).toEqual(team);
    } finally {
      await fixture.destroy();
    }
  },
  integrationTimeout_ms,
);
