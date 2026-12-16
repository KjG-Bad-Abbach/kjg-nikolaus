import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({ env: process.env }));
vi.mock('$env/dynamic/public', () => ({ env: process.env }));

const now_ms = Date.UTC(2026, 10, 15);
const clock_ms = (): number => now_ms;
const user = {
  id: 7,
  username: 'admin',
  email: 'admin@example.com',
  role: { id: 2, type: 'admin', name: 'Admin' },
};

function token(lifetime_s: number): string {
  return `header.${Buffer.from(JSON.stringify({ exp: now_ms / 1000 + lifetime_s })).toString('base64url')}.signature`;
}

const accessToken = token(600);
const refreshToken = token(86400);
const rotatedRefreshToken = token(86399);
const loginError = 'Anmeldung fehlgeschlagen. Prüfe deine Zugangsdaten und versuche es erneut.';
type Exchange = {
  path: string;
  method?: string;
  bearer?: string;
  body?: unknown;
  status?: number;
  result?: unknown;
};
const currentSessionListing: Exchange = {
  path: '/api/auth/sessions',
  bearer: accessToken,
  result: {
    data: [{ current: true, deviceId: 'current-login', loginAt: new Date(now_ms).toISOString() }],
  },
};
let server: Server;
let origin: string;
let exchanges: Exchange[];
let trafficErrors: string[];
let login: typeof import('../../routes/admin/login/+page.server').actions;
let layout: typeof import('../../routes/admin/+layout.server').load;
let logout: typeof import('../../routes/admin/logout/+server').POST;
let auth: typeof import('./adminAuth');
let deviceIds: string[];

function event(values: Record<string, string> = {}, path = '/admin'): RequestEvent {
  const url = new URL(path, 'http://frontend.test');
  const jar = new Map(Object.entries(values));
  const cookies = {
    get: (name: string) => jar.get(name),
    set: vi.fn((name: string, value: string) => jar.set(name, value)),
    delete: vi.fn((name: string) => jar.delete(name)),
  } as unknown as Cookies;
  return {
    cookies,
    fetch: globalThis.fetch,
    locals: {},
    url,
    request: new Request(url, {
      method: 'POST',
      headers: { Origin: url.origin },
      body: new URLSearchParams({ identifier: 'admin@example.com', password: 'secret-password' }),
    }),
  } as RequestEvent;
}

function logoutEvent(values: Record<string, string>, transport: 'form' | 'bodyless'): RequestEvent {
  const request = event(values, '/admin/logout');
  if (transport === 'bodyless') {
    request.request = new Request(request.url, {
      method: 'POST',
      headers: { Origin: request.url.origin },
    });
  }
  return request;
}

function verifyExchange(
  request: { url?: string; method?: string; headers: Record<string, unknown> },
  body: string,
): Exchange {
  const expected = exchanges.shift();
  if (!expected) throw new Error(`Unexpected request: ${request.method} ${request.url}`);
  expect(request.url).toBe(expected.path);
  expect(request.method).toBe(expected.method ?? 'GET');
  expect(request.headers.authorization).toBe(
    expected.bearer ? `Bearer ${expected.bearer}` : undefined,
  );
  expect(request.headers['x-forwarded-for']).toBeUndefined();
  expect(request.headers['x-real-ip']).toBeUndefined();
  const parsedBody = body ? JSON.parse(body) : undefined;
  if (expected.path === '/api/auth/local') {
    expect(parsedBody).toEqual({
      identifier: 'admin@example.com',
      password: 'secret-password',
      deviceId: expect.any(String),
    });
    expect(parsedBody.deviceId).toMatch(/^[\da-f-]{36}$/);
    deviceIds.push(parsedBody.deviceId);
  } else {
    expect(parsedBody).toEqual(
      typeof expected.body === 'function' ? expected.body() : expected.body,
    );
  }
  return expected;
}

beforeAll(async () => {
  server = createServer(async (request, response) => {
    try {
      let body = '';
      for await (const chunk of request) body += chunk;
      const expected = verifyExchange(request, body);
      response.writeHead(expected.status ?? 200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify(typeof expected.result === 'function' ? expected.result() : expected.result),
      );
    } catch (error) {
      trafficErrors.push(String(error));
      response.writeHead(500).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubEnv('INTERNAL_API_BASE_URL', origin);
  login = (await import('../../routes/admin/login/+page.server')).actions;
  layout = (await import('../../routes/admin/+layout.server')).load;
  logout = (await import('../../routes/admin/logout/+server')).POST;
  auth = await import('./adminAuth');
});

beforeEach(() => {
  exchanges = [];
  trafficErrors = [];
  deviceIds = [];
  const { loginAdmin, requireAdmin } = auth;
  vi.spyOn(auth, 'loginAdmin').mockImplementation((request, identifier, password, readClock_ms) =>
    loginAdmin(request, identifier, password, readClock_ms ?? clock_ms),
  );
  vi.spyOn(auth, 'requireAdmin').mockImplementation((request, readClock_ms) =>
    requireAdmin(request, readClock_ms ?? clock_ms),
  );
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  expect(trafficErrors).toEqual([]);
  expect(exchanges).toEqual([]);
  vi.restoreAllMocks();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

describe('admin authentication routes', () => {
  it.each([
    { accessLifetime_s: 600, accessMaxAge_s: 600 },
    { accessLifetime_s: 86400, accessMaxAge_s: 86400 },
    { accessLifetime_s: 172800, accessMaxAge_s: 86400 },
  ])(
    'Login_VerifiedAdmin%j_Expect_IndependentRoleLookupAndBoundedPrivateCookies',
    async ({ accessLifetime_s, accessMaxAge_s }) => {
      // Arrange
      const request = event({}, '/admin/login');
      const nativeAccessToken = token(accessLifetime_s);
      exchanges.push(
        {
          path: '/api/auth/local',
          method: 'POST',
          result: { jwt: nativeAccessToken, refreshToken, user: { ...user, role: undefined } },
        },
        { path: '/api/users/me?populate=role', bearer: nativeAccessToken, result: user },
        { ...currentSessionListing, bearer: nativeAccessToken },
      );
      // Act
      await expect(
        login.default(request as Parameters<typeof login.default>[0]),
      ).rejects.toMatchObject({ status: 303, location: '/admin' });
      // Assert
      expect(request.cookies.set).toHaveBeenCalledWith(
        'auth_token',
        nativeAccessToken,
        expect.objectContaining({
          path: '/',
          httpOnly: true,
          sameSite: 'strict',
          maxAge: accessMaxAge_s,
        }),
      );
      expect(request.cookies.set).toHaveBeenCalledWith(
        'auth_refresh',
        refreshToken,
        expect.objectContaining({ path: '/', httpOnly: true, sameSite: 'strict', maxAge: 86400 }),
      );
      for (const [, , options] of vi.mocked(request.cookies.set).mock.calls) {
        expect(options).not.toHaveProperty('domain');
      }
    },
  );

  it('Layout_ExpiredAccess_Expect_TransparentRefreshAndSanitizedUser', async () => {
    // Arrange
    const request = event({ auth_token: 'expired', auth_refresh: refreshToken });
    exchanges.push(
      { path: '/api/users/me?populate=role', bearer: 'expired', status: 401, result: {} },
      {
        path: '/api/auth/refresh',
        method: 'POST',
        body: { refreshToken },
        result: { jwt: accessToken, refreshToken },
      },
      {
        path: '/api/users/me?populate=role',
        bearer: accessToken,
        result: { ...user, password: 'private', resetPasswordToken: 'private' },
      },
      currentSessionListing,
      {
        path: '/api/bookings?populate%5Bcontact_person%5D=true&populate%5Blocation%5D=true&populate%5Bchildren%5D=true&populate%5Btime_slots%5D=true&populate%5Bconfirmation%5D%5Bpopulate%5D%5Bassigned_time_slot%5D=true&populate%5Bconfirmation%5D%5Bpopulate%5D%5Bassigned_team%5D=true&sort=documentId%3Aasc&pagination%5Bpage%5D=1&pagination%5BpageSize%5D=100',
        bearer: accessToken,
        result: {
          data: [],
          meta: { pagination: { page: 1, pageSize: 100, pageCount: 0, total: 0 } },
        },
      },
      {
        path: '/api/config?fields[0]=max_time_slots&fields[1]=route_planning_deadline&fields[2]=final_deadline&fields[3]=confirmation_email_subject_template&fields[4]=confirmation_email_body_template&fields[5]=time_zone&fields[6]=registration_start',
        bearer: accessToken,
        result: { data: { time_zone: 'Europe/Berlin', max_time_slots: 2 } },
      },
      {
        path: '/api/teams?sort=documentId%3Aasc&pagination%5Bpage%5D=1&pagination%5BpageSize%5D=100',
        bearer: accessToken,
        result: {
          data: [],
          meta: { pagination: { page: 1, pageSize: 100, pageCount: 0, total: 0 } },
        },
      },
    );
    // Act
    const result = await layout(request as Parameters<typeof layout>[0]);
    // Assert
    expect(result).toMatchObject({
      user,
      bookings: [],
      bookingsError: null,
      config: {
        time_zone: 'Europe/Berlin',
        max_time_slots: 2,
        route_planning_deadline: null,
        final_deadline: null,
        usesDefaultTemplates: true,
      },
      configError: null,
      visitInventory: { teams: [], slots: [] },
    });
    expect(JSON.stringify(result)).not.toMatch(/private|signature|jwt|refreshToken/);
  });

  it('Guard_RotatedCredentials_Expect_ReplacementCookieUsedByNextIndependentRequest', async () => {
    // Arrange
    const first = event({ auth_refresh: refreshToken });
    const secondReplacement = token(86398);
    for (const [parent, child] of [
      [refreshToken, rotatedRefreshToken],
      [rotatedRefreshToken, secondReplacement],
    ]) {
      exchanges.push(
        {
          path: '/api/auth/refresh',
          method: 'POST',
          body: { refreshToken: parent },
          result: { jwt: accessToken, refreshToken: child },
        },
        { path: '/api/users/me?populate=role', bearer: accessToken, result: user },
        currentSessionListing,
      );
    }
    // Act
    const firstResult = await auth.authenticateAdmin(first, clock_ms);
    const second = event({ auth_refresh: first.cookies.get('auth_refresh')! });
    const secondResult = await auth.authenticateAdmin(second, clock_ms);
    // Assert
    expect(firstResult).toMatchObject({ status: 'authenticated', user });
    expect(secondResult).toMatchObject({ status: 'authenticated', user });
    expect(first.cookies.set).toHaveBeenCalledWith(
      'auth_refresh',
      rotatedRefreshToken,
      expect.objectContaining({ maxAge: 86399 }),
    );
    expect(second.cookies.set).toHaveBeenCalledWith(
      'auth_refresh',
      secondReplacement,
      expect.objectContaining({ maxAge: 86398 }),
    );
  });

  it.each([true, false])(
    'Guard_ConcurrentNativeRefreshSecondSucceeds%s_Expect_IndependentRequestOutcomes',
    async (secondSucceeds) => {
      // Arrange
      const ready = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let started = 0;
      const first = event({ auth_refresh: refreshToken });
      const second = event({ auth_refresh: refreshToken });
      const children = [rotatedRefreshToken, token(86398)];
      [first, second].forEach((request, index) => {
        request.fetch = vi.fn(async (input, options) => {
          const path = new URL(String(input)).pathname;
          if (path === '/api/auth/refresh') {
            expect(options?.body).toBe(JSON.stringify({ refreshToken }));
            started++;
            if (started === 2) ready.resolve();
            await release.promise;
            const succeeds = index === 0 || secondSucceeds;
            return Response.json(
              succeeds ? { jwt: accessToken, refreshToken: children[index] } : {},
              { status: succeeds ? 200 : 401 },
            );
          }
          expect(options?.headers).toBeInstanceOf(Headers);
          expect(new Headers(options?.headers).get('authorization')).toBe(`Bearer ${accessToken}`);
          if (path === '/api/users/me') return Response.json(user);
          expect(path).toBe('/api/auth/sessions');
          return Response.json(currentSessionListing.result);
        });
      });
      // Act
      const pending = [
        auth.authenticateAdmin(first, clock_ms),
        auth.authenticateAdmin(second, clock_ms),
      ];
      await ready.promise;
      release.resolve();
      const results = await Promise.all(pending);
      // Assert
      expect(started).toBe(2);
      expect(results[0]).toMatchObject({ status: 'authenticated', user });
      expect(first.cookies.get('auth_refresh')).toBe(children[0]);
      expect(results[1]).toMatchObject({
        status: secondSucceeds ? 'authenticated' : 'unauthenticated',
      });
      expect(second.cookies.get('auth_refresh')).toBe(secondSucceeds ? children[1] : undefined);
    },
  );

  it.each(['production', 'development'])(
    'Login_Environment%s_Expect_SecureCookiesOnlyInProduction',
    async (environment) => {
      // Arrange
      const originalEnvironment = process.env.NODE_ENV;
      vi.stubEnv('NODE_ENV', environment);
      const request = event({}, '/admin/login');
      exchanges.push(
        { path: '/api/auth/local', method: 'POST', result: { jwt: accessToken, refreshToken } },
        { path: '/api/users/me?populate=role', bearer: accessToken, result: user },
        currentSessionListing,
      );
      // Act
      try {
        await expect(
          login.default(request as Parameters<typeof login.default>[0]),
        ).rejects.toMatchObject({ status: 303 });
      } finally {
        vi.stubEnv('NODE_ENV', originalEnvironment);
      }
      // Assert
      expect(request.cookies.set).toHaveBeenCalledWith(
        'auth_token',
        accessToken,
        expect.objectContaining({ secure: environment === 'production' }),
      );
      expect(request.cookies.set).toHaveBeenCalledWith(
        'auth_refresh',
        refreshToken,
        expect.objectContaining({ secure: environment === 'production' }),
      );
    },
  );

  it.each([
    ['non-admin', { ...user, role: { ...user.role, type: 'authenticated' } }, 200],
    ['role lookup failure', {}, 500],
    ['missing role', { ...user, role: undefined }, 200],
  ])('Login_%s_Expect_ScopedCleanupWithoutFrontendCredentials', async (_name, result, status) => {
    // Arrange
    const request = event({}, '/admin/login');
    exchanges.push(
      { path: '/api/auth/local', method: 'POST', result: { jwt: accessToken, refreshToken, user } },
      { path: '/api/users/me?populate=role', bearer: accessToken, status, result },
      {
        path: '/api/auth/logout',
        method: 'POST',
        bearer: accessToken,
        body: () => ({ deviceId: deviceIds[0] }),
        result: { ok: true },
      },
      { path: '/api/auth/sessions', bearer: accessToken, result: { data: [] } },
    );
    // Act
    const response = await login.default(request as Parameters<typeof login.default>[0]);
    // Assert
    expect(response).toMatchObject({
      status: 400,
      data: { error: loginError },
    });
    expect(request.cookies.set).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith('Admin authentication', {
      event: 'native-logout',
      outcome: 'confirmed',
    });
    expect(JSON.stringify(response)).not.toMatch(/signature|password|non-admin/);
  });

  it.each([
    ['still listed', 200, () => ({ data: [{ current: true, deviceId: deviceIds[0] }] })],
    ['listing unauthorized', 401, {}],
    ['listing unavailable', 503, {}],
    ['malformed listing', 200, {}],
  ])('Login_Cleanup%s_Expect_ObservableUnconfirmedRevocation', async (_name, status, result) => {
    // Arrange
    const request = event({}, '/admin/login');
    exchanges.push(
      { path: '/api/auth/local', method: 'POST', result: { jwt: accessToken, refreshToken } },
      { path: '/api/users/me?populate=role', bearer: accessToken, status: 503, result: {} },
      {
        path: '/api/auth/logout',
        method: 'POST',
        bearer: accessToken,
        body: () => ({ deviceId: deviceIds[0] }),
        result: { ok: true },
      },
      { path: '/api/auth/sessions', bearer: accessToken, status, result },
    );
    // Act
    const response = await login.default(request as Parameters<typeof login.default>[0]);
    // Assert
    expect(response).toMatchObject({
      status: 400,
      data: {
        error: loginError,
      },
    });
    expect(console.warn).toHaveBeenCalledWith('Admin authentication', {
      event: 'native-logout',
      outcome: 'unconfirmed',
    });
    expect(request.cookies.set).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toMatch(
      /signature|secret-password/,
    );
  });

  it.each([400, 403, 429, 500])(
    'Login_NativeStatus%s_Expect_GenericActionFailure',
    async (status) => {
      // Arrange
      const request = event({}, '/admin/login');
      exchanges.push({
        path: '/api/auth/local',
        method: 'POST',
        status,
        result: { error: { message: 'Account is blocked; private-details' } },
      });
      // Act
      const response = await login.default(request as Parameters<typeof login.default>[0]);
      // Assert
      expect(response).toMatchObject({
        status: status === 429 ? 429 : 400,
        data: {
          error: loginError,
        },
      });
      expect(request.cookies.set).not.toHaveBeenCalled();
    },
  );

  it.each([
    { identifier: '', password: 'x' },
    { identifier: '   ', password: 'x' },
    { identifier: 'admin', password: '' },
    { password: 'x' },
    { identifier: 'admin' },
  ])('Login_InvalidFields%j_Expect_LocalGenericFailure', async (fields) => {
    // Arrange
    const request = event({}, '/admin/login');
    const body = new FormData();
    Object.entries(fields).forEach(([name, value]) => body.set(name, value));
    request.request = new Request(request.url, { method: 'POST', body });
    // Act
    const response = await login.default(request as Parameters<typeof login.default>[0]);
    // Assert
    expect(response).toMatchObject({ status: 400, data: { error: loginError } });
    expect(request.cookies.set).not.toHaveBeenCalled();
  });

  it('Login_TransportFailure_Expect_GenericFailureAndCredentialFreeLogs', async () => {
    // Arrange
    const request = event({}, '/admin/login');
    request.fetch = vi.fn().mockRejectedValue(new Error('secret-password private-token'));
    // Act
    const response = await login.default(request as Parameters<typeof login.default>[0]);
    // Assert
    expect(response).toMatchObject({ status: 400 });
    expect(JSON.stringify([response, vi.mocked(console.warn).mock.calls])).not.toMatch(
      /secret-password|private-token/,
    );
  });

  it.each([
    ['missing access', { refreshToken }],
    ['missing refresh', { jwt: accessToken }],
    ['malformed access expiry', { jwt: 'invalid', refreshToken }],
    ['missing access expiry', { jwt: 'header.e30.signature', refreshToken }],
    ['expired refresh', { jwt: accessToken, refreshToken: token(0) }],
    [
      'non-finite expiry',
      { jwt: accessToken, refreshToken: 'header.eyJleHAiOiJub3QtbmV1bWVyIn0.signature' },
    ],
  ])('Login_%s_Expect_NoCookieAndScopedOrUnconfirmedCleanup', async (_name, tokens) => {
    // Arrange
    const request = event({}, '/admin/login');
    exchanges.push({ path: '/api/auth/local', method: 'POST', result: tokens });
    if ('jwt' in tokens && 'refreshToken' in tokens)
      exchanges.push(
        { path: '/api/users/me?populate=role', bearer: tokens.jwt, result: user },
        { ...currentSessionListing, bearer: tokens.jwt },
      );
    if ('jwt' in tokens)
      exchanges.push({
        path: '/api/auth/logout',
        method: 'POST',
        bearer: tokens.jwt,
        body: () => ({ deviceId: deviceIds[0] }),
        status: 401,
        result: {},
      });
    // Act
    const response = await login.default(request as Parameters<typeof login.default>[0]);
    // Assert
    expect(response).toMatchObject({ status: 400 });
    expect(request.cookies.set).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith('Admin authentication', {
      event: 'jwt' in tokens ? 'native-logout' : 'rejected-login-cleanup',
      outcome: 'unconfirmed',
    });
  });

  it('Login_NearAbsoluteExpiry_Expect_CookieBoundedByNativeRefreshExpiry', async () => {
    // Arrange
    const request = event({}, '/admin/login');
    exchanges.push(
      {
        path: '/api/auth/local',
        method: 'POST',
        result: { jwt: accessToken, refreshToken: token(45) },
      },
      { path: '/api/users/me?populate=role', bearer: accessToken, result: user },
      currentSessionListing,
    );
    // Act
    await expect(
      login.default(request as Parameters<typeof login.default>[0]),
    ).rejects.toMatchObject({ status: 303 });
    // Assert
    expect(request.cookies.set).toHaveBeenCalledWith(
      'auth_refresh',
      token(45),
      expect.objectContaining({ maxAge: 45 }),
    );
  });

  it.each([45, 0, -1])(
    'Guard_OriginalFamilyRemaining%sSeconds_Expect_CookieCapOrFailClosedDespiteLaterJwtExpiry',
    async (remaining_s) => {
      // Arrange
      const request = event({ auth_refresh: refreshToken });
      const loginAt_ms = now_ms - (604800 - remaining_s) * 1000;
      exchanges.push(
        {
          path: '/api/auth/refresh',
          method: 'POST',
          body: { refreshToken },
          result: { jwt: accessToken, refreshToken: rotatedRefreshToken },
        },
        { path: '/api/users/me?populate=role', bearer: accessToken, result: user },
        {
          path: '/api/auth/sessions',
          bearer: accessToken,
          result: {
            data: [
              {
                current: true,
                deviceId: 'current-login',
                loginAt: new Date(loginAt_ms).toISOString(),
              },
            ],
          },
        },
      );
      // Act
      const result = await auth.authenticateAdmin(request, clock_ms);
      // Assert
      if (remaining_s > 0) {
        expect(result).toMatchObject({ status: 'authenticated', user });
        expect(request.cookies.set).toHaveBeenCalledWith(
          'auth_refresh',
          rotatedRefreshToken,
          expect.objectContaining({ maxAge: remaining_s }),
        );
      } else {
        expect(result).toEqual({ status: 'unauthenticated' });
        expect(request.cookies.set).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    { data: [] },
    { data: [{ current: false, loginAt: new Date(now_ms).toISOString() }] },
    { data: [{ current: true }] },
    { data: [{ current: true, loginAt: null }] },
    { data: [{ current: true, loginAt: 'invalid' }] },
    { data: [{ current: true, loginAt: '1' }] },
    { data: [{ current: true, loginAt: new Date(now_ms + 1000).toISOString() }] },
    {
      data: [
        { current: true, loginAt: new Date(now_ms).toISOString() },
        { current: true, loginAt: new Date(now_ms).toISOString() },
      ],
    },
  ])('Guard_UnusableCurrentMetadata%j_Expect_NoCookieIssuance', async ({ data }) => {
    // Arrange
    const request = event({ auth_refresh: refreshToken });
    exchanges.push(
      {
        path: '/api/auth/refresh',
        method: 'POST',
        body: { refreshToken },
        result: { jwt: accessToken, refreshToken: rotatedRefreshToken },
      },
      { path: '/api/users/me?populate=role', bearer: accessToken, result: user },
      { path: '/api/auth/sessions', bearer: accessToken, result: { data } },
    );
    // Act
    const result = await auth.authenticateAdmin(request, clock_ms);
    // Assert
    expect(result).toEqual({ status: 'unauthenticated' });
    expect(request.cookies.set).not.toHaveBeenCalled();
  });

  it.each([200, 401, 503])(
    'Login_UnusableNativeMetadataStatus%s_Expect_ScopedRejectionCleanup',
    async (status) => {
      // Arrange
      const request = event({}, '/admin/login');
      exchanges.push(
        { path: '/api/auth/local', method: 'POST', result: { jwt: accessToken, refreshToken } },
        { path: '/api/users/me?populate=role', bearer: accessToken, result: user },
        { path: '/api/auth/sessions', bearer: accessToken, status, result: { data: [] } },
        {
          path: '/api/auth/logout',
          method: 'POST',
          bearer: accessToken,
          body: () => ({ deviceId: deviceIds[0] }),
          result: { ok: true },
        },
        { path: '/api/auth/sessions', bearer: accessToken, result: { data: [] } },
      );
      // Act
      const response = await login.default(request as Parameters<typeof login.default>[0]);
      // Assert
      expect(response).toMatchObject({ status: 400 });
      expect(request.cookies.set).not.toHaveBeenCalled();
      expect(console.info).toHaveBeenCalledWith('Admin authentication', {
        event: 'native-logout',
        outcome: 'confirmed',
      });
    },
  );

  it('Login_TwoLogins_Expect_UniqueServerGeneratedDeviceGroupsAndIndependentCredentials', async () => {
    // Arrange
    const first = event({}, '/admin/login');
    const second = event({}, '/admin/login');
    for (let index = 0; index < 2; index++)
      exchanges.push(
        { path: '/api/auth/local', method: 'POST', result: { jwt: accessToken, refreshToken } },
        { path: '/api/users/me?populate=role', bearer: accessToken, result: user },
        currentSessionListing,
      );
    // Act
    await expect(login.default(first as Parameters<typeof login.default>[0])).rejects.toMatchObject(
      { status: 303 },
    );
    await expect(
      login.default(second as Parameters<typeof login.default>[0]),
    ).rejects.toMatchObject({ status: 303 });
    // Assert
    expect(deviceIds).toHaveLength(2);
    expect(deviceIds[0]).not.toBe(deviceIds[1]);
    expect(await auth.authenticateAdmin(first, clock_ms)).toMatchObject({
      status: 'authenticated',
      user,
    });
    expect(await auth.authenticateAdmin(second, clock_ms)).toMatchObject({
      status: 'authenticated',
      user,
    });
  });

  it('Guard_ConcurrentEntrypoints_Expect_RequestLocalDedupAndIndependentRequests', async () => {
    // Arrange
    const first = event({ auth_refresh: refreshToken });
    const second = event({ auth_token: accessToken });
    exchanges.push(
      {
        path: '/api/auth/refresh',
        method: 'POST',
        body: { refreshToken },
        result: { jwt: accessToken, refreshToken },
      },
      { path: '/api/users/me?populate=role', bearer: accessToken, result: user },
      currentSessionListing,
      {
        path: '/api/users/me?populate=role',
        bearer: accessToken,
        result: { ...user, id: 8, username: 'other-admin' },
      },
    );
    // Act
    const firstResults = await Promise.all([
      auth.requireAdmin(first, clock_ms),
      auth.authenticateAdmin(first, clock_ms),
    ]);
    const secondResult = await auth.requireAdmin(second, clock_ms);
    // Assert
    expect(firstResults[0]).toBe(firstResults[1]);
    expect(firstResults[0].user.id).toBe(7);
    expect(secondResult.user.id).toBe(8);
    expect(first.locals.jwt).toBe(accessToken);
    expect(first.cookies.set).toHaveBeenCalledTimes(2);
    expect(second.cookies.set).not.toHaveBeenCalled();
  });

  it.each([
    ['anonymous', {}, undefined, 'unauthenticated'],
    ['revoked refresh', { auth_refresh: refreshToken }, undefined, 'unauthenticated'],
    [
      'non-admin',
      { auth_token: accessToken },
      { ...user, role: { ...user.role, type: 'authenticated' } },
      'forbidden',
    ],
  ])(
    'Guard_%s_Expect_VerifiedStatusAndNavigationRedirect',
    async (name, credentials, verifiedUser, status) => {
      // Arrange
      const request = event(credentials);
      if (name === 'revoked refresh')
        exchanges.push({
          path: '/api/auth/refresh',
          method: 'POST',
          body: { refreshToken },
          status: 401,
          result: {},
        });
      if (verifiedUser)
        exchanges.push({
          path: '/api/users/me?populate=role',
          bearer: accessToken,
          result: verifiedUser,
        });
      // Act
      expect(await auth.authenticateAdmin(request, clock_ms)).toEqual({ status });
      await expect(auth.requireAdmin(request, clock_ms)).rejects.toMatchObject({
        status: 303,
        location: '/admin/login',
      });
      // Assert
      const cookieOptions = {
        path: '/',
        httpOnly: true,
        sameSite: 'strict',
        secure: process.env.NODE_ENV === 'production',
      };
      expect(request.cookies.delete).toHaveBeenCalledWith('auth_token', cookieOptions);
      expect(request.cookies.delete).toHaveBeenCalledWith('auth_refresh', cookieOptions);
      expect(request.locals.user).toBeUndefined();
      expect(request.locals.jwt).toBeUndefined();
      if (name === 'anonymous') expect(console.warn).not.toHaveBeenCalled();
    },
  );

  it.each([
    null,
    { ...user, id: '7' },
    { ...user, username: null },
    { ...user, email: null },
    { ...user, role: null },
    { ...user, role: { ...user.role, id: '2' } },
    { ...user, role: { ...user.role, name: null } },
    { ...user, role: { ...user.role, type: null } },
  ])('Guard_MalformedUser%j_Expect_FailClosed', async (result) => {
    // Arrange
    const request = event({ auth_token: accessToken });
    exchanges.push({ path: '/api/users/me?populate=role', bearer: accessToken, result });
    // Act
    const response = await auth.authenticateAdmin(request, clock_ms);
    // Assert
    expect(response).toEqual({ status: 'unauthenticated' });
    expect(request.locals.user).toBeUndefined();
  });

  it.each([
    ['role service unavailable', 503, {}],
    ['malformed rotated tokens', 200, { jwt: accessToken }],
    ['invalid rotated expiry', 200, { jwt: 'invalid', refreshToken }],
  ])('Guard_%s_Expect_FailClosedWithoutRetryLoop', async (name, status, result) => {
    // Arrange
    const request = event({ auth_refresh: refreshToken });
    if (name === 'role service unavailable') {
      request.cookies = event({ auth_token: accessToken, auth_refresh: refreshToken }).cookies;
      exchanges.push({ path: '/api/users/me?populate=role', bearer: accessToken, status, result });
    } else {
      exchanges.push({
        path: '/api/auth/refresh',
        method: 'POST',
        body: { refreshToken },
        status,
        result,
      });
      if ('refreshToken' in result)
        exchanges.push(
          { path: '/api/users/me?populate=role', bearer: 'invalid', result: user },
          { ...currentSessionListing, bearer: 'invalid' },
        );
    }
    // Act
    const response = await auth.authenticateAdmin(request, clock_ms);
    // Assert
    expect(response).toEqual({ status: 'unauthenticated' });
    expect(request.cookies.set).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith('Admin authentication', {
      event: 'verification',
      outcome: 'unconfirmed',
    });
    const warning = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(warning).not.toContain(accessToken);
    expect(warning).not.toContain(refreshToken);
  });

  it('Guard_NetworkFailure_Expect_CredentialFreeFailureAndNoOtherDataDeletion', async () => {
    // Arrange
    const request = event({ auth_token: accessToken, draft: 'recoverable' });
    request.fetch = vi.fn().mockRejectedValue(new Error(accessToken));
    // Act
    const response = await auth.authenticateAdmin(request, clock_ms);
    // Assert
    expect(response).toEqual({ status: 'unauthenticated' });
    expect(request.cookies.get('draft')).toBe('recoverable');
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(accessToken);
  });

  it('Guard_RefreshFollowedByFailedRoleLookup_Expect_NoCookiesOrRepeatedRefresh', async () => {
    // Arrange
    const request = event({ auth_refresh: refreshToken });
    exchanges.push(
      {
        path: '/api/auth/refresh',
        method: 'POST',
        body: { refreshToken },
        result: { jwt: accessToken, refreshToken },
      },
      { path: '/api/users/me?populate=role', bearer: accessToken, status: 503, result: {} },
    );
    // Act
    const results = await Promise.all([
      auth.authenticateAdmin(request, clock_ms),
      auth.authenticateAdmin(request, clock_ms),
    ]);
    // Assert
    expect(results).toEqual([{ status: 'unauthenticated' }, { status: 'unauthenticated' }]);
    expect(request.cookies.set).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, false],
    [undefined, true],
    ['invalid', false],
    ['invalid', true],
  ] as const)(
    'Layout_PublicLoginToken%sWarning%s_Expect_PublicAccessWithoutProtectedReads',
    async (token, warning) => {
      // Arrange
      const request = event(
        token ? { auth_token: token } : {},
        `/admin/login${warning ? '?logout=unconfirmed' : ''}`,
      );
      request.fetch = vi.fn(request.fetch);
      if (token) {
        exchanges.push({
          path: '/api/users/me?populate=role',
          bearer: token,
          status: 401,
          result: {},
        });
      }
      // Act
      const response = await layout(request as Parameters<typeof layout>[0]);
      // Assert
      expect(response).toEqual({
        user: null,
        logoutUnconfirmed: warning,
        bookings: [],
        bookingsError: null,
        config: null,
        configError: null,
      });
      expect(request.fetch).toHaveBeenCalledTimes(token ? 1 : 0);
    },
  );

  it('Layout_VerifiedLoginVisitor_Expect_RedirectWithoutTokenData', async () => {
    // Arrange
    const request = event({ auth_token: accessToken }, '/admin/login');
    exchanges.push({ path: '/api/users/me?populate=role', bearer: accessToken, result: user });
    // Act
    await expect(layout(request as Parameters<typeof layout>[0])).rejects.toMatchObject({
      status: 303,
      location: '/admin',
    });
    // Assert
    expect(request.locals.user).toEqual(user);
  });

  it.each([undefined, 'http://sibling.frontend.test', 'null'])(
    'Logout_BodylessOrigin%s_Expect_RejectedBeforeNativeOrCookieEffectsAndLoginStillUsable',
    async (requestOrigin) => {
      // Arrange
      const credentials = {
        auth_token: accessToken,
        auth_refresh: refreshToken,
        draft: 'unrelated',
      };
      const request = logoutEvent(credentials, 'bodyless');
      request.request.headers.delete('Origin');
      if (requestOrigin !== undefined) request.request.headers.set('Origin', requestOrigin);
      request.fetch = vi.fn(request.fetch);
      // Act
      await expect(logout(request as Parameters<typeof logout>[0])).rejects.toMatchObject({
        status: 403,
        body: {
          message:
            'Abmelden ist nur über diese Website erlaubt. Lade die Seite neu und versuche es erneut.',
        },
      });
      // Assert
      expect(request.fetch).not.toHaveBeenCalled();
      expect(request.cookies.set).not.toHaveBeenCalled();
      expect(request.cookies.delete).not.toHaveBeenCalled();
      expect(request.cookies.get('auth_token')).toBe(accessToken);
      expect(request.cookies.get('auth_refresh')).toBe(refreshToken);
      expect(request.cookies.get('draft')).toBe('unrelated');
      exchanges.push({ path: '/api/users/me?populate=role', bearer: accessToken, result: user });
      const nextRequest = event(
        {
          auth_token: request.cookies.get('auth_token')!,
          auth_refresh: request.cookies.get('auth_refresh')!,
        },
        '/admin',
      );
      expect(await auth.authenticateAdmin(nextRequest, clock_ms)).toMatchObject({
        status: 'authenticated',
        user,
      });
    },
  );

  it.each([
    ['form', 'development'],
    ['bodyless', 'production'],
  ] as const)(
    'Logout_SameOrigin%sEnvironment%s_Expect_ScopedRevocationAndMatchingCookieDeletion',
    async (transport, environment) => {
      // Arrange
      const originalEnvironment = process.env.NODE_ENV;
      vi.stubEnv('NODE_ENV', environment);
      const request = logoutEvent(
        { auth_token: accessToken, auth_refresh: refreshToken, draft: 'unrelated' },
        transport,
      );
      exchanges.push(
        {
          path: '/api/auth/sessions',
          bearer: accessToken,
          result: {
            data: [
              { current: true, deviceId: 'login-one' },
              { current: false, deviceId: 'login-two' },
            ],
          },
        },
        {
          path: '/api/auth/logout',
          method: 'POST',
          bearer: accessToken,
          body: { deviceId: 'login-one' },
          result: { ok: true },
        },
        {
          path: '/api/auth/sessions',
          bearer: accessToken,
          result: { data: [{ current: false, deviceId: 'login-two' }] },
        },
      );
      // Act
      try {
        await expect(logout(request as Parameters<typeof logout>[0])).rejects.toMatchObject({
          status: 303,
          location: '/admin/login',
        });
      } finally {
        vi.stubEnv('NODE_ENV', originalEnvironment);
      }
      // Assert
      const cookieOptions = {
        path: '/',
        httpOnly: true,
        sameSite: 'strict',
        secure: environment === 'production',
      };
      expect(request.cookies.delete).toHaveBeenCalledWith('auth_token', cookieOptions);
      expect(request.cookies.delete).toHaveBeenCalledWith('auth_refresh', cookieOptions);
      expect(request.cookies.get('auth_token')).toBeUndefined();
      expect(request.cookies.get('auth_refresh')).toBeUndefined();
      expect(request.cookies.get('draft')).toBe('unrelated');
      expect(console.info).toHaveBeenCalledWith('Admin authentication', {
        event: 'native-logout',
        outcome: 'confirmed',
      });
    },
  );

  it.each(['missing access', 'expired access'])(
    'Logout_%s_Expect_RefreshThenResolveVerifiedDeviceGroup',
    async (name) => {
      // Arrange
      const request = event(
        name === 'missing access'
          ? { auth_refresh: refreshToken }
          : { auth_token: 'expired', auth_refresh: refreshToken },
      );
      if (name === 'expired access')
        exchanges.push({ path: '/api/auth/sessions', bearer: 'expired', status: 401, result: {} });
      exchanges.push(
        {
          path: '/api/auth/refresh',
          method: 'POST',
          body: { refreshToken },
          result: { jwt: accessToken, refreshToken },
        },
        {
          path: '/api/auth/sessions',
          bearer: accessToken,
          result: { data: [{ current: true, deviceId: 'login-one' }] },
        },
        {
          path: '/api/auth/logout',
          method: 'POST',
          bearer: accessToken,
          body: { deviceId: 'login-one' },
          result: { ok: true },
        },
        { path: '/api/auth/sessions', bearer: accessToken, result: { data: [] } },
      );
      // Act
      const confirmed = await auth.logoutAdmin(request);
      // Assert
      expect(confirmed).toBe(true);
      expect(request.cookies.set).not.toHaveBeenCalled();
    },
  );

  it.each([
    { data: [] },
    { data: [{ current: false, deviceId: 'other-login' }] },
    { data: [{ current: true }] },
    { data: [{ current: true, deviceId: '' }] },
    {
      data: [
        { current: true, deviceId: 'first' },
        { current: true, deviceId: 'second' },
      ],
    },
    { data: [{ current: true, deviceId: 123 }] },
    { data: [{ deviceId: 'missing-current' }] },
    { data: [null] },
  ])(
    'Logout_UnidentifiedGroup%j_Expect_NoFallbackLogoutAndVisibleUnconfirmedCleanup',
    async ({ data }) => {
      // Arrange
      const request = event({ auth_token: accessToken });
      exchanges.push({ path: '/api/auth/sessions', bearer: accessToken, result: { data } });
      // Act
      await expect(logout(request as Parameters<typeof logout>[0])).rejects.toMatchObject({
        status: 303,
        location: '/admin/login?logout=unconfirmed',
      });
      // Assert
      expect(request.cookies.get('auth_token')).toBeUndefined();
      expect(console.warn).toHaveBeenCalledWith('Admin authentication', {
        event: 'logout',
        outcome: 'unconfirmed',
      });
    },
  );

  it.each([
    ['swallowed revocation', 200, true],
    ['failed revocation', 503, false],
  ])(
    'Logout_%s_Expect_ClearedCredentialsAndUnconfirmedResult',
    async (_name, status, stillListed) => {
      // Arrange
      const request = event({ auth_token: accessToken });
      exchanges.push(
        {
          path: '/api/auth/sessions',
          bearer: accessToken,
          result: { data: [{ current: true, deviceId: 'current-login' }] },
        },
        {
          path: '/api/auth/logout',
          method: 'POST',
          bearer: accessToken,
          body: { deviceId: 'current-login' },
          status,
          result: { ok: true },
        },
      );
      if (stillListed)
        exchanges.push({
          path: '/api/auth/sessions',
          bearer: accessToken,
          result: { data: [{ current: true, deviceId: 'current-login' }] },
        });
      // Act
      const confirmed = await auth.logoutAdmin(request);
      // Assert
      expect(confirmed).toBe(false);
      expect(request.cookies.get('auth_token')).toBeUndefined();
      expect(console.warn).toHaveBeenCalledWith('Admin authentication', {
        event: 'native-logout',
        outcome: 'unconfirmed',
      });
    },
  );

  it('Logout_ExpiredRefresh_Expect_NoUnscopedNativeLogout', async () => {
    // Arrange
    const request = event({ auth_refresh: 'expired' });
    exchanges.push({
      path: '/api/auth/refresh',
      method: 'POST',
      body: { refreshToken: 'expired' },
      status: 401,
      result: {},
    });
    // Act
    const confirmed = await auth.logoutAdmin(request);
    // Assert
    expect(confirmed).toBe(false);
    expect(request.cookies.get('auth_refresh')).toBeUndefined();
  });

  it.each(['form', 'bodyless'] as const)(
    'Logout_SameOrigin%sRepeatedAnonymousRoute_Expect_IdempotentCookieClearing',
    async (transport) => {
      // Arrange
      const request = logoutEvent({}, transport);
      request.fetch = vi.fn(request.fetch);
      // Act
      for (let index = 0; index < 2; index++) {
        await expect(logout(request as Parameters<typeof logout>[0])).rejects.toMatchObject({
          status: 303,
          location: '/admin/login',
        });
      }
      // Assert
      expect(request.fetch).not.toHaveBeenCalled();
      expect(request.cookies.delete).toHaveBeenCalledTimes(4);
      expect(request.cookies.get('auth_token')).toBeUndefined();
      expect(request.cookies.get('auth_refresh')).toBeUndefined();
    },
  );

  it('Logout_RepeatedAnonymousRequest_Expect_IdempotentCookieClearing', async () => {
    // Arrange
    const request = event();
    // Act
    const results = [await auth.logoutAdmin(request), await auth.logoutAdmin(request)];
    // Assert
    expect(results).toEqual([true, true]);
    expect(request.cookies.delete).toHaveBeenCalledTimes(4);
    expect(await auth.authenticateAdmin(request, clock_ms)).toEqual({ status: 'unauthenticated' });
  });

  it.each([
    { operation: 'login', familyRemaining_s: 604800, refreshMaxAge_s: 86399 },
    { operation: 'login', familyRemaining_s: 45, refreshMaxAge_s: 44 },
    { operation: 'refresh', familyRemaining_s: 604800, refreshMaxAge_s: 86399 },
    { operation: 'refresh', familyRemaining_s: 45, refreshMaxAge_s: 44 },
  ] as const)(
    'Credentials_%j_Expect_OneClockSampleAndBoundedCookies',
    async ({ operation, familyRemaining_s, refreshMaxAge_s }) => {
      // Arrange
      const clockOffset_ms = 250;
      const nextClockOffset_ms = 1250;
      const familyLifetime_s = 604800;
      const millisecondsPerSecond_ms_s = 1000;
      const accessMaxAge_s = 599;
      const request = event(operation === 'login' ? {} : { auth_refresh: refreshToken });
      const readClock_ms = vi
        .fn()
        .mockReturnValueOnce(now_ms + clockOffset_ms)
        .mockReturnValue(now_ms + nextClockOffset_ms);
      const loginAt_ms =
        now_ms - (familyLifetime_s - familyRemaining_s) * millisecondsPerSecond_ms_s;
      exchanges.push(
        operation === 'login'
          ? {
              path: '/api/auth/local',
              method: 'POST',
              result: { jwt: accessToken, refreshToken },
            }
          : {
              path: '/api/auth/refresh',
              method: 'POST',
              body: { refreshToken },
              result: { jwt: accessToken, refreshToken },
            },
        { path: '/api/users/me?populate=role', bearer: accessToken, result: user },
        {
          path: '/api/auth/sessions',
          bearer: accessToken,
          result: {
            data: [
              {
                current: true,
                deviceId: 'current-login',
                loginAt: new Date(loginAt_ms).toISOString(),
              },
            ],
          },
        },
      );
      // Act
      const result =
        operation === 'login'
          ? await auth.loginAdmin(request, 'admin@example.com', 'secret-password', readClock_ms)
          : await auth.authenticateAdmin(request, readClock_ms);
      // Assert
      expect(result).toEqual(
        operation === 'login' ? 'success' : { status: 'authenticated', user, jwt: accessToken },
      );
      expect(readClock_ms).toHaveBeenCalledTimes(1);
      expect(request.cookies.set).toHaveBeenCalledWith(
        'auth_token',
        accessToken,
        expect.objectContaining({ maxAge: accessMaxAge_s }),
      );
      expect(request.cookies.set).toHaveBeenCalledWith(
        'auth_refresh',
        refreshToken,
        expect.objectContaining({ maxAge: refreshMaxAge_s }),
      );
    },
  );
});

describe('admin server origin configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('INTERNAL_API_BASE_URL', origin);
  });

  it.each(['runtime-public-token', '', undefined])(
    'GetServerApiConfig_PublicToken%s_Expect_FreshInternalOriginAndPublicTokenWithoutSharedState',
    async (externalApiToken) => {
      // Arrange
      vi.stubEnv('INTERNAL_API_BASE_URL', 'https://runtime.test');
      vi.stubEnv('PUBLIC_EXTERNAL_API_BASE_URL', 'https://browser-only.test');
      vi.stubEnv('PUBLIC_EXTERNAL_API_TOKEN', externalApiToken);
      const { getServerApiConfig } = await import('./config');
      const request = event({}, '/admin/login');
      request.fetch = vi.fn().mockResolvedValue(Response.json({}, { status: 401 }));

      // Act
      const first = getServerApiConfig();
      vi.stubEnv('INTERNAL_API_BASE_URL', 'https://changed-runtime.test');
      vi.stubEnv('PUBLIC_EXTERNAL_API_TOKEN', 'changed-public-token');
      const second = getServerApiConfig();
      const response = await auth.loginAdmin(request, 'admin@example.com', 'secret-password');

      // Assert
      expect(first).toEqual({
        internalApiBaseUrl: 'https://runtime.test',
        externalApiToken: externalApiToken ?? '',
      });
      expect(second).toEqual({
        internalApiBaseUrl: 'https://changed-runtime.test',
        externalApiToken: 'changed-public-token',
      });
      expect(second).not.toBe(first);
      expect(response).toBe('rejected');
      expect(request.fetch).toHaveBeenCalledExactlyOnceWith(
        'https://changed-runtime.test/api/auth/local',
        expect.objectContaining({
          method: 'POST',
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
        }),
      );
      const [, options] = vi.mocked(request.fetch).mock.calls[0];
      expect(new Headers(options?.headers).has('Authorization')).toBe(false);
    },
  );

  it.each([undefined, '', ' \t '])(
    'GetServerApiConfig_MissingInternalOrigin%s_Expect_GenericFailureBeforeAuthenticationRequest',
    async (internalApiBaseUrl) => {
      // Arrange
      const { getServerApiConfig } = await import('./config');
      vi.stubEnv('INTERNAL_API_BASE_URL', 'https://previous-private.test');
      getServerApiConfig();
      vi.stubEnv('INTERNAL_API_BASE_URL', internalApiBaseUrl);
      vi.stubEnv('PUBLIC_EXTERNAL_API_BASE_URL', 'https://browser-only.test');
      vi.stubEnv('PUBLIC_EXTERNAL_API_TOKEN', 'public-secret');
      const request = event({}, '/admin/login');
      request.fetch = vi.fn();

      // Act
      const result = await auth.loginAdmin(request, 'admin@example.com', 'secret-password');

      // Assert
      expect(() => getServerApiConfig()).toThrow('Internal API configuration is required');
      expect(result).toBe('rejected');
      expect(request.fetch).not.toHaveBeenCalled();
      expect(request.cookies.set).not.toHaveBeenCalled();
      expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toMatch(
        /previous-private|browser-only|public-secret|secret-password/,
      );
    },
  );
});
