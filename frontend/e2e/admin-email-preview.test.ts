import type { Dialog, Page } from '@playwright/test';
import {
  ADMIN_BACKEND_ORIGIN,
  ADMIN_CREDENTIALS,
  ALTERNATE_ADMIN_CREDENTIALS,
  createAdminScenario,
  type AdminSnapshot,
} from './fixtures/adminHttpBackend';
import { controlAdminBackend, expect, loginAdmin, submitLogin, test } from './fixtures/adminTest';

const graceId = 'admin-booking-grace';
const zoeId = 'admin-booking-zoe';
const previewPath = '/api/booking-confirmations/preview-email';
const sendPath = '/api/booking-confirmations/send-emails';
const customizationPath = '/api/booking-confirmations';
const saveTurn_ms = 1;
const unfinishedEditWait_ms = 2000;
const draftPrefix = 'kjg:admin-customization:';
const graceDraftKey = `${draftPrefix}${JSON.stringify([41, graceId])}`;
const unsavedHint = 'Private unsaved hint\nSecond line';
const appointmentInput = '2024-12-06T19:30';
const appointmentTimestamp = '2024-12-06T18:30:00.000Z';
const failedGraceRequests = [
  {
    status: 503,
    body: { data: { booking: graceId, assigned_time_slot_overwrite: appointmentTimestamp } },
  },
  {
    status: 503,
    body: { data: { booking: graceId, additional_hint_text: unsavedHint } },
  },
];

async function readWorkflowStorage(page: Page): Promise<Record<string, string>> {
  return page.evaluate(
    (prefix) =>
      Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith(prefix))),
    draftPrefix,
  );
}

async function createFailedGraceDraft(
  page: Page,
  adminBackend: typeof controlAdminBackend,
): Promise<Record<string, string>> {
  await adminBackend({ action: 'reset', scenario: failedDraftScenario() });
  await openGraceCustomization(page);
  await adminBackend({
    action: 'fail',
    failure: { stage: 'assignment', outcome: 503, once: false },
  });
  const overwrite = page.getByTestId(`timeslot-overwrite-input-${graceId}`);
  const hint = page.getByTestId(`additional-hint-textarea-${graceId}`);
  await overwrite.fill(appointmentInput);
  await overwrite.blur();
  await page.clock.runFor(saveTurn_ms);
  await expect(page.getByTestId('autosave-error')).toBeVisible();
  await expect(overwrite).toBeDisabled();
  await expect(hint).toBeEditable();
  await hint.fill(unsavedHint);
  await hint.blur();
  await page.clock.runFor(saveTurn_ms);
  await expect(hint).toBeDisabled();
  await expect
    .poll(async () =>
      emailRequests(await adminBackend({ action: 'snapshot' }), customizationPath).map(
        ({ status, body }) => ({ status, body }),
      ),
    )
    .toEqual(failedGraceRequests);
  const stored = await readWorkflowStorage(page);
  expect(Object.keys(stored).sort()).toEqual([graceDraftKey, `${draftPrefix}owner`].sort());
  expect(JSON.parse(stored[graceDraftKey])).toEqual({
    schema: 1,
    userId: 41,
    bookingId: graceId,
    fields: {
      assigned_time_slot_overwrite: { value: appointmentTimestamp, version: expect.any(String) },
      additional_hint_text: { value: unsavedHint, version: expect.any(String) },
    },
  });
  await expect(page.getByTestId('autosave-error')).toBeVisible();
  return stored;
}

async function reopenGraceCustomization(
  page: Page,
  hint: string,
  overwrite: string,
): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' })).toBeVisible();
  await showAllEmailBookings(page);
  await selectBooking(page, 'Grace Bravo');
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(page.getByTestId(`additional-hint-textarea-${graceId}`)).toHaveValue(hint);
  await expect(page.getByTestId(`timeslot-overwrite-input-${graceId}`)).toHaveValue(overwrite);
  await expect(
    page.getByText('Ungespeicherte Anpassungsentwürfe wurden wiederhergestellt.', { exact: true }),
  ).toBeVisible();
}

function customizationScenario(): ReturnType<typeof createAdminScenario> {
  const scenario = createAdminScenario();
  // Editing needs a past deadline for both the browser's visual clock and the real server clock.
  scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
  return scenario;
}

function appointmentScenario(): ReturnType<typeof createAdminScenario> {
  const scenario = customizationScenario();
  scenario.bookings[1].confirmation = {
    id: 902,
    documentId: 'admin-confirmation-grace',
    assigned_time_slot: scenario.timeSlots[0],
    assigned_team: null,
    confirmation_sent: false,
    assigned_time_slot_overwrite: null,
    additional_hint_text: null,
  };
  return scenario;
}

function failedDraftScenario(): ReturnType<typeof createAdminScenario> {
  const scenario = appointmentScenario();
  // A saved override makes clearing a real edit rather than an unchanged null patch.
  scenario.bookings[1].confirmation!.assigned_time_slot_overwrite = '2024-12-05T18:30:00.000Z';
  return scenario;
}

function emailRequests(snapshot: AdminSnapshot, path: string): AdminSnapshot['requests'] {
  return snapshot.requests.filter((request) => request.path === path);
}

async function showAllEmailBookings(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' })).toBeVisible();
  await page.getByRole('button', { name: 'Alle Filter zurücksetzen' }).click();
  await page.getByRole('checkbox', { name: 'Termin ohne Team', exact: true }).check();
  await expect(page.getByRole('checkbox', { name: /^Auswählen:/ })).toHaveCount(4);
}

async function openEmailSelection(page: Page): Promise<void> {
  await loginAdmin(page);
  await page.goto('/admin/send-emails');
  await showAllEmailBookings(page);
}

async function selectBooking(page: Page, name: string): Promise<void> {
  await page.getByRole('checkbox', { name: `Auswählen: ${name}`, exact: true }).check();
}

async function openGraceCustomization(page: Page): Promise<void> {
  await openEmailSelection(page);
  await page.clock.pauseAt(new Date('2030-11-16T18:01:00.000Z'));
  await selectBooking(page, 'Grace Bravo');
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
}

async function enterPreview(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Schritt 3: Vorschau' })).toBeVisible();
}

async function expectCanonicalPreview(page: Page, name: string): Promise<void> {
  await expect(page.getByTestId('email-preview-subject')).toHaveText(`Canonical ${name} subject`);
  await expect(page.getByTestId('email-preview-text')).toHaveText(`Canonical ${name} plain text`);
  await expect(
    page.getByTitle('HTML-E-Mail-Vorschau').contentFrame().getByText(`Canonical ${name} HTML`),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /^(Weiter|Zurück zu Ergebnissen)$/ }),
  ).toBeEnabled();
}

async function changeReportedZone(page: Page, timeZone: string): Promise<void> {
  await page.evaluate((zone) => {
    const withReportedZone = (formatter: Intl.DateTimeFormat): Intl.DateTimeFormat => {
      const resolvedOptions = formatter.resolvedOptions.bind(formatter);
      formatter.resolvedOptions = () => ({ ...resolvedOptions(), timeZone: zone });
      return formatter;
    };
    // Playwright's installed clock wraps Intl and returns native formatter instances.
    Intl.DateTimeFormat = new Proxy(Intl.DateTimeFormat, {
      apply: (target, thisArg, args) => withReportedZone(Reflect.apply(target, thisArg, args)),
      construct: (target, args) => withReportedZone(Reflect.construct(target, args)),
    });
  }, timeZone);
  expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(
    timeZone,
  );
}

async function confirmSend(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'E-Mails versenden', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'E-Mails wirklich versenden?', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'E-Mails versenden', exact: true }).click();
}

test.describe('Canonical protected email preview', () => {
  test.use({ timezoneId: 'Europe/Berlin' });

  test('direct visit becomes ready after team assignment and dispatches only after explicit approval', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = appointmentScenario();
    const team = { id: 1101, documentId: 'direct-team', name: 'Doorstep team', date: '2030-12-05' };
    const hint = 'Please use the side gate';
    const input = '2030-12-05T18:45';
    const timestamp = '2030-12-05T17:45:00.000Z';
    const duration_ms = 2_100_000;
    scenario.teams.push(team);
    scenario.timeSlots[0].end = '2030-12-05T17:20:00.000Z';
    scenario.timeSlots[2].end = '2030-12-05T19:40:00.000Z';
    scenario.timeSlots.push({
      ...scenario.timeSlots[2],
      id: 304,
      documentId: 'admin-slot-4',
      start: '2030-12-05T20:00:00.000Z',
      end: '2030-12-05T20:50:00.000Z',
    });
    const original = scenario.bookings[1].confirmation!;
    scenario.bookings[2].confirmation = {
      ...original,
      id: 903,
      documentId: 'admin-confirmation-linus',
    };
    original.assigned_time_slot = null;
    original.additional_hint_text = hint;
    await adminBackend({ action: 'reset', scenario });
    await loginAdmin(page);
    await page.goto('/admin/send-emails');
    const delivery = page.getByRole('group', { name: 'Versandstatus' });
    const teamless = delivery.getByRole('checkbox', { name: 'Termin ohne Team', exact: true });

    // Assert
    await expect(teamless).not.toBeChecked();
    await expect(page.getByTestId('booking-row')).toHaveCount(0);
    await teamless.check();
    await expect(page.getByRole('checkbox', { name: 'Auswählen: Linus Charlie' })).toBeVisible();
    await delivery.getByRole('checkbox', { name: 'Nicht zugewiesen', exact: true }).check();
    await selectBooking(page, 'Grace Bravo');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();

    // Act
    const card = page.getByTestId(`booking-card-${graceId}`);
    const appointment = card.getByTestId(`timeslot-overwrite-input-${graceId}`);
    const teamSelect = card.getByRole('combobox', { name: 'Team', exact: true });
    await expect(teamSelect).toBeDisabled();
    await appointment.fill(input);
    await appointment.blur();
    await expect(page.getByTestId('autosave-success')).toBeVisible();
    await teamSelect.selectOption(team.documentId);

    // Assert
    await expect
      .poll(async () => (await adminBackend({ action: 'snapshot' })).bookings[1].confirmation)
      .toMatchObject({
        assigned_time_slot: null,
        assigned_time_slot_overwrite: timestamp,
        assigned_visit_duration_ms: duration_ms,
        assigned_team: { documentId: team.documentId },
        confirmation_sent: false,
        additional_hint_text: hint,
      });
    await expect(teamSelect).toHaveValue(team.documentId);
    await expect(card.getByTestId(`additional-hint-textarea-${graceId}`)).toHaveValue(hint);

    // Act
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();

    // Assert
    await expectCanonicalPreview(page, 'Grace');
    await expect(page.getByTestId('email-preview-details')).toContainText('05.12.2030 18:45 Uhr');
    await expect(page.getByTestId('email-preview-hint-warning')).toContainText(hint);
    expect(emailRequests(await adminBackend({ action: 'snapshot' }), sendPath)).toEqual([]);

    // Act
    await page.goto('/admin/assign-slots');

    // Assert
    const route = page.getByTestId('team-route').and(page.getByLabel(`Route: ${team.name}`));
    await route.getByText('Besuche: 1', { exact: true }).click();
    const visit = route.getByTestId('team-route-visit');
    await expect(visit).toBeVisible();
    await expect(visit).toContainText('Grace Bravo');
    await expect(visit).toContainText('18:45');
    await page.goto('/admin/send-emails');
    await expect(page.getByTestId('booking-row')).toHaveCount(1);
    await expect(page.getByRole('checkbox', { name: 'Auswählen: Grace Bravo' })).toBeVisible();
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(snapshot.deliveries).toEqual([]);
    expect(emailRequests(snapshot, sendPath)).toEqual([]);

    // Act
    await selectBooking(page, 'Grace Bravo');
    await enterPreview(page);
    await expectCanonicalPreview(page, 'Grace');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    expect(emailRequests(await adminBackend({ action: 'snapshot' }), sendPath)).toEqual([]);
    await confirmSend(page);

    // Assert
    await expect(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' })).toBeVisible();
    await expect(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
    const sent = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(sent, sendPath).map(({ body }) => body)).toEqual([
      { bookingIds: [graceId], customizations: {}, timeZone: 'Europe/Berlin' },
    ]);
    expect(sent.deliveries.map(({ bookingId }) => bookingId)).toEqual([graceId]);
    expect(sent.bookings[1].confirmation).toEqual({
      ...snapshot.bookings[1].confirmation,
      confirmation_sent: true,
    });

    // Act
    await page.reload();
    await delivery.getByRole('checkbox', { name: 'Versendet', exact: true }).check();

    // Assert
    const sentBooking = page.getByRole('checkbox', { name: 'Auswählen: Grace Bravo', exact: true });
    await expect(sentBooking).toBeDisabled();
    await expect(
      page.getByTestId('booking-row').filter({ has: sentBooking }).getByTestId('confirmed-sent'),
    ).toBeVisible();
  });

  test('configured mail zone mismatch keeps local editing and details while preview and dispatch use the loaded mail zone', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = customizationScenario();
    scenario.config.time_zone = 'Asia/Tokyo';
    scenario.bookings[1].confirmation = {
      id: 902,
      documentId: 'admin-confirmation-grace',
      assigned_time_slot: scenario.timeSlots[0],
      assigned_team: null,
      confirmation_sent: false,
      assigned_time_slot_overwrite: appointmentTimestamp,
      additional_hint_text: null,
    };
    const mailAppointment = 'Samstag 07.12.2024 um 03:30 Uhr';
    scenario.previews[graceId] = {
      subject: 'Configured mail appointment',
      html: `<!doctype html><html lang="de"><head></head><body><p>${mailAppointment}</p></body></html>`,
      text: mailAppointment,
    };
    await adminBackend({ action: 'reset', scenario });
    await page.goto('/admin/login');
    await expect(page.getByTestId('time-zone-notice')).toHaveCount(0);

    // Act
    await openGraceCustomization(page);

    // Assert
    const notice = page.getByTestId('time-zone-notice');
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText('Europe/Berlin');
    await expect(notice).toContainText('Asia/Tokyo');
    const appointment = page.getByTestId(`timeslot-overwrite-input-${graceId}`);
    await expect(appointment).toBeEditable();
    await expect(appointment).toHaveValue(appointmentInput);

    // Act
    const hint = page.getByTestId(`additional-hint-textarea-${graceId}`);
    await hint.fill('Mismatch does not block editing');
    await hint.blur();
    await page.clock.runFor(saveTurn_ms);
    await expect(page.getByTestId('autosave-success')).toBeVisible();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();

    // Assert
    await expect(page.getByTestId('email-preview-text')).toHaveText(mailAppointment);
    await expect(
      page.getByTitle('HTML-E-Mail-Vorschau').contentFrame().getByText(mailAppointment),
    ).toBeVisible();
    await expect(page.getByTestId('email-preview-slot-warning')).toContainText(
      '06.12.2024 19:30 Uhr',
    );
    await expect(page.getByTestId('email-preview-details')).not.toContainText(mailAppointment);
    await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeEnabled();

    // Act
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await confirmSend(page);

    // Assert
    await expect(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' })).toBeVisible();
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(snapshot, customizationPath).map(({ body }) => body)).toEqual([
      { data: { booking: graceId, additional_hint_text: 'Mismatch does not block editing' } },
    ]);
    expect(emailRequests(snapshot, previewPath).map(({ body }) => body)).toEqual([
      { bookingId: graceId, customization: {}, timeZone: 'Asia/Tokyo' },
    ]);
    expect(emailRequests(snapshot, sendPath).map(({ body }) => body)).toEqual([
      { bookingIds: [graceId], customizations: { [graceId]: {} }, timeZone: 'Asia/Tokyo' },
    ]);
    expect(snapshot.deliveries.map(({ timeZone, content }) => ({ timeZone, content }))).toEqual([
      { timeZone: 'Asia/Tokyo', content: scenario.previews[graceId] },
    ]);
    expect(snapshot.bookings[1].confirmation?.assigned_time_slot_overwrite).toBe(
      appointmentTimestamp,
    );
    expect(snapshot.requests.filter(({ path }) => path === '/api/config')).toHaveLength(2);
  });

  test('failed autosave reload restores the latest field versions and explicit empty override without leaking credentials', async ({
    page,
    adminBackend,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'Reload is tracked on desktop Chromium.');

    // Arrange
    const first = await createFailedGraceDraft(page, adminBackend);
    page.on('dialog', (dialog) => dialog.accept());
    const latestHint = `${unsavedHint}\nLatest edit after failure`;
    const hint = page.getByTestId(`additional-hint-textarea-${graceId}`);
    const overwrite = page.getByTestId(`timeslot-overwrite-input-${graceId}`);
    // Act
    for (const field of [hint, overwrite]) {
      await expect(field).toBeDisabled();
      await field
        .locator('..')
        .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
        .click();
      await expect(field).toBeEditable();
    }
    await hint.fill(latestHint);
    await hint.blur();
    await page.clock.runFor(saveTurn_ms);
    await expect(hint).toBeDisabled();
    await page.getByRole('button', { name: 'Auf Zeitslot-Zeit zurücksetzen', exact: true }).click();
    await page.clock.runFor(saveTurn_ms);
    const latestRequests = [
      ...failedGraceRequests,
      {
        status: 503,
        body: { data: { booking: graceId, additional_hint_text: latestHint } },
      },
      {
        status: 503,
        body: { data: { booking: graceId, assigned_time_slot_overwrite: null } },
      },
    ];
    await expect
      .poll(async () =>
        emailRequests(await adminBackend({ action: 'snapshot' }), customizationPath).map(
          ({ status, body }) => ({ status, body }),
        ),
      )
      .toEqual(latestRequests);
    const latest = await readWorkflowStorage(page);
    await page.reload();
    // Assert
    await reopenGraceCustomization(page, latestHint, '2024-12-05T19:30');
    expect(await readWorkflowStorage(page)).toEqual(latest);
    const firstFields = JSON.parse(first[graceDraftKey]).fields;
    const latestFields = JSON.parse(latest[graceDraftKey]).fields;
    expect(latestFields.additional_hint_text).toEqual({
      value: latestHint,
      version: expect.any(String),
    });
    expect(latestFields.additional_hint_text.version).not.toBe(
      firstFields.additional_hint_text.version,
    );
    expect(latestFields.assigned_time_slot_overwrite).toEqual({
      value: null,
      version: expect.any(String),
    });
    expect(latestFields.assigned_time_slot_overwrite.version).not.toBe(
      firstFields.assigned_time_slot_overwrite.version,
    );
    // Both fields share draft recovery but retain their dedicated authenticated actions.
    const recoveredRequests = [
      ...latestRequests,
      {
        status: 503,
        body: { data: { booking: graceId, additional_hint_text: latestHint } },
      },
      {
        status: 503,
        body: { data: { booking: graceId, assigned_time_slot_overwrite: null } },
      },
    ];
    await page.clock.runFor(saveTurn_ms);
    await page.getByRole('button', { name: 'Entwurf wiederherstellen für Grace Bravo' }).click();
    await page
      .getByRole('dialog', { name: 'Bestätigung erforderlich' })
      .getByRole('button', { name: 'Ja, fortfahren' })
      .click();
    await page.clock.runFor(saveTurn_ms);
    await expect(page.getByTestId('autosave-error')).toBeVisible();
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(snapshot.bookings[1].confirmation).toEqual(
      failedDraftScenario().bookings[1].confirmation,
    );
    expect(
      emailRequests(snapshot, customizationPath).map(({ status, body }) => ({ status, body })),
    ).toEqual(recoveredRequests);
    expect(emailRequests(snapshot, previewPath)).toEqual([]);
    const jwt = emailRequests(snapshot, customizationPath)[0].headers.authorization!.slice(7);
    expect(JSON.stringify(latest)).not.toMatch(/contact_person|children|auth_token|password/);
    expect(JSON.stringify(latest)).not.toContain(jwt);
    expect(await page.content()).not.toContain(jwt);
    expect(emailRequests(snapshot, sendPath)).toEqual([]);
  });

  for (const account of ['same', 'alternate'] as const) {
    test(`session expiry and ${account}-account native login ${account === 'same' ? 'recovers unsynced drafts' : 'warns then purges the previous account drafts'}`, async ({
      page,
      adminBackend,
    }) => {
      // Arrange
      const stored = await createFailedGraceDraft(page, adminBackend);
      await page.evaluate(() => localStorage.setItem('unrelated-preference', 'keep-me'));
      const alerts: string[] = [];
      page.on('dialog', async (dialog) => {
        if (dialog.type() === 'alert') alerts.push(dialog.message());
        await dialog.accept();
      });
      await adminBackend({ action: 'expire-access' });
      await adminBackend({ action: 'revoke-refresh' });
      // Act
      await page.reload();
      // Assert
      await expect(page).toHaveURL(/\/admin\/login$/);
      expect(await readWorkflowStorage(page)).toEqual(stored);
      expect(alerts).toEqual([]);
      await submitLogin(page, account === 'same' ? ADMIN_CREDENTIALS : ALTERNATE_ADMIN_CREDENTIALS);
      await expect(page).toHaveURL(/\/admin$/);
      await page.goto('/admin/send-emails');
      if (account === 'same') {
        await reopenGraceCustomization(page, unsavedHint, appointmentInput);
        await page.clock.runFor(saveTurn_ms);
        await expect(page.getByTestId('autosave-error')).toBeVisible();
        expect(await readWorkflowStorage(page)).toEqual(stored);
        expect(alerts).toEqual([]);
      } else {
        expect(alerts).toHaveLength(1);
        expect(alerts[0]).toMatch(/Entwürfe|ungespeichert/i);
        expect(await readWorkflowStorage(page)).toEqual({ [`${draftPrefix}owner`]: '42' });
        await showAllEmailBookings(page);
        await selectBooking(page, 'Grace Bravo');
        await page.getByRole('button', { name: 'Weiter', exact: true }).click();
        await expect(page.getByTestId(`additional-hint-textarea-${graceId}`)).toHaveValue('');
        await expect(page.getByTestId(`timeslot-overwrite-input-${graceId}`)).toHaveValue(
          '2024-12-05T19:30',
        );
        await expect(
          page.getByText('Ungespeicherte Anpassungsentwürfe wurden wiederhergestellt.', {
            exact: true,
          }),
        ).toBeHidden();
        expect(await page.content()).not.toContain(unsavedHint);
      }
      expect(await page.evaluate(() => localStorage.getItem('unrelated-preference'))).toBe(
        'keep-me',
      );
      const expectedRequests = [
        ...failedGraceRequests,
        ...(account === 'same' ? failedGraceRequests : []),
      ];
      await expect
        .poll(async () =>
          emailRequests(await adminBackend({ action: 'snapshot' }), customizationPath).map(
            ({ status, body }) => ({ status, body }),
          ),
        )
        .toEqual(expectedRequests);
      const snapshot = await adminBackend({ action: 'snapshot' });
      expect(snapshot.sessions.map(({ userId }) => userId)).toEqual([
        41,
        account === 'same' ? 41 : 42,
      ]);
      expect(snapshot.sessions.map(({ active }) => active)).toEqual([false, true]);
      expect(
        emailRequests(snapshot, customizationPath).map(({ status, body }) => ({ status, body })),
      ).toEqual(expectedRequests);
      expect(emailRequests(snapshot, sendPath)).toEqual([]);
    });
  }

  test('explicit logout confirms draft discard, allows cancellation and purges only workflow storage through native logout', async ({
    page,
    context,
    adminBackend,
  }) => {
    // Arrange
    const stored = await createFailedGraceDraft(page, adminBackend);
    await page.evaluate(() => localStorage.setItem('unrelated-preference', 'keep-me'));
    const confirmations: string[] = [];
    const cancelDiscard = async (dialog: Dialog): Promise<void> => {
      confirmations.push(dialog.message());
      expect(dialog.type()).toBe('confirm');
      await dialog.dismiss();
    };
    page.once('dialog', cancelDiscard);
    await page.getByRole('button', { name: 'admin', exact: true }).click();
    // Act
    await page.getByRole('button', { name: 'Abmelden', exact: true }).click();
    // Assert
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]).toMatch(/Entwürfe|ungespeichert/i);
    await expect(page).toHaveURL(/\/admin\/send-emails$/);
    expect(await readWorkflowStorage(page)).toEqual(stored);
    expect(emailRequests(await adminBackend({ action: 'snapshot' }), '/api/auth/logout')).toEqual(
      [],
    );
    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Abmelden', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/login$/);
    expect(await readWorkflowStorage(page)).toEqual({});
    expect(await page.evaluate(() => localStorage.getItem('unrelated-preference'))).toBe('keep-me');
    expect(
      (await context.cookies()).filter(
        ({ name }) => name === 'auth_token' || name === 'auth_refresh',
      ),
    ).toEqual([]);
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(snapshot, '/api/auth/logout')).toHaveLength(1);
    expect(snapshot.sessions.every(({ active }) => !active)).toBe(true);
    expect(emailRequests(snapshot, sendPath)).toEqual([]);
  });

  for (const exit of ['logout', 'internal navigation'] as const) {
    test(`first draft write failure preserves cancelled edits and permits approved ${exit} without duplicate warnings`, async ({
      page,
      adminBackend,
    }) => {
      // Arrange
      await adminBackend({ action: 'reset', scenario: customizationScenario() });
      await openGraceCustomization(page);
      expect(await readWorkflowStorage(page)).toEqual({ [`${draftPrefix}owner`]: '41' });
      const originalSetItem = await page.evaluateHandle((draftKey) => {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key: string, value: string): void {
          if (this === localStorage && key === draftKey)
            throw new DOMException('Draft backup write failed', 'QuotaExceededError');
          setItem.call(this, key, value);
        };
        return setItem;
      }, graceDraftKey);
      const hint = page.getByTestId(`additional-hint-textarea-${graceId}`);
      await hint.fill(unsavedHint);
      await hint.blur();
      await expect(page.getByTestId('customization-pending')).toBeVisible();
      await expect(page.getByRole('alert')).toContainText(
        'Die Entwurfssicherung ist nicht verfügbar.',
      );
      expect(await readWorkflowStorage(page)).toEqual({ [`${draftPrefix}owner`]: '41' });
      const logoutRequests: boolean[] = [];
      page.on('request', (request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname === '/admin/logout')
          logoutRequests.push(request.isNavigationRequest());
      });
      if (exit === 'logout') {
        await page.getByRole('button', { name: 'admin', exact: true }).click();
      } else {
        await page.evaluate(() => {
          const link = document.createElement('a');
          link.href = '/admin';
          link.textContent = 'Leave customization';
          link.dataset.sveltekitPreloadData = 'off';
          document.body.append(link);
        });
      }
      const dialogs: Array<{ type: string; message: string }> = [];
      let approveExit = false;
      page.on('dialog', async (dialog) => {
        dialogs.push({ type: dialog.type(), message: dialog.message() });
        if (approveExit) await dialog.accept();
        else await dialog.dismiss();
      });
      async function attemptExit(): Promise<void> {
        if (exit === 'logout') {
          await page.getByRole('button', { name: 'Abmelden', exact: true }).click();
        } else {
          await page.getByRole('link', { name: 'Leave customization', exact: true }).click({
            noWaitAfter: true,
          });
          // SvelteKit waits for a repaint before intercepting internal links under the paused clock.
          const repaintDelay_ms = 100;
          await page.clock.runFor(repaintDelay_ms);
        }
      }
      // Act
      await attemptExit();
      // Assert
      await expect(page).toHaveURL(/\/admin\/send-emails$/);
      expect(dialogs.map(({ type }) => type)).toEqual(['confirm']);
      expect(dialogs[0].message).toMatch(/nicht synchronisiert|ungespeichert|Sicherung/i);
      await expect(hint).toHaveValue(unsavedHint);
      await expect(hint).toBeDisabled();
      await expect(page.getByRole('alert')).toContainText(
        'Die Entwurfssicherung ist nicht verfügbar.',
      );
      expect(await readWorkflowStorage(page)).toEqual({ [`${draftPrefix}owner`]: '41' });
      expect(logoutRequests).toEqual([]);
      expect(emailRequests(await adminBackend({ action: 'snapshot' }), '/api/auth/logout')).toEqual(
        [],
      );
      // Act
      approveExit = true;
      await attemptExit();
      // Assert
      await expect(page).toHaveURL(exit === 'logout' ? /\/admin\/login$/ : /\/admin$/);
      expect(dialogs.map(({ type }) => type)).toEqual(['confirm', 'confirm']);
      expect(logoutRequests).toEqual(exit === 'logout' ? [true] : []);
      const snapshot = await adminBackend({ action: 'snapshot' });
      expect(emailRequests(snapshot, '/api/auth/logout')).toHaveLength(exit === 'logout' ? 1 : 0);
      expect(emailRequests(snapshot, customizationPath)).toEqual([]);
      expect(emailRequests(snapshot, sendPath)).toEqual([]);
      expect(snapshot.bookings[1].confirmation).toBeNull();
      expect(await readWorkflowStorage(page)).toEqual(
        exit === 'logout' ? {} : { [`${draftPrefix}owner`]: '41' },
      );
      if (exit === 'internal navigation') {
        // Restoring this same-document handle also verifies that the accepted exit was an SPA exit.
        await page.evaluate((setItem) => {
          Storage.prototype.setItem = setItem;
        }, originalSetItem);
        await page.goBack();
        await showAllEmailBookings(page);
        await selectBooking(page, 'Grace Bravo');
        await page.getByRole('button', { name: 'Weiter', exact: true }).click();
        await expect(hint).toHaveValue('');
        await adminBackend({
          action: 'fail',
          failure: { stage: 'assignment', outcome: 503, once: true },
        });
        await hint.fill('Safely backed up hint');
        await hint.blur();
        await page.clock.runFor(saveTurn_ms);
        await expect(page.getByTestId('autosave-error')).toBeVisible();
        const stored = await readWorkflowStorage(page);
        expect(JSON.parse(stored[graceDraftKey]).fields.additional_hint_text).toEqual({
          value: 'Safely backed up hint',
          version: expect.any(String),
        });
        await expect(hint).toBeDisabled();
        // Act
        await attemptExit();
        // Assert
        await expect(page).toHaveURL(/\/admin$/);
        expect(dialogs.map(({ type }) => type)).toEqual(['confirm', 'confirm']);
        expect(await readWorkflowStorage(page)).toEqual(stored);
        const retained = await adminBackend({ action: 'snapshot' });
        expect(
          emailRequests(retained, customizationPath).map(({ status, body }) => ({ status, body })),
        ).toEqual([
          {
            status: 503,
            body: { data: { booking: graceId, additional_hint_text: 'Safely backed up hint' } },
          },
        ]);
        expect(retained.bookings[1].confirmation).toBeNull();
      }
      await originalSetItem.dispose();
    });
  }

  for (const transition of ['logout', 'account switch'] as const) {
    test(`another authenticated page retires its active customization and unfinished work after ${transition}, and its stale action cannot mutate`, async ({
      page,
      context,
      adminBackend,
    }) => {
      // Arrange
      await createFailedGraceDraft(page, adminBackend);
      const otherPage = await context.newPage();
      page.on('dialog', (dialog) => dialog.accept());
      try {
        await otherPage.goto('/admin/send-emails');
        await reopenGraceCustomization(otherPage, unsavedHint, appointmentInput);
        await otherPage.clock.runFor(saveTurn_ms);
        await expect(otherPage.getByTestId('autosave-error')).toBeVisible();
        const hint = otherPage.getByTestId(`additional-hint-textarea-${graceId}`);
        await hint
          .locator('..')
          .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
          .click();
        await hint.fill('Unfinished edit from the old account page');
        await expect(hint).toBeEditable();
        const writesBeforeRetirement = emailRequests(
          await adminBackend({ action: 'snapshot' }),
          customizationPath,
        );
        expect(writesBeforeRetirement.length).toBeGreaterThan(failedGraceRequests.length);
        for (const { status, body } of writesBeforeRetirement) {
          expect(status).toBe(503);
          expect(body).not.toEqual({
            data: {
              booking: graceId,
              additional_hint_text: 'Unfinished edit from the old account page',
            },
          });
        }
        // Act
        if (transition === 'logout') {
          await page.getByRole('button', { name: 'admin', exact: true }).click();
          await page.getByRole('button', { name: 'Abmelden', exact: true }).click();
          await expect(page).toHaveURL(/\/admin\/login$/);
        } else {
          await adminBackend({ action: 'expire-access' });
          await adminBackend({ action: 'revoke-refresh' });
          await submitLogin(page, ALTERNATE_ADMIN_CREDENTIALS);
          await expect(page).toHaveURL(/\/admin$/);
        }
        await otherPage.bringToFront();
        // Assert
        await expect(
          otherPage.getByText(
            'Konto gewechselt oder abgemeldet. Lade diese Seite neu, bevor du weiterbearbeitest.',
            {
              exact: true,
            },
          ),
        ).toBeVisible();
        await expect(otherPage.getByTestId(`additional-hint-textarea-${graceId}`)).toHaveCount(0);
        await expect(otherPage.getByTestId(`timeslot-overwrite-input-${graceId}`)).toHaveCount(0);
        await otherPage.clock.runFor(unfinishedEditWait_ms);
        const cookiesBeforeStaleAction = await context.cookies();
        const sessionsBeforeStaleAction = (await adminBackend({ action: 'snapshot' })).sessions;
        const stale = await otherPage.evaluate(async (bookingId) => {
          const form = new FormData();
          form.set('bookingId', bookingId);
          form.set('expectedOwnerId', '41');
          form.set(
            'customization',
            JSON.stringify({ additional_hint_text: 'Rejected stale owner edit' }),
          );
          const response = await fetch('?/saveCustomization', {
            method: 'POST',
            headers: { Accept: 'application/json' },
            body: form,
          });
          return { status: response.status, body: await response.json() };
        }, graceId);
        expect(stale.status).toBe(200);
        expect(stale.body).toMatchObject({
          type: 'failure',
          status: transition === 'logout' ? 401 : 409,
        });
        expect(stale.body.data).toContain(
          transition === 'logout' ? 'Melde dich als Admin an' : 'Das Konto hat sich geändert',
        );
        const snapshot = await adminBackend({ action: 'snapshot' });
        expect(await context.cookies()).toEqual(cookiesBeforeStaleAction);
        expect(snapshot.sessions).toEqual(sessionsBeforeStaleAction);
        expect(emailRequests(snapshot, customizationPath)).toEqual(writesBeforeRetirement);
        expect(snapshot.bookings[1].confirmation).toEqual(
          failedDraftScenario().bookings[1].confirmation,
        );
        expect(await readWorkflowStorage(otherPage)).toEqual(
          transition === 'logout' ? {} : { [`${draftPrefix}owner`]: '42' },
        );
        const credentialNames = (await context.cookies()).map(({ name }) => name);
        if (transition === 'logout') expect(credentialNames).not.toContain('auth_token');
        else {
          expect(credentialNames).toContain('auth_token');
          expect(
            snapshot.sessions.filter(({ active }) => active).map(({ userId }) => userId),
          ).toEqual([42]);
        }
        expect(emailRequests(snapshot, sendPath)).toEqual([]);
      } finally {
        await otherPage.close();
      }
    });
  }

  test('rounds an off-grid visit on blur and lets keyboard restore and pointer reset discard edits', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    await adminBackend({ action: 'reset', scenario: appointmentScenario() });
    await openEmailSelection(page);
    await selectBooking(page, 'Grace Bravo');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    const appointment = page.getByLabel('Besuchstermin', { exact: true });
    const edited = '2024-12-06T23:59';
    const rounded = '2024-12-07T00:00';
    const timestamp = await page.evaluate((local) => new Date(local).toISOString(), rounded);
    await expect(appointment).toHaveAttribute('step', '300');

    // Act
    await appointment.focus();
    await appointment.fill(edited);
    await page.clock.runFor(saveTurn_ms);

    // Assert
    await expect(appointment).toBeFocused();
    await expect(appointment).toHaveValue(edited);
    await expect(appointment).toHaveAttribute('aria-invalid', 'false');
    expect(emailRequests(await adminBackend({ action: 'snapshot' }), customizationPath)).toEqual(
      [],
    );

    // Act
    await appointment.blur();
    await page.clock.runFor(saveTurn_ms);

    // Assert
    await expect(page.getByTestId('autosave-success')).toBeVisible();
    await expect(appointment).toHaveValue(rounded);
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(snapshot, customizationPath).map(({ body }) => body)).toEqual([
      { data: { booking: graceId, assigned_time_slot_overwrite: timestamp } },
    ]);

    // Act
    await appointment.focus();
    await appointment.fill('2024-12-07T17:03');
    // Native datetime controls can tab between segments before leaving the input.
    for (let segment = 0; segment < 10; segment++) {
      await page.keyboard.press('Tab');
      if (!(await appointment.evaluate((input) => input === document.activeElement))) break;
    }

    // Assert
    await expect(
      page.getByRole('button', { name: 'Auf Zeitslot-Zeit zurücksetzen', exact: true }),
    ).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true }),
    ).toBeFocused();
    await expect(appointment).toHaveValue('2024-12-07T17:03');

    // Act
    await page.keyboard.press('Enter');
    await page.clock.runFor(saveTurn_ms);

    // Assert
    await expect(appointment).toHaveValue(rounded);
    expect(
      emailRequests(await adminBackend({ action: 'snapshot' }), customizationPath).map(
        ({ body }) => body,
      ),
    ).toEqual([{ data: { booking: graceId, assigned_time_slot_overwrite: timestamp } }]);

    // Act
    await appointment.focus();
    await appointment.fill('2024-12-07T17:03');
    await page.getByRole('button', { name: 'Auf Zeitslot-Zeit zurücksetzen', exact: true }).click();
    await page.clock.runFor(saveTurn_ms);

    // Assert
    await expect
      .poll(async () =>
        emailRequests(await adminBackend({ action: 'snapshot' }), customizationPath).map(
          ({ body }) => body,
        ),
      )
      .toEqual([
        { data: { booking: graceId, assigned_time_slot_overwrite: timestamp } },
        { data: { booking: graceId, assigned_time_slot_overwrite: null } },
      ]);
  });

  test('rejects a rounded visit edit in the Berlin spring-forward gap', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    await adminBackend({ action: 'reset', scenario: appointmentScenario() });
    await openEmailSelection(page);
    await selectBooking(page, 'Grace Bravo');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    const appointment = page.getByLabel('Besuchstermin', { exact: true });

    // Act
    await appointment.focus();
    await appointment.fill('2027-03-28T01:58');
    await appointment.blur();
    await page.clock.runFor(saveTurn_ms);

    // Assert
    await expect(appointment).toHaveValue('2027-03-28T01:58');
    await expect(appointment).toHaveAttribute('aria-invalid', 'true');
    await expect(appointment.locator('..').getByRole('alert')).toContainText('gültige Uhrzeit');
    expect(emailRequests(await adminBackend({ action: 'snapshot' }), customizationPath)).toEqual(
      [],
    );
  });

  test('forwards document identities and draft fields through private actions and displays all three canonical outputs', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = appointmentScenario();
    await adminBackend({ action: 'reset', scenario });
    await openEmailSelection(page);
    await page.clock.pauseAt(new Date('2030-11-16T18:01:00.000Z'));
    await selectBooking(page, 'Grace Bravo');
    const browserPosts: Array<{ url: string; authorization: string | undefined }> = [];
    page.on('request', (request) => {
      if (request.method() === 'POST')
        browserPosts.push({ url: request.url(), authorization: request.headers().authorization });
    });
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    const overwrite = page.getByLabel('Besuchstermin', { exact: true });
    await expect(overwrite).toHaveAttribute('type', 'datetime-local');
    await overwrite.fill(appointmentInput);
    await overwrite.blur();
    // Act
    await page.clock.runFor(saveTurn_ms);
    await expect(overwrite).toBeEditable();
    const hint = page.getByTestId(`additional-hint-textarea-${graceId}`);
    await hint.fill('First line\nSecond line');
    await hint.blur();
    await page.clock.runFor(saveTurn_ms);
    await expect(page.getByTestId('autosave-success')).toBeVisible();
    const savedSnapshot = await adminBackend({ action: 'snapshot' });
    const writes = emailRequests(savedSnapshot, customizationPath);
    expect(writes.map((request) => request.body)).toEqual([
      {
        data: {
          booking: graceId,
          assigned_time_slot_overwrite: appointmentTimestamp,
        },
      },
      { data: { booking: graceId, additional_hint_text: 'First line\nSecond line' } },
    ]);
    expect(writes[0].status).toBe(201);
    expect(writes[0].headers.authorization).toMatch(/^Bearer ey/);
    expect(writes[0].headers.cookie).toBeUndefined();
    expect(savedSnapshot.bookings[1].confirmation).toEqual({
      ...scenario.bookings[1].confirmation,
      confirmation_sent: false,
      assigned_time_slot_overwrite: appointmentTimestamp,
      additional_hint_text: 'First line\nSecond line',
    });
    expect(emailRequests(savedSnapshot, previewPath)).toEqual([]);
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    // Assert
    await expectCanonicalPreview(page, 'Grace');
    await expect(page.getByTestId('email-preview-slot-warning')).toContainText(
      '06.12.2024 19:30 Uhr',
    );
    await expect(page.getByTestId('email-preview-details')).not.toContainText(appointmentTimestamp);
    await expect(page.getByTestId('email-preview')).toContainText(
      /informativ.*zuletzt gespeicherte Änderungen haben Vorrang/is,
    );
    await expect(page.getByTestId('email-template-warning')).toBeHidden();
    const snapshot = await adminBackend({ action: 'snapshot' });
    const previews = emailRequests(snapshot, previewPath);
    expect(previews).toHaveLength(1);
    expect(previews[0].body).toEqual({
      bookingId: graceId,
      customization: {},
      timeZone: 'Europe/Berlin',
    });
    expect(previews[0].headers.authorization).toMatch(/^Bearer ey/);
    expect(previews[0].headers.cookie).toBeUndefined();
    expect(browserPosts.map((request) => new URL(request.url).search)).toEqual([
      '?/saveAssignment',
      '?/saveCustomization',
      '?/previewEmail',
    ]);
    for (const post of browserPosts) {
      const { search, pathname } = new URL(post.url);
      expect(pathname).toBe(
        search === '?/saveAssignment' ? '/admin/assign-slots' : '/admin/send-emails',
      );
      expect(post.authorization).toBeUndefined();
    }
    const jwt = previews[0].headers.authorization!.slice(7);
    expect(await page.content()).not.toContain(jwt);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(jwt);
    expect(await page.evaluate(() => document.cookie)).not.toContain(jwt);
    expect(snapshot.bookings).toEqual(savedSnapshot.bookings);
    expect(emailRequests(snapshot, customizationPath)).toEqual(writes);
    expect(emailRequests(snapshot, sendPath)).toEqual([]);
    expect(
      snapshot.requests
        .filter((request) => request.path === '/api/bookings')
        .map((request) => new URLSearchParams(request.query).get('pagination[page]')),
    ).toEqual(['1', '2', '1', '2']);
    expect(
      snapshot.requests.filter((request) => request.path === '/api/config').at(-1)?.query,
    ).toBe(
      '?fields[0]=max_time_slots&fields[1]=route_planning_deadline&fields[2]=final_deadline&fields[3]=confirmation_email_subject_template&fields[4]=confirmation_email_body_template&fields[5]=time_zone&fields[6]=registration_start',
    );
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await confirmSend(page);
    await expect
      .poll(async () => emailRequests(await adminBackend({ action: 'snapshot' }), sendPath).length)
      .toBe(1);
  });

  test('browser-zone changes allow dispatch but stale configured mail zones require reload and fresh preview before send or retry', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = createAdminScenario();
    const staleZoneError =
      'Fehler: Request timeZone differs from current Config.time_zone. Refresh configuration data and preview before sending.';
    scenario.sendResults[graceId] = { success: false, error: 'Canned delivery failure' };
    await adminBackend({ action: 'reset', scenario });
    await openEmailSelection(page);
    await selectBooking(page, 'Grace Bravo');
    await selectBooking(page, 'Zoe Delta');
    await enterPreview(page);
    await expectCanonicalPreview(page, 'Grace');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await changeReportedZone(page, 'Asia/Tokyo');
    await adminBackend({ action: 'mail-zone', timeZone: 'Asia/Tokyo' });
    // Act
    await confirmSend(page);
    // Assert
    await expect(page.getByText(staleZoneError, { exact: true })).toHaveCount(2);
    await expect(page.getByText(staleZoneError, { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Zustellung ungewiss', { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole('button', {
        name: 'Fehlgeschlagene E-Mails erneut versenden (2)',
        exact: true,
      }),
    ).toBeEnabled();
    const stale = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(stale, sendPath).map(({ status }) => status)).toEqual([200]);
    expect(stale.deliveries).toEqual([]);
    expect(stale.bookings).toEqual(scenario.bookings);
    await page.reload();
    await showAllEmailBookings(page);
    await selectBooking(page, 'Grace Bravo');
    await selectBooking(page, 'Zoe Delta');
    await enterPreview(page);
    await expectCanonicalPreview(page, 'Grace');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await confirmSend(page);
    await expect(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' })).toBeVisible();
    const sent = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(sent, sendPath).map((request) => request.body)).toEqual([
      { bookingIds: [graceId, zoeId], customizations: {}, timeZone: 'Europe/Berlin' },
      { bookingIds: [graceId, zoeId], customizations: {}, timeZone: 'Asia/Tokyo' },
    ]);
    await changeReportedZone(page, 'America/New_York');
    await adminBackend({ action: 'mail-zone', timeZone: 'America/New_York' });
    await page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }).click();
    await expect(page.getByText(staleZoneError, { exact: true })).toBeVisible();
    await expect(page.getByText('Zustellung ungewiss', { exact: true })).toHaveCount(0);
    await expect(page.getByText('E-Mail versendet', { exact: true })).toHaveCount(1);
    await expect(
      page.getByRole('button', {
        name: 'Fehlgeschlagene E-Mails erneut versenden (1)',
        exact: true,
      }),
    ).toBeEnabled();
    const staleRetry = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(staleRetry, sendPath).map(({ status }) => status)).toEqual([
      200, 200, 200,
    ]);
    expect(staleRetry.deliveries.map(({ bookingId }) => bookingId)).toEqual([zoeId]);
    expect(staleRetry.bookings).toEqual(sent.bookings);
    await page.reload();
    await showAllEmailBookings(page);
    await selectBooking(page, 'Grace Bravo');
    await enterPreview(page);
    await expectCanonicalPreview(page, 'Grace');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await adminBackend({ action: 'send-result', bookingId: graceId, result: { success: true } });
    await changeReportedZone(page, 'Pacific/Honolulu');
    await confirmSend(page);
    await expect(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' })).toBeVisible();
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(snapshot, sendPath).map((request) => request.body)).toEqual([
      { bookingIds: [graceId, zoeId], customizations: {}, timeZone: 'Europe/Berlin' },
      { bookingIds: [graceId, zoeId], customizations: {}, timeZone: 'Asia/Tokyo' },
      { bookingIds: [graceId], customizations: {}, timeZone: 'Asia/Tokyo' },
      { bookingIds: [graceId], customizations: {}, timeZone: 'America/New_York' },
    ]);
    expect(emailRequests(snapshot, previewPath)).toHaveLength(3);
    expect(snapshot.deliveries.map(({ bookingId, timeZone }) => ({ bookingId, timeZone }))).toEqual(
      [
        { bookingId: zoeId, timeZone: 'Asia/Tokyo' },
        { bookingId: graceId, timeZone: 'America/New_York' },
      ],
    );
  });

  test('independent authenticated pages retain separate selections, draft customizations and preview requests', async ({
    page,
    context,
    adminBackend,
  }) => {
    // Arrange
    await adminBackend({ action: 'reset', scenario: customizationScenario() });
    await openEmailSelection(page);
    await page.clock.pauseAt(new Date('2030-11-16T18:01:00.000Z'));
    const otherPage = await context.newPage();
    try {
      await otherPage.goto('/admin/send-emails');
      await showAllEmailBookings(otherPage);
      await selectBooking(page, 'Grace Bravo');
      await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      const hint = page.getByTestId(`additional-hint-textarea-${graceId}`);
      await hint.fill('Private first-page draft');
      // Act
      await selectBooking(otherPage, 'Zoe Delta');
      await enterPreview(otherPage);
      // Assert
      await expectCanonicalPreview(otherPage, 'Zoe');
      await expect(hint).toHaveValue('Private first-page draft');
      await expect(hint).toBeEditable();
      expect(emailRequests(await adminBackend({ action: 'snapshot' }), customizationPath)).toEqual(
        [],
      );
      // Act
      await hint.blur();
      await page.clock.runFor(saveTurn_ms);
      await expect(page.getByTestId('autosave-success')).toBeVisible();
      await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      // Assert
      await expectCanonicalPreview(page, 'Grace');
      await expectCanonicalPreview(otherPage, 'Zoe');
      await expect(page.getByLabel('Vorschau für:').locator('option')).toHaveCount(1);
      await expect(otherPage.getByLabel('Vorschau für:').locator('option')).toHaveCount(1);
      await expect(otherPage.getByText('Private first-page draft')).toHaveCount(0);
      const snapshot = await adminBackend({ action: 'snapshot' });
      expect(emailRequests(snapshot, previewPath).map((request) => request.body)).toEqual([
        { bookingId: zoeId, timeZone: 'Europe/Berlin' },
        { bookingId: graceId, customization: {}, timeZone: 'Europe/Berlin' },
      ]);
      expect(emailRequests(snapshot, sendPath)).toEqual([]);
      expect(emailRequests(snapshot, customizationPath).map((request) => request.body)).toEqual([
        { data: { booking: graceId, additional_hint_text: 'Private first-page draft' } },
      ]);
      const expectedBookings = customizationScenario().bookings;
      expectedBookings[1].confirmation = {
        id: 1802,
        documentId: `confirmation-${graceId}`,
        assigned_time_slot: null,
        assigned_team: null,
        confirmation_sent: false,
        assigned_time_slot_overwrite: null,
        additional_hint_text: 'Private first-page draft',
      };
      expect(snapshot.bookings).toEqual(expectedBookings);
    } finally {
      await otherPage.close();
    }
  });

  test('actual opaque sandbox blocks active canonical HTML and automatic local trap requests while retaining inline formatting', async ({
    page,
    context,
    adminBackend,
    browserName,
  }) => {
    test.skip(
      browserName === 'firefox',
      'Firefox coverage deferred per FU-001 in tasks/follow-ups.md',
    );

    // Arrange
    const scenario = createAdminScenario();
    const trap = `${ADMIN_BACKEND_ORIGIN}/__preview-trap`;
    scenario.previews[graceId] = {
      subject: '<img src=x onerror="window.previewEscaped=false"> literal subject',
      text: '<script>window.previewEscaped=false</script> literal plain text',
      html: `<!doctype html><html lang="de"><head>
        <script nonce="hostile">window.previewExecuted=true;parent.location='${trap}/script-parent';window.open('${trap}/script-popup');</script>
        <meta http-equiv="Content-Security-Policy" content="script-src 'nonce-hostile'">
        <script nonce="hostile" src="${trap}/script"></script>
        <meta http-equiv="refresh" content="0;url=${trap}/refresh">
        <link rel="stylesheet" href="${trap}/stylesheet">
        <style>@import url('${trap}/import'); .formatted { color: rgb(18, 52, 86); font-weight: 700; } .background { background-image: url('${trap}/background'); }</style>
        </head><body onload="this.dataset.executed='yes'">
        <p class="formatted" style="font-style:italic">Supported inline formatting</p>
        <p class="background">Background trap</p>
        <img src="${trap}/image" srcset="${trap}/srcset 2x" onerror="document.body.dataset.executed='yes'" alt="Blocked image">
        <iframe title="Nested trap" src="${trap}/iframe"></iframe>
        <form action="${trap}/form" method="get"><button type="submit">Submit trap form</button></form>
        <a href="${trap}/parent" target="_top">Navigate parent trap</a>
        <a href="${trap}/popup" target="_blank">Open popup trap</a>
        <a href="javascript:document.body.dataset.executed='yes'">Script URL trap</a>
        </body></html>`,
    };
    await adminBackend({ action: 'reset', scenario });
    const popups: string[] = [];
    context.on('page', (popup) => popups.push(popup.url()));
    await openEmailSelection(page);
    await selectBooking(page, 'Grace Bravo');
    // Act
    await enterPreview(page);
    // Assert
    const iframe = page.getByTitle('HTML-E-Mail-Vorschau');
    const frame = iframe.contentFrame();
    await expect(iframe).toHaveAttribute('sandbox', '');
    await expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer');
    const formatted = frame.getByText('Supported inline formatting');
    await expect(formatted).toBeVisible();
    await expect(formatted).toHaveCSS('color', 'rgb(18, 52, 86)');
    await expect(formatted).toHaveCSS('font-weight', '700');
    await expect(formatted).toHaveCSS('font-style', 'italic');
    expect(
      await frame
        .locator('head')
        .evaluate((head) => head.firstElementChild?.getAttribute('http-equiv')),
    ).toBe('Content-Security-Policy');
    expect(
      await frame.locator('body').evaluate(() => {
        try {
          void parent.document.body;
          return false;
        } catch {
          return true;
        }
      }),
    ).toBe(true);
    await expect(frame.locator('body')).not.toHaveAttribute('data-executed', 'yes');
    expect(
      await frame.locator('body').evaluate(() => Reflect.get(window, 'previewExecuted')),
    ).toBeUndefined();
    await expect(page.getByTestId('email-preview-subject')).toHaveText(
      scenario.previews[graceId].subject,
    );
    await expect(page.getByTestId('email-preview-text')).toHaveText(
      scenario.previews[graceId].text,
    );
    await expect(page.getByTestId('email-preview-subject').locator('img')).toHaveCount(0);
    await expect(page.getByTestId('email-preview-text').locator('script')).toHaveCount(0);
    const parentUrl = page.url();
    for (const name of [
      'Submit trap form',
      'Navigate parent trap',
      'Open popup trap',
      'Script URL trap',
    ]) {
      await frame.getByText(name, { exact: true }).click();
      await expect(page).toHaveURL(parentUrl);
    }
    await expect(frame.locator('body')).not.toHaveAttribute('data-executed', 'yes');
    await expect(formatted).toBeVisible();
    expect(popups).toEqual([]);
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(
      snapshot.requests.filter((request) => request.path.startsWith('/__preview-trap/')),
    ).toEqual([]);
    expect(emailRequests(snapshot, previewPath)).toHaveLength(1);
    expect(emailRequests(snapshot, sendPath)).toEqual([]);
  });

  test('unknown HTML wrapper fails closed without inserting active fragments into either document', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = createAdminScenario();
    scenario.previews[graceId].html = `<img src="${ADMIN_BACKEND_ORIGIN}/__preview-trap/fragment">`;
    await adminBackend({ action: 'reset', scenario });
    await openEmailSelection(page);
    await selectBooking(page, 'Grace Bravo');
    // Act
    await enterPreview(page);
    // Assert
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByTitle('HTML-E-Mail-Vorschau')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(
      snapshot.requests.filter((request) => request.path.startsWith('/__preview-trap/')),
    ).toEqual([]);
    expect(emailRequests(snapshot, previewPath)).toHaveLength(1);
    expect(emailRequests(snapshot, sendPath)).toEqual([]);
  });
});
