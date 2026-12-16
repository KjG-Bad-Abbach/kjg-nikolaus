import { ADMIN_CREDENTIALS, createAdminScenario } from './fixtures/adminHttpBackend';
import { expect, loginAdmin, submitLogin, test } from './fixtures/adminTest';

test('login remains public and protected navigation requires a verified session', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  await page.goto('/admin/login');
  // Act
  await expect(page.getByRole('heading', { name: 'Admin-Anmeldung', exact: true })).toBeVisible();
  await expect(page.getByTestId('deadline-summary')).toHaveCount(0);
  await page.goto('/admin');
  // Assert
  await expect(page).toHaveURL(/\/admin\/login$/);
  expect((await adminBackend({ action: 'snapshot' })).requests).toEqual([]);
});

test('real login independently verifies the role and redirects an authenticated login visit', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  await loginAdmin(page);
  // Act
  await page.goto('/admin/login');
  // Assert
  await expect(page).toHaveURL(/\/admin$/);
  const snapshot = await adminBackend({ action: 'snapshot' });
  expect(snapshot.requests.filter((request) => request.path === '/api/auth/local')).toHaveLength(1);
  expect(
    snapshot.requests.some(
      (request) => request.path === '/api/users/me' && request.query === '?populate=role',
    ),
  ).toBe(true);
  const cookies = await page.context().cookies();
  const tokenCookies = cookies.filter((cookie) => cookie.httpOnly);
  expect(tokenCookies.length).toBeGreaterThanOrEqual(2);
  for (const cookie of tokenCookies) {
    expect(cookie.sameSite).toBe('Strict');
    expect(cookie.path).toBe('/');
    expect(await page.evaluate(() => document.cookie)).not.toContain(cookie.name);
  }
  const html = await page.content();
  for (const request of snapshot.requests) {
    if (request.headers.authorization)
      expect(html).not.toContain(request.headers.authorization.slice(7));
  }
});

for (const rejection of ['nonadmin', 'role-failure', 'cleanup-failure'] as const) {
  test(`rejected ${rejection} login cleans up its new native device group without issuing cookies`, async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = createAdminScenario();
    if (rejection === 'role-failure')
      scenario.failures.push({ stage: 'role', outcome: 503, once: true });
    else scenario.role = 'authenticated';
    if (rejection === 'cleanup-failure')
      scenario.failures.push({ stage: 'logout', outcome: 'unconfirmed', once: true });
    await adminBackend({ action: 'reset', scenario });
    // Act
    await submitLogin(page, ADMIN_CREDENTIALS);
    // Assert
    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect(page.getByRole('alert')).toBeVisible();
    expect((await page.context().cookies()).filter((cookie) => cookie.httpOnly)).toEqual([]);
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(
      snapshot.requests.filter((request) =>
        ['/api/bookings', '/api/config'].includes(request.path),
      ),
    ).toEqual([]);
    const login = snapshot.requests.find((request) => request.path === '/api/auth/local')!;
    const logout = snapshot.requests.find((request) => request.path === '/api/auth/logout');
    expect(logout?.body).toEqual({ deviceId: (login.body as { deviceId: string }).deviceId });
    expect(
      snapshot.requests.filter((request) => request.path === '/api/auth/sessions').length,
    ).toBeGreaterThan(0);
    expect(snapshot.sessions.filter((session) => session.active)).toHaveLength(
      rejection === 'cleanup-failure' ? 1 : 0,
    );
    if (rejection === 'cleanup-failure') {
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).serverOutput)
        .toMatch(/native-logout[^\r\n]*unconfirmed/);
      const { serverOutput } = await adminBackend({ action: 'snapshot' });
      expect(serverOutput).not.toContain(ADMIN_CREDENTIALS.password);
      for (const session of snapshot.sessions)
        expect(serverOutput).not.toContain(session.refreshToken);
      for (const request of snapshot.requests)
        if (request.headers.authorization)
          expect(serverOutput).not.toContain(request.headers.authorization.slice(7));
    }
  });
}

test('expired access refreshes through SvelteKit; revoked refresh clears credentials but preserves unrelated data', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  await loginAdmin(page);
  await page.evaluate(() => localStorage.setItem('unrelated-public-draft', 'keep-me'));
  await adminBackend({ action: 'expire-access' });
  // Act
  await page.goto('/admin');
  // Assert
  await expect(page).toHaveURL(/\/admin$/);
  expect(
    (await adminBackend({ action: 'snapshot' })).requests.filter(
      (request) => request.path === '/api/auth/refresh' && request.status === 200,
    ),
  ).toHaveLength(1);
  await adminBackend({ action: 'expire-access' });
  await adminBackend({ action: 'revoke-refresh' });
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login$/);
  expect((await page.context().cookies()).filter((cookie) => cookie.httpOnly)).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('unrelated-public-draft'))).toBe('keep-me');
});

test('logout revokes only one of two real logins and repeated logout stays safe', async ({
  page,
  browser,
  baseURL,
  adminBackend,
}) => {
  // Arrange
  const otherContext = await browser.newContext({ baseURL });
  try {
    const otherPage = await otherContext.newPage();
    await loginAdmin(page);
    await loginAdmin(otherPage);
    const before = await adminBackend({ action: 'snapshot' });
    expect(new Set(before.sessions.map((session) => session.deviceId)).size).toBe(2);
    // Act
    const response = await page.request.post('/admin/logout', {
      headers: { Origin: baseURL! },
      maxRedirects: 0,
    });
    // Assert
    expect(response.status()).toBe(303);
    expect(response.headers().location).toBe('/admin/login');
    expect((await page.context().cookies()).filter((cookie) => cookie.httpOnly)).toEqual([]);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login$/);
    await adminBackend({ action: 'expire-access' });
    await otherPage.goto('/admin');
    await expect(otherPage).toHaveURL(/\/admin$/);
    const after = await adminBackend({ action: 'snapshot' });
    expect(after.sessions.filter((session) => session.active)).toHaveLength(1);
    expect(after.sessions.find((session) => session.active)?.deviceId).toBe(
      before.sessions[1].deviceId,
    );
    const logoutCount = after.requests.filter(
      (request) => request.path === '/api/auth/logout',
    ).length;
    expect((await page.request.post('/admin/logout', { headers: { Origin: baseURL! } })).ok()).toBe(
      true,
    );
    expect(
      (await adminBackend({ action: 'snapshot' })).requests.filter(
        (request) => request.path === '/api/auth/logout',
      ),
    ).toHaveLength(logoutCount);
  } finally {
    await otherContext.close();
  }
});

for (const outcome of [503, 'unconfirmed'] as const) {
  test(`logout ${outcome} clears frontend credentials and reports unconfirmed revocation`, async ({
    page,
    baseURL,
    adminBackend,
  }) => {
    // Arrange
    await loginAdmin(page);
    await adminBackend({ action: 'fail', failure: { stage: 'logout', outcome, once: true } });
    // Act
    const response = await page.request.post('/admin/logout', {
      headers: { Origin: baseURL! },
      maxRedirects: 0,
    });
    // Assert
    expect((await page.context().cookies()).filter((cookie) => cookie.httpOnly)).toEqual([]);
    expect(response.headers().location).toMatch(/logout=unconfirmed/);
    expect(
      (await adminBackend({ action: 'snapshot' })).sessions.filter((session) => session.active),
    ).toHaveLength(1);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login$/);
  });
}
