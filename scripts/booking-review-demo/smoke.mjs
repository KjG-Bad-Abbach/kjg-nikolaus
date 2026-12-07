import assert from 'node:assert/strict';
import { readFile, mkdir, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { childEnvironment } from './runtime.mjs';
import { scenarioDates } from './seed.mjs';

const repository = resolve(import.meta.dirname, '../..');
const manifestPath = resolve(process.argv[2] ?? '');
const run = await realpath(resolve(manifestPath, '..'));
const runtimeRoot = await realpath(join(repository, '.reviews/booking-runs'));
assert.equal(resolve(run, '..'), runtimeRoot, 'Supply the private manifest of an owned review run');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
assert.equal(manifest.status, 'ready', 'Launcher must be ready and remain running');
assert.equal(manifest.runDirectory, run);
const require = createRequire(join(repository, 'frontend/package.json'));
process.env = childEnvironment(run, {
  ...(process.env.PLAYWRIGHT_BROWSERS_PATH && {
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
  }),
});
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');
const artifacts = join(run, 'logs', 'smoke');
await mkdir(artifacts, { mode: 0o700 });
const browser = await chromium.launch({
  headless: true,
  downloadsPath: join(run, 'tmp'),
  env: childEnvironment(run, {}),
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const actionTimeout_ms = 15000;
const blockedEditTimeout_ms = 500;
context.setDefaultTimeout(actionTimeout_ms);
const page = await context.newPage();
const unexpectedOrigins = new Set();
page.on('request', (request) => {
  const origin = new URL(request.url()).origin;
  if (!manifest.approvedOrigins.includes(origin)) unexpectedOrigins.add(origin);
});
try {
  // Arrange
  const { frontendUrl, mailboxUrl, accounts } = manifest;
  const options = JSON.parse(await readFile(join(run, 'options.json'), 'utf8'));
  const expectedDates = scenarioDates(manifest.phase, options.now_ms);
  const configResponse = await context.request.get(`${manifest.backendUrl}/api/config`);
  const { data: config } = await configResponse.json();
  assert.equal(configResponse.status(), 200);
  for (const field of ['route_planning_deadline', 'final_deadline'])
    assert.equal(
      config[field],
      expectedDates[field],
      `Native persisted ${field} must match the selected phase`,
    );
  // Act
  if (manifest.phase === 'booking') {
    await page.goto(frontendUrl);
    await page.getByTestId('qa-intro-start').click();
    await page.getByTestId('qa-contact-submit').click();
    // Assert
    await expect(page.getByTestId('qa-contact-form')).toBeVisible();
    await expect(page.getByTestId('qa-email-verification')).not.toBeVisible();
    // Act
    for (const [field, value] of Object.entries({
      'first-name': 'Synthetic',
      'last-name': 'Smoke Parent',
      email: 'synthetic-smoke-parent@example.invalid',
      phone: '+49 123 456789',
    }))
      await page.getByTestId(`qa-contact-${field}`).fill(value);
    await page.getByTestId('qa-contact-submit').click();
    // Assert
    await expect(page.getByTestId('qa-email-verification')).toBeVisible();
    // Act
    await page.goto(mailboxUrl);
    const capture = page
      .locator('article')
      .filter({ hasText: 'synthetic-smoke-parent@example.invalid' });
    await expect(capture).toHaveCount(1);
    await capture.getByRole('link', { name: 'Open local synthetic booking' }).click();
    const personalUrl = page.url();
    await page.getByTestId('qa-step-address').click();
    for (const [field, value] of Object.entries({
      street: 'Synthetic Smoke Street',
      'house-number': '42',
      zip: '12345',
      place: 'Synthetic Town',
      'present-location': 'Synthetic parcels',
    }))
      await page.getByTestId(`qa-address-${field}`).fill(value);
    const persisted = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        /\/api\/bookings\//.test(response.url()) &&
        response.ok(),
    );
    await page.getByTestId('qa-address-submit').click();
    await persisted;
    await page.goto(personalUrl);
    await page.getByTestId('qa-step-address').click();
    // Assert
    await expect(page.getByTestId('qa-address-street')).toHaveValue('Synthetic Smoke Street');
    await page.screenshot({ path: join(artifacts, 'parent-persisted.png') });
    console.log(
      'PASS parent invalid submit → real create → captured native verification → personal link → persisted address',
    );
  } else {
    // Act
    const booking = manifest.bookings.find((item) => item.label === 'assigned-unsent');
    await page.goto(booking.url);
    await page.getByTestId('qa-step-address').click();
    const street = page.getByTestId('qa-address-street');
    const originalStreet = await street.inputValue();
    // Assert
    await expect(street).not.toBeEditable();
    await assert.rejects(
      street.fill('Rejected synthetic edit', { timeout: blockedEditTimeout_ms }),
    );
    // Act
    await page.reload();
    await page.getByTestId('qa-step-address').click();
    // Assert
    await expect(street).toHaveValue(originalStreet);
    // Act
    await page.getByTestId('qa-step-children').click();
    // Assert
    if (manifest.phase === 'closed')
      await expect(page.getByTestId('qa-child-name-0')).not.toBeEditable();
    else await expect(page.getByTestId('qa-child-name-0')).toBeEditable();
    console.log(
      `PASS native ${manifest.phase} cutoffs and blocked address edit leaves persistence unchanged`,
    );
  }
  // Arrange
  await context.clearCookies();
  const account = accounts.bookingAdmin;
  const ordinary = accounts.nonAdmin;
  const ordinaryLogin = await context.request.post(`${manifest.backendUrl}/api/auth/local`, {
    data: { ...ordinary, deviceId: 'synthetic-smoke-non-admin' },
  });
  const ordinaryTokens = await ordinaryLogin.json();
  // Assert
  assert.equal(ordinaryLogin.status(), 200, 'Non-admin synthetic credentials must be valid');
  assert.equal(ordinaryTokens.user.email, ordinary.identifier);
  // Act
  const forbidden = await context.request.get(`${manifest.backendUrl}/api/bookings`, {
    headers: { Authorization: `Bearer ${ordinaryTokens.jwt}` },
  });
  // Assert
  assert.equal(forbidden.status(), 403, 'Native non-admin booking inventory must be forbidden');
  console.log('PASS valid native non-admin credentials cannot access protected booking inventory');
  // Act
  await page.goto(manifest.adminUrl);
  await page.locator('[name="identifier"]').fill(account.identifier);
  await page.locator('[name="password"]').fill('synthetic-wrong-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  // Assert
  await expect(page.getByText('Anmeldung fehlgeschlagen.', { exact: false })).toBeVisible();
  // Act
  await page.locator('[name="password"]').fill(account.password);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  // Assert
  await expect(page).toHaveURL(`${frontendUrl}/admin`);
  await page.screenshot({ path: join(artifacts, 'admin-dashboard.png') });
  console.log('PASS native admin wrong/valid login and protected dashboard');
  if (manifest.phase === 'assignment') {
    // Act
    await page.goto(`${frontendUrl}/admin/send-emails`);
    const recipient = page.getByRole('checkbox', {
      name: 'Auswählen: Synthetic assigned-unsent',
      exact: true,
    });
    await recipient.check();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    // Assert
    await expect(page.getByTestId('email-preview-subject')).not.toBeEmpty();
    // Act
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await page.getByRole('button', { name: 'E-Mails versenden', exact: true }).click();
    const sendDialog = page.getByRole('dialog', {
      name: 'E-Mails wirklich versenden?',
      exact: true,
    });
    await expect(sendDialog).toBeVisible();
    await sendDialog.getByRole('button', { name: 'E-Mails versenden', exact: true }).click();
    // Assert
    await expect(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' })).toBeVisible();
    await page.screenshot({ path: join(artifacts, 'admin-send-result.png') });
    // Act
    await page.goto(mailboxUrl);
    // Assert
    const captures = page.locator('article').filter({ hasText: 'assigned-unsent@example.invalid' });
    await expect(captures).toHaveCount(2);
    await expect(
      captures.filter({ has: page.getByRole('heading', { name: /Buchungsbestätigung/ }) }),
    ).toHaveCount(1);
    // Act
    await page.goto(`${frontendUrl}/admin/send-emails`);
    const delivery = page.getByRole('group', { name: 'Versandstatus', exact: true });
    await delivery.getByRole('checkbox', { name: 'Versendet', exact: true }).check();
    await delivery.getByRole('checkbox', { name: 'Bereit zum Senden', exact: true }).uncheck();
    await delivery.getByRole('checkbox', { name: 'Nicht zugewiesen', exact: true }).uncheck();
    // Assert
    await expect(
      page.getByRole('row').filter({ has: recipient }).getByTestId('confirmed-sent'),
    ).toBeVisible();
    console.log('PASS native preview → confirmation send → local capture → persisted sent flag');
  }
  // Act
  await page.goto(`${frontendUrl}/admin`);
  await page.getByRole('button', { name: 'synthetic-bookingAdmin', exact: true }).click();
  await page.getByRole('button', { name: 'Abmelden', exact: true }).click();
  // Assert
  await expect(page).toHaveURL(/\/admin\/login$/);
  assert.deepEqual([...unexpectedOrigins], [], 'No external origins during smoke');
  console.log(`PASS ${manifest.phase} real-stack CLI smoke; NOT MCP persona assessment`);
} catch (error) {
  await page.screenshot({ path: join(artifacts, 'failure.png') });
  throw error;
} finally {
  await browser.close();
}
