import { createRequire } from "node:module";
import path from "node:path";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import createPlugins from "../../config/plugins";

const require = createRequire(__filename);
const coreRequire = createRequire(require.resolve("@strapi/strapi"));
const pluginRequire = createRequire(
  require.resolve("@strapi/plugin-users-permissions/strapi-server"),
);
const pluginDirectory = path.dirname(pluginRequire.resolve("./index.js"));
const { createSessionManager } = coreRequire(
  path.join(
    path.dirname(coreRequire.resolve("@strapi/core")),
    "services/session-manager.js",
  ),
);
const createAuth = pluginRequire(
  path.join(pluginDirectory, "controllers/auth.js"),
).__require();
const createJwt = pluginRequire(
  path.join(pluginDirectory, "services/jwt.js"),
).__require();
const createUser = pluginRequire(
  path.join(pluginDirectory, "services/user.js"),
).__require();
const strategy = pluginRequire(
  path.join(pluginDirectory, "strategies/users-permissions.js"),
).__require();
const createRateLimit = pluginRequire(
  path.join(pluginDirectory, "middlewares/rateLimit.js"),
).__require();
const Koa = pluginRequire("koa");
const bcrypt = pluginRequire("bcryptjs");
const jwt = pluginRequire("jsonwebtoken");
const { Stores } = pluginRequire("koa2-ratelimit");
const nativeDefaults = pluginRequire(path.join(pluginDirectory, "config.js"))
  .__require()
  .default({ env: () => undefined });
const loginAt = new Date("2026-11-15T12:00:00.000Z");
const millisecondsPerSecond = 1000;
const accessLifespan_s = 600;
const idleLifespan_s = 86400;
const absoluteLifespan_s = 604800;
const candidateConfig = {
  jwtManagement: "refresh",
  sessions: {
    accessTokenLifespan: accessLifespan_s,
    idleRefreshTokenLifespan: idleLifespan_s,
    maxRefreshTokenLifespan: absoluteLifespan_s,
  },
};

interface SessionRecord {
  sessionId: string;
  userId: string;
  origin: string;
  deviceId: string;
  status: string;
  childId: string | null;
  createdAt: Date;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  metadata: { loginAt: string };
}

interface AuthTokens {
  jwt: string;
  refreshToken: string;
  user: { id: number };
}

interface AuthContext {
  params: Record<string, never>;
  request: {
    body: Record<string, unknown>;
    headers: { authorization: string | undefined; "user-agent": string };
    header: AuthContext["request"]["headers"];
  };
  state: { session?: { id: string } };
  cookies: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
  send: ReturnType<typeof vi.fn>;
  unauthorized: ReturnType<typeof vi.fn>;
  badRequest: ReturnType<typeof vi.fn>;
}

interface AuthFixture {
  auth: ReturnType<typeof createAuth>;
  sessions: ReturnType<ReturnType<typeof createSessionManager>>;
  strapi: {
    config: {
      get: (
        key: "plugin::users-permissions.jwtSecret",
        fallback: undefined,
      ) => string;
    };
    log: { error: ReturnType<typeof vi.fn> };
  };
  records: Map<string, SessionRecord>;
  sessionQuery: {
    findMany: ReturnType<typeof vi.fn>;
    deleteMany: ReturnType<typeof vi.fn>;
  };
  user: { id: number; email: string };
}

function createFixture(configured: typeof candidateConfig): AuthFixture {
  const records = new Map<string, SessionRecord>();
  const sessionQuery = {
    create: vi.fn(async ({ data }) => {
      const record = { ...data, createdAt: new Date() };
      records.set(record.sessionId, structuredClone(record));
      return structuredClone(record);
    }),
    // Database reads return independent snapshots, including for overlapping rotations.
    findOne: vi.fn(async ({ where }) =>
      structuredClone(records.get(where.sessionId) ?? null),
    ),
    findMany: vi.fn(async ({ where }) =>
      [...records.values()]
        .filter((record) =>
          Object.entries(where).every(([key, value]) => record[key] === value),
        )
        .sort(
          (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
        )
        .map((record) => structuredClone(record)),
    ),
    update: vi.fn(async ({ where, data }) => {
      const record = records.get(where.sessionId);
      return record ? Object.assign(record, data) : null;
    }),
    delete: vi.fn(async ({ where }) => {
      records.delete(where.sessionId);
    }),
    deleteMany: vi.fn(async ({ where }) => {
      for (const [id, record] of records) {
        if (
          Object.entries(where).every(([key, value]) =>
            key === "absoluteExpiresAt"
              ? record.absoluteExpiresAt < (value as { $lt: Date }).$lt
              : record[key] === value,
          )
        ) {
          records.delete(id);
        }
      }
    }),
  };
  const user = {
    id: 7,
    username: "admin",
    email: "admin@example.org",
    provider: "local",
    password: bcrypt.hashSync("test-password", 4),
    confirmed: true,
    blocked: false,
    role: { id: 1, type: "admin" },
  };
  const userQuery = {
    findOne: vi.fn(async ({ where }) => {
      const matches = where.$or
        ? where.provider === user.provider &&
          where.$or.some((criterion) =>
            Object.entries(criterion).every(
              ([key, value]) => user[key] === value,
            ),
          )
        : where.id === user.id;
      return matches ? structuredClone(user) : null;
    }),
  };
  const config = {
    ...nativeDefaults,
    ...configured,
    sessions: { ...nativeDefaults.sessions, ...configured.sessions },
    jwtSecret: "isolated-native-session-compatibility-test-secret",
    jwt: {},
  };
  const services: Record<string, any> = {};
  const strapi = {
    db: {
      query: (uid: string) => {
        if (uid === "admin::session") return sessionQuery;
        if (uid === "plugin::users-permissions.user") return userQuery;
        throw new Error(`Unexpected query: ${uid}`);
      },
    },
    config: {
      get: (key: string, fallback: unknown) => {
        if (key === "plugin::users-permissions") return config;
        const field = key.replace("plugin::users-permissions.", "");
        return config[field] ?? fallback;
      },
    },
    store: () => ({
      get: async ({ key }) =>
        key === "grant" ? { email: { enabled: true } } : {},
    }),
    plugin: () => ({ service: (name: string) => services[name] }),
    getModel: () => ({ attributes: {} }),
    contentAPI: {
      sanitize: {
        output: async ({ password: _password, ...sanitized }) => sanitized,
      },
      permissions: { engine: { generateAbility: async () => ({}) } },
    },
    log: { error: vi.fn() },
    sessionManager: undefined as any,
  };
  strapi.sessionManager = createSessionManager({ db: strapi.db });
  strapi.sessionManager.defineOrigin("users-permissions", {
    ...config.sessions,
    jwtSecret: config.jwtSecret,
  });
  vi.stubGlobal("strapi", strapi);
  services.user = createUser({ strapi });
  services.jwt = createJwt({ strapi });
  services.permission = {
    findRolePermissions: async () => [],
    findPublicPermissions: async () => [],
  };
  return {
    auth: createAuth({ strapi }),
    sessions: strapi.sessionManager("users-permissions"),
    strapi,
    records,
    sessionQuery,
    user,
  };
}

function createContext(
  body: Record<string, unknown>,
  accessToken: string,
): AuthContext {
  const headers = {
    authorization: accessToken ? `Bearer ${accessToken}` : undefined,
    "user-agent": "Native compatibility test",
  };
  return {
    params: {},
    request: { body, headers, header: headers },
    state: {} as any,
    cookies: { get: vi.fn(), set: vi.fn() },
    send: vi.fn(),
    unauthorized: vi.fn(),
    badRequest: vi.fn(),
  };
}

async function login(
  fixture: ReturnType<typeof createFixture>,
  deviceId: string,
): Promise<AuthTokens> {
  const ctx = createContext(
    { identifier: fixture.user.email, password: "test-password", deviceId },
    "",
  );
  await fixture.auth.callback(ctx);
  return ctx.send.mock.calls[0][0] as AuthTokens;
}

async function authenticate(accessToken: string): Promise<{
  ctx: ReturnType<typeof createContext>;
  result: Awaited<ReturnType<typeof strategy.authenticate>>;
}> {
  const ctx = createContext({}, accessToken);
  const result = await strategy.authenticate(ctx);
  return { ctx, result };
}

async function refresh(
  fixture: ReturnType<typeof createFixture>,
  refreshToken: string,
): Promise<ReturnType<typeof createContext>> {
  const ctx = createContext({ refreshToken }, "");
  await fixture.auth.refresh(ctx);
  return ctx;
}

describe("Strapi 5.61.1 native authentication compatibility", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(loginAt);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    { name: "ShortTokenFixture", config: candidateConfig, accessLifespan_s },
    {
      name: "ApprovedPluginConfig",
      config: createPlugins({
        env: (_key: string, fallback: unknown): unknown => fallback,
      })["users-permissions"].config,
      accessLifespan_s: 86400,
    },
  ])(
    "callback_ValidCredentials_Expect_NativeTokensAndVerifiedSessionIdentity_$name",
    async ({ config, accessLifespan_s }) => {
      // Arrange
      const fixture = createFixture(config);

      // Act
      const tokens = await login(fixture, "login-one");
      const { ctx, result } = await authenticate(tokens.jwt);
      await fixture.auth.getSessions(ctx);

      // Assert
      expect(require("@strapi/strapi/package.json").version).toBe("5.61.1");
      expect(
        pluginRequire("@strapi/plugin-users-permissions/package.json").version,
      ).toBe("5.61.1");
      expect(tokens.user.id).toBe(fixture.user.id);
      expect(tokens.user).not.toHaveProperty("password");
      expect(result.authenticated).toBe(true);
      expect(jwt.decode(tokens.jwt).exp - jwt.decode(tokens.jwt).iat).toBe(
        accessLifespan_s,
      );
      expect(ctx.send).toHaveBeenCalledWith({
        data: [
          {
            id: ctx.state.session.id,
            deviceId: "login-one",
            current: true,
            loginAt: loginAt.toISOString(),
            lastActiveAt: loginAt.toISOString(),
            deviceName: undefined,
          },
        ],
      });
      expect(await fixture.sessions.validateRefreshToken(tokens.jwt)).toEqual({
        isValid: false,
      });
      expect(
        (await authenticate(tokens.refreshToken)).result.authenticated,
      ).toBe(false);
      vi.setSystemTime(
        loginAt.getTime() + (accessLifespan_s - 1) * millisecondsPerSecond,
      );
      expect((await authenticate(tokens.jwt)).result.authenticated).toBe(true);
      vi.setSystemTime(
        loginAt.getTime() + accessLifespan_s * millisecondsPerSecond,
      );
      expect((await authenticate(tokens.jwt)).result.authenticated).toBe(false);
    },
  );

  it.each([
    {
      name: "without SMTP credentials",
      smtpEnv: {},
      expectedAuth: undefined,
    },
    {
      name: "with SMTP credentials",
      smtpEnv: {
        SMTP_USERNAME: "fixture-username",
        SMTP_PASSWORD: "fixture-password",
      },
      expectedAuth: {
        user: "fixture-username",
        pass: "fixture-password",
      },
    },
  ])(
    "plugins_AuthenticationConfig_Expect_ApprovedNativeRefreshLifetimes_$name",
    ({ smtpEnv, expectedAuth }) => {
      // Arrange
      const env = (key: string, fallback: unknown): unknown =>
        smtpEnv[key] ?? fallback;

      // Act
      const plugins = createPlugins({ env });

      // Assert
      expect(plugins["users-permissions"].config).toEqual({
        ...candidateConfig,
        sessions: {
          ...candidateConfig.sessions,
          accessTokenLifespan: 86400,
        },
      });
      expect(plugins.email.config.providerOptions.auth).toEqual(expectedAuth);
    },
  );

  it.each(["wrong-password", "unknown-user"])(
    "callback_%s_Expect_NoSessionCreated",
    async (failure) => {
      // Arrange
      const fixture = createFixture(candidateConfig);
      const ctx = createContext(
        {
          identifier:
            failure === "unknown-user"
              ? "absent@example.org"
              : fixture.user.email,
          password: failure === "wrong-password" ? "wrong" : "test-password",
          deviceId: "rejected-login",
        },
        "",
      );

      // Act
      const attempt = fixture.auth.callback(ctx);

      // Assert
      await expect(attempt).rejects.toThrow("Invalid identifier or password");
      expect(fixture.records.size).toBe(0);
      expect(ctx.send).not.toHaveBeenCalled();
    },
  );

  it("refresh_Rotation_Expect_AbsoluteDeadlineRetainedAndSequentialReplayRejected", async () => {
    // Arrange
    const fixture = createFixture(candidateConfig);
    const tokens = await login(fixture, "login-one");
    const initial = await authenticate(tokens.jwt);
    await fixture.auth.getSessions(initial.ctx);
    const initialCurrent = initial.ctx.send.mock.calls[0][0].data.find(
      (session) => session.current,
    );
    const elapsed_s = accessLifespan_s + 1;
    vi.setSystemTime(loginAt.getTime() + elapsed_s * millisecondsPerSecond);

    // Act
    const rotated = await refresh(fixture, tokens.refreshToken);
    const child = rotated.send.mock.calls[0][0];
    const replay = await refresh(fixture, tokens.refreshToken);
    const { ctx } = await authenticate(child.jwt);
    await fixture.auth.getSessions(ctx);

    // Assert
    expect(child.refreshToken).not.toBe(tokens.refreshToken);
    expect(replay.unauthorized).toHaveBeenCalledWith("Invalid refresh token");
    expect(
      await fixture.sessions.generateAccessToken(tokens.refreshToken),
    ).toEqual({ error: "invalid_refresh_token" });
    expect(
      [...fixture.records.values()].map((record) => record.status).sort(),
    ).toEqual(["active", "rotated"]);
    const active = (
      await fixture.sessions.listSessions(String(fixture.user.id))
    )[0];
    expect(new Date(active.absoluteExpiresAt).getTime()).toBe(
      loginAt.getTime() + absoluteLifespan_s * millisecondsPerSecond,
    );
    expect(new Date(active.expiresAt).getTime()).toBe(
      Date.now() + idleLifespan_s * millisecondsPerSecond,
    );
    expect(ctx.send.mock.calls[0][0].data).toEqual([
      expect.objectContaining({
        id: ctx.state.session.id,
        current: true,
        loginAt: loginAt.toISOString(),
        lastActiveAt: new Date().toISOString(),
      }),
    ]);
    const current = ctx.send.mock.calls[0][0].data.find(
      (session) => session.current,
    );
    const familyCap_ms =
      Date.parse(current.loginAt) + absoluteLifespan_s * millisecondsPerSecond;
    expect(current.loginAt).toBe(initialCurrent.loginAt);
    expect(familyCap_ms).toBe(
      Date.parse(initialCurrent.loginAt) +
        absoluteLifespan_s * millisecondsPerSecond,
    );
    expect(familyCap_ms).toBeLessThanOrEqual(
      new Date(active.absoluteExpiresAt).getTime(),
    );
    expect((await authenticate(tokens.jwt)).result.authenticated).toBe(false);
    expect((await authenticate(child.jwt)).result.authenticated).toBe(true);
    expect(jwt.decode(child.jwt).exp - jwt.decode(child.jwt).iat).toBe(
      accessLifespan_s,
    );
  });

  it.each(["access", "refresh"])(
    "%s_ForgedSignature_Expect_RejectedWithoutNewSessionOrCredentials",
    async (type) => {
      // Arrange
      const fixture = createFixture(candidateConfig);
      const tokens = await login(fixture, "real-login");
      const nativeToken = type === "access" ? tokens.jwt : tokens.refreshToken;
      const forged = jwt.sign(jwt.decode(nativeToken), "different-test-secret");

      // Act
      const authenticated = await authenticate(forged);
      const refreshed = await refresh(fixture, forged);

      // Assert
      expect(authenticated.result.authenticated).toBe(false);
      expect(authenticated.ctx.state).not.toHaveProperty("user");
      expect(authenticated.ctx.state).not.toHaveProperty("session");
      expect(refreshed.unauthorized).toHaveBeenCalledWith(
        "Invalid refresh token",
      );
      expect(refreshed.send).not.toHaveBeenCalled();
      expect(fixture.records.size).toBe(1);
    },
  );

  it.each(["idle", "absolute"])(
    "refresh_%sDeadline_Expect_RefreshRejectedButRecentAccessRemainsValid",
    async (deadline) => {
      // Arrange
      const fixture = createFixture(candidateConfig);
      let tokens = await login(fixture, "expiring-login");
      const beforeDeadline_s = 1;
      const refreshInterval_s = idleLifespan_s / 2;
      const deadline_s =
        deadline === "idle" ? idleLifespan_s : absoluteLifespan_s;
      if (deadline === "absolute") {
        for (
          let elapsed_s = refreshInterval_s;
          elapsed_s < deadline_s;
          elapsed_s += refreshInterval_s
        ) {
          vi.setSystemTime(
            loginAt.getTime() + elapsed_s * millisecondsPerSecond,
          );
          const rotation = await refresh(fixture, tokens.refreshToken);
          tokens = rotation.send.mock.calls[0][0];
        }
      }
      vi.setSystemTime(
        loginAt.getTime() +
          (deadline_s - beforeDeadline_s) * millisecondsPerSecond,
      );
      if (deadline === "absolute") {
        const rotation = await refresh(fixture, tokens.refreshToken);
        tokens = rotation.send.mock.calls[0][0];
      }
      const access = await fixture.sessions.generateAccessToken(
        tokens.refreshToken,
      );

      // Act
      vi.setSystemTime(loginAt.getTime() + deadline_s * millisecondsPerSecond);
      const rejected = await refresh(fixture, tokens.refreshToken);
      const validation = await fixture.sessions.validateRefreshToken(
        tokens.refreshToken,
      );
      const authenticated = await authenticate(access.token);
      const listing = await fixture.sessions.listSessions(
        String(fixture.user.id),
      );
      const pastDeadline_s = 1;
      vi.setSystemTime(
        loginAt.getTime() +
          (deadline_s + pastDeadline_s) * millisecondsPerSecond,
      );
      const rejectedPastDeadline = await refresh(fixture, tokens.refreshToken);
      const refreshJwtPayload =
        deadline === "absolute"
          ? jwt.verify(
              tokens.refreshToken,
              fixture.strapi.config.get(
                "plugin::users-permissions.jwtSecret",
                undefined,
              ),
            )
          : null;
      vi.setSystemTime(
        loginAt.getTime() +
          (deadline_s - beforeDeadline_s + accessLifespan_s) *
            millisecondsPerSecond,
      );
      const expiredAccess = await authenticate(access.token);

      // Assert
      expect(rejected.unauthorized).toHaveBeenCalledWith(
        "Invalid refresh token",
      );
      expect(validation.isValid).toBe(false);
      expect(rejectedPastDeadline.unauthorized).toHaveBeenCalledWith(
        "Invalid refresh token",
      );
      expect(rejectedPastDeadline.send).not.toHaveBeenCalled();
      expect(authenticated.result.authenticated).toBe(true);
      expect(expiredAccess.result.authenticated).toBe(false);
      if (deadline === "absolute") {
        // Native JWT idle expiry can outlive the separately enforced family deadline.
        expect(refreshJwtPayload.exp).toBeGreaterThan(
          loginAt.getTime() / millisecondsPerSecond +
            deadline_s +
            pastDeadline_s,
        );
        expect(new Date(listing[0].expiresAt).getTime()).toBeGreaterThan(
          new Date(listing[0].absoluteExpiresAt).getTime(),
        );
      }
      // Native listing filters status, not expiry; presence alone cannot prove validity.
      expect(listing).toHaveLength(1);
      expect(new Date(listing[0].absoluteExpiresAt).getTime()).toBe(
        loginAt.getTime() + absoluteLifespan_s * millisecondsPerSecond,
      );
    },
  );

  it("refresh_OverlappingDatabaseSnapshots_Expect_TwoIndependentlyUsableChildren", async () => {
    // Arrange
    const fixture = createFixture(candidateConfig);
    const tokens = await login(fixture, "forked-login");

    // Act
    const responses = await Promise.all([
      refresh(fixture, tokens.refreshToken),
      refresh(fixture, tokens.refreshToken),
    ]);
    const children = responses.map((ctx) => ctx.send.mock.calls[0][0]);
    const validations = await Promise.all(
      children.map((child) =>
        fixture.sessions.validateRefreshToken(child.refreshToken),
      ),
    );
    const active = await fixture.sessions.listSessions(String(fixture.user.id));
    const { ctx } = await authenticate(children[0].jwt);
    await fixture.auth.getSessions(ctx);

    // Assert
    expect(new Set(children.map((child) => child.refreshToken)).size).toBe(2);
    expect(validations.map((validation) => validation.isValid)).toEqual([
      true,
      true,
    ]);
    expect(active).toHaveLength(2);
    expect(
      ctx.send.mock.calls[0][0].data.map((session) => session.deviceId),
    ).toEqual(["forked-login", "forked-login"]);
    expect(
      active.every(
        (record) =>
          new Date(record.absoluteExpiresAt).getTime() ===
          loginAt.getTime() + absoluteLifespan_s * millisecondsPerSecond,
      ),
    ).toBe(true);
  });

  it("logout_ExplicitVerifiedDevice_Expect_OnlyThatLoginRemovedAndAccessStillValid", async () => {
    // Arrange
    const fixture = createFixture(candidateConfig);
    const first = await login(fixture, "login-one");
    const other = await login(fixture, "login-two");
    const rotated = await refresh(fixture, first.refreshToken);
    const current = rotated.send.mock.calls[0][0];
    const { ctx } = await authenticate(current.jwt);
    await fixture.auth.getSessions(ctx);
    const identified = ctx.send.mock.calls[0][0].data.find(
      (session) => session.current,
    );
    ctx.request.body = { deviceId: identified.deviceId };

    // Act
    await fixture.auth.logout(ctx);
    const listing = await fixture.sessions.listSessions(
      String(fixture.user.id),
    );
    const rejected = await refresh(fixture, current.refreshToken);
    const surviving = await refresh(fixture, other.refreshToken);

    // Assert
    expect(ctx.send).toHaveBeenLastCalledWith({ ok: true });
    expect(listing.map((session) => session.deviceId)).toEqual(["login-two"]);
    expect(
      [...fixture.records.values()].some(
        (record) => record.deviceId === "login-one",
      ),
    ).toBe(false);
    expect(rejected.unauthorized).toHaveBeenCalledOnce();
    expect(surviving.send).toHaveBeenCalledOnce();
    expect((await authenticate(current.jwt)).result.authenticated).toBe(true);
    expect((await authenticate(first.jwt)).result.authenticated).toBe(true);
    await fixture.auth.logout(ctx);
    expect(ctx.send).toHaveBeenLastCalledWith({ ok: true });
  });

  it("logout_DatabaseFailure_Expect_OkResponseDespiteSessionRemaining", async () => {
    // Arrange
    const fixture = createFixture(candidateConfig);
    const tokens = await login(fixture, "failed-cleanup");
    const { ctx } = await authenticate(tokens.jwt);
    ctx.request.body = { deviceId: "failed-cleanup" };
    const failure = new Error("isolated database deletion failure");
    fixture.sessionQuery.deleteMany.mockRejectedValueOnce(failure);

    // Act
    await fixture.auth.logout(ctx);
    const listing = await fixture.sessions.listSessions(
      String(fixture.user.id),
    );

    // Assert
    expect(ctx.send).toHaveBeenCalledWith({ ok: true });
    expect(fixture.strapi.log.error).toHaveBeenCalledWith(
      "UP logout failed",
      failure,
    );
    expect(listing.map((session) => session.deviceId)).toEqual([
      "failed-cleanup",
    ]);
    expect(
      (await fixture.sessions.validateRefreshToken(tokens.refreshToken))
        .isValid,
    ).toBe(true);
  });

  it.each(["logout", "getSessions"])(
    "%s_MissingAuthentication_Expect_UnauthorizedWithoutDatabaseAccess",
    async (action) => {
      // Arrange
      const fixture = createFixture(candidateConfig);
      const ctx = createContext({ deviceId: "untrusted" }, "");

      // Act
      await fixture.auth[action](ctx);

      // Assert
      expect(ctx.unauthorized).toHaveBeenCalledWith("Missing authentication");
      expect(fixture.sessionQuery.findMany).not.toHaveBeenCalled();
      expect(fixture.sessionQuery.deleteMany).not.toHaveBeenCalled();
    },
  );

  it.each(["direct", "reverse-proxy"])(
    "rateLimit_%sSocket_Expect_SharedBucketIgnoringSpoofedHeadersAndEmail",
    async (connection) => {
      // Arrange
      const app = new Koa();
      const socketIp = connection === "direct" ? "192.0.2.10" : "192.0.2.20";
      const store = new Stores.Memory();
      const fixture = createFixture(candidateConfig);
      const middleware = createRateLimit({ store }, { strapi: fixture.strapi });
      const next = vi.fn(async () => undefined);
      const maximumAttempts = 10;
      const contexts = Array.from(
        { length: maximumAttempts + 1 },
        (_, index) => {
          const socket = new Socket();
          Object.defineProperty(socket, "remoteAddress", { value: socketIp });
          const request = new IncomingMessage(socket);
          request.url = index % 2 ? "/api/auth/local/" : "/api/auth/local";
          request.headers = {
            "x-forwarded-for": `198.51.100.${index + 1}`,
            "x-real-ip": `203.0.113.${index + 1}`,
            forwarded: `for=198.51.100.${index + 1}`,
          };
          const ctx = app.createContext(request, new ServerResponse(request));
          ctx.request.body = {
            identifier: `account-${index}`,
            email: `split-${index}@example.org`,
          };
          return ctx;
        },
      );

      // Act
      for (const ctx of contexts.slice(0, maximumAttempts))
        await middleware(ctx, next);
      const blocked = middleware(contexts[maximumAttempts], next);

      // Assert
      expect(app.proxy).toBe(false);
      expect(contexts.map((ctx) => ctx.request.ip)).toEqual(
        Array(maximumAttempts + 1).fill(socketIp),
      );
      await expect(blocked).rejects.toMatchObject({ name: "RateLimitError" });
      expect(next).toHaveBeenCalledTimes(maximumAttempts);
    },
  );
});
