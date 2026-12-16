import { ADMIN_CREDENTIALS } from './fixtures/adminHttpBackend';
import { expect, submitLogin, test } from './fixtures/adminTest';

test('login form retains branding, associated labels, native validation and keyboard submission', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  await page.goto('/admin/login');
  const identifier = page.getByLabel('E-Mail oder Benutzername');
  const password = page.getByLabel('Passwort', { exact: true });
  const submit = page.getByRole('button', { name: 'Anmelden', exact: true });
  // Act
  await identifier.fill('temporary@example.test');
  await identifier.clear();
  await password.fill('temporary');
  await password.clear();
  await submit.click();
  // Assert
  await expect(page).toHaveTitle('Admin-Anmeldung');
  await expect(page.getByRole('heading', { name: 'Admin-Anmeldung', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'KjG Admin', exact: true })).toBeVisible();
  await expect(page.locator('form')).toHaveAttribute('method', /post/i);
  await expect(identifier).toHaveAttribute('type', 'text');
  await expect(password).toHaveAttribute('type', 'password');
  await expect(identifier).toHaveAttribute('required', '');
  await expect(password).toHaveAttribute('required', '');
  await expect(identifier).toHaveValue('');
  await expect(password).toHaveValue('');
  await expect(submit).toBeEnabled();
  expect((await adminBackend({ action: 'snapshot' })).requests).toEqual([]);
  await identifier.focus();
  await page.keyboard.type(ADMIN_CREDENTIALS.identifier);
  await page.keyboard.press('Tab');
  await expect(password).toBeFocused();
  await page.keyboard.type(ADMIN_CREDENTIALS.password);
  await page.keyboard.press('Tab');
  await expect(submit).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/admin$/);
});

test('login retry from another site opens a dashboard that stays signed in after reload', async ({
  page,
  baseURL,
}) => {
  // Arrange
  const externalUrl = 'http://127.0.0.2/';
  await page.route(externalUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<a href="${new URL('/admin/login', baseURL)}">Admin portal</a>`,
    }),
  );
  await page.goto(externalUrl);
  await page.getByRole('link', { name: 'Admin portal' }).click();
  await expect(page).toHaveURL(/\/admin\/login$/);
  const password = page.getByLabel('Passwort', { exact: true });
  const submit = page.getByRole('button', { name: 'Anmelden', exact: true });
  await page.getByLabel('E-Mail oder Benutzername').fill(ADMIN_CREDENTIALS.identifier);
  await password.fill('wrong-password');
  await submit.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await password.fill(ADMIN_CREDENTIALS.password);

  // Capture the login UI at document exit, which client-side navigation would not trigger.
  await page.evaluate(() =>
    window.addEventListener(
      'pagehide',
      () => {
        const hasAlert = !!document.querySelector('[role="alert"]');
        const isSubmitting = !!document.querySelector('form button[type="submit"]:disabled');
        sessionStorage.setItem('login-exit-state', JSON.stringify({ hasAlert, isSubmitting }));
      },
      { once: true },
    ),
  );

  // Act
  await submit.click();
  await expect(page.getByTestId('deadline-summary')).toBeVisible();
  const loginExitState = await page.evaluate(() => sessionStorage.getItem('login-exit-state'));
  await page.reload();

  // Assert
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId('deadline-summary')).toBeVisible();
  expect(loginExitState).toBe(JSON.stringify({ hasAlert: false, isSubmitting: true }));
});

for (const failure of ['credentials', 'unavailable', 'disconnect'] as const) {
  test(`failed ${failure} login exposes an accessible error without credentials or a session`, async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    if (failure !== 'credentials')
      await adminBackend({
        action: 'fail',
        failure: {
          stage: 'login',
          outcome: failure === 'disconnect' ? 'disconnect' : 503,
          once: true,
        },
      });
    const credentials = {
      ...ADMIN_CREDENTIALS,
      password: failure === 'credentials' ? 'wrong-password' : ADMIN_CREDENTIALS.password,
    };
    // Act
    await submitLogin(page, credentials);
    // Assert
    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('alert')).not.toContainText(credentials.password);
    await expect(page.getByLabel('E-Mail oder Benutzername')).toHaveValue(credentials.identifier);
    expect((await page.context().cookies()).filter((cookie) => cookie.httpOnly)).toEqual([]);
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(snapshot.requests).toHaveLength(1);
    expect(snapshot.requests[0].path).toBe('/api/auth/local');
    expect(snapshot.requests[0].status).toBe(
      failure === 'credentials' ? 400 : failure === 'disconnect' ? 0 : 503,
    );
    expect(snapshot.sessions).toEqual([]);
  });
}
