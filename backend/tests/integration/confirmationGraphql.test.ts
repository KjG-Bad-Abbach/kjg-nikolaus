import { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { Socket } from "node:net";
import path from "node:path";
import type { Core } from "@strapi/strapi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import application from "../../src/index";
import { createDisposableStrapi } from "./disposableStrapi";
import { readRecords, seedRecords } from "./bookingPersistence";

const backendRequire = createRequire(__filename);
const confirmationUid = "api::booking-confirmation.booking-confirmation";
const integrationTimeout_ms = 60000;
const password = "Synthetic-graphql-password-42!";

async function authenticatedContext(
  app: Core.Strapi,
  token: string,
): Promise<Parameters<Core.Controller["create"]>[0]> {
  const request = new IncomingMessage(new Socket());
  if (token) request.headers.authorization = `Bearer ${token}`;
  const ctx = app.server.app.createContext(
    request,
    new ServerResponse(request),
  );
  ctx.state.route = { info: { type: "content-api" } };
  await app.auth.authenticate(ctx, async () => {});
  return ctx;
}

async function graphqlResponseStatus(
  app: Core.Strapi,
  token: string,
  method: "GET" | "POST",
  url: string,
  query: string,
): Promise<number> {
  const request = new IncomingMessage(new Socket());
  request.method = method;
  request.url = url;
  request.headers.authorization = `Bearer ${token}`;
  request.headers.accept = "application/json";
  request.headers["content-type"] = "application/json";
  if (method === "GET") {
    request.url += `?${new URLSearchParams({ query })}`;
  } else {
    const body = Buffer.from(JSON.stringify({ query }));
    request.headers["content-length"] = String(body.length);
    request.push(body);
  }
  request.push(null);
  const response = new ServerResponse(request);
  await app.server.app.callback()(request, response);
  return response.statusCode;
}

describe("Confirmation GraphQL ownership boundary", () => {
  let fixture: Awaited<ReturnType<typeof createDisposableStrapi>>;

  beforeEach(async () => {
    fixture = await createDisposableStrapi();
    // Let Strapi's real source loader execute the instrumented application hooks.
    backendRequire(path.join(fixture.directory, "src/index.js")).default =
      application;
  });

  afterEach(async () => {
    await fixture.destroy();
  });

  it(
    "Portal_ProvisionedRole_Expect_NativeSessionAndPopulatedReadsAndConfirmationOwner",
    async () => {
      // Arrange
      const app = await fixture.load();
      await seedRecords(app);
      const team = await app.documents("api::team.team").create({
        data: { name: "Portal team", date: "2026-12-07" },
      });
      const config = await app.documents("api::config.config").findFirst();
      const savedConfig = await app.documents("api::config.config").update({
        documentId: config.documentId,
        data: {
          confirmation_email_body_template: [
            {
              type: "paragraph",
              children: [{ type: "text", text: "{{booking_url}}" }],
            },
          ],
        },
      });
      const original = await readRecords(app);
      const role = await app.db
        .query("plugin::users-permissions.role")
        .findOne({
          where: { type: "admin" },
        });
      expect(await app.db.query("plugin::users-permissions.user").count()).toBe(
        0,
      );
      const user = await app.plugin("users-permissions").service("user").add({
        username: "portal-admin",
        email: "portal-admin@example.invalid",
        password,
        provider: "local",
        confirmed: true,
        blocked: false,
        role: role.id,
      });
      app.server.mount();
      const route = app.server.router.routes();
      const login = await authenticatedContext(app, "");
      login.method = "POST";
      login.url = "/api/auth/local";
      login.request.body = {
        identifier: user.email,
        password,
        deviceId: "portal-provisioning-test",
      };

      // Act
      await route(login, async () => {});
      const tokens = login.body as { jwt: string; refreshToken: string };

      // Assert
      expect(login.status).toBe(200);
      expect(tokens.jwt).toEqual(expect.any(String));
      expect(tokens.refreshToken).toEqual(expect.any(String));

      // Act
      const responses = new Map<string, unknown>();
      for (const url of [
        "/api/users/me?populate=role",
        "/api/auth/sessions",
        "/api/bookings?populate[contact_person]=true&populate[location]=true&populate[children]=true&populate[time_slots]=true&populate[confirmation][populate][assigned_time_slot]=true&populate[confirmation][populate][assigned_team]=true",
        "/api/time-slots",
        "/api/config?fields[0]=max_time_slots&fields[1]=route_planning_deadline",
      ]) {
        const ctx = await authenticatedContext(app, tokens.jwt);
        ctx.method = "GET";
        ctx.url = url;
        await route(ctx, async () => {});
        expect(ctx.status).toBe(200);
        responses.set(url.split("?")[0], ctx.body);
      }

      // Assert
      expect(responses.get("/api/users/me")).toMatchObject({
        id: user.id,
        role: { id: role.id, name: "Admin", type: "admin" },
      });
      expect(responses.get("/api/users/me")).not.toHaveProperty("password");
      expect(responses.get("/api/auth/sessions")).toMatchObject({
        data: [
          {
            deviceId: "portal-provisioning-test",
            current: true,
            loginAt: expect.any(String),
          },
        ],
      });
      expect(responses.get("/api/bookings")).toMatchObject({
        data: original.bookings.map((booking) => ({
          documentId: booking.documentId,
          contact_person: booking.contact_person,
          location: booking.location,
          children: booking.children,
          time_slots: original.slots.map(({ documentId }) => ({ documentId })),
          confirmation: {
            documentId: booking.confirmation.documentId,
            assigned_time_slot: { documentId: original.slots[0].documentId },
            assigned_team: null,
          },
        })),
      });
      expect(responses.get("/api/time-slots")).toMatchObject({
        data: original.slots.map(({ documentId }) => ({ documentId })),
      });
      expect(responses.get("/api/config")).toMatchObject({
        data: {
          max_time_slots: 1,
          route_planning_deadline: expect.any(String),
          external_frontend_url: "https://booking.example.invalid",
          external_api_base_url: "https://api.example.invalid",
        },
      });

      // Act
      const booking = original.bookings[0];
      const actor = { id: user.id };
      let after = original;
      for (const [method, url, body, expectedChange] of [
        [
          "POST",
          "/api/booking-confirmations",
          {
            data: {
              booking: booking.documentId,
              assigned_time_slot: original.slots[1].documentId,
              assigned_team: team.documentId,
            },
          },
          {
            actor,
            before: {
              assigned_time_slot: original.slots[0].documentId,
              assigned_team: null,
              confirmation_sent: true,
            },
            after: {
              assigned_time_slot: original.slots[1].documentId,
              assigned_team: team.documentId,
              confirmation_sent: false,
            },
          },
        ],
        [
          "PUT",
          `/api/booking-confirmations/${booking.confirmation.documentId}`,
          { data: { additional_hint_text: "Saved through PUT" } },
          {
            actor,
            before: {
              additional_hint_text: booking.confirmation.additional_hint_text,
              confirmation_sent: false,
            },
            after: {
              additional_hint_text: "Saved through PUT",
              confirmation_sent: false,
            },
          },
        ],
        [
          "POST",
          "/api/booking-confirmations/preview-email",
          { bookingId: booking.documentId, timeZone: "Europe/Berlin" },
          null,
        ],
        [
          "POST",
          "/api/booking-confirmations/send-emails",
          { bookingIds: [booking.documentId], timeZone: "Europe/Berlin" },
          {
            before: { confirmation_sent: false },
            after: { confirmation_sent: true },
          },
        ],
      ] as const) {
        const ctx = await authenticatedContext(app, tokens.jwt);
        ctx.method = method;
        ctx.url = url;
        ctx.request.body = body;
        await route(ctx, async () => {});

        // Assert
        expect(ctx.status).toBe(
          url === "/api/booking-confirmations" ? 201 : 200,
        );
        responses.set(url, ctx.body);
        const previousHistory = after.history;
        after = await readRecords(app);
        const [previousStoredHistory, storedHistoryPrefix] = [
          previousHistory,
          after.history.slice(0, previousHistory.length),
        ].map((entries) =>
          entries.map(({ documentId, timestamp, state, change, booking }) => ({
            documentId,
            timestamp,
            state,
            change,
            bookingDocumentId: booking?.documentId,
          })),
        );
        expect(storedHistoryPrefix, url).toEqual(previousStoredHistory);
        expect(after.history.slice(previousHistory.length), url).toMatchObject(
          expectedChange
            ? [
                {
                  booking: { documentId: booking.documentId },
                  change: expectedChange,
                },
              ]
            : [],
        );
      }

      // Assert
      expect(responses.get("/api/booking-confirmations")).toMatchObject({
        data: {
          documentId: booking.confirmation.documentId,
          assigned_time_slot: { documentId: original.slots[1].documentId },
          assigned_team: {
            documentId: team.documentId,
            name: team.name,
            date: team.date,
          },
        },
      });
      expect(
        responses.get(
          `/api/booking-confirmations/${booking.confirmation.documentId}`,
        ),
      ).toMatchObject({
        data: {
          documentId: booking.confirmation.documentId,
          additional_hint_text: "Saved through PUT",
          assigned_team: {
            documentId: team.documentId,
            name: team.name,
            date: team.date,
          },
        },
      });
      expect(
        responses.get("/api/booking-confirmations/preview-email"),
      ).toMatchObject({
        subject: expect.any(String),
        html: expect.any(String),
        text: expect.any(String),
      });
      const bookingUrl = `https://booking.example.invalid/?id=${booking.documentId}`;
      const preview = responses.get(
        "/api/booking-confirmations/preview-email",
      ) as { html: string; text: string };
      const sentEmail = vi
        .mocked(app.plugin("email").provider.send)
        .mock.calls.at(-1)[0];
      for (const content of [
        preview.html,
        preview.text,
        sentEmail.html,
        sentEmail.text,
      ]) {
        expect(content).toContain(bookingUrl);
      }
      const storedConfig = await app
        .documents("api::config.config")
        .findFirst();
      expect(storedConfig).toEqual(savedConfig);
      expect(responses.get("/api/booking-confirmations/send-emails")).toEqual({
        results: { [booking.documentId]: { success: true } },
      });
      expect(after.bookings).toHaveLength(original.bookings.length);
      expect(after.confirmations).toHaveLength(original.confirmations.length);

      // Arrange
      const writeActions = ["create", "update"].map(
        (action) => `${confirmationUid}.${action}`,
      );
      const ordinaryRole = await app.db
        .query("plugin::users-permissions.role")
        .findOne({
          where: { type: "authenticated" },
        });
      const publicRole = await app.db
        .query("plugin::users-permissions.role")
        .findOne({
          where: { type: "public" },
        });
      for (const grantedRole of [ordinaryRole, publicRole]) {
        for (const action of writeActions) {
          await app.db.query("plugin::users-permissions.permission").create({
            data: { role: grantedRole.id, action },
          });
        }
      }
      const ordinaryUser = await app
        .plugin("users-permissions")
        .service("user")
        .add({
          username: "allocation-ordinary",
          email: "allocation-ordinary@example.invalid",
          password,
          provider: "local",
          confirmed: true,
          blocked: false,
          role: ordinaryRole.id,
        });
      const ordinaryToken = await app
        .plugin("users-permissions")
        .service("jwt")
        .issue({
          id: ordinaryUser.id,
        });
      const serviceToken = await app
        .service("admin::api-token-content-api")
        .create({
          name: "Adversarial allocation token",
          type: "custom",
          lifespan: null,
          permissions: writeActions,
        });
      const beforeRejected = await readRecords(app);
      // Act
      for (const [token, status] of [
        ["", 401],
        [ordinaryToken, 403],
        [serviceToken.accessKey, 401],
      ] as const) {
        for (const method of ["POST", "PUT"]) {
          const rejected = await authenticatedContext(app, token);
          rejected.method = method;
          rejected.url = `/api/booking-confirmations${method === "PUT" ? `/${booking.confirmation.documentId}` : ""}`;
          rejected.request.body = {
            data: {
              ...(method === "POST" ? { booking: booking.documentId } : {}),
              assigned_time_slot: original.slots[1].documentId,
              assigned_team: team.documentId,
            },
          };
          await route(rejected, async () => {});
          // Assert
          expect(rejected.status).toBe(status);
          expect(await readRecords(app)).toEqual(beforeRejected);
        }
      }

      // Act
      const refresh = await authenticatedContext(app, "");
      refresh.method = "POST";
      refresh.url = "/api/auth/refresh";
      refresh.request.body = { refreshToken: tokens.refreshToken };
      await route(refresh, async () => {});
      const rotated = refresh.body as { jwt: string; refreshToken: string };
      const logout = await authenticatedContext(app, rotated.jwt);
      logout.method = "POST";
      logout.url = "/api/auth/logout";
      logout.request.body = { deviceId: "portal-provisioning-test" };
      await route(logout, async () => {});

      // Assert
      expect(refresh.status).toBe(200);
      expect(rotated.refreshToken).not.toBe(tokens.refreshToken);
      expect(logout.status).toBe(200);
      expect(
        await app
          .sessionManager("users-permissions")
          .listSessions(String(user.id)),
      ).toEqual([]);
      expect(app.server.httpServer.listening).toBe(false);
    },
    integrationTimeout_ms,
  );

  it(
    "Graphql_ProductionPluginSettings_Expect_ReadsAndWritesUnservedAndRestOwnerRetained",
    async () => {
      // Arrange
      const app = await fixture.load();
      await seedRecords(app);
      const original = await readRecords(app);
      const role = await app.db
        .query("plugin::users-permissions.role")
        .findOne({
          where: { type: "admin" },
        });
      const user = await app.plugin("users-permissions").service("user").add({
        username: "graphql-admin",
        email: "graphql-admin@example.invalid",
        password,
        provider: "local",
        confirmed: true,
        blocked: false,
        role: role.id,
      });
      const token = await app
        .plugin("users-permissions")
        .service("jwt")
        .issue({ id: user.id });
      const send = vi.mocked(app.plugin("email").provider.send);
      send.mockClear();
      const booking = original.bookings[0];
      const read = "{ bookings { documentId } }";
      const write = `mutation { updateBooking(documentId: "${booking.documentId}", data: { additional_notes: "Synthetic note" }) { documentId } }`;
      app.server.mount();

      // Act
      // Strapi's GET-only public file fallback can return 405 for an unknown POST.
      const unmatchedPost = await graphqlResponseStatus(
        app,
        token,
        "POST",
        "/synthetic-unregistered-route",
        read,
      );

      // Assert
      expect([404, 405]).toContain(unmatchedPost);
      for (const [label, method, query, expectedStatus] of [
        ["GET query", "GET", read, 404],
        ["POST query", "POST", read, unmatchedPost],
        ["POST mutation", "POST", write, unmatchedPost],
      ] as const) {
        const status = await graphqlResponseStatus(
          app,
          token,
          method,
          "/graphql",
          query,
        );
        expect.soft(status, label).toBe(expectedStatus);
      }
      expect(await readRecords(app)).toEqual(original);
      expect(send).not.toHaveBeenCalled();

      // Act
      const createContext = await authenticatedContext(app, token);
      createContext.request.body = {
        data: {
          booking: booking.documentId,
          assigned_time_slot: original.slots[1].documentId,
        },
      };
      const created = await app
        .controller(confirmationUid)
        .create(createContext, async () => {});
      const updateContext = await authenticatedContext(app, token);
      updateContext.params = { id: original.confirmations[0].documentId };
      updateContext.request.body = {
        data: { additional_hint_text: "Saved through REST" },
      };
      const updated = await app
        .controller(confirmationUid)
        .update(updateContext, async () => {});
      const afterRest = await readRecords(app);

      // Assert
      expect(createContext.status).toBe(201);
      expect(created).toMatchObject({
        data: { documentId: original.confirmations[0].documentId },
      });
      expect(updateContext.status).toBe(200);
      expect(updated).toMatchObject({
        data: {
          documentId: original.confirmations[0].documentId,
          confirmation_sent: false,
          additional_hint_text: "Saved through REST",
        },
      });
      expect(afterRest.confirmations).toHaveLength(
        original.confirmations.length,
      );
      expect(afterRest.history).toHaveLength(original.history.length + 2);
      for (const entry of afterRest.history.slice(original.history.length)) {
        expect(entry.booking).toMatchObject({ documentId: booking.documentId });
        expect(entry.change).toMatchObject({ actor: { id: user.id } });
      }
      expect(send).not.toHaveBeenCalled();
      expect(app.server.httpServer.listening).toBe(false);
    },
    integrationTimeout_ms,
  );

  it(
    "Startup_GraphqlDisabled_Expect_PersistenceAndExistingHooksPreserved",
    async () => {
      // Arrange
      let app = await fixture.load();
      await seedRecords(app);
      const original = await readRecords(app);

      // Act
      app = await fixture.load();

      // Assert
      expect(app.plugin("graphql")).toBeUndefined();
      expect(await readRecords(app)).toEqual(original);
      expect(app.server.httpServer.listening).toBe(false);
    },
    integrationTimeout_ms,
  );
});
