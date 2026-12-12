import { randomUUID } from 'node:crypto';
import { redirect, type RequestEvent } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { getServerApiConfig } from '$lib/server/config';
import type { AdminUser } from '$lib/types/admin';

type AuthEvent = Pick<RequestEvent, 'cookies' | 'fetch' | 'locals'>;
export type AdminAuthentication =
  | { status: 'authenticated'; user: AdminUser; jwt: string }
  | { status: 'unauthenticated' | 'forbidden' };
type NativeTokens = { jwt: string; refreshToken: string };
type NativeSession = { deviceId?: string; current: boolean; loginAt?: unknown };
const accessLifetime_s = 86400;
const refreshIdleLifetime_s = 86400;
const refreshAbsoluteLifetime_s = 604800;
const millisecondsPerSecond = 1000;

function logLifecycle(event: string, confirmed: boolean): void {
  // Never log upstream errors: their messages or bodies may contain credentials.
  const log = confirmed ? console.info : console.warn;
  log('Admin authentication', { event, outcome: confirmed ? 'confirmed' : 'unconfirmed' });
}

export function adminRequestOptions(
  jwt: string | undefined,
): RequestInit & { headers: Record<string, string> } {
  return {
    headers: jwt ? { Authorization: `Bearer ${jwt}` } : {},
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
  };
}

async function nativeRequest(
  event: AuthEvent,
  path: string,
  jwt: string | undefined,
  body: unknown,
): Promise<Response> {
  const config = getServerApiConfig();
  const options = adminRequestOptions(jwt);
  const headers = new Headers(options.headers);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  return event.fetch(`${config.internalApiBaseUrl}/api/${path}`, {
    ...options,
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function credentialCookieOptions(): Parameters<AuthEvent['cookies']['delete']>[1] {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: env.NODE_ENV === 'production',
  };
}

function clearCredentials(event: AuthEvent): void {
  // SvelteKit's default Secure attribute can prevent deletion over loopback HTTP.
  const options = credentialCookieOptions();
  event.cookies.delete('auth_token', options);
  event.cookies.delete('auth_refresh', options);
  delete event.locals.user;
  delete event.locals.jwt;
}

function tokenLifetime_s(token: string, maximum_s: number, now_ms: number): number {
  // Only inspect expiries from native responses, never identity or authorization claims.
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  if (!Number.isFinite(payload.exp)) throw new Error('Invalid native expiry');
  const lifetime_s = Math.floor(Math.min(payload.exp - now_ms / millisecondsPerSecond, maximum_s));
  if (lifetime_s <= 0) throw new Error('Expired native token');
  return lifetime_s;
}

async function listSessions(
  event: AuthEvent,
  jwt: string,
): Promise<{ status: number; sessions: NativeSession[] }> {
  const response = await nativeRequest(event, 'auth/sessions', jwt, undefined);
  if (response.status === 401) return { status: 401, sessions: [] };
  if (!response.ok) throw new Error('Native session listing failed');
  const { data } = await response.json();
  if (
    !Array.isArray(data) ||
    data.some(
      (session) =>
        !session ||
        typeof session.current !== 'boolean' ||
        (session.deviceId !== undefined && typeof session.deviceId !== 'string'),
    )
  )
    throw new Error('Invalid native session listing');
  return { status: response.status, sessions: data };
}

function currentSession(sessions: NativeSession[]): NativeSession | undefined {
  const current = sessions.filter((session) => session.current);
  return current.length === 1 ? current[0] : undefined;
}

function familyLifetime_s(session: NativeSession | undefined, now_ms: number): number {
  if (typeof session?.loginAt !== 'string') throw new Error('Missing native login time');
  const loginAt_ms = Date.parse(session.loginAt);
  if (
    !Number.isFinite(loginAt_ms) ||
    new Date(loginAt_ms).toISOString() !== session.loginAt ||
    loginAt_ms > now_ms
  )
    throw new Error('Invalid native login time');
  const remaining_s = Math.floor(
    (loginAt_ms - now_ms) / millisecondsPerSecond + refreshAbsoluteLifetime_s,
  );
  if (remaining_s <= 0) throw new Error('Expired native family');
  return remaining_s;
}

async function saveCredentials(
  event: AuthEvent,
  tokens: NativeTokens,
  clock_ms: () => number,
): Promise<void> {
  const listing = await listSessions(event, tokens.jwt);
  const now_ms = clock_ms();
  const accessMaxAge_s = tokenLifetime_s(tokens.jwt, accessLifetime_s, now_ms);
  const nativeRefreshMaxAge_s = tokenLifetime_s(tokens.refreshToken, refreshIdleLifetime_s, now_ms);
  // Native JWT expiry can exceed the DB-enforced family limit; preserved server metadata bounds our cookies.
  const refreshMaxAge_s = Math.min(
    nativeRefreshMaxAge_s,
    familyLifetime_s(currentSession(listing.sessions), now_ms),
  );
  const options = credentialCookieOptions();
  event.cookies.set('auth_token', tokens.jwt, { ...options, maxAge: accessMaxAge_s });
  event.cookies.set('auth_refresh', tokens.refreshToken, { ...options, maxAge: refreshMaxAge_s });
}

function sanitizeUser(value: unknown): AdminUser | null {
  if (!value || typeof value !== 'object') return null;
  const user = value as AdminUser;
  if (
    typeof user.id !== 'number' ||
    typeof user.username !== 'string' ||
    typeof user.email !== 'string'
  )
    return null;
  if (
    !user.role ||
    typeof user.role.id !== 'number' ||
    typeof user.role.name !== 'string' ||
    typeof user.role.type !== 'string'
  )
    return null;
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    role: { id: user.role.id, name: user.role.name, type: user.role.type },
  };
}

async function verifyUser(
  event: AuthEvent,
  jwt: string,
): Promise<{ status: number; user: AdminUser | null }> {
  const response = await nativeRequest(event, 'users/me?populate=role', jwt, undefined);
  if (!response.ok) logLifecycle('verification', false);
  return {
    status: response.status,
    user: response.ok ? sanitizeUser(await response.json()) : null,
  };
}

async function rotateCredentials(event: AuthEvent): Promise<NativeTokens | null> {
  const refreshToken = event.cookies.get('auth_refresh');
  if (!refreshToken) return null;
  const response = await nativeRequest(event, 'auth/refresh', undefined, { refreshToken });
  if (!response.ok) {
    logLifecycle('refresh', false);
    return null;
  }
  const tokens = await response.json();
  if (typeof tokens.jwt !== 'string' || typeof tokens.refreshToken !== 'string')
    throw new Error('Invalid native response');
  logLifecycle('refresh', true);
  return tokens;
}

async function authenticate(
  event: AuthEvent,
  clock_ms: () => number,
): Promise<AdminAuthentication> {
  try {
    let jwt = event.cookies.get('auth_token');
    let verification = jwt ? await verifyUser(event, jwt) : { status: 401, user: null };
    if (verification.status === 401) {
      const tokens = await rotateCredentials(event);
      if (tokens) {
        jwt = tokens.jwt;
        verification = await verifyUser(event, jwt);
        if (verification.user?.role.type === 'admin')
          await saveCredentials(event, tokens, clock_ms);
      }
    }
    if (verification.user && jwt) {
      if (verification.user.role.type !== 'admin') {
        logLifecycle('authorization-rejected', false);
        clearCredentials(event);
        return { status: 'forbidden' };
      }
      event.locals.user = verification.user;
      event.locals.jwt = jwt;
      return { status: 'authenticated', user: verification.user, jwt };
    }
  } catch {
    logLifecycle('verification', false);
  }
  clearCredentials(event);
  return { status: 'unauthenticated' };
}

export function authenticateAdmin(
  event: AuthEvent,
  clock_ms: () => number = Date.now,
): Promise<AdminAuthentication> {
  // The promise is owned by this request; layouts and independent loads/actions share it.
  event.locals.adminAuthentication ??= authenticate(event, clock_ms);
  return event.locals.adminAuthentication;
}

export async function requireAdmin(
  event: AuthEvent,
  clock_ms: () => number = Date.now,
): Promise<Extract<AdminAuthentication, { status: 'authenticated' }>> {
  const authentication = await authenticateAdmin(event, clock_ms);
  if (authentication.status === 'authenticated') return authentication;
  redirect(303, '/admin/login');
}

async function revokeDevice(event: AuthEvent, jwt: string, deviceId: string): Promise<boolean> {
  let confirmed = false;
  try {
    const response = await nativeRequest(event, 'auth/logout', jwt, { deviceId });
    if (response.ok) {
      const listing = await listSessions(event, jwt);
      confirmed =
        listing.status === 200 &&
        !listing.sessions.some((session) => session.deviceId === deviceId);
    }
  } catch {
    // The native controller swallows revocation failures; only listing can confirm cleanup.
  }
  logLifecycle('native-logout', confirmed);
  return confirmed;
}

export async function loginAdmin(
  event: AuthEvent,
  identifier: string,
  password: string,
  clock_ms: () => number = Date.now,
): Promise<'success' | 'rejected' | 'throttled'> {
  const deviceId = randomUUID();
  let jwt: string | undefined;
  let nativeLoginCreated = false;
  try {
    const response = await nativeRequest(event, 'auth/local', undefined, {
      identifier,
      password,
      deviceId,
    });
    if (!response.ok) {
      logLifecycle('login-rejected', false);
      return response.status === 429 ? 'throttled' : 'rejected';
    }
    nativeLoginCreated = true;
    const tokens = await response.json();
    jwt = typeof tokens.jwt === 'string' ? tokens.jwt : undefined;
    if (!jwt || typeof tokens.refreshToken !== 'string') throw new Error('Invalid native response');
    const verification = await verifyUser(event, jwt);
    if (verification.user?.role.type !== 'admin') throw new Error('Admin verification failed');
    await saveCredentials(event, tokens, clock_ms);
    event.locals.user = verification.user;
    event.locals.jwt = jwt;
    event.locals.adminAuthentication = Promise.resolve({
      status: 'authenticated',
      user: verification.user,
      jwt,
    });
    logLifecycle('login', true);
    return 'success';
  } catch {
    if (jwt) await revokeDevice(event, jwt, deviceId);
    else if (nativeLoginCreated) logLifecycle('rejected-login-cleanup', false);
    clearCredentials(event);
    event.locals.adminAuthentication = Promise.resolve({ status: 'unauthenticated' });
    logLifecycle('login-rejected', false);
    return 'rejected';
  }
}

export async function logoutAdmin(event: AuthEvent): Promise<boolean> {
  let confirmed = false;
  try {
    let jwt = event.cookies.get('auth_token');
    const refreshToken = event.cookies.get('auth_refresh');
    if (!jwt && !refreshToken) return true;
    let listing = jwt ? await listSessions(event, jwt) : { status: 401, sessions: [] };
    if (listing.status === 401) {
      const tokens = await rotateCredentials(event);
      if (tokens) {
        jwt = tokens.jwt;
        listing = await listSessions(event, jwt);
      }
    }
    const current = currentSession(listing.sessions);
    if (jwt && current?.deviceId) confirmed = await revokeDevice(event, jwt, current.deviceId);
  } catch {
    // Clearing browser credentials must not depend on upstream availability.
  } finally {
    clearCredentials(event);
    event.locals.adminAuthentication = Promise.resolve({ status: 'unauthenticated' });
  }
  logLifecycle('logout', confirmed);
  return confirmed;
}
