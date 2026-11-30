import type { Dialog, Page } from '@playwright/test';
import type { CustomizationFieldEdits } from '../src/lib/utils/customizationDrafts';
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
const teamDayEdits = [
  {
    kind: 'timestamp',
    teamDate: '2030-12-05',
    input: '2030-12-06T19:30',
    value: '2030-12-06T18:30:00.000Z',
    sameDayTimestamp: '2030-12-04T23:30:00.000Z',
    effectiveAppointment: 'Freitag 06.12.2030 um 19:30 Uhr',
  },
  {
    kind: 'null',
    teamDate: '2030-12-06',
    input: '',
    value: null,
    sameDayTimestamp: '2030-12-05T23:30:00.000Z',
    effectiveAppointment: 'Donnerstag 05.12.2030 um 18:00 Uhr',
  },
] as const;
const schedulingReviewCases = teamDayEdits.flatMap((candidate) => [
  { ...candidate, warning: 'team-day' },
  {
    ...candidate,
    warning: 'overlap',
    teamDate: candidate.kind === 'timestamp' ? '2030-12-06' : '2030-12-05',
    sameDayTimestamp:
      candidate.kind === 'timestamp' ? '2030-12-05T23:30:00.000Z' : '2030-12-04T23:30:00.000Z',
  },
]);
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

async function writeGraceDraft(page: Page, fields: CustomizationFieldEdits): Promise<void> {
  await page.evaluate(
    ({ key, bookingId, fields }) =>
      localStorage.setItem(key, JSON.stringify({ schema: 1, userId: 41, bookingId, fields })),
    { key: graceDraftKey, bookingId: graceId, fields },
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

function teamDayScenario(teamDate: string): ReturnType<typeof createAdminScenario> {
  const scenario = appointmentScenario();
  const team = { id: 1101, documentId: 'team-current', name: 'Current team', date: teamDate };
  scenario.teams = [team];
  scenario.bookings[1].confirmation!.assigned_team = team;
  scenario.bookings[1].confirmation!.assigned_time_slot_overwrite = `${teamDate}T18:30:00.000Z`;
  return scenario;
}

function schedulingReviewScenario(
  candidate: (typeof schedulingReviewCases)[number],
): ReturnType<typeof createAdminScenario> {
  const scenario = teamDayScenario(candidate.teamDate);
  if (candidate.warning === 'overlap') {
    scenario.bookings[1].confirmation!.assigned_time_slot_overwrite = `${candidate.teamDate}T16:00:00.000Z`;
    const blocker = new Date(candidate.value ?? scenario.timeSlots[0].start);
    const overlapOffset_min = 15;
    blocker.setUTCMinutes(blocker.getUTCMinutes() + overlapOffset_min);
    scenario.bookings[2].confirmation = {
      ...scenario.bookings[1].confirmation!,
      id: 903,
      documentId: 'admin-confirmation-linus',
      assigned_time_slot: scenario.timeSlots[1],
      assigned_time_slot_overwrite: blocker.toISOString(),
    };
  }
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

async function openEmailSelection(page: Page): Promise<void> {
  await loginAdmin(page);
  await page.goto('/admin/send-emails');
  await expect(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' })).toBeVisible();
  await expect(page.locator('.booking-list input[type="checkbox"]')).toHaveCount(4);
}

async function selectBooking(page: Page, name: string): Promise<void> {
  await page
    .locator('.booking-list > div')
    .filter({ has: page.getByText(name, { exact: true }) })
    .getByRole('checkbox')
    .check();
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
  await page.getByRole('button', { name: 'Jetzt versenden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'E-Mails wirklich versenden?' })).toBeVisible();
  await page.getByRole('button', { name: 'E-Mails versenden', exact: true }).last().click();
}

test.describe('Canonical protected email preview', () => {
  test.use({ timezoneId: 'Europe/Berlin' });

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
      'Freitag 06.12.2024 um 19:30 Uhr',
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
  }) => {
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
    await overwrite.clear();
    await overwrite.blur();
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
    await reopenGraceCustomization(page, latestHint, '2030-12-05T18:00');
    expect(await readWorkflowStorage(page)).toEqual(latest);
    const firstFields = JSON.parse(first[graceDraftKey]).fields;
    const latestFields = JSON.parse(latest[graceDraftKey]).fields;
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
    // Recovery stages the two retained field versions as one immediate booking patch.
    const recoveredRequests = [
      ...latestRequests,
      {
        status: 503,
        body: {
          data: {
            booking: graceId,
            assigned_time_slot_overwrite: null,
            additional_hint_text: latestHint,
          },
        },
      },
    ];
    await page.clock.runFor(saveTurn_ms);
    await expect(page.getByTestId('autosave-error')).toBeVisible();
    await page.clock.runFor(unfinishedEditWait_ms);
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
    await expect
      .poll(async () =>
        emailRequests(await adminBackend({ action: 'snapshot' }), customizationPath).map(
          ({ status, body }) => ({ status, body }),
        ),
      )
      .toEqual(recoveredRequests);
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
        ...(account === 'same'
          ? [
              {
                status: 503,
                body: {
                  data: {
                    booking: graceId,
                    assigned_time_slot_overwrite: appointmentTimestamp,
                    additional_hint_text: unsavedHint,
                  },
                },
              },
            ]
          : []),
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
        expect(emailRequests(snapshot, customizationPath).map(({ status }) => status)).toEqual([
          503, 503, 503,
        ]);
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
    const overwrite = page.getByTestId(`timeslot-overwrite-input-${graceId}`);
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
      'Freitag 06.12.2024 um 19:30 Uhr',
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
      '?/saveCustomization',
      '?/saveCustomization',
      '?/previewEmail',
    ]);
    for (const post of browserPosts) {
      expect(new URL(post.url).pathname).toBe('/admin/send-emails');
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
      '?fields[0]=max_time_slots&fields[1]=route_planning_deadline&fields[2]=final_deadline&fields[3]=confirmation_email_subject_template&fields[4]=confirmation_email_body_template&fields[5]=time_zone',
    );
  });

  test('completed patch-only customization saves retain assignments and omitted fields through reload and clear resets', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = customizationScenario();
    scenario.timeSlots[0].start = '2030-12-05T17:00:42.123Z';
    scenario.bookings[1].confirmation = {
      id: 902,
      documentId: 'admin-confirmation-grace',
      assigned_time_slot: scenario.timeSlots[0],
      assigned_team: null,
      confirmation_sent: false,
      assigned_time_slot_overwrite: appointmentTimestamp,
      additional_hint_text: 'Original hint',
    };
    await adminBackend({ action: 'reset', scenario });
    await openGraceCustomization(page);
    const hint = page.getByTestId(`additional-hint-textarea-${graceId}`);
    const overwrite = page.getByTestId(`timeslot-overwrite-input-${graceId}`);
    await expect(overwrite).toHaveValue(appointmentInput);
    await expect(hint).toHaveValue('Original hint');
    await overwrite.focus();
    await overwrite.blur();
    await page.clock.runFor(saveTurn_ms);
    // Act
    await hint.fill('Updated hint');
    await page.clock.runFor(unfinishedEditWait_ms);
    // Assert
    expect(emailRequests(await adminBackend({ action: 'snapshot' }), customizationPath)).toEqual(
      [],
    );
    await expect(page.getByTestId('customization-pending')).toBeVisible();
    await hint.blur();
    await page.clock.runFor(saveTurn_ms);
    await expect(page.getByTestId('autosave-success')).toBeVisible();
    const saved = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(saved, customizationPath).map((request) => request.body)).toEqual([
      { data: { booking: graceId, additional_hint_text: 'Updated hint' } },
    ]);
    expect(saved.bookings[1].confirmation).toEqual({
      ...scenario.bookings[1].confirmation,
      additional_hint_text: 'Updated hint',
    });
    await page.reload();
    await selectBooking(page, 'Grace Bravo');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect(overwrite).toHaveValue(appointmentInput);
    await expect(hint).toHaveValue('Updated hint');
    await hint.clear();
    await hint.blur();
    await page.clock.runFor(saveTurn_ms);
    await expect(page.getByTestId('autosave-success')).toBeVisible();
    const cleared = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(cleared, customizationPath).map((request) => request.body)).toEqual([
      { data: { booking: graceId, additional_hint_text: 'Updated hint' } },
      { data: { booking: graceId, additional_hint_text: '' } },
    ]);
    expect(cleared.bookings[1].confirmation).toEqual({
      ...scenario.bookings[1].confirmation,
      additional_hint_text: '',
    });
    expect(emailRequests(cleared, previewPath)).toEqual([]);
    expect(emailRequests(cleared, sendPath)).toEqual([]);
    await page.reload();
    await selectBooking(page, 'Grace Bravo');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect(overwrite).toHaveValue(appointmentInput);
    await expect(hint).toHaveValue('');
    // Act
    await overwrite.clear();
    await overwrite.blur();
    await page.clock.runFor(saveTurn_ms);
    await expect(page.getByTestId('autosave-success')).toBeVisible();
    // Assert
    const restored = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(restored, customizationPath).at(-1)?.body).toEqual({
      data: { booking: graceId, assigned_time_slot_overwrite: null },
    });
    expect(restored.bookings[1].confirmation).toEqual({
      ...scenario.bookings[1].confirmation,
      assigned_time_slot_overwrite: null,
      additional_hint_text: '',
    });
    await expect(overwrite).toHaveValue('2030-12-05T18:00');
    await page.reload();
    await selectBooking(page, 'Grace Bravo');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect(overwrite).toHaveValue('2030-12-05T18:00');
    // Act
    await overwrite.clear();
    await overwrite.blur();
    await page.clock.runFor(saveTurn_ms);
    // Assert
    await expect(overwrite).toHaveValue('2030-12-05T18:00');
    const unchanged = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(unchanged, customizationPath)).toEqual(
      emailRequests(restored, customizationPath),
    );
    expect(unchanged.bookings).toEqual(restored.bookings);
    expect(await readWorkflowStorage(page)).toEqual({ [`${draftPrefix}owner`]: '41' });
  });

  for (const candidate of schedulingReviewCases) {
    // Complementary fresh/recovered pairings keep browser journeys representative;
    // the wizard matrices retain exhaustive scheduling combinations.
    if ((candidate.kind === 'timestamp') === (candidate.warning === 'team-day')) {
      test(`hint and ${candidate.kind} appointment acknowledgments retain the current team after cancelled and approved ${candidate.warning} exceptions through reloads`, async ({
        page,
        adminBackend,
      }) => {
        // Arrange
        const scenario = schedulingReviewScenario(candidate);
        const team = scenario.teams[0];
        await adminBackend({ action: 'reset', scenario });
        await openGraceCustomization(page);
        const hint = page.getByTestId(`additional-hint-textarea-${graceId}`);
        const overwrite = page.getByTestId(`timeslot-overwrite-input-${graceId}`);
        const approval = page.getByRole('dialog');
        const sameDayInput = `${candidate.teamDate}T00:30`;
        // Act
        await hint.fill('Keep current membership');
        await hint.blur();
        await page.clock.runFor(saveTurn_ms);
        await expect(page.getByTestId('autosave-success')).toBeVisible();
        await overwrite.fill(sameDayInput);
        await overwrite.blur();
        await page.clock.runFor(saveTurn_ms);
        // Assert
        await expect(overwrite).toBeEditable();
        await expect(approval).toHaveCount(0);
        const sameDay = await adminBackend({ action: 'snapshot' });
        const initialWrites = [
          { data: { booking: graceId, additional_hint_text: 'Keep current membership' } },
          {
            data: {
              booking: graceId,
              assigned_time_slot_overwrite: candidate.sameDayTimestamp,
            },
          },
        ];
        expect(emailRequests(sameDay, customizationPath).map(({ body }) => body)).toEqual(
          initialWrites,
        );
        // Act
        await overwrite.fill(candidate.input);
        await overwrite.blur();
        // Assert
        await expect(approval).toHaveCount(1);
        if (candidate.warning === 'overlap') {
          await expect(approval).toContainText('Zeitkonflikt im Team Current team');
          await expect(approval).toContainText('Linus Charlie');
          await expect(approval).toContainText('Dauer des ursprünglichen Zeitslots');
          await expect(approval).not.toContainText('Teamtag');
        } else {
          await expect(approval).toContainText(`Teamtag ${team.date}`);
          await expect(approval).toContainText('Die Teamzugehörigkeit bleibt erhalten.');
        }
        await expect(approval).not.toContainText('als gesendet markiert');
        // Act
        await approval.getByRole('button', { name: 'Abbrechen', exact: true }).click();
        await page.clock.runFor(saveTurn_ms);
        // Assert
        await expect(overwrite).toHaveValue(sameDayInput);
        const cancelled = await adminBackend({ action: 'snapshot' });
        expect(cancelled.bookings).toEqual(sameDay.bookings);
        expect(emailRequests(cancelled, customizationPath)).toEqual(
          emailRequests(sameDay, customizationPath),
        );
        expect(await readWorkflowStorage(page)).toEqual({ [`${draftPrefix}owner`]: '41' });
        // Act
        await overwrite.fill(candidate.input);
        await overwrite.blur();
        await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
        await page.clock.runFor(saveTurn_ms);
        // Assert
        await expect(overwrite).toBeEditable();
        await expect(approval).toHaveCount(0);
        await expect(page.getByTestId('autosave-error')).toBeHidden();
        const saved = await adminBackend({ action: 'snapshot' });
        expect(emailRequests(saved, customizationPath).map(({ body }) => body)).toEqual([
          ...initialWrites,
          { data: { booking: graceId, assigned_time_slot_overwrite: candidate.value } },
        ]);
        expect(saved.bookings[1].confirmation).toEqual({
          ...scenario.bookings[1].confirmation,
          assigned_time_slot_overwrite: candidate.value,
          additional_hint_text: 'Keep current membership',
        });
        // Act
        await page.reload();
        await selectBooking(page, 'Grace Bravo');
        await page.getByRole('button', { name: 'Weiter', exact: true }).click();
        // Assert
        await expect(hint).toHaveValue('Keep current membership');
        await expect(overwrite).toHaveValue(candidate.input || '2030-12-05T18:00');
        // Act
        await page.goto('/admin/assign-slots');
        // Assert
        const assignedRow = page
          .locator('[data-testid="time-slot-cell"][data-slot-id="admin-slot-1"]')
          .locator(`[data-booking-id="${graceId}"]`);
        await expect(
          assignedRow.getByRole('combobox', { name: 'Team: Grace Bravo', exact: true }),
        ).toHaveValue(team.documentId);
        await expect(assignedRow.getByTestId('effective-appointment')).toHaveCount(0);
        await assignedRow
          .getByRole('button', { name: 'Details: Grace Bravo', exact: true })
          .click();
        await expect(
          page.getByTestId('booking-details').getByTestId('effective-appointment'),
        ).toHaveText(
          `Termin: ${candidate.effectiveAppointment} · Team: Current team (${team.date})`,
        );
        const reloaded = await adminBackend({ action: 'snapshot' });
        expect(reloaded.bookings[1].confirmation?.assigned_team).toEqual(team);
        expect(emailRequests(reloaded, customizationPath)).toHaveLength(3);
        expect(emailRequests(reloaded, previewPath)).toEqual([]);
        expect(emailRequests(reloaded, sendPath)).toEqual([]);
      });
    } else {
      test(`recovered ${candidate.kind} ${candidate.warning} exception defers only the appointment until explicit approval and keeps preview blocked`, async ({
        page,
        adminBackend,
      }) => {
        // Arrange
        const scenario = schedulingReviewScenario(candidate);
        scenario.config.time_zone = 'Asia/Tokyo';
        await adminBackend({ action: 'reset', scenario });
        await openGraceCustomization(page);
        const appointmentEdit = { value: candidate.value, version: 'team-day-appointment' };
        await writeGraceDraft(page, {
          assigned_time_slot_overwrite: appointmentEdit,
          additional_hint_text: { value: unsavedHint, version: 'independent-hint' },
        });
        // Act
        await page.reload();
        await reopenGraceCustomization(
          page,
          unsavedHint,
          `${candidate.teamDate}T${candidate.warning === 'overlap' ? '17:00' : '19:30'}`,
        );
        await page.clock.runFor(saveTurn_ms);
        // Assert
        await expect(page.getByTestId('autosave-success')).toBeVisible();
        const notice = page.getByTestId('time-zone-notice');
        await expect(notice).toHaveCount(1);
        await expect(notice).toContainText('Europe/Berlin');
        await expect(notice).toContainText('Asia/Tokyo');
        const overwrite = page.getByTestId(`timeslot-overwrite-input-${graceId}`);
        await expect(overwrite).toBeDisabled();
        await expect(page.getByTestId(`additional-hint-textarea-${graceId}`)).toBeEditable();
        const approval = page.getByRole('dialog');
        await expect(approval).toHaveCount(0);
        const split = await readWorkflowStorage(page);
        expect(JSON.parse(split[graceDraftKey])).toEqual({
          schema: 1,
          userId: 41,
          bookingId: graceId,
          fields: { assigned_time_slot_overwrite: appointmentEdit },
        });
        const recovered = await adminBackend({ action: 'snapshot' });
        expect(emailRequests(recovered, customizationPath).map(({ body }) => body)).toEqual([
          { data: { booking: graceId, additional_hint_text: unsavedHint } },
        ]);
        expect(recovered.bookings[1].confirmation).toEqual({
          ...scenario.bookings[1].confirmation,
          additional_hint_text: unsavedHint,
        });
        // Act
        await page.clock.runFor(unfinishedEditWait_ms);
        await page.getByRole('button', { name: 'Weiter', exact: true }).click();
        const restore = page.getByRole('button', {
          name: 'Entwurf wiederherstellen für Grace Bravo',
          exact: true,
        });
        await restore.click();
        // Assert
        await expect(approval).toHaveCount(1);
        if (candidate.warning === 'overlap') {
          await expect(approval).toContainText('Zeitkonflikt im Team Current team');
          await expect(approval).toContainText('Linus Charlie');
          await expect(approval).toContainText('Fahrtzeiten, Verfügbarkeit und Pausen');
          await expect(approval).not.toContainText('Teamtag');
        } else {
          await expect(approval).toContainText(`Teamtag ${candidate.teamDate}`);
          await expect(approval).toContainText('Die Teamzugehörigkeit bleibt erhalten.');
        }
        await expect(approval).not.toContainText('als gesendet markiert');
        // Act
        await approval.getByRole('button', { name: 'Abbrechen', exact: true }).click();
        await page.getByRole('button', { name: 'Weiter', exact: true }).click();
        // Assert
        await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Schritt 3: Vorschau' })).toHaveCount(0);
        await expect(restore).toBeVisible();
        expect(await readWorkflowStorage(page)).toEqual(split);
        const cancelled = await adminBackend({ action: 'snapshot' });
        expect(cancelled.bookings).toEqual(recovered.bookings);
        expect(emailRequests(cancelled, customizationPath)).toEqual(
          emailRequests(recovered, customizationPath),
        );
        expect(emailRequests(cancelled, previewPath)).toEqual([]);
        expect(emailRequests(cancelled, sendPath)).toEqual([]);
        // Act
        await restore.click();
        await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
        await page.clock.runFor(saveTurn_ms);
        // Assert
        await expect(overwrite).toBeEditable();
        await expect(overwrite).toHaveValue(candidate.input || '2030-12-05T18:00');
        await expect(restore).toHaveCount(0);
        expect(await readWorkflowStorage(page)).toEqual({ [`${draftPrefix}owner`]: '41' });
        const saved = await adminBackend({ action: 'snapshot' });
        expect(emailRequests(saved, customizationPath).map(({ body }) => body)).toEqual([
          { data: { booking: graceId, additional_hint_text: unsavedHint } },
          { data: { booking: graceId, assigned_time_slot_overwrite: candidate.value } },
        ]);
        expect(saved.bookings[1].confirmation).toEqual({
          ...scenario.bookings[1].confirmation,
          assigned_time_slot_overwrite: candidate.value,
          additional_hint_text: unsavedHint,
        });
        // Act
        await page.getByRole('button', { name: 'Weiter', exact: true }).click();
        // Assert
        await expectCanonicalPreview(page, 'Grace');
        const previewed = await adminBackend({ action: 'snapshot' });
        expect(emailRequests(previewed, customizationPath)).toEqual(
          emailRequests(saved, customizationPath),
        );
        expect(emailRequests(previewed, previewPath).map(({ body }) => body)).toEqual([
          { bookingId: graceId, customization: {}, timeZone: 'Asia/Tokyo' },
        ]);
        expect(emailRequests(previewed, sendPath)).toEqual([]);
      });
    }
  }

  test('sent team-day exception combines both warnings in one dialog and drops the sent warning after acknowledgment', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    await adminBackend({ action: 'reset', scenario: teamDayScenario('2030-12-05') });
    await openGraceCustomization(page);
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expectCanonicalPreview(page, 'Grace');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await confirmSend(page);
    await expect(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' })).toBeVisible();
    const sent = await adminBackend({ action: 'snapshot' });
    expect(sent.bookings[1].confirmation?.confirmation_sent).toBe(true);
    await page.getByTestId('email-wizard-progress').getByRole('button').nth(1).click();
    const overwrite = page.getByTestId(`timeslot-overwrite-input-${graceId}`);
    const approval = page.getByRole('dialog');
    // Act
    await overwrite.fill('2030-12-06T19:30');
    await overwrite.blur();
    // Assert
    await expect(approval).toHaveCount(1);
    await expect(approval).toContainText('Teamtag 2030-12-05');
    await expect(approval).toContainText('Die Teamzugehörigkeit bleibt erhalten.');
    await expect(approval).toContainText('als gesendet markiert');
    await expect(approval).toContainText('Die Familie benötigt eine aktualisierte Bestätigung.');
    // Act
    await approval.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    // Assert
    await expect(overwrite).toHaveValue('2030-12-05T19:30');
    const cancelled = await adminBackend({ action: 'snapshot' });
    expect(cancelled.bookings).toEqual(sent.bookings);
    expect(emailRequests(cancelled, customizationPath)).toEqual([]);
    // Act
    await overwrite.fill('2030-12-06T19:30');
    await overwrite.blur();
    await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await page.clock.runFor(saveTurn_ms);
    // Assert
    await expect(overwrite).toBeEditable();
    await expect(approval).toHaveCount(0);
    const saved = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(saved, customizationPath).map(({ body }) => body)).toEqual([
      {
        data: { booking: graceId, assigned_time_slot_overwrite: '2030-12-06T18:30:00.000Z' },
      },
    ]);
    expect(saved.bookings[1].confirmation).toEqual({
      ...sent.bookings[1].confirmation,
      confirmation_sent: false,
      assigned_time_slot_overwrite: '2030-12-06T18:30:00.000Z',
    });
    // Act
    await overwrite.fill('2030-12-07T19:30');
    await overwrite.blur();
    // Assert
    await expect(approval).toHaveCount(1);
    await expect(approval).toContainText('Teamtag 2030-12-05');
    await expect(approval).not.toContainText('als gesendet markiert');
    await approval.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    const retained = await adminBackend({ action: 'snapshot' });
    expect(retained.bookings).toEqual(saved.bookings);
    expect(emailRequests(retained, customizationPath)).toEqual(
      emailRequests(saved, customizationPath),
    );
    expect(emailRequests(retained, sendPath)).toEqual(emailRequests(sent, sendPath));
  });

  for (const resolution of ['retry', 'restore'] as const) {
    test(`failed customization blocks preview without replay during independent saves until explicit ${resolution}`, async ({
      page,
      adminBackend,
    }) => {
      // Arrange
      const scenario = appointmentScenario();
      await adminBackend({ action: 'reset', scenario });
      await openGraceCustomization(page);
      await adminBackend({
        action: 'fail',
        failure: { stage: 'assignment', outcome: 503, once: true },
      });
      const hint = page.getByTestId(`additional-hint-textarea-${graceId}`);
      const overwrite = page.getByTestId(`timeslot-overwrite-input-${graceId}`);
      await hint.fill('Retained retry hint');
      await hint.blur();
      // Act
      await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      // Assert
      await expect(page.getByTestId('autosave-error')).toContainText(
        'Die Anpassungen konnten nicht gespeichert werden. Prüfe deine Verbindung und versuche es erneut.',
      );
      await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Schritt 3: Vorschau' })).toHaveCount(0);
      await expect(hint).toHaveValue('Retained retry hint');
      await expect(hint).toBeDisabled();
      await expect(overwrite).toBeEditable();
      await page.clock.runFor(unfinishedEditWait_ms);
      await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      const failed = await adminBackend({ action: 'snapshot' });
      expect(emailRequests(failed, customizationPath).map((request) => request.status)).toEqual([
        503,
      ]);
      expect(failed.bookings).toEqual(scenario.bookings);
      expect(emailRequests(failed, previewPath)).toEqual([]);
      // Act
      await overwrite.fill(appointmentInput);
      await overwrite.blur();
      await page.clock.runFor(saveTurn_ms);
      await expect(overwrite).toBeEditable();
      // Assert
      await expect(hint).toBeDisabled();
      await expect(hint).toHaveValue('Retained retry hint');
      await expect(page.getByTestId('autosave-error')).toBeVisible();
      await expect(page.getByTestId('autosave-success')).toBeHidden();
      await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
      const independent = await adminBackend({ action: 'snapshot' });
      expect(emailRequests(independent, customizationPath).map(({ body }) => body)).toEqual([
        { data: { booking: graceId, additional_hint_text: 'Retained retry hint' } },
        { data: { booking: graceId, assigned_time_slot_overwrite: appointmentTimestamp } },
      ]);
      expect(independent.bookings[1].confirmation?.additional_hint_text).toBeNull();
      expect(emailRequests(independent, previewPath)).toEqual([]);
      // Act
      await hint
        .locator('..')
        .getByRole('button', {
          name: resolution === 'retry' ? 'Erneut versuchen' : 'Gespeicherten Wert wiederherstellen',
          exact: true,
        })
        .click();
      await page.clock.runFor(saveTurn_ms);
      if (resolution === 'retry') await expect(page.getByTestId('autosave-success')).toBeVisible();
      await expect(page.getByTestId('autosave-error')).toBeHidden();
      await expect(hint).toBeEditable();
      await expect(hint).toHaveValue(resolution === 'retry' ? 'Retained retry hint' : '');
      const saved = await adminBackend({ action: 'snapshot' });
      const writes = emailRequests(saved, customizationPath);
      expect(writes.map((request) => request.status)).toEqual(
        resolution === 'retry' ? [503, 201, 201] : [503, 201],
      );
      expect(writes.map((request) => request.body)).toEqual([
        ...emailRequests(independent, customizationPath).map(({ body }) => body),
        ...(resolution === 'retry'
          ? [{ data: { booking: graceId, additional_hint_text: 'Retained retry hint' } }]
          : []),
      ]);
      expect(saved.bookings[1].confirmation?.additional_hint_text).toBe(
        resolution === 'retry' ? 'Retained retry hint' : null,
      );
      expect(await readWorkflowStorage(page)).toEqual({ [`${draftPrefix}owner`]: '41' });
      await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      await expectCanonicalPreview(page, 'Grace');
      const previewed = await adminBackend({ action: 'snapshot' });
      expect(previewed.bookings).toEqual(saved.bookings);
      expect(emailRequests(previewed, previewPath).map((request) => request.body)).toEqual([
        { bookingId: graceId, customization: {}, timeZone: 'Europe/Berlin' },
      ]);
      expect(emailRequests(previewed, sendPath)).toEqual([]);
    });
  }

  test('held customization locks only the submitted field, serializes the completed sibling and holds preview until both acknowledgments', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    await adminBackend({ action: 'reset', scenario: appointmentScenario() });
    await openGraceCustomization(page);
    await adminBackend({ action: 'hold-assignment' });
    const overwrite = page.getByTestId(`timeslot-overwrite-input-${graceId}`);
    const hint = page.getByTestId(`additional-hint-textarea-${graceId}`);
    // Act
    await overwrite.fill(appointmentInput);
    await overwrite.blur();
    await page.clock.runFor(saveTurn_ms);
    // Assert
    await expect
      .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
      .toBe(1);
    try {
      await expect(page.getByTestId('autosave-loading')).toBeVisible();
      await expect(overwrite).toBeDisabled();
      await expect(hint).toBeEditable();
      await hint.fill('First hint');
      await page.clock.runFor(unfinishedEditWait_ms);
      await expect(hint).toBeEditable();
      await hint.fill('Latest hint');
      await hint.blur();
      await page.clock.runFor(saveTurn_ms);
      await expect(hint).toBeDisabled();
      await expect(hint).toHaveValue('Latest hint');
      const pending = await adminBackend({ action: 'snapshot' });
      expect(emailRequests(pending, customizationPath)).toHaveLength(1);
      expect(pending.bookings[1].confirmation?.additional_hint_text).toBeNull();
      await adminBackend({ action: 'hold-assignment' });
    } finally {
      await adminBackend({ action: 'release-assignment' });
    }
    await expect
      .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
      .toBe(1);
    try {
      await expect(overwrite).toHaveValue(appointmentInput);
      await expect(overwrite).toBeEditable();
      await expect(hint).toHaveValue('Latest hint');
      await expect(hint).toBeDisabled();
      await expect(page.getByTestId('autosave-loading')).toBeVisible();
      await expect(page.getByTestId('autosave-success')).toBeHidden();
      const held = await adminBackend({ action: 'snapshot' });
      expect(emailRequests(held, customizationPath).map((request) => request.body)).toEqual([
        {
          data: {
            booking: graceId,
            assigned_time_slot_overwrite: appointmentTimestamp,
          },
        },
        { data: { booking: graceId, additional_hint_text: 'Latest hint' } },
      ]);
      expect(held.bookings[1].confirmation?.additional_hint_text).toBe('Latest hint');
      await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
      await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
      expect(emailRequests(await adminBackend({ action: 'snapshot' }), previewPath)).toEqual([]);
    } finally {
      await adminBackend({ action: 'release-assignment' });
    }
    await expectCanonicalPreview(page, 'Grace');
    const previewed = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(previewed, previewPath).map((request) => request.body)).toEqual([
      { bookingId: graceId, customization: {}, timeZone: 'Europe/Berlin' },
    ]);
    expect(emailRequests(previewed, sendPath)).toEqual([]);
    await page.reload();
    await selectBooking(page, 'Grace Bravo');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect(overwrite).toHaveValue(appointmentInput);
    await expect(hint).toHaveValue('Latest hint');
  });

  test('authoritative slot acknowledgment preserves unfinished hints while another booking saves independently', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = appointmentScenario();
    await adminBackend({ action: 'reset', scenario });
    await openEmailSelection(page);
    await page.clock.pauseAt(new Date('2030-11-16T18:01:00.000Z'));
    await selectBooking(page, 'Grace Bravo');
    await selectBooking(page, 'Zoe Delta');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    const before = await adminBackend({ action: 'snapshot' });
    const authorization = before.requests.find(({ path }) => path === '/api/bookings')!.headers
      .authorization!;
    // Another administrator changes the slot after this page loaded its booking inventory.
    const assignment = await fetch(`${ADMIN_BACKEND_ORIGIN}${customizationPath}`, {
      method: 'POST',
      headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: { booking: graceId, assigned_time_slot: scenario.timeSlots[1].documentId },
      }),
    });
    expect(assignment.status).toBe(201);
    await adminBackend({ action: 'hold-assignment' });
    const overwrite = page.getByTestId(`timeslot-overwrite-input-${graceId}`);
    const hint = page.getByTestId(`additional-hint-textarea-${graceId}`);
    const otherHint = page.getByTestId(`additional-hint-textarea-${zoeId}`);
    // Act
    await overwrite.fill(appointmentInput);
    await overwrite.blur();
    await page.clock.runFor(saveTurn_ms);
    await expect
      .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
      .toBe(1);
    try {
      // Assert
      await expect(overwrite).toBeDisabled();
      await expect(hint).toBeEditable();
      await expect(otherHint).toBeEditable();
      await expect(page.getByTestId(`booking-timeslot-${graceId}`)).toContainText('18:00');
      // Act
      await otherHint.fill('Independent booking hint');
      await otherHint.blur();
      await page.clock.runFor(saveTurn_ms);
      await expect(otherHint).toBeEditable();
      await hint.fill(unsavedHint);
      await page.clock.runFor(unfinishedEditWait_ms);
      // Assert
      const held = await adminBackend({ action: 'snapshot' });
      expect(held.heldAssignments).toBe(1);
      expect(emailRequests(held, customizationPath).map(({ body }) => body)).toEqual([
        { data: { booking: graceId, assigned_time_slot: scenario.timeSlots[1].documentId } },
        { data: { booking: graceId, assigned_time_slot_overwrite: appointmentTimestamp } },
        { data: { booking: zoeId, additional_hint_text: 'Independent booking hint' } },
      ]);
      expect(held.bookings[1].confirmation?.additional_hint_text).toBeNull();
      expect(held.bookings[3].confirmation?.additional_hint_text).toBe('Independent booking hint');
      await expect(hint).toBeEditable();
    } finally {
      await adminBackend({ action: 'release-assignment' });
    }
    // Assert
    await expect(overwrite).toBeEditable();
    await expect(overwrite).toHaveValue(appointmentInput);
    await expect(page.getByTestId(`booking-timeslot-${graceId}`)).toContainText('19:00');
    await expect(hint).toHaveValue(unsavedHint);
    await expect(hint).toBeEditable();
    await expect(page.getByTestId('customization-pending')).toBeVisible();
    await expect(page.getByTestId('autosave-success')).toBeHidden();
    expect(await readWorkflowStorage(page)).toEqual({ [`${draftPrefix}owner`]: '41' });
    // Act
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    // Assert
    await expectCanonicalPreview(page, 'Grace');
    const previewed = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(previewed, customizationPath).map(({ body }) => body)).toEqual([
      { data: { booking: graceId, assigned_time_slot: scenario.timeSlots[1].documentId } },
      { data: { booking: graceId, assigned_time_slot_overwrite: appointmentTimestamp } },
      { data: { booking: zoeId, additional_hint_text: 'Independent booking hint' } },
      { data: { booking: graceId, additional_hint_text: unsavedHint } },
    ]);
    expect(previewed.bookings[1].confirmation?.assigned_time_slot).toEqual(scenario.timeSlots[1]);
    expect(emailRequests(previewed, '/api/bookings')).toEqual(
      emailRequests(before, '/api/bookings'),
    );
    expect(emailRequests(previewed, sendPath)).toEqual([]);
  });

  test('valid recovered appointment without a saved slot stays deferred and cannot be replayed by preview', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    await adminBackend({ action: 'reset', scenario: customizationScenario() });
    await openGraceCustomization(page);
    await expect(page.getByTestId(`timeslot-overwrite-input-${graceId}`)).toBeDisabled();
    await expect(page.getByTestId(`additional-hint-textarea-${graceId}`)).toBeEditable();
    await writeGraceDraft(page, {
      assigned_time_slot_overwrite: {
        value: appointmentTimestamp,
        version: 'slotless-appointment-draft',
      },
    });
    const stored = await readWorkflowStorage(page);
    // Act
    await page.reload();
    await selectBooking(page, 'Grace Bravo');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await page.getByRole('button', { name: 'Entwurf wiederherstellen für Grace Bravo' }).click();
    await page.clock.runFor(unfinishedEditWait_ms);
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    // Assert
    await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Schritt 3: Vorschau' })).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText('Entwurf');
    await expect(
      page.getByRole('button', { name: 'Entwurf wiederherstellen für Grace Bravo' }),
    ).toBeVisible();
    await expect(page.getByTestId(`timeslot-overwrite-input-${graceId}`)).toBeDisabled();
    expect(await readWorkflowStorage(page)).toEqual(stored);
    const deferred = await adminBackend({ action: 'snapshot' });
    expect(deferred.bookings[1].confirmation).toBeNull();
    expect(emailRequests(deferred, customizationPath)).toEqual([]);
    expect(emailRequests(deferred, previewPath)).toEqual([]);
    expect(emailRequests(deferred, sendPath)).toEqual([]);
  });

  test('switching bookings aborts an older held response and cannot replace the current canonical preview', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    await openEmailSelection(page);
    await selectBooking(page, 'Grace Bravo');
    await selectBooking(page, 'Zoe Delta');
    await adminBackend({ action: 'hold-preview' });
    await enterPreview(page);
    await expect
      .poll(async () => (await adminBackend({ action: 'snapshot' })).heldPreviews)
      .toBe(1);
    try {
      await expect(page.getByRole('status')).toContainText('Vorschau');
      await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
      const aborted = page.waitForEvent('requestfailed', {
        predicate: (request) => new URL(request.url()).search === '?/previewEmail',
      });
      // Act
      await page.getByLabel('Vorschau für:').selectOption(zoeId);
      await aborted;
      // Assert
      await expectCanonicalPreview(page, 'Zoe');
    } finally {
      await adminBackend({ action: 'release-preview' });
    }
    await expectCanonicalPreview(page, 'Zoe');
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(snapshot, previewPath).map((request) => request.body)).toEqual([
      { bookingId: graceId, timeZone: 'Europe/Berlin' },
      { bookingId: zoeId, timeZone: 'Europe/Berlin' },
    ]);
    expect(snapshot.heldPreviews).toBe(0);
    expect(emailRequests(snapshot, sendPath)).toEqual([]);
  });

  test('failed preview blocks confirmation until an explicit retry renders successfully', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    await openEmailSelection(page);
    await selectBooking(page, 'Linus Charlie');
    await adminBackend({ action: 'fail', failure: { stage: 'preview', outcome: 503, once: true } });
    // Act
    await enterPreview(page);
    // Assert
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByTitle('HTML-E-Mail-Vorschau')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Vorschau aktualisieren', exact: true }).click();
    await expectCanonicalPreview(page, 'Linus');
    await expect(page.getByRole('alert')).toBeHidden();
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(snapshot, previewPath).map((request) => request.status)).toEqual([
      503, 200,
    ]);
    expect(emailRequests(snapshot, sendPath)).toEqual([]);
  });

  test('missing both template warns without blocking a nonempty canonical default preview', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    const scenario = createAdminScenario();
    scenario.config.confirmation_email_subject_template = '  ';
    scenario.config.confirmation_email_body_template = [];
    await adminBackend({ action: 'reset', scenario });
    await openEmailSelection(page);
    await selectBooking(page, 'Grace Bravo');
    // Act
    await enterPreview(page);
    // Assert
    await expect(page.getByTestId('email-template-warning')).toBeVisible();
    await expectCanonicalPreview(page, 'Grace');
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(emailRequests(snapshot, previewPath)).toHaveLength(1);
    expect(emailRequests(snapshot, sendPath)).toEqual([]);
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
