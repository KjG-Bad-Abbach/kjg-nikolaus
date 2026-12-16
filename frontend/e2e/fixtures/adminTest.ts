import { expect, test as base, type Locator, type Page } from '@playwright/test';
import {
  ADMIN_BACKEND_ORIGIN,
  ADMIN_CREDENTIALS,
  ADMIN_FIXTURE_CONTROL,
  createAdminScenario,
  type AdminCommand,
  type AdminSnapshot,
} from './adminHttpBackend';
import { VISUAL_BASELINE_DATE } from './visual';

export async function controlAdminBackend(command: AdminCommand): Promise<AdminSnapshot> {
  const response = await fetch(`${ADMIN_BACKEND_ORIGIN}/__fixture`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Fixture-Control': ADMIN_FIXTURE_CONTROL,
    },
    body: JSON.stringify(command),
  });
  expect(response.status, 'Admin fixture control request').toBe(200);
  return response.json();
}

export async function submitLogin(
  page: Page,
  credentials: { identifier: string; password: string },
): Promise<void> {
  await page.goto('/admin/login');
  await page.getByLabel('E-Mail oder Benutzername').fill(credentials.identifier);
  await page.getByLabel('Passwort', { exact: true }).fill(credentials.password);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

export async function loginAdmin(page: Page): Promise<void> {
  await submitLogin(page, ADMIN_CREDENTIALS);
  await expect(page).toHaveURL(/\/admin$/);
}

export async function followInternalLink(page: Page, link: Locator): Promise<void> {
  await link.click({ noWaitAfter: true });
  // SvelteKit waits for a repaint (with a timer fallback) before intercepting internal links.
  const repaintDelay_ms = 100;
  await page.clock.runFor(repaintDelay_ms);
}

export const test = base.extend<{ adminBackend: typeof controlAdminBackend }>({
  adminBackend: [
    async ({ page, context }, use, testInfo) => {
      await controlAdminBackend({ action: 'reset', scenario: createAdminScenario() });
      await page.clock.install({ time: new Date(VISUAL_BASELINE_DATE) });
      const browserApiRequests: string[] = [];
      context.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/'))
          browserApiRequests.push(request.url());
      });
      try {
        await use(controlAdminBackend);
      } finally {
        const snapshot = await controlAdminBackend({ action: 'finish' });
        await testInfo.attach('admin-http-requests', {
          body: JSON.stringify(
            snapshot.requests.map(({ method, path, query, status }) => ({
              method,
              path,
              query,
              status,
            })),
            null,
            2,
          ),
          contentType: 'application/json',
        });
        expect(snapshot.violations, 'Unexpected admin HTTP traffic').toEqual([]);
        expect(browserApiRequests, 'Admin credentials must remain server-owned').toEqual([]);
      }
    },
    { auto: true },
  ],
});

export { expect };
