import { createRequire } from 'node:module';
import type { Locator, Page, Response } from '@playwright/test';
import {
  ADMIN_BACKEND_ORIGIN,
  createAdminScenario,
  type AdminSnapshot,
} from './fixtures/adminHttpBackend';
import { expect, loginAdmin, test } from './fixtures/adminTest';

const graceId = 'admin-booking-grace';
const linusId = 'admin-booking-linus';
const zoeId = 'admin-booking-zoe';
const sendPath = '/api/booking-confirmations/send-emails';
const confirmationPath = '/api/booking-confirmations';
const reconciliationExplanation =
  'Versandstatus bestätigt; daraus lässt sich kein bestimmter Zustellversuch ableiten.';

function deliveryScenario(): ReturnType<typeof createAdminScenario> {
  const scenario = createAdminScenario();
  scenario.config.time_zone = 'Asia/Tokyo';
  scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
  for (const [index, booking] of scenario.bookings.entries()) {
    if (booking.confirmation) continue;
    booking.confirmation = {
      id: 902 + index,
      documentId: `confirmation-${booking.documentId}`,
      assigned_time_slot: scenario.timeSlots[index - 1],
      assigned_team: null,
      confirmation_sent: false,
      assigned_time_slot_overwrite: null,
      additional_hint_text: null,
    };
  }
  return scenario;
}

function bookingRow(page: Page, name: string): Locator {
  return page.locator('.booking-list > div').filter({ has: page.getByText(name, { exact: true }) });
}

function resultContent(page: Page, name: string): Locator {
  return page.getByText(name, { exact: true }).locator('..');
}

async function expectUncertainBookings(page: Page, names: string[]): Promise<void> {
  await expect(
    page.locator('.mt-1.text-xs').filter({ hasText: /^Zustellung ungewiss$/ }),
  ).toHaveCount(names.length);
  for (const name of names)
    await expect(
      resultContent(page, name).getByText('Zustellung ungewiss', { exact: true }),
    ).toBeVisible();
}

function sendBodies(snapshot: AdminSnapshot): unknown[] {
  return snapshot.requests.filter(({ path }) => path === sendPath).map(({ body }) => body);
}

async function openCustomization(page: Page, names: string[]): Promise<void> {
  await loginAdmin(page);
  await page.goto('/admin/send-emails');
  await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(4);
  await page.clock.pauseAt(new Date('2030-11-16T18:01:00.000Z'));
  for (const name of names) await bookingRow(page, name).getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
}

async function reviewPreview(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(page.getByTestId('email-preview-subject')).toHaveText('Canonical Grace subject');
  await expect(
    page.getByTitle('HTML-E-Mail-Vorschau').contentFrame().getByText('Canonical Grace HTML'),
  ).toBeVisible();
}

async function reviewAndConfirm(page: Page): Promise<void> {
  await reviewPreview(page);
  await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' })).toBeVisible();
}

async function approveInitialSend(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Jetzt versenden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'E-Mails wirklich versenden?' })).toBeVisible();
  await page.getByRole('button', { name: 'E-Mails versenden', exact: true }).last().click();
}

async function attemptOrdinaryApproval(page: Page): Promise<void> {
  for (const ordinaryApproval of [
    page.getByRole('button', { name: 'Jetzt versenden', exact: true }),
    page.getByRole('button', { name: 'E-Mails versenden', exact: true }),
  ]) {
    await expect(ordinaryApproval).toBeVisible();
    if (await ordinaryApproval.isEnabled()) {
      await ordinaryApproval.click();
      if (await page.getByRole('heading', { name: 'E-Mails wirklich versenden?' }).isVisible())
        await page.getByRole('button', { name: 'E-Mails versenden', exact: true }).last().click();
    }
  }
}

async function expectResults(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' })).toBeVisible();
}

async function reviewRetainedResults(page: Page): Promise<void> {
  await reviewPreview(page);
  const returnToResults = page.getByRole('button', { name: 'Zurück zu Ergebnissen', exact: true });
  await expect(returnToResults).toBeEnabled();
  await returnToResults.click();
  await expectResults(page);
  await page.getByTestId('email-wizard-progress').getByRole('button').nth(3).click();
  await expect(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' })).toBeVisible();
}

async function expectSentBookings(page: Page, names: string[]): Promise<void> {
  await page
    .getByRole('combobox', { name: 'Filtern nach Status', exact: true })
    .selectOption('sent');
  await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(names.length);
  for (const name of names) {
    const row = bookingRow(page, name);
    await expect(row.getByText('Bereits gesendet', { exact: true })).toBeVisible();
    await expect(row.getByRole('checkbox')).toBeDisabled();
    await expect(row.getByRole('checkbox')).not.toBeChecked();
  }
  await page.getByRole('button', { name: 'Alle sichtbaren auswählen', exact: true }).click();
  await expect(page.locator('.booking-list input:checked')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
}

async function expectSentSelection(page: Page, names: string[]): Promise<void> {
  await page.getByRole('button', { name: 'Neue E-Mails versenden', exact: true }).click();
  await expectSentBookings(page, names);
}

async function assignExternalConfirmation(
  snapshot: AdminSnapshot,
  slotId: string,
): Promise<string> {
  const authorization = snapshot.requests.find(
    ({ path }) => path === `${confirmationPath}/preview-email`,
  )!.headers.authorization!;
  const assignment = await fetch(`${ADMIN_BACKEND_ORIGIN}${confirmationPath}`, {
    method: 'POST',
    headers: { Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: { booking: graceId, assigned_time_slot: slotId } }),
  });
  expect(assignment.status).toBe(201);
  const confirmationDocumentId = (await assignment.json()).data.documentId as string;
  expect(confirmationDocumentId).toEqual(expect.any(String));
  expect(confirmationDocumentId).not.toBe('');
  return confirmationDocumentId;
}

async function checkSentStatus(page: Page, trigger: 'manual' | 'online'): Promise<Response> {
  const checked = page.waitForResponse(
    (response) => new URL(response.url()).search === '?/reconcileSentStatus',
  );
  if (trigger === 'manual') {
    await page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }).click();
  } else {
    await page.context().setOffline(true);
    await page.context().setOffline(false);
  }
  return checked;
}

test.describe('Admin confirmation delivery recovery', () => {
  test.use({ timezoneId: 'Asia/Tokyo' });

  for (const transition of ['Reset', 'DeselectReselect', 'Customization'] as const) {
    test(`SendEmails_${transition}AfterUncertainty_Expect_RetainedActionableRiskBeforeResend`, async ({
      page,
      adminBackend,
    }) => {
      // Arrange
      const scenario = deliveryScenario();
      scenario.sendResults[graceId] = {
        success: false,
        error: 'SMTP accepted; sent flag persistence failed',
        deliveryUncertain: true,
      };
      await adminBackend({ action: 'reset', scenario });
      await openCustomization(page, ['Grace Bravo']);
      await reviewAndConfirm(page);
      await approveInitialSend(page);
      await expectResults(page);
      await expect(resultContent(page, 'Grace Bravo')).toContainText('Zustellung ungewiss');
      const firstAttempt = await adminBackend({ action: 'snapshot' });
      // Act
      if (transition === 'Reset') {
        await page.getByRole('button', { name: 'Neue E-Mails versenden', exact: true }).click();
        await bookingRow(page, 'Grace Bravo').getByRole('checkbox').check();
      } else if (transition === 'DeselectReselect') {
        await page.getByTestId('email-wizard-progress').getByRole('button').nth(0).click();
        const checkbox = bookingRow(page, 'Grace Bravo').getByRole('checkbox');
        await checkbox.uncheck();
        await expect(checkbox).not.toBeChecked();
        await checkbox.check();
      } else {
        await page.getByTestId('email-wizard-progress').getByRole('button').nth(1).click();
      }
      if (transition !== 'Customization')
        await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      if (transition === 'Customization')
        await page
          .getByTestId(`additional-hint-textarea-${graceId}`)
          .fill('Updated after uncertain delivery');
      await reviewRetainedResults(page);
      // Assert
      await expectUncertainBookings(page, ['Grace Bravo']);
      await expect(
        page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }),
      ).toBeEnabled();
      const resend = page.getByRole('button', {
        name: 'Ungeklärte E-Mails erneut versenden (1)',
        exact: true,
      });
      await expect(resend).toBeEnabled();
      await attemptOrdinaryApproval(page);
      expect(sendBodies(await adminBackend({ action: 'snapshot' }))).toEqual(
        sendBodies(firstAttempt),
      );
      await checkSentStatus(page, 'manual');
      await expectUncertainBookings(page, ['Grace Bravo']);
      expect(sendBodies(await adminBackend({ action: 'snapshot' }))).toEqual(
        sendBodies(firstAttempt),
      );
      await resend.click();
      const dialog = page.getByRole('dialog', { name: 'Risiko doppelter Zustellung', exact: true });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      await expect(dialog).toBeHidden();
      expect(sendBodies(await adminBackend({ action: 'snapshot' }))).toEqual(
        sendBodies(firstAttempt),
      );
      await adminBackend({ action: 'send-result', bookingId: graceId, result: { success: true } });
      // Act
      await resend.click();
      await dialog
        .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
        .click();
      // Assert
      await expectResults(page);
      await expect(resultContent(page, 'Grace Bravo')).toContainText('E-Mail versendet');
      const resent = await adminBackend({ action: 'snapshot' });
      expect(sendBodies(resent)).toEqual([
        { bookingIds: [graceId], customizations: {}, timeZone: 'Asia/Tokyo' },
        {
          bookingIds: [graceId],
          customizations: transition === 'Customization' ? { [graceId]: {} } : {},
          timeZone: 'Asia/Tokyo',
        },
      ]);
      expect(resent.deliveries.map(({ bookingId }) => bookingId)).toEqual([graceId, graceId]);
      if (transition === 'Customization') {
        expect(resent.deliveries[1].customization.additional_hint_text).toBe(
          'Updated after uncertain delivery',
        );
        expect(
          resent.requests.filter(({ path }) => path === confirmationPath).map(({ body }) => body),
        ).toEqual([
          { data: { booking: graceId, additional_hint_text: 'Updated after uncertain delivery' } },
        ]);
      }
    });
  }

  test('SendEmails_ReselectedMixedBatch_Expect_NormalApprovalExcludesUnknownUntilSeparateRiskApproval', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = deliveryScenario();
    scenario.sendResults[graceId] = {
      success: false,
      error: 'Transport invoked then rejected',
      deliveryUncertain: true,
    };
    await adminBackend({ action: 'reset', scenario });
    await openCustomization(page, ['Grace Bravo']);
    await reviewAndConfirm(page);
    await approveInitialSend(page);
    await expectResults(page);
    await expect(resultContent(page, 'Grace Bravo')).toContainText('Zustellung ungewiss');
    await page.getByRole('button', { name: 'Neue E-Mails versenden', exact: true }).click();
    await bookingRow(page, 'Grace Bravo').getByRole('checkbox').check();
    await bookingRow(page, 'Zoe Delta').getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await reviewAndConfirm(page);
    await expect(
      page.getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true }),
    ).toBeEnabled();
    // Act
    await approveInitialSend(page);
    // Assert
    await expectResults(page);
    await expect(resultContent(page, 'Grace Bravo')).toContainText('Zustellung ungewiss');
    await expect(resultContent(page, 'Zoe Delta')).toContainText('E-Mail versendet');
    const ordinary = await adminBackend({ action: 'snapshot' });
    expect(sendBodies(ordinary)).toEqual([
      { bookingIds: [graceId], customizations: {}, timeZone: 'Asia/Tokyo' },
      { bookingIds: [zoeId], customizations: {}, timeZone: 'Asia/Tokyo' },
    ]);
    expect(ordinary.deliveries.map(({ bookingId }) => bookingId)).toEqual([graceId, zoeId]);
    await adminBackend({ action: 'send-result', bookingId: graceId, result: { success: true } });
    await page
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Risiko doppelter Zustellung', exact: true });
    await expect(dialog).toBeVisible();
    // Act
    await dialog
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
      .click();
    // Assert
    await expect(resultContent(page, 'Grace Bravo')).toContainText('E-Mail versendet');
    await expect(resultContent(page, 'Zoe Delta')).toContainText('E-Mail versendet');
    const resent = await adminBackend({ action: 'snapshot' });
    expect(sendBodies(resent)).toEqual([
      ...sendBodies(ordinary),
      { bookingIds: [graceId], customizations: {}, timeZone: 'Asia/Tokyo' },
    ]);
    expect(resent.deliveries.map(({ bookingId }) => bookingId)).toEqual([graceId, zoeId, graceId]);
  });

  test('ReconcileSentStatus_ExternalConfirmationCreatedAfterUnknown_Expect_ExistingIdentityAndCanonicalSentSelectionWithoutReload', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = createAdminScenario();
    scenario.config.time_zone = 'Asia/Tokyo';
    scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
    await adminBackend({ action: 'reset', scenario });
    await openCustomization(page, ['Grace Bravo']);
    await reviewAndConfirm(page);
    await adminBackend({
      action: 'fail',
      failure: { stage: 'send-emails', outcome: 'disconnect', once: true },
    });
    await approveInitialSend(page);
    await expectResults(page);
    await expect(resultContent(page, 'Grace Bravo')).toContainText('Zustellung ungewiss');
    const unknown = await adminBackend({ action: 'snapshot' });
    expect(unknown.bookings[1].confirmation).toBeNull();
    expect(unknown.deliveries).toEqual([]);
    const authorization = unknown.requests.find(({ path }) => path === sendPath)!.headers
      .authorization!;
    const headers = { Authorization: authorization, 'Content-Type': 'application/json' };
    // Model another admin's completed assignment/delivery without refreshing this page's inventory.
    const confirmationDocumentId = await assignExternalConfirmation(
      unknown,
      scenario.timeSlots[0].documentId,
    );
    const externalSend = await fetch(`${ADMIN_BACKEND_ORIGIN}${sendPath}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ bookingIds: [graceId], customizations: {}, timeZone: 'Asia/Tokyo' }),
    });
    expect(externalSend.status).toBe(200);
    expect(await externalSend.json()).toEqual({ results: { [graceId]: { success: true } } });
    const persisted = await adminBackend({ action: 'snapshot' });
    expect(persisted.bookings[1].confirmation?.documentId).toBe(confirmationDocumentId);
    expect(persisted.bookings[1].confirmation?.confirmation_sent).toBe(true);
    const navigations: string[] = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) navigations.push(frame.url());
    });
    // Act
    const response = await checkSentStatus(page, 'manual');
    // Assert
    const action = await response.json();
    expect(action.type).toBe('success');
    // Reuse SvelteKit's pinned action serializer without another decoder or dependency.
    const kitDependencies = createRequire(import.meta.resolve('@sveltejs/kit'));
    const { parse } = await import(kitDependencies.resolve('devalue'));
    expect(parse(action.data)).toEqual({
      sentStatuses: { [graceId]: { confirmationSent: true, confirmationDocumentId } },
    });
    await expect(resultContent(page, 'Grace Bravo')).toContainText(reconciliationExplanation);
    const reconciled = await adminBackend({ action: 'snapshot' });
    expect(reconciled.bookings).toEqual(persisted.bookings);
    expect(reconciled.deliveries).toEqual(persisted.deliveries);
    expect(sendBodies(reconciled)).toEqual(sendBodies(persisted));
    const reconciliationTraffic = reconciled.requests.slice(persisted.requests.length);
    expect(reconciliationTraffic.filter(({ path }) => path === '/api/bookings')).toHaveLength(2);
    expect(
      reconciliationTraffic.every(
        ({ method, path }) => method === 'GET' && ['/api/users/me', '/api/bookings'].includes(path),
      ),
    ).toBe(true);
    await expectSentSelection(page, ['Ada Alpha', 'Grace Bravo']);
    await page
      .getByRole('combobox', { name: 'Filtern nach Status', exact: true })
      .selectOption('ready');
    await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(0);
    expect(navigations).toEqual([]);
    const afterSelection = await adminBackend({ action: 'snapshot' });
    expect(afterSelection.deliveries).toEqual(persisted.deliveries);
    expect(sendBodies(afterSelection)).toEqual(sendBodies(persisted));
  });

  test('SendEmails_RiskConfirmedResendRejectedBeforeTransport_Expect_StickyUncertaintyAndAnotherRiskApproval', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = deliveryScenario();
    scenario.sendResults[graceId] = {
      success: false,
      error: 'SMTP accepted; sent flag persistence failed',
      deliveryUncertain: true,
    };
    await adminBackend({ action: 'reset', scenario });
    await openCustomization(page, ['Grace Bravo', 'Zoe Delta']);
    await reviewAndConfirm(page);
    await approveInitialSend(page);
    await expectResults(page);
    await expectUncertainBookings(page, ['Grace Bravo']);
    await expect(resultContent(page, 'Zoe Delta')).toContainText('E-Mail versendet');
    const latestError = 'Assignment removed before transport. Assign a slot and preview again.';
    await adminBackend({
      action: 'send-result',
      bookingId: graceId,
      result: { success: false, error: latestError },
    });
    const resend = page.getByRole('button', {
      name: 'Ungeklärte E-Mails erneut versenden (1)',
      exact: true,
    });
    await resend.click();
    const dialog = page.getByRole('dialog', { name: 'Risiko doppelter Zustellung', exact: true });
    await expect(dialog).toBeVisible();
    // Act
    await dialog
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
      .click();
    // Assert
    await expect(dialog).toBeHidden();
    await expect(resultContent(page, 'Grace Bravo')).toContainText(latestError);
    await expectUncertainBookings(page, ['Grace Bravo']);
    await expect(resultContent(page, 'Zoe Delta')).toContainText('E-Mail versendet');
    await expect(
      page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }),
    ).toHaveCount(0);
    await expect(resend).toBeEnabled();
    const rejected = await adminBackend({ action: 'snapshot' });
    expect(sendBodies(rejected)).toEqual([
      { bookingIds: [graceId, zoeId], customizations: {}, timeZone: 'Asia/Tokyo' },
      { bookingIds: [graceId], customizations: {}, timeZone: 'Asia/Tokyo' },
    ]);
    expect(rejected.deliveries.map(({ bookingId }) => bookingId)).toEqual([graceId, zoeId]);
    expect(rejected.bookings[1].confirmation?.confirmation_sent).toBe(false);
    expect(rejected.bookings[3].confirmation?.confirmation_sent).toBe(true);
    await resend.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(sendBodies(await adminBackend({ action: 'snapshot' }))).toEqual(sendBodies(rejected));
    await adminBackend({ action: 'send-result', bookingId: graceId, result: { success: true } });
    // Act
    await resend.click();
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
      .click();
    // Assert
    await expect(resultContent(page, 'Grace Bravo')).toContainText('E-Mail versendet');
    await expect(resultContent(page, 'Zoe Delta')).toContainText('E-Mail versendet');
    await expectUncertainBookings(page, []);
    const recovered = await adminBackend({ action: 'snapshot' });
    expect(sendBodies(recovered)).toEqual([
      ...sendBodies(rejected),
      { bookingIds: [graceId], customizations: {}, timeZone: 'Asia/Tokyo' },
    ]);
    expect(recovered.deliveries.map(({ bookingId }) => bookingId)).toEqual([
      graceId,
      zoeId,
      graceId,
    ]);
  });

  test('SendEmails_ExternalAssignmentAndFailedIdentityRead_Expect_SuccessGuardAcrossResetReselectionUntilReadOnlyRecovery', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = createAdminScenario();
    scenario.config.time_zone = 'Asia/Tokyo';
    scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
    await adminBackend({ action: 'reset', scenario });
    await openCustomization(page, ['Grace Bravo']);
    await reviewAndConfirm(page);
    const stale = await adminBackend({ action: 'snapshot' });
    expect(stale.bookings[1].confirmation).toBeNull();
    const confirmationDocumentId = await assignExternalConfirmation(
      stale,
      scenario.timeSlots[0].documentId,
    );
    await adminBackend({
      action: 'fail',
      failure: { stage: 'bookings', outcome: 503, once: true },
    });
    // Act
    await approveInitialSend(page);
    // Assert
    await expectResults(page);
    await expect(resultContent(page, 'Grace Bravo')).toContainText('E-Mail versendet');
    const identityAlert = page
      .getByRole('alert')
      .filter({ has: page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }) });
    await expect(identityAlert).toBeVisible();
    const acknowledged = await adminBackend({ action: 'snapshot' });
    expect(
      acknowledged.requests
        .slice(stale.requests.length)
        .filter(({ path }) => path === '/api/bookings')
        .map(({ status }) => status),
    ).toEqual([503]);
    expect(sendBodies(acknowledged)).toEqual([
      { bookingIds: [graceId], customizations: {}, timeZone: 'Asia/Tokyo' },
    ]);
    expect(acknowledged.deliveries.map(({ bookingId }) => bookingId)).toEqual([graceId]);
    expect(acknowledged.bookings[1].confirmation?.documentId).toBe(confirmationDocumentId);
    expect(acknowledged.bookings[1].confirmation?.confirmation_sent).toBe(true);
    // Act
    await page.getByRole('button', { name: 'Neue E-Mails versenden', exact: true }).click();
    // Assert
    await expect(identityAlert).toBeVisible();
    await expect(
      identityAlert.getByRole('button', { name: 'Versandstatus prüfen', exact: true }),
    ).toBeEnabled();
    const grace = bookingRow(page, 'Grace Bravo').getByRole('checkbox');
    await expect(grace).not.toBeChecked();
    // Act
    await grace.check();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await reviewRetainedResults(page);
    await attemptOrdinaryApproval(page);
    // Assert
    await expect(identityAlert).toBeVisible();
    const protectedSuccess = await adminBackend({ action: 'snapshot' });
    expect(sendBodies(protectedSuccess)).toEqual(sendBodies(acknowledged));
    expect(protectedSuccess.deliveries).toEqual(acknowledged.deliveries);
    await expect(
      page.getByRole('button', { name: /Ungeklärte E-Mails erneut versenden/ }),
    ).toHaveCount(0);
    // Act
    await checkSentStatus(page, 'manual');
    await expect(identityAlert).toBeHidden();
    await page.getByTestId('email-wizard-progress').getByRole('button').nth(0).click();
    const graceCheckbox = bookingRow(page, 'Grace Bravo').getByRole('checkbox');
    await expect(graceCheckbox).toBeChecked();
    await expect(graceCheckbox).toBeDisabled();
    await page.getByRole('button', { name: 'Auswahl aufheben', exact: true }).click();
    // Assert
    await expectSentBookings(page, ['Ada Alpha', 'Grace Bravo']);
    const recovered = await adminBackend({ action: 'snapshot' });
    expect(sendBodies(recovered)).toEqual(sendBodies(acknowledged));
    expect(recovered.deliveries).toEqual(acknowledged.deliveries);
    expect(recovered.bookings).toEqual(acknowledged.bookings);
    const recoveryTraffic = recovered.requests.slice(protectedSuccess.requests.length);
    expect(recoveryTraffic.filter(({ path }) => path === '/api/bookings')).toHaveLength(2);
    expect(
      recoveryTraffic.every(
        ({ method, path }) => method === 'GET' && ['/api/users/me', '/api/bookings'].includes(path),
      ),
    ).toBe(true);
  });

  test('SendEmails_PartialFailureAndOrdinaryRetry_Expect_PreservedSuccessAndCurrentSentFiltersAfterCustomizationAck', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = deliveryScenario();
    scenario.sendResults[graceId] = { success: false, error: 'Template could not be rendered' };
    scenario.sendResults[linusId] = {
      success: false,
      error: 'Transport invoked then rejected',
      deliveryUncertain: true,
    };
    await adminBackend({ action: 'reset', scenario });
    await openCustomization(page, ['Grace Bravo', 'Linus Charlie', 'Zoe Delta']);
    await page.getByTestId(`additional-hint-textarea-${graceId}`).fill('Reviewed saved hint');
    // Act
    await reviewAndConfirm(page);
    await approveInitialSend(page);
    // Assert
    await expectResults(page);
    await expect(resultContent(page, 'Grace Bravo')).toContainText(
      'Template could not be rendered',
    );
    await expect(resultContent(page, 'Zoe Delta')).toContainText('E-Mail versendet');
    await expect(resultContent(page, 'Linus Charlie')).toContainText('Zustellung ungewiss');
    await expectUncertainBookings(page, ['Linus Charlie']);
    const partial = await adminBackend({ action: 'snapshot' });
    expect(partial.bookings[1].confirmation?.additional_hint_text).toBe('Reviewed saved hint');
    expect(partial.bookings[1].confirmation?.confirmation_sent).toBe(false);
    expect(partial.bookings[3].confirmation?.confirmation_sent).toBe(true);
    expect(
      partial.requests.filter(({ path }) => path === confirmationPath).map(({ body }) => body),
    ).toEqual([{ data: { booking: graceId, additional_hint_text: 'Reviewed saved hint' } }]);
    expect(partial.deliveries.map(({ bookingId }) => bookingId)).toEqual([linusId, zoeId]);
    await adminBackend({ action: 'send-result', bookingId: graceId, result: { success: true } });
    // Act
    await page
      .getByRole('button', { name: 'Fehlgeschlagene E-Mails erneut versenden (1)', exact: true })
      .click();
    // Assert
    await expect(resultContent(page, 'Grace Bravo')).toContainText('E-Mail versendet');
    await expect(resultContent(page, 'Zoe Delta')).toContainText('E-Mail versendet');
    await expect(resultContent(page, 'Linus Charlie')).toContainText('Zustellung ungewiss');
    await expect(
      page.getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }),
    ).toHaveCount(0);
    const final = await adminBackend({ action: 'snapshot' });
    expect(sendBodies(final)).toEqual([
      {
        bookingIds: [graceId, linusId, zoeId],
        customizations: { [graceId]: {} },
        timeZone: 'Asia/Tokyo',
      },
      { bookingIds: [graceId], customizations: { [graceId]: {} }, timeZone: 'Asia/Tokyo' },
    ]);
    expect(final.deliveries.map(({ bookingId, timeZone }) => ({ bookingId, timeZone }))).toEqual([
      { bookingId: linusId, timeZone: 'Asia/Tokyo' },
      { bookingId: zoeId, timeZone: 'Asia/Tokyo' },
      { bookingId: graceId, timeZone: 'Asia/Tokyo' },
    ]);
    expect(final.deliveries[2].customization.additional_hint_text).toBe('Reviewed saved hint');
    await expectSentSelection(page, ['Ada Alpha', 'Grace Bravo', 'Zoe Delta']);
    await page
      .getByRole('combobox', { name: 'Filtern nach Status', exact: true })
      .selectOption('ready');
    await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(1);
    await expect(bookingRow(page, 'Linus Charlie').getByRole('checkbox')).toBeEnabled();
    expect(sendBodies(await adminBackend({ action: 'snapshot' }))).toEqual(sendBodies(final));
  });

  for (const [outcome, trigger] of [
    ['disconnect-after-dispatch', 'manual'],
    ['disconnect-after-dispatch', 'online'],
    ['malformed-after-dispatch', 'manual'],
  ] as const) {
    test(`SendEmails_${outcome}And${trigger}Check_Expect_ActualDispatchThenReadOnlyReconciliation`, async ({
      page,
      adminBackend,
    }) => {
      // Arrange
      await adminBackend({ action: 'reset', scenario: deliveryScenario() });
      await openCustomization(page, ['Grace Bravo', 'Zoe Delta']);
      await reviewAndConfirm(page);
      await adminBackend({
        action: 'fail',
        failure: { stage: 'send-emails', outcome, once: true },
      });
      // Act
      await approveInitialSend(page);
      // Assert
      await expectResults(page);
      await expectUncertainBookings(page, ['Grace Bravo', 'Zoe Delta']);
      await expect(
        page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }),
      ).toHaveCount(0);
      const dispatched = await adminBackend({ action: 'snapshot' });
      expect(dispatched.deliveries.map(({ bookingId }) => bookingId)).toEqual([graceId, zoeId]);
      expect(dispatched.bookings[1].confirmation?.confirmation_sent).toBe(true);
      expect(dispatched.bookings[3].confirmation?.confirmation_sent).toBe(true);
      const beforeReadCount = dispatched.requests.length;
      const actionRequests: Array<{ query: string; body: string }> = [];
      page.on('request', (request) => {
        if (request.method() === 'POST')
          actionRequests.push({
            query: new URL(request.url()).search,
            body: request.postData() ?? '',
          });
      });
      // Act
      await checkSentStatus(page, trigger);
      // Assert
      await expectUncertainBookings(page, []);
      await expect(page.getByText(reconciliationExplanation, { exact: true })).toHaveCount(2);
      await expect(
        page.getByRole('button', { name: /Ungeklärte E-Mails erneut versenden/ }),
      ).toHaveCount(0);
      const reconciled = await adminBackend({ action: 'snapshot' });
      expect(reconciled.deliveries).toEqual(dispatched.deliveries);
      expect(reconciled.bookings).toEqual(dispatched.bookings);
      expect(sendBodies(reconciled)).toEqual(sendBodies(dispatched));
      const newTraffic = reconciled.requests.slice(beforeReadCount);
      expect(newTraffic.filter(({ path }) => path === '/api/bookings')).toHaveLength(2);
      expect(
        newTraffic.every(
          ({ method, path }) =>
            method === 'GET' && ['/api/users/me', '/api/bookings'].includes(path),
        ),
      ).toBe(true);
      expect(actionRequests).toHaveLength(1);
      expect(actionRequests[0].query).toBe('?/reconcileSentStatus');
      expect(actionRequests[0].body).toContain('bookingIds');
      expect(actionRequests[0].body).toContain(graceId);
      expect(actionRequests[0].body).toContain(zoeId);
      await expectSentSelection(page, ['Ada Alpha', 'Grace Bravo', 'Zoe Delta']);
    });
  }

  test('SendEmails_PartialReconciliationDuringRiskDialog_Expect_OnlyCurrentUnresolvedSubsetResent', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = deliveryScenario();
    scenario.sendResults[linusId] = {
      success: false,
      error: 'SMTP accepted; sent flag persistence failed',
      deliveryUncertain: true,
    };
    await adminBackend({ action: 'reset', scenario });
    await openCustomization(page, ['Grace Bravo', 'Linus Charlie']);
    await reviewAndConfirm(page);
    await adminBackend({
      action: 'fail',
      failure: { stage: 'send-emails', outcome: 'disconnect-after-dispatch', once: true },
    });
    await approveInitialSend(page);
    await expectResults(page);
    await expectUncertainBookings(page, ['Grace Bravo', 'Linus Charlie']);
    const dispatched = await adminBackend({ action: 'snapshot' });
    expect(dispatched.bookings[1].confirmation?.confirmation_sent).toBe(true);
    expect(dispatched.bookings[2].confirmation?.confirmation_sent).toBe(false);
    await page
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (2)', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Risiko doppelter Zustellung', exact: true });
    await expect(dialog).toBeVisible();
    // Act
    await checkSentStatus(page, 'online');
    // Assert
    await expect(resultContent(page, 'Grace Bravo')).toContainText(reconciliationExplanation);
    await expect(resultContent(page, 'Linus Charlie')).toContainText('Zustellung ungewiss');
    expect(sendBodies(await adminBackend({ action: 'snapshot' }))).toEqual(sendBodies(dispatched));
    await adminBackend({ action: 'send-result', bookingId: linusId, result: { success: true } });
    // Act
    await dialog
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
      .click();
    // Assert
    await expect(dialog).toBeHidden();
    await expect(resultContent(page, 'Linus Charlie')).toContainText('E-Mail versendet');
    await expect(resultContent(page, 'Grace Bravo')).toContainText(reconciliationExplanation);
    const resent = await adminBackend({ action: 'snapshot' });
    expect(sendBodies(resent)).toEqual([
      { bookingIds: [graceId, linusId], customizations: {}, timeZone: 'Asia/Tokyo' },
      { bookingIds: [linusId], customizations: {}, timeZone: 'Asia/Tokyo' },
    ]);
    expect(resent.deliveries.map(({ bookingId }) => bookingId)).toEqual([
      graceId,
      linusId,
      linusId,
    ]);
  });

  for (const status of ['false', 'unavailable'] as const) {
    test(`SendEmails_UncertainAnd${status}Status_Expect_SeparateDuplicateRiskApprovalOnlyForUnresolved`, async ({
      page,
      adminBackend,
    }) => {
      // Arrange
      const scenario = deliveryScenario();
      scenario.sendResults[graceId] = {
        success: false,
        error: 'Transport invoked then rejected',
        deliveryUncertain: true,
      };
      scenario.sendResults[linusId] = {
        success: false,
        error: 'SMTP accepted; sent flag persistence failed',
        deliveryUncertain: true,
      };
      await adminBackend({ action: 'reset', scenario });
      await openCustomization(page, ['Grace Bravo', 'Linus Charlie', 'Zoe Delta']);
      await reviewAndConfirm(page);
      await approveInitialSend(page);
      await expectResults(page);
      await expectUncertainBookings(page, ['Grace Bravo', 'Linus Charlie']);
      await expect(resultContent(page, 'Zoe Delta')).toContainText('E-Mail versendet');
      if (status === 'unavailable')
        await adminBackend({
          action: 'fail',
          failure: { stage: 'bookings', outcome: 503, once: true },
        });
      const before = await adminBackend({ action: 'snapshot' });
      // Act
      await checkSentStatus(page, 'manual');
      // Assert
      await expectUncertainBookings(page, ['Grace Bravo', 'Linus Charlie']);
      await expect(
        page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }),
      ).toHaveCount(0);
      const checked = await adminBackend({ action: 'snapshot' });
      expect(checked.deliveries).toEqual(before.deliveries);
      expect(checked.bookings).toEqual(before.bookings);
      expect(sendBodies(checked)).toEqual(sendBodies(before));
      const resend = page.getByRole('button', {
        name: 'Ungeklärte E-Mails erneut versenden (2)',
        exact: true,
      });
      await resend.click();
      const dialog = page.getByRole('dialog', { name: 'Risiko doppelter Zustellung', exact: true });
      await expect(dialog).toBeVisible();
      expect(
        await dialog.evaluate(
          (element) => element instanceof HTMLDialogElement && element.matches(':modal'),
        ),
      ).toBe(true);
      await expect(page.getByRole('heading', { name: 'E-Mails wirklich versenden?' })).toHaveCount(
        0,
      );
      await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      await expect(dialog).toBeHidden();
      expect(sendBodies(await adminBackend({ action: 'snapshot' }))).toEqual(sendBodies(before));
      await adminBackend({ action: 'send-result', bookingId: graceId, result: { success: true } });
      await adminBackend({ action: 'send-result', bookingId: linusId, result: { success: true } });
      // Act
      await resend.click();
      await dialog
        .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
        .click();
      // Assert
      await expect(dialog).toBeHidden();
      await expectUncertainBookings(page, []);
      for (const name of ['Grace Bravo', 'Linus Charlie', 'Zoe Delta'])
        await expect(resultContent(page, name)).toContainText('E-Mail versendet');
      const resent = await adminBackend({ action: 'snapshot' });
      expect(sendBodies(resent)).toEqual([
        { bookingIds: [graceId, linusId, zoeId], customizations: {}, timeZone: 'Asia/Tokyo' },
        { bookingIds: [graceId, linusId], customizations: {}, timeZone: 'Asia/Tokyo' },
      ]);
      expect(resent.deliveries.map(({ bookingId }) => bookingId)).toEqual([
        graceId,
        linusId,
        zoeId,
        graceId,
        linusId,
      ]);
      await expectSentSelection(page, ['Ada Alpha', 'Grace Bravo', 'Linus Charlie', 'Zoe Delta']);
    });
  }

  test('SendEmails_CancelThenHeldDispatch_Expect_NoCancelledSendAndNoRepeatedPendingSend', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    await adminBackend({ action: 'reset', scenario: deliveryScenario() });
    await openCustomization(page, ['Grace Bravo']);
    await reviewAndConfirm(page);
    // Act
    await page.getByRole('button', { name: 'Jetzt versenden', exact: true }).click();
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    // Assert
    expect(sendBodies(await adminBackend({ action: 'snapshot' }))).toEqual([]);
    await adminBackend({ action: 'hold-send' });
    await approveInitialSend(page);
    await expect.poll(async () => (await adminBackend({ action: 'snapshot' })).heldSends).toBe(1);
    try {
      await expect(
        page.getByRole('button', { name: 'Wird versendet...', exact: true }),
      ).toBeDisabled();
      for (const button of await page
        .getByTestId('email-wizard-progress')
        .getByRole('button')
        .all())
        await expect(button).toBeDisabled();
      await page.keyboard.press('Enter');
      const held = await adminBackend({ action: 'snapshot' });
      expect(sendBodies(held)).toHaveLength(1);
      expect(held.deliveries.map(({ bookingId }) => bookingId)).toEqual([graceId]);
    } finally {
      await adminBackend({ action: 'release-send' });
    }
    await expectResults(page);
    await expect(resultContent(page, 'Grace Bravo')).toContainText('E-Mail versendet');
    const settled = await adminBackend({ action: 'snapshot' });
    expect(sendBodies(settled)).toEqual([
      { bookingIds: [graceId], customizations: {}, timeZone: 'Asia/Tokyo' },
    ]);
    expect(settled.deliveries.map(({ bookingId }) => bookingId)).toEqual([graceId]);
  });

  for (const rejection of ['missing-session', 'expired-session', 'forbidden'] as const) {
    test(`ProtectedDeliveryActions_${rejection}_Expect_AuthenticationBeforeParsingAndNoDispatchOrBookingRead`, async ({
      page,
      baseURL,
      adminBackend,
    }) => {
      // Arrange
      const before = await adminBackend({ action: 'snapshot' });
      for (const action of ['sendEmails', 'reconcileSentStatus']) {
        if (rejection === 'expired-session') {
          await loginAdmin(page);
          await adminBackend({ action: 'expire-access' });
          await adminBackend({ action: 'revoke-refresh' });
        }
        if (rejection === 'forbidden') {
          await adminBackend({ action: 'role', role: 'admin' });
          await loginAdmin(page);
          await adminBackend({ action: 'role', role: 'authenticated' });
        }
        const beforeAction = await adminBackend({ action: 'snapshot' });
        // Act
        const response = await page.request.post(`/admin/send-emails?/${action}`, {
          headers: { Origin: baseURL!, Accept: 'application/json', 'Content-Type': 'text/plain' },
          data: 'Malformed protected input must not be parsed before authentication',
        });
        // Assert
        expect(await response.json()).toMatchObject({
          type: 'failure',
          status: rejection === 'forbidden' ? 403 : 401,
        });
        const afterAction = await adminBackend({ action: 'snapshot' });
        expect(afterAction.requests.filter(({ path }) => path === '/api/bookings')).toEqual(
          beforeAction.requests.filter(({ path }) => path === '/api/bookings'),
        );
        if (rejection === 'expired-session') {
          const restoration = afterAction.requests.slice(beforeAction.requests.length);
          expect(
            restoration.filter(({ path }) => path === '/api/users/me').map(({ status }) => status),
          ).toEqual([401]);
          expect(
            restoration
              .filter(({ path }) => path === '/api/auth/refresh')
              .map(({ status }) => status),
          ).toEqual([401]);
        }
      }
      const after = await adminBackend({ action: 'snapshot' });
      expect(after.deliveries).toEqual([]);
      expect(sendBodies(after)).toEqual([]);
      expect(after.bookings).toEqual(before.bookings);
    });
  }
});
