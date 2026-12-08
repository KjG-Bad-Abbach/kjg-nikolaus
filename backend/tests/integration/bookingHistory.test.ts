import { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { Socket } from "node:net";
import path from "node:path";
import type { Core } from "@strapi/strapi";
import { expect, it, vi } from "vitest";
import application from "../../src/index";
import {
  registerBookingHistory,
  withBookingHistoryChange,
} from "../../src/utils/bookingHistory";
import { lockPlanningConfig } from "../../src/utils/planningConfig";
import { createDisposableStrapi } from "./disposableStrapi";

const bookingUid = "api::booking.booking";
const confirmationUid = "api::booking-confirmation.booking-confirmation";
const historyUid = "api::booking-history.booking-history";
const teamUid = "api::team.team";
const slotUid = "api::time-slot.time-slot";
const timeout_ms = 60_000;
const contact = {
  first_name: "Synthetic",
  last_name: "Family",
  email: "family@example.invalid",
};
const backendRequire = createRequire(__filename);

async function createHistoryFixture() {
  const fixture = await createDisposableStrapi();
  // Keep the native loader while making the executed audit module visible to coverage.
  backendRequire(path.join(fixture.directory, "src/index.js")).default =
    application;
  return fixture;
}

async function nativeSession(app: Core.Strapi) {
  const role = await app.db.query("admin::role").findOne({
    where: { code: "strapi-super-admin" },
  });
  const admin = await app.service("admin::user").create({
    firstname: "Synthetic",
    lastname: "Admin",
    email: "native@example.invalid",
    password: "Synthetic-history-password-42!",
    isActive: true,
    roles: [role.id],
  });
  const sessions = app.sessionManager("admin");
  const userId = String(admin.id);
  const refresh = await sessions.generateRefreshToken(userId, "test", {
    type: "session",
  });
  const access = await sessions.generateAccessToken(refresh.token);
  if ("error" in access) throw new Error("Missing native session");
  return { id: admin.id, token: access.token };
}

async function portalSession(
  app: Core.Strapi,
  type: "admin" | "authenticated",
) {
  const role = await app.db
    .query("plugin::users-permissions.role")
    .findOne({ where: { type } });
  const user = await app
    .plugin("users-permissions")
    .service("user")
    .add({
      username: `history-${type}`,
      email: `${type}@example.invalid`,
      password: "Synthetic-history-password-42!",
      provider: "local",
      confirmed: true,
      blocked: false,
      role: role.id,
    });
  const token = await app
    .plugin("users-permissions")
    .service("jwt")
    .issue({ id: user.id });
  return { id: user.id, token };
}

async function mountedRequest(
  app: Core.Strapi,
  method: string,
  url: string,
  credential?: string,
  data?: unknown,
) {
  const req = new IncomingMessage(new Socket());
  if (credential) req.headers.authorization = `Bearer ${credential}`;
  const ctx = app.server.app.createContext(req, new ServerResponse(req));
  ctx.method = method;
  ctx.url = url;
  const type = url.startsWith("/api/") ? "content-api" : "admin";
  ctx.request.body = type === "content-api" ? { data } : data;
  await app.requestContext.run(ctx, async () => {
    await app.get("middlewares").get("strapi::errors")({}, { strapi: app })(
      ctx,
      async () => {
        ctx.state.route = { info: { type } };
        await app.auth.authenticate(ctx, async () => {});
        await app.server.router.routes()(ctx, async () => {});
      },
    );
  });
  return { status: ctx.status, body: ctx.body };
}

it.each([
  ["DocumentData", false],
  ["ScopedRestData", true],
] as const)(
  "BookingHistory_%s_Expect_OnlyOrdinaryChangeMetadata",
  async (_source, scoped) => {
    // Arrange: detached writer with synthetic metadata; no server or reader.
    const documentId = "fixture-booking";
    const ordinary = { additional_notes: "Updated fixture notes" };
    const input = {
      ...ordinary,
      kind: "fixture label",
      operation: "fixture verb",
      actor: "fixture author",
      before: "fixture prior value",
      after: "fixture next value",
    };
    const use = vi.fn();
    const create = vi.fn();
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([{ documentId, additional_notes: "Old notes" }])
      .mockResolvedValueOnce([{ documentId, ...ordinary }]);
    const query = {
      select: () => query,
      orderBy: () => query,
      forUpdate: () => query,
      first: vi.fn(),
    };
    const documents = Object.assign(
      vi.fn((uid: string) => {
        if (uid === bookingUid) return { findMany };
        if (uid === historyUid) return { create };
        return { findFirst: vi.fn() };
      }),
      { use },
    );
    const app = {
      db: {
        transaction: (run) => run({ trx: () => query }),
        metadata: { get: () => ({ tableName: "configs" }) },
      },
      contentType: () => ({ attributes: {} }),
      documents,
    } as unknown as Core.Strapi;
    registerBookingHistory(app);
    const [[middleware]] = use.mock.calls;
    const mutate = () =>
      middleware(
        {
          uid: bookingUid,
          action: "update",
          params: { documentId, data: scoped ? {} : input },
        },
        async () => ({ documentId }),
      );

    // Act
    if (scoped) await withBookingHistoryChange(app, bookingUid, input, mutate);
    else await mutate();

    // Assert
    expect(create).toHaveBeenCalledOnce();
    expect(JSON.parse(create.mock.calls[0][0].data.change)).toEqual(ordinary);
  },
);

it(
  "Native team renames distinguish colliding portal actor IDs and preserve rollback and regular team history",
  async () => {
    const fixture = await createHistoryFixture();
    try {
      // Arrange
      const app = await fixture.load();
      app.server.mount();
      vi.spyOn(app.plugin("email").provider, "send").mockResolvedValue(
        undefined,
      );
      const native = await nativeSession(app);
      const portal = await portalSession(app, "admin");
      const configs = app.documents("api::config.config");
      const config = await configs.findFirst();
      await configs.update({
        documentId: config.documentId,
        data: { route_planning_deadline: "2000-01-01T00:00:00Z" },
      });
      const bookings = app.documents(bookingUid);
      const teams = app.documents(teamUid);
      const history = app.documents(historyUid);
      const date = "2099-12-01";
      const team = await teams.create({
        data: { name: "Original team", date },
      });
      const members: string[] = [];
      for (const first_name of ["First", "Second", "Unassigned"]) {
        const booking = await bookings.create({
          data: { contact_person: { ...contact, first_name } },
        });
        if (first_name === "Unassigned") continue;
        members.push(booking.documentId);
        await app.documents(confirmationUid).create({
          data: {
            booking: booking.documentId,
            assigned_team: team.documentId,
            confirmation_sent: true,
          },
        });
      }
      await app.db.query(historyUid).deleteMany({});
      const url = `/content-manager/collection-types/${teamUid}/${team.documentId}`;
      const rename = "Renamed team";
      const updatedDate = "2099-12-02";
      const finalDate = "2099-12-03";
      const renameTeam = () =>
        mountedRequest(app, "PUT", url, native.token, { name: rename, date });
      const write = vi
        .spyOn(history, "create")
        .mockImplementationOnce(history.create.bind(history))
        .mockRejectedValueOnce(
          new Error("synthetic second rename audit failure"),
        );

      // Act
      try {
        expect((await renameTeam()).status).toBe(500);
        expect(write).toHaveBeenCalledTimes(2);
      } finally {
        write.mockRestore();
      }

      // Assert rollback before retrying.
      expect(await history.count()).toBe(0);
      expect(
        await teams.findOne({ documentId: team.documentId }),
      ).toMatchObject({
        name: team.name,
        date,
      });

      // Act
      const renamed = await renameTeam();
      const sameName = await mountedRequest(app, "PUT", url, native.token, {
        name: ` ${rename} `,
      });
      const afterSameName = await teams.findOne({
        documentId: team.documentId,
      });
      await teams.update({
        documentId: team.documentId,
        data: { name: "Direct rename" },
      });
      const portalEdit = await mountedRequest(
        app,
        "PUT",
        `/api/teams/${team.documentId}`,
        portal.token,
        { name: "Portal rename" },
      );
      const mixedEdit = await mountedRequest(app, "PUT", url, native.token, {
        name: "Mixed edit",
        date: updatedDate,
      });
      const dateEdit = await mountedRequest(app, "PUT", url, native.token, {
        date: finalDate,
      });
      const deleted = await mountedRequest(app, "DELETE", url, native.token);

      // Assert
      expect(portal.id).toBe(native.id);
      expect(afterSameName.name.trim()).toBe(rename);
      for (const response of [
        renamed,
        sameName,
        portalEdit,
        mixedEdit,
        dateEdit,
        deleted,
      ]) {
        expect(response.status, JSON.stringify(response.body)).toBe(200);
      }
      const rows = await history.findMany({ sort: "id:asc" });
      expect(rows.map(({ state }) => state)).toMatchObject(
        [
          { name: rename, date },
          { name: "Direct rename", date },
          { name: "Portal rename", date },
          { name: "Mixed edit", date: updatedDate },
          { name: "Mixed edit", date: finalDate },
          null,
        ].flatMap((assigned_team) =>
          members.map((documentId) => ({
            documentId,
            confirmation: { assigned_team, confirmation_sent: true },
          })),
        ),
      );
      const regularUpdate = { source: teamUid, linkedOperation: "update" };
      expect(rows.map(({ change }) => change)).toEqual(
        [
          {
            kind: "team-rename",
            actor: { id: native.id, authority: "strapi-admin" },
            before: { assigned_team_name: team.name },
            after: { assigned_team_name: rename },
          },
          {
            kind: "team-rename",
            actor: null,
            before: { assigned_team_name: afterSameName.name },
            after: { assigned_team_name: "Direct rename" },
          },
          {
            kind: "team-rename",
            actor: { id: portal.id, authority: "users-permissions" },
            before: { assigned_team_name: "Direct rename" },
            after: { assigned_team_name: "Portal rename" },
          },
          regularUpdate,
          regularUpdate,
          { source: teamUid, linkedOperation: "delete" },
        ].flatMap((change) => members.map(() => change)),
      );
    } finally {
      await fixture.destroy();
    }
  },
  timeout_ms,
);

it("Planning lock acquires the PostgreSQL transaction lock before looking for a missing Config row", async () => {
  // Arrange
  let releaseLock!: () => void;
  const pendingLock = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  const raw = vi.fn().mockReturnValue(pendingLock);
  const first = vi.fn().mockResolvedValue(undefined);
  const findFirst = vi.fn().mockResolvedValue(null);
  const query = {
    select: () => query,
    orderBy: () => query,
    forUpdate: () => query,
    first,
  };
  const trx = Object.assign(() => query, { raw });
  const app = {
    db: {
      dialect: { client: "postgres" },
      metadata: { get: () => ({ tableName: "configs" }) },
    },
    documents: () => ({ findFirst }),
  } as unknown as Core.Strapi;

  // Act
  const config = lockPlanningConfig(
    app,
    trx as unknown as Core.Strapi["db"]["connection"],
  );

  // Assert
  await Promise.resolve();
  expect(first).not.toHaveBeenCalled();
  expect(findFirst).not.toHaveBeenCalled();
  releaseLock();
  await expect(config).resolves.toBeNull();
  expect(raw).toHaveBeenCalledExactlyOnceWith(
    "select pg_advisory_xact_lock(?, ?)",
    [1263159040, 1212765012],
  );
  expect(raw.mock.invocationCallOrder[0]).toBeLessThan(
    first.mock.invocationCallOrder[0],
  );
  expect(first.mock.invocationCallOrder[0]).toBeLessThan(
    findFirst.mock.invocationCallOrder[0],
  );
});

it(
  "DirectVisitDuration_NativeWritesAndRestart_Expect_ServerOwnedWideSnapshot",
  async () => {
    const fixture = await createHistoryFixture();
    try {
      // Arrange
      let app = await fixture.load();
      vi.spyOn(app.plugin("email").provider, "send").mockResolvedValue(
        undefined,
      );
      const configUid = "api::config.config";
      const config = await app.documents(configUid).findFirst();
      await app.documents(configUid).update({
        documentId: config.documentId,
        data: { route_planning_deadline: "2099-12-01T00:00:00Z" },
      });
      const booking = await app.documents(bookingUid).create({
        data: { contact_person: contact },
      });
      const duration_ms = 2_147_483_649;
      const start_ms = Date.parse("2099-12-01T10:00:00Z");
      const slot = await app.documents(slotUid).create({
        data: {
          start: new Date(start_ms).toISOString(),
          end: new Date(start_ms + duration_ms).toISOString(),
        },
      });
      const appointment = "2099-12-02T10:00:00.000Z";
      const now = new Date(appointment);
      const actor = { id: 42 };
      const assign = (confirmationId: string | null, data: unknown) =>
        app.service("api::booking-confirmation.assignment").mutate({
          confirmationId,
          data,
          actor,
          now,
        });

      // Act
      const saved = await assign(null, {
        booking: booking.documentId,
        assigned_time_slot_overwrite: appointment,
      });
      app = await fixture.load();
      app.server.mount();
      const documentId = saved.documentId;
      const confirmations = app.documents(confirmationUid);
      const refreshed = await confirmations.findOne({ documentId });
      const native = await nativeSession(app);
      const url = `/content-manager/collection-types/${confirmationUid}/${documentId}`;
      const edited = await mountedRequest(app, "PUT", url, native.token, {
        additional_hint_text: "Saved native hint",
        assigned_visit_duration_ms: 99.5,
      });
      const preserved = await confirmations.findOne({ documentId });
      const nativeCreated = await confirmations.create({
        data: {
          assigned_time_slot_overwrite: appointment,
          assigned_visit_duration_ms: 99.5,
        },
      });
      const clone = await confirmations.clone({ documentId });
      const cleared = await mountedRequest(app, "PUT", url, native.token, {
        assigned_time_slot_overwrite: null,
        assigned_visit_duration_ms: duration_ms,
      });
      const clearedVisit = await confirmations.findOne({ documentId });

      // Assert
      expect(saved.assigned_visit_duration_ms).toBe(duration_ms);
      expect(
        JSON.parse(JSON.stringify(refreshed)).assigned_visit_duration_ms,
      ).toBe(duration_ms);
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(preserved).toMatchObject({
        assigned_visit_duration_ms: duration_ms,
        additional_hint_text: "Saved native hint",
      });
      expect(nativeCreated.assigned_visit_duration_ms).toBeNull();
      expect(clone.entries).toMatchObject([
        { assigned_visit_duration_ms: null },
      ]);
      expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
      expect(clearedVisit).toMatchObject({
        assigned_time_slot_overwrite: null,
        assigned_visit_duration_ms: null,
      });

      // Act
      const direct = await assign(documentId, {
        assigned_time_slot_overwrite: appointment,
      });
      const nativeLinked = await confirmations.update({
        documentId,
        data: {
          assigned_time_slot: { set: [{ documentId: slot.documentId }] },
        },
        populate: ["assigned_time_slot"],
      });
      const detachedAgain = await assign(documentId, {
        assigned_time_slot: null,
      });
      const linked = await assign(documentId, {
        assigned_time_slot: slot.documentId,
        assigned_time_slot_overwrite: null,
      });

      // Assert
      expect(direct.assigned_visit_duration_ms).toBe(duration_ms);
      expect(nativeLinked).toMatchObject({
        assigned_time_slot: { documentId: slot.documentId },
        assigned_visit_duration_ms: null,
      });
      expect(detachedAgain.assigned_visit_duration_ms).toBe(duration_ms);
      expect(linked).toMatchObject({
        assigned_time_slot: { documentId: slot.documentId },
        assigned_visit_duration_ms: null,
      });
      expect(await confirmations.findOne({ documentId })).toMatchObject({
        assigned_visit_duration_ms: null,
      });
    } finally {
      await fixture.destroy();
    }
  },
  timeout_ms,
);

it(
  "Native document writes record material linked changes and roll back with history",
  async () => {
    const fixture = await createHistoryFixture();
    try {
      // Arrange
      const app = await fixture.load();
      vi.spyOn(app.plugin("email").provider, "send").mockResolvedValue(
        undefined,
      );
      const bookings = app.documents(bookingUid);
      const history = app.documents(historyUid);
      const [first, second] = await Promise.all(
        ["First", "Second"].map((first_name) =>
          bookings.create({
            data: { contact_person: { ...contact, first_name } },
          }),
        ),
      );
      const team = await app.documents(teamUid).create({
        data: { name: "Synthetic team", date: "2099-12-01" },
      });
      const slot = await app.documents(slotUid).create({
        data: {
          start: "2099-12-01T10:00:00Z",
          end: "2099-12-01T10:30:00Z",
          bookings: [first.documentId],
        },
      });
      const confirmation = await app.documents(confirmationUid).create({
        data: {
          booking: first.documentId,
          assigned_team: team.documentId,
          assigned_time_slot: slot.documentId,
          additional_hint_text: "Synthetic hint",
        },
      });
      const auditRows = () => history.findMany({ sort: "id:asc" });
      let seen = (await auditRows()).length;
      async function expectNewSnapshots(
        ...expected: Record<string, unknown>[]
      ) {
        const entries = await auditRows();
        expect(entries.slice(seen).map(({ state }) => state)).toMatchObject(
          expected,
        );
        seen = entries.length;
      }

      // Act
      await bookings.update({
        documentId: first.documentId,
        data: { contact_person: { ...contact, first_name: "First" } },
      });
      await expectNewSnapshots();
      await app.documents(slotUid).update({
        documentId: slot.documentId,
        data: { end: "2099-12-01T11:00:00Z" },
      });
      await expectNewSnapshots({
        documentId: first.documentId,
        confirmation: {
          assigned_time_slot: { end: "2099-12-01T11:00:00.000Z" },
        },
        time_slots: [{ end: "2099-12-01T11:00:00.000Z" }],
      });
      await app.documents(confirmationUid).update({
        documentId: confirmation.documentId,
        data: { booking: second.documentId },
      });
      await expectNewSnapshots(
        { documentId: first.documentId, confirmation: null },
        {
          documentId: second.documentId,
          confirmation: { documentId: confirmation.documentId },
        },
      );
      await app.documents(teamUid).delete({ documentId: team.documentId });
      await expectNewSnapshots({
        documentId: second.documentId,
        confirmation: { assigned_team: null },
      });
      await app.documents(slotUid).update({
        documentId: slot.documentId,
        data: { bookings: { set: [{ documentId: second.documentId }] } },
      });
      await expectNewSnapshots(
        { documentId: first.documentId, time_slots: [] },
        {
          documentId: second.documentId,
          time_slots: [{ documentId: slot.documentId }],
        },
      );
      await app.documents(slotUid).delete({ documentId: slot.documentId });
      await expectNewSnapshots({
        documentId: second.documentId,
        confirmation: { assigned_time_slot: null },
        time_slots: [],
      });
      await app.documents(confirmationUid).delete({
        documentId: confirmation.documentId,
      });
      await expectNewSnapshots({
        documentId: second.documentId,
        confirmation: null,
      });

      // Assert
      const counts = await Promise.all(
        [first, second].map(({ documentId }) =>
          history.count({ filters: { booking: { documentId } } }),
        ),
      );
      expect(counts).toEqual([6, 6]);
      const create = vi
        .spyOn(history, "create")
        .mockRejectedValueOnce(new Error("synthetic history failure"));
      try {
        await expect(
          bookings.update({
            documentId: first.documentId,
            data: { additional_notes: "must roll back" },
          }),
        ).rejects.toThrow("synthetic history failure");
        expect(
          await bookings.findOne({ documentId: first.documentId }),
        ).toMatchObject({ additional_notes: null });
        expect(await history.count()).toBe(12);
      } finally {
        create.mockRestore();
      }

      // A write from the inverse side moves ownership and audits both bookings.
      const movable = await app.documents(confirmationUid).create({
        data: {
          booking: second.documentId,
          additional_hint_text: "Moved hint",
        },
      });
      await expectNewSnapshots({
        documentId: second.documentId,
        confirmation: { documentId: movable.documentId },
      });
      await bookings.update({
        documentId: first.documentId,
        data: {
          additional_notes: "Only the edited booking receives these notes",
          confirmation: { connect: [{ id: String(movable.id) }] },
        },
      });
      await expectNewSnapshots(
        {
          documentId: first.documentId,
          confirmation: { documentId: movable.documentId },
        },
        { documentId: second.documentId, confirmation: null },
      );
      expect((await auditRows()).at(-1)?.change).toBeNull();
      await bookings.update({
        documentId: second.documentId,
        data: { confirmation: String(movable.id) },
      });
      await expectNewSnapshots(
        { documentId: first.documentId, confirmation: null },
        {
          documentId: second.documentId,
          confirmation: { documentId: movable.documentId },
        },
      );

      const configs = app.documents("api::config.config");
      const config = await configs.findFirst();
      await configs.delete({ documentId: config.documentId });
      await bookings.update({
        documentId: first.documentId,
        data: { additional_notes: "Native save without Config" },
      });
      await expectNewSnapshots({
        documentId: first.documentId,
        additional_notes: "Native save without Config",
      });
    } finally {
      await fixture.destroy();
    }
  },
  timeout_ms,
);

it(
  "PublicConfig_SavedOrganizerContact_Expect_AllContactFieldsInResponse",
  async () => {
    // Arrange
    const fixture = await createHistoryFixture();
    try {
      const app = await fixture.load();
      app.server.mount();
      const configs = app.documents("api::config.config");
      const config = await configs.findFirst();
      const contactFields = {
        organizer_contact_link: "https://example.invalid/contact",
        organizer_contact_email: "team@example.invalid",
        organizer_contact_subject: "Nikolaus & Fragen",
      };
      await configs.update({
        documentId: config.documentId,
        data: contactFields,
      });

      // Act
      const response = await mountedRequest(
        app,
        "GET",
        "/api/config?populate=*",
      );

      // Assert
      expect(response).toMatchObject({
        status: 200,
        body: { data: contactFields },
      });
    } finally {
      await fixture.destroy();
    }
  },
  timeout_ms,
);

it(
  "Public booking creation opens exactly at registration start without blocking earlier edits",
  async () => {
    // Arrange
    const fixture = await createHistoryFixture();
    try {
      const app = await fixture.load();
      app.server.mount();
      vi.spyOn(app.plugin("email").provider, "send").mockResolvedValue(
        undefined,
      );
      const configs = app.documents("api::config.config");
      const config = await configs.findFirst();
      const bookings = app.documents(bookingUid);
      const history = app.documents(historyUid);
      const booking = await bookings.create({
        data: { contact_person: contact },
      });
      const registrationStart = "2099-11-30T00:00:00.000Z";
      await configs.update({
        documentId: config.documentId,
        data: {
          registration_start: registrationStart,
          route_planning_deadline: "2099-12-01T00:00:00.000Z",
          final_deadline: "2099-12-05T00:00:00.000Z",
        },
      });
      const bookingCount = await bookings.count();
      const historyCount = await history.count();
      const submit = () =>
        mountedRequest(app, "POST", "/api/bookings", config.api_token, {
          contact_person: { ...contact, email: "new-family@example.invalid" },
        });

      const registrationStart_ms = Date.parse(registrationStart);
      const offset_ms = -1;
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(registrationStart_ms + offset_ms);

      // Act
      const publicConfig = await mountedRequest(
        app,
        "GET",
        "/api/config?fields[0]=registration_start",
      );
      const rejected = await submit();

      // Assert
      expect(publicConfig).toMatchObject({
        status: 200,
        body: { data: { registration_start: registrationStart } },
      });
      expect(rejected).toMatchObject({
        status: 403,
        body: { error: { message: "Registration has not started yet." } },
      });
      expect(await bookings.count()).toBe(bookingCount);
      expect(await history.count()).toBe(historyCount);

      // Act: edit before opening, then submit at the exact opening instant.
      const additional_notes = "Edited before registration opened";
      const edited = await mountedRequest(
        app,
        "PUT",
        `/api/bookings/${booking.documentId}`,
        config.api_token,
        { additional_notes },
      );
      vi.setSystemTime(registrationStart_ms);
      const created = await submit();

      // Assert
      expect(edited.status).toBe(200);
      expect(
        await bookings.findOne({ documentId: booking.documentId }),
      ).toMatchObject({
        additional_notes,
      });
      expect(created.status).toBe(201);
      expect(await bookings.count()).toBe(bookingCount + 1);
    } finally {
      vi.useRealTimers();
      await fixture.destroy();
    }
  },
  timeout_ms,
);

it(
  "History retains a relation-backed legacy snapshot and tombstone under existing read permissions",
  async () => {
    const fixture = await createHistoryFixture();
    try {
      // Arrange
      let app = await fixture.load();
      app.server.mount();
      vi.spyOn(app.plugin("email").provider, "send").mockResolvedValue(
        undefined,
      );
      const history = app.documents(historyUid);
      const bookings = app.documents(bookingUid);
      const config = await app.documents("api::config.config").findFirst();
      await app.documents("api::config.config").update({
        documentId: config.documentId,
        data: {
          registration_start: null,
          route_planning_deadline: "2099-12-01T00:00:00Z",
          final_deadline: "2099-12-05T00:00:00Z",
        },
      });
      const [{ token }, { token: ordinaryToken }] = await Promise.all([
        portalSession(app, "admin"),
        portalSession(app, "authenticated"),
      ]);
      const native = await nativeSession(app);
      const request = (
        method: string,
        url: string,
        credential?: string,
        data?: unknown,
      ) => mountedRequest(app, method, url, credential, data);
      const created = await request("POST", "/api/bookings", config.api_token, {
        contact_person: contact,
      });
      expect(created.status).toBe(201);
      const bookingId = created.body.data.documentId;
      const sameValue = await request(
        "PUT",
        `/api/bookings/${bookingId}`,
        config.api_token,
        {
          contact_person: contact,
        },
      );
      expect(sameValue.status).toBe(200);

      // Arrange: close registration and set a future start to verify which gate wins.
      await app.documents("api::config.config").update({
        documentId: config.documentId,
        data: {
          registration_start: "2099-11-30T00:00:00Z",
          route_planning_deadline: "2000-01-01T00:00:00Z",
        },
      });
      const bookingCount = await bookings.count();
      const historyCount = await history.count();

      // Act
      const rejected = await request(
        "POST",
        "/api/bookings",
        config.api_token,
        {
          contact_person: { ...contact, email: "new-family@example.invalid" },
        },
      );

      // Assert
      expect(rejected).toMatchObject({
        status: 403,
        body: {
          error: {
            message: "The registration deadline has passed or is invalid.",
          },
        },
      });
      expect(await bookings.count()).toBe(bookingCount);
      expect(await history.count()).toBe(historyCount);

      // Act: edit the existing booking with registration still closed.
      const changed = await request(
        "PUT",
        `/api/bookings/${bookingId}`,
        config.api_token,
        {
          additional_notes: "Persisted synthetic notes",
        },
      );
      // Assert
      expect(changed.status).toBe(200);
      expect(await bookings.findOne({ documentId: bookingId })).toMatchObject({
        additional_notes: "Persisted synthetic notes",
      });
      const unrelated = await bookings.create({
        data: { contact_person: contact },
      });
      const legacy = await history.create({
        data: {
          timestamp: new Date("2000-01-01T00:00:00Z"),
          booking: bookingId,
          state: JSON.stringify({
            documentId: bookingId,
            contact_person: contact,
          }),
          change: JSON.stringify({ legacy: true }),
        },
      });
      const orphan = await history.create({
        data: {
          timestamp: new Date("2000-01-02T00:00:00Z"),
          state: legacy.state,
          change: { orphan: true },
        },
      });
      const historyTable = app.db.metadata.get(historyUid).tableName;
      const readRawPayloads = () =>
        app.db
          .connection(historyTable)
          .select("id", "state", "change")
          .orderBy("id");
      const beforeRaw = await readRawPayloads();
      const scoped = `/api/booking-histories?filters[booking][documentId][$eq]=${bookingId}&sort[0]=timestamp:asc&sort[1]=id:asc`;
      const before = await request("GET", scoped, token);
      expect(before.status, JSON.stringify(before.body)).toBe(200);
      expect(before.body.data).toHaveLength(3);
      expect(before.body.data.at(-1).change).toEqual({
        additional_notes: "Persisted synthetic notes",
      });
      const nativePath = `/content-manager/collection-types/${bookingUid}/${bookingId}`;
      const writer = vi
        .spyOn(history, "create")
        .mockRejectedValueOnce(new Error("synthetic delete audit failure"));
      try {
        const failed = await request("DELETE", nativePath, native.token);
        expect(failed.status).toBe(500);
        expect(
          await bookings.findOne({ documentId: bookingId }),
        ).not.toBeNull();
        expect(
          await history.findOne({ documentId: legacy.documentId }),
        ).toMatchObject({ booking_document_id: null });
      } finally {
        writer.mockRestore();
      }

      // Act
      const removed = await request("DELETE", nativePath, native.token);
      const global = await request("GET", "/api/booking-histories", token);
      const after = await request("GET", scoped, token);
      const page = await request(
        "GET",
        `${scoped}&pagination[page]=2&pagination[pageSize]=2`,
        token,
      );

      // Assert
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      expect(after.status).toBe(200);
      expect(after.body.data).toHaveLength(4);
      expect(page.body.meta.pagination).toMatchObject({
        page: 2,
        pageSize: 2,
        total: 4,
      });
      expect(page.body.data).toEqual(after.body.data.slice(2));
      expect(after.body.data.slice(0, -1)).toEqual(before.body.data);
      expect(after.body.data[0]).toMatchObject({
        documentId: legacy.documentId,
        state: legacy.state,
        change: legacy.change,
      });
      expect(after.body.data.at(-1)).toMatchObject({
        change: { operation: "delete" },
        state: {
          documentId: bookingId,
          additional_notes: "Persisted synthetic notes",
        },
      });
      expect(
        after.body.data.every((row) => row.state.documentId === bookingId),
      ).toBe(true);
      expect(global.body.data.map(({ documentId }) => documentId)).toEqual(
        expect.arrayContaining(
          after.body.data.map(({ documentId }) => documentId),
        ),
      );
      expect(global.body.data).toContainEqual(
        expect.objectContaining({ documentId: orphan.documentId }),
      );
      expect(await readRawPayloads()).toEqual([
        ...beforeRaw,
        expect.objectContaining({ id: expect.any(Number) }),
      ]);
      expect(await bookings.findOne({ documentId: bookingId })).toBeNull();
      expect(
        await bookings.findOne({ documentId: unrelated.documentId }),
      ).not.toBeNull();
      for (const url of [scoped, "/api/booking-histories"]) {
        for (const credential of [
          undefined,
          config.api_token,
          ordinaryToken,
          native.token,
        ]) {
          const denied = await request("GET", url, credential);
          expect([401, 403]).toContain(denied.status);
          expect(JSON.stringify(denied.body)).not.toContain(contact.email);
        }
      }
      const other = await bookings.create({
        data: { contact_person: contact },
      });
      const bulkIds = [unrelated.documentId, other.documentId];
      const incomingHint = "Synthetic hint for destination only";
      const moving = await app.documents(confirmationUid).create({
        data: {
          booking: unrelated.documentId,
          additional_hint_text: "Old hint",
        },
      });
      const moved = await request(
        "PUT",
        `/content-manager/collection-types/${confirmationUid}/${moving.documentId}`,
        native.token,
        { booking: other.documentId, additional_hint_text: incomingHint },
      );
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      const outgoing = await request(
        "GET",
        scoped.replace(bookingId, unrelated.documentId),
        token,
      );
      expect(outgoing.status).toBe(200);
      expect(outgoing.body.data.at(-1)).toMatchObject({
        state: { documentId: unrelated.documentId, confirmation: null },
      });
      expect(JSON.stringify(outgoing.body)).not.toContain(incomingHint);
      expect(JSON.stringify(outgoing.body)).not.toContain(other.documentId);
      const destination = await request(
        "GET",
        scoped.replace(bookingId, other.documentId),
        token,
      );
      expect(destination.status).toBe(200);
      expect(destination.body.data.at(-1)).toMatchObject({
        state: { confirmation: { additional_hint_text: incomingHint } },
      });

      for (const booking of [unrelated, other]) {
        await history.create({
          data: {
            timestamp: new Date("2000-01-03T00:00:00Z"),
            booking: booking.documentId,
            state: { documentId: booking.documentId },
          },
        });
      }
      const bulkDelete = () =>
        request(
          "POST",
          `/content-manager/collection-types/${bookingUid}/actions/bulkDelete`,
          native.token,
          { documentIds: bulkIds },
        );
      const rawHistory = () =>
        app.db.connection(historyTable).select("*").orderBy("id");
      const beforeBulk = await rawHistory();
      const createHistory = history.create.bind(history);
      const bulkWriter = vi
        .spyOn(history, "create")
        .mockImplementationOnce(createHistory)
        .mockRejectedValueOnce(
          new Error("synthetic second bulk audit failure"),
        );
      try {
        expect((await bulkDelete()).status).toBe(500);
        expect(bulkWriter).toHaveBeenCalledTimes(2);
        expect(await bookings.count()).toBe(2);
        expect(await rawHistory()).toEqual(beforeBulk);
      } finally {
        bulkWriter.mockRestore();
      }
      const bulkRemoved = await bulkDelete();
      expect(bulkRemoved).toMatchObject({ status: 200, body: { count: 2 } });
      expect(await bookings.count()).toBe(0);
      for (const { documentId } of [unrelated, other]) {
        const retained = await request(
          "GET",
          scoped.replace(bookingId, documentId),
          token,
        );
        expect(retained.body.data).toHaveLength(
          5 - Number(documentId === other.documentId),
        );
        expect(retained.body.data.at(-1).change).toEqual({
          operation: "delete",
        });
      }
      app = await fixture.load();
      app.server.mount();
      expect(await request("GET", scoped, token)).toEqual(after);
    } finally {
      await fixture.destroy();
    }
  },
  timeout_ms,
);
