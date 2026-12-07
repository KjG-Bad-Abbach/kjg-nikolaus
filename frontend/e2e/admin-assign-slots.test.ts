import type { Locator, Page } from '@playwright/test';
import { createAdminScenario, type AdminSnapshot } from './fixtures/adminHttpBackend';
import {
  controlAdminBackend,
  expect,
  followInternalLink,
  loginAdmin,
  test as adminTest,
} from './fixtures/adminTest';

function assignmentScenario(): ReturnType<typeof createAdminScenario> {
  const scenario = createAdminScenario();
  // The browser's visual clock is in 2030; assignment also needs a past real-server deadline.
  scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
  return scenario;
}

function assignedGraceScenario(): ReturnType<typeof createAdminScenario> {
  const scenario = assignmentScenario();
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

function teamAssignmentScenario(): ReturnType<typeof createAdminScenario> {
  const scenario = assignedGraceScenario();
  scenario.teams = [
    { id: 1101, documentId: 'team-later', name: 'Later', date: '2030-12-07' },
    { id: 1102, documentId: 'team-today', name: 'Today', date: '2030-12-05' },
    { id: 1103, documentId: 'team-tomorrow', name: 'Tomorrow', date: '2030-12-07' },
  ];
  return scenario;
}

function slotCell(page: Page, slotId: string): Locator {
  return page.locator(`[data-testid="time-slot-cell"][data-slot-id="${slotId}"]`);
}

function bookingCheckbox(page: Page, slotId: string, bookingId: string): Locator {
  return slotCell(page, slotId)
    .locator(`[data-booking-id="${bookingId}"]`)
    .getByTestId('booking-checkbox');
}

function graceTeam(page: Page, slotId: string): Locator {
  return slotCell(page, slotId).getByRole('combobox', {
    name: 'Team: Grace Bravo',
    exact: true,
  });
}

function assignmentRequests(snapshot: AdminSnapshot): AdminSnapshot['requests'] {
  return snapshot.requests.filter((request) => request.path === '/api/booking-confirmations');
}

function teamWrites(snapshot: AdminSnapshot): AdminSnapshot['requests'] {
  return snapshot.requests.filter(
    (request) => request.path.startsWith('/api/teams') && request.method !== 'GET',
  );
}

function teamCard(page: Page, teamId: string): Locator {
  return page.locator(`[data-testid="team-card"][data-team-id="${teamId}"]`);
}

function dayGroup(page: Page, date: string): Locator {
  return page.locator(`[data-testid="day-group"][data-date="${date}"]`);
}

async function expectTeamNames(names: string[]): Promise<void> {
  await expect
    .poll(async () =>
      (await controlAdminBackend({ action: 'snapshot' })).teams.map(({ name }) => name),
    )
    .toEqual(names);
}

function bookingCopies(page: Page, bookingId: string): Locator {
  return page.getByTestId('booking-checkbox-group').locator(`[data-booking-id="${bookingId}"]`);
}

async function expectActiveBooking(page: Page, bookingId: string): Promise<void> {
  const copies = page.locator(`[data-booking-id="${bookingId}"]`);
  await expect(copies).not.toHaveCount(0);
  for (const copy of await copies.all()) await expect(copy).toHaveClass(/bg-blue-50/);
  await expect(
    page.locator(`[data-booking-id]:not([data-booking-id="${bookingId}"]).bg-blue-50`),
  ).toHaveCount(0);
  await expect(page.locator('[data-testid="team-route-visit"].bg-blue-50')).toHaveCount(0);
}

async function expandBookingCopies(page: Page, bookingId: string): Promise<void> {
  const copies = bookingCopies(page, bookingId);
  await expect(copies).not.toHaveCount(0);
  for (const copy of await copies.all()) {
    const expand = copy.getByRole('button', { name: /^Aufklappen:/ });
    if (await expand.count()) await expand.click();
    await expect(copy.locator('input[type="time"]')).toHaveCount(1);
    if ((await copy.getAttribute('data-testid')) === 'booking-checkbox-item') {
      await expect(copy.getByTestId('booking-checkbox')).toHaveCount(1);
      await expect(copy.getByRole('combobox', { includeHidden: true })).toHaveCount(1);
    }
  }
}

async function expandSchedulingRows(page: Page): Promise<void> {
  const rows = page.getByTestId('booking-checkbox-item');
  await expect(rows).not.toHaveCount(0);
  const bookingIds = await rows.evaluateAll((items) => [
    ...new Set(items.map((item) => item.getAttribute('data-booking-id')!)),
  ]);
  for (const bookingId of bookingIds) await expandBookingCopies(page, bookingId);
}

async function openBookingDetails(page: Page, bookingId: string): Promise<Locator> {
  await expandBookingCopies(page, bookingId);
  await bookingCopies(page, bookingId)
    .getByRole('button', { name: /^Details:/ })
    .first()
    .click();
  const details = page.getByTestId('booking-details');
  await expect(details).toBeVisible();
  return details;
}

async function closeBookingDetails(page: Page): Promise<void> {
  await page
    .getByTestId('booking-details')
    .getByRole('button', { name: 'Schließen', exact: true })
    .click();
  await expect(page.getByTestId('booking-details')).toBeHidden();
}

async function expectBookingDetail(
  details: Locator,
  field: 'Termin' | 'Team',
  text: string | null,
): Promise<void> {
  const label = details.getByText(field, { exact: true });
  await expect(label).toBeVisible();
  const definition = label.locator('..').locator('dd');
  const value =
    field === 'Termin' && text !== null
      ? definition.getByTestId('effective-appointment')
      : definition;
  await expect(value).toBeVisible();
  await expect(value).toHaveText(text ?? '—');
}

async function expectAppointmentCopies(
  page: Page,
  bookingId: string,
  appointment: string | null,
): Promise<void> {
  await expect(bookingCopies(page, bookingId).getByTestId('effective-appointment')).toHaveCount(0);
  const alreadyOpen = await page.getByTestId('booking-details').isVisible();
  const details = alreadyOpen
    ? page.getByTestId('booking-details')
    : await openBookingDetails(page, bookingId);
  await expectBookingDetail(details, 'Termin', appointment);
  if (!alreadyOpen) await closeBookingDetails(page);
}

function graceTime(page: Page): Locator {
  return slotCell(page, 'admin-slot-1').getByLabel('Geplante Uhrzeit: Grace Bravo', {
    exact: true,
  });
}

async function unfinishedTime(input: Locator): Promise<void> {
  // Native unfinished segments emit input without committing change.
  await input.evaluate((element: HTMLInputElement) => {
    element.value = '';
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function startImmediateSave(page: Page): Promise<void> {
  const immediateTimer_ms = 1;
  await page.clock.runFor(immediateTimer_ms);
}

async function expectTimeAction(page: Page, override: string | null): Promise<void> {
  const request = await page.waitForRequest(
    (request) =>
      request.method() === 'POST' && new URL(request.url()).search === '?/saveAssignment',
  );
  const body = request.postData()!;
  expect(new URL(request.url()).pathname).toBe('/admin/assign-slots');
  expect(request.headers().authorization).toBeUndefined();
  expect(body).toContain('name="bookingId"');
  expect(body).toContain('admin-booking-grace');
  expect(body).toContain('name="assigned_time_slot_overwrite"');
  expect(body).toContain(`\r\n\r\n${JSON.stringify(override)}\r\n`);
  expect(body).not.toContain('name="timeSlotId"');
}

async function expectSchedulingLocked(page: Page, bookingId: string): Promise<void> {
  const copies = bookingCopies(page, bookingId);
  await expect(copies).not.toHaveCount(0);
  const controls = copies.locator('input, select');
  await expect(controls).not.toHaveCount(0);
  for (const control of await controls.all()) await expect(control).toBeDisabled();
  const details = page.getByTestId('booking-details');
  if (await details.isVisible()) {
    const controls = details.locator('input, select');
    await expect(controls).toHaveCount(3);
    for (const control of await controls.all()) await expect(control).toBeDisabled();
  }
}

async function hasUnsavedWarning(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
}

async function openAssignment(page: Page): Promise<void> {
  await loginAdmin(page);
  await page.goto('/admin/assign-slots');
  await expect(page.getByTestId('time-slot-cell')).toHaveCount(3);
  await page.clock.pauseAt(new Date('2030-11-16T18:01:00.000Z'));
  await expandSchedulingRows(page);
}

async function reloadAssignment(page: Page): Promise<void> {
  await page.reload();
  await expandSchedulingRows(page);
}

async function expectSavedAssignment(
  bookingId: string,
  slotId: string | null,
  requestCount: number,
): Promise<void> {
  await expect
    .poll(async () => {
      const snapshot = await controlAdminBackend({ action: 'snapshot' });
      const confirmation = snapshot.bookings.find(
        (booking) => booking.documentId === bookingId,
      )?.confirmation;
      return {
        slotId: confirmation?.assigned_time_slot?.documentId ?? null,
        requests: assignmentRequests(snapshot).length,
      };
    })
    .toEqual({ slotId, requests: requestCount });
}

adminTest.describe('Persistent daily teams', () => {
  adminTest.use({ timezoneId: 'Europe/Berlin' });

  adminTest(
    'a real timezone remount retains the stored team calendar date after all its slots move to another day',
    async ({ page, browser, baseURL, adminBackend }) => {
      // Arrange
      const scenario = assignmentScenario();
      for (const [index, slot] of scenario.timeSlots.entries()) {
        slot.start = `2030-12-05T23:${index}0:00.000Z`;
        slot.end = `2030-12-05T23:${index}5:00.000Z`;
      }
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const originalDay = dayGroup(page, '2030-12-06');
      // Act
      await originalDay
        .getByRole('button', { name: 'Team erstellen: 06.12.2030', exact: true })
        .click();
      await originalDay.getByLabel('Neuer Teamname: 06.12.2030', { exact: true }).press('Enter');
      // Assert
      await expect(originalDay.getByLabel('Teamname: Team 1', { exact: true })).toBeVisible();
      const [team] = (await adminBackend({ action: 'snapshot' })).teams;
      const remounted = await browser.newContext({
        baseURL,
        storageState: await page.context().storageState(),
        timezoneId: 'America/New_York',
        viewport: { width: 1440, height: 900 },
      });
      const browserApiRequests: string[] = [];
      remounted.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/'))
          browserApiRequests.push(request.url());
      });
      try {
        const otherPage = await remounted.newPage();
        await otherPage.clock.install({ time: new Date('2030-11-16T18:01:00.000Z') });
        // Act
        await otherPage.goto('/admin/assign-slots');
        // Assert
        expect(
          await otherPage.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
        ).toBe('America/New_York');
        await expect(dayGroup(otherPage, '2030-12-05').getByTestId('time-slot-cell')).toHaveCount(
          3,
        );
        const teamOnlyDay = dayGroup(otherPage, '2030-12-06');
        await expect(teamOnlyDay.getByTestId('time-slot-cell')).toHaveCount(0);
        await expect(teamOnlyDay.getByTestId('day-label')).toHaveText('06.12.2030');
        await expect(teamOnlyDay.getByLabel('Teamname: Team 1', { exact: true })).toHaveValue(
          'Team 1',
        );
        // Act
        await teamOnlyDay.getByLabel('Teamname: Team 1', { exact: true }).fill('Team-only date');
        await teamOnlyDay.getByLabel('Teamname: Team 1', { exact: true }).blur();
        // Assert
        await expect(
          teamOnlyDay.getByLabel('Teamname: Team-only date', { exact: true }),
        ).toBeEditable();
        expect((await adminBackend({ action: 'snapshot' })).teams).toEqual([
          { ...team, name: 'Team-only date' },
        ]);
        // Act
        await otherPage.reload();
        // Assert
        await expect(teamCard(otherPage, team.documentId).getByRole('textbox')).toHaveValue(
          'Team-only date',
        );
        await expect(dayGroup(otherPage, '2030-12-05').getByTestId('time-slot-cell')).toHaveCount(
          3,
        );
        // Act
        await teamCard(otherPage, team.documentId)
          .getByRole('button', { name: 'Team löschen: Team-only date', exact: true })
          .click();
        // Assert
        await expectTeamNames([]);
        await expect(dayGroup(otherPage, '2030-12-06')).toHaveCount(0);
        expect(browserApiRequests).toEqual([]);
      } finally {
        await remounted.close();
      }
    },
  );
});

adminTest.describe('Persistent assignment', () => {
  adminTest.use({ timezoneId: 'Europe/Berlin' });

  adminTest(
    'manual booking link preserves usable assignment details at 320 by 256',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = assignmentScenario();
      const publicBase = `https://booking.example.test/${'familyvisits'.repeat(6)}`;
      scenario.config.external_frontend_url = publicBase;
      await adminBackend({ action: 'reset', scenario });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { value: undefined });
      });
      await openAssignment(page);
      const trigger = slotCell(page, 'admin-slot-3').getByRole('button', {
        name: 'Details: Ada Alpha',
        exact: true,
      });
      const width_px = 320;
      const height_px = 256;
      await page.setViewportSize({ width: width_px, height: height_px });
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: 'Buchungsdetails: Ada Alpha' });
      const region = dialog.getByRole('region', { name: 'Buchungsangaben' });
      const copy = dialog.getByRole('button', { name: 'Buchungslink kopieren', exact: true });

      // Act
      await copy.press('Enter');

      // Assert
      await expect(dialog.getByRole('status')).toHaveText(
        'Markiere den Buchungslink und kopiere ihn manuell.',
      );
      await expect(copy).toBeFocused();
      expect(await region.evaluate((element) => element.clientHeight)).toBeGreaterThan(0);
      await region.scrollIntoViewIfNeeded();
      await expect(region).toBeInViewport();

      // Act
      await page.keyboard.press('Tab');

      // Assert
      const field = dialog.getByRole('textbox', { name: 'Buchungslink', exact: true });
      await expect(field).toBeFocused();
      await expect(field).toHaveValue(`${publicBase}/?id=admin-booking-ada`);
      await expect(field).toBeInViewport();
      expect(await field.evaluate((element) => element.scrollWidth)).toBe(
        await field.evaluate((element) => element.clientWidth),
      );

      const chooser = dialog.getByRole('combobox', { name: 'Zeitslot: Ada Alpha', exact: true });
      const close = dialog.getByRole('button', { name: 'Schließen', exact: true });
      const panel = dialog.getByTestId('booking-details');

      // Act
      for (const previousTabStop of [copy, close, region]) {
        await page.keyboard.press('Shift+Tab');
        await expect(previousTabStop).toBeFocused();
        if (previousTabStop === close) await expect(close).toBeInViewport();
      }

      // Assert
      await expect(chooser).not.toBeInViewport();
      expect(await panel.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

      // Act
      await page.keyboard.press('Home');

      // Assert
      await expect.poll(() => panel.evaluate((element) => element.scrollTop)).toBe(0);
      await expect(region).toBeFocused();
      await expect(
        dialog.getByRole('heading', { name: 'Buchungsdetails: Ada Alpha' }),
      ).toBeInViewport();

      // Act
      // Home reveals the heading, but the chooser is below the fold at this viewport.
      const time = dialog.getByLabel('Geplante Uhrzeit: Ada Alpha', { exact: true });
      await page.keyboard.press('Shift+Tab');

      // Assert
      await expect(time).toBeFocused();

      // Act
      // The native time input can consume several tabs, even when its host does not match :focus.
      const maxReverseTabs = 4;
      for (
        let tab = 0;
        tab < maxReverseTabs &&
        (await time.evaluate((element) => element === document.activeElement));
        tab++
      ) {
        await page.keyboard.press('Shift+Tab');
      }

      // Assert
      await expect(chooser).toBeFocused();
      await expect(chooser).toBeInViewport();

      // Act
      await close.click();

      // Assert
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
    },
  );

  adminTest(
    'popup slot editing retains capacity, stacked approval and saved state through failed save retry',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = assignedGraceScenario();
      scenario.timeSlots[0].max_bookings = 1;
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const origin = slotCell(page, 'admin-slot-3').getByRole('group', {
        name: 'Ada Alpha',
        exact: true,
      });
      await origin.getByRole('button', { name: 'Details: Ada Alpha', exact: true }).click();
      const details = page.getByTestId('booking-details');
      const chooser = details.getByRole('combobox', { name: 'Zeitslot: Ada Alpha', exact: true });
      const approval = page.getByRole('dialog', {
        name: 'Bestätigung erforderlich',
        exact: true,
      });
      const unsaved = details.getByRole('group', {
        name: 'Nicht gespeichert: Ada Alpha',
        exact: true,
      });
      // Assert
      await expect(chooser).toHaveValue('admin-slot-3');
      await expect(chooser.locator('option[value="admin-slot-1"]')).toHaveJSProperty(
        'disabled',
        true,
      );
      await expect(chooser.locator('option[value="admin-slot-1"]')).toContainText('Voll');
      await expect(chooser.locator('option[value="admin-slot-2"]')).toHaveJSProperty(
        'disabled',
        false,
      );
      // Act
      await chooser.focus();
      // Assert
      await expect(chooser).toBeFocused();
      // Act
      await chooser.selectOption('admin-slot-2');
      // Assert
      await expect(approval).toContainText('Bestätigung als gesendet markiert');
      await expect(chooser).toHaveValue('admin-slot-3');
      // Act
      await page.keyboard.press('Escape');
      // Assert
      await expect(approval).toHaveCount(0);
      await expect(details).toBeVisible();
      await expect(chooser).toBeFocused();
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      // Act
      await adminBackend({
        action: 'fail',
        failure: { stage: 'assignment', outcome: 503, once: true },
      });
      await chooser.selectOption('admin-slot-2');
      await page.getByTestId('confirm-dialog-confirm').press('Enter');
      await startImmediateSave(page);
      // Assert
      await expect(
        unsaved.getByRole('button', { name: 'Erneut versuchen', exact: true }),
      ).toBeVisible();
      await expect(chooser).toBeDisabled();
      await expect(chooser).toHaveValue('admin-slot-3');
      await expect(details.getByTestId('confirmation-status')).toHaveText('Als gesendet markiert');
      await expectAppointmentCopies(page, 'admin-booking-ada', '05.12.2030 20:00 Uhr');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
      // Act
      await unsaved.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      // Assert
      await expect(approval).toContainText('Bestätigung als gesendet markiert');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
      // Act
      await page.getByTestId('confirm-dialog-confirm').press('Enter');
      await startImmediateSave(page);
      // Assert
      const savedSlotId = 'admin-slot-2';
      await expectSavedAssignment('admin-booking-ada', savedSlotId, 2);
      await expect(chooser).toHaveValue(savedSlotId);
      await expect(chooser).toBeEnabled();
      await expect(details.getByTestId('confirmation-status')).toHaveText('Bestätigung ausstehend');
      expect(await hasUnsavedWarning(page)).toBe(false);
      // Act
      await page.keyboard.press('Escape');
      // Assert
      await expect(details).toBeHidden();
      await expect(origin).toBeFocused();
      // Act
      await reloadAssignment(page);
      const reloaded = await openBookingDetails(page, 'admin-booking-ada');
      // Assert
      await expect(
        reloaded.getByRole('combobox', { name: 'Zeitslot: Ada Alpha', exact: true }),
      ).toHaveValue(savedSlotId);
      expect(
        (await adminBackend({ action: 'snapshot' })).bookings[0].confirmation?.confirmation_sent,
      ).toBe(false);
    },
  );

  adminTest(
    'native grouped team selection assigns its row without a checkbox and acknowledges unique saved membership only',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = teamAssignmentScenario();
      scenario.bookings[1].confirmation = null;
      scenario.bookings[0].confirmation!.assigned_team = scenario.teams[1];
      scenario.timeSlots[2].start = scenario.timeSlots[1].start;
      scenario.timeSlots[2].end = scenario.timeSlots[1].end;
      scenario.bookings[2].confirmation = {
        ...scenario.bookings[0].confirmation!,
        id: 903,
        documentId: 'admin-confirmation-linus',
        assigned_time_slot: scenario.timeSlots[0],
        assigned_time_slot_overwrite: scenario.timeSlots[1].start,
        confirmation_sent: false,
      };
      scenario.teams.reverse();
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const select = graceTeam(page, 'admin-slot-2');
      // Assert
      expect(await select.evaluate((element) => element.tagName)).toBe('SELECT');
      expect(
        await select
          .locator('optgroup')
          .evaluateAll((groups) => groups.map((group) => group.getAttribute('label'))),
      ).toEqual(['05.12.2030', '07.12.2030']);
      await expect(select.locator('optgroup option')).toHaveText([
        'Today · Besuche: 2 · Frei in diesem Zeitslot · Zeitkonflikte: 2',
        'Anderer Tag: Later · Besuche: 0 · Frei in diesem Zeitslot',
        'Anderer Tag: Tomorrow · Besuche: 0 · Frei in diesem Zeitslot',
      ]);
      expect(
        await dayGroup(page, '2030-12-07')
          .getByTestId('team-card')
          .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-team-id'))),
      ).toEqual(['team-later', 'team-tomorrow']);
      await expect(
        slotCell(page, 'admin-slot-3')
          .getByRole('combobox', { name: 'Team: Zoe Delta', exact: true })
          .locator('option[value="team-today"]'),
      ).toHaveText('Today · Besuche: 2 · Belegt in diesem Zeitslot · Zeitkonflikte: 2');
      await expect(
        slotCell(page, 'admin-slot-1')
          .getByRole('combobox', { name: 'Team: Zoe Delta', exact: true })
          .locator('option[value="team-today"]'),
      ).toHaveText('Today · Besuche: 2 · Belegt in diesem Zeitslot');
      await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace')).not.toBeChecked();
      await adminBackend({ action: 'hold-assignment' });
      const independentTeam = slotCell(page, 'admin-slot-1').getByRole('combobox', {
        name: 'Team: Zoe Delta',
        exact: true,
      });
      // Act
      await select.focus();
      await select.selectOption('team-today');
      // Assert
      await expect(
        page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true }),
      ).toContainText('Zeitkonflikt im Team Today');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      // Act
      await page.getByTestId('confirm-dialog-confirm').click();
      await startImmediateSave(page);
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      try {
        // Assert
        await expect(select).toHaveValue('');
        await expect(select.locator('option[value="team-today"]')).toHaveText(
          'Today · Besuche: 2 · Frei in diesem Zeitslot · Zeitkonflikte: 2',
        );
        await expectSchedulingLocked(page, 'admin-booking-grace');
        await expect(
          bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace'),
        ).not.toBeChecked();
        const details = await openBookingDetails(page, 'admin-booking-grace');
        await expectAppointmentCopies(page, 'admin-booking-grace', null);
        await expectBookingDetail(details, 'Team', null);
        await closeBookingDetails(page);
        await expect(independentTeam).toBeEnabled();
        expect(await hasUnsavedWarning(page)).toBe(true);
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))[0].body).toEqual({
          data: {
            booking: 'admin-booking-grace',
            assigned_time_slot: 'admin-slot-2',
            assigned_team: 'team-today',
          },
        });
        // Inspecting the popup deliberately left the saving control; acknowledgment must not steal focus back.
        await independentTeam.focus();
        await expect(independentTeam).toBeFocused();
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      // Assert
      await expect(select).toHaveValue('team-today');
      await expect(independentTeam).toBeFocused();
      await expect(select).not.toBeFocused();
      await expandBookingCopies(page, 'admin-booking-grace');
      await expect(graceTeam(page, 'admin-slot-1')).toHaveValue('');
      await expect(select.locator('option[value="team-today"]')).toHaveText(
        'Today · Besuche: 3 · Aktuelles Team · Zeitkonflikte: 2',
      );
      await expect(
        slotCell(page, 'admin-slot-2')
          .getByRole('combobox', { name: 'Team: Zoe Delta', exact: true })
          .locator('option[value="team-today"]'),
      ).toHaveText('Today · Besuche: 3 · Belegt in diesem Zeitslot · Zeitkonflikte: 3');
      const details = await openBookingDetails(page, 'admin-booking-grace');
      await expectAppointmentCopies(page, 'admin-booking-grace', '05.12.2030 19:00 Uhr');
      await expectBookingDetail(details, 'Team', 'Today (05.12.2030)');
      await closeBookingDetails(page);
      expect(await hasUnsavedWarning(page)).toBe(false);
      // Act
      await reloadAssignment(page);
      // Assert
      await expect(select).toHaveValue('team-today');
      await expect(select.locator('option[value="team-today"]')).toHaveText(
        'Today · Besuche: 3 · Aktuelles Team · Zeitkonflikte: 2',
      );
      await expect(graceTeam(page, 'admin-slot-1')).toHaveValue('');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
    },
  );

  adminTest(
    'sent native team reassignment preserves the full slot instant as a materialized override after keyboard cancellation and approval',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = teamAssignmentScenario();
      scenario.timeSlots[0].start = '2030-12-05T17:00:47.123Z';
      Object.assign(scenario.bookings[1].confirmation!, {
        confirmation_sent: true,
        assigned_time_slot_overwrite: null,
      });
      const effective = scenario.timeSlots[0].start;
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const select = graceTeam(page, 'admin-slot-2');
      const approval = page.getByRole('dialog', {
        name: 'Bestätigung erforderlich',
        exact: true,
      });
      // Act
      await select.focus();
      await select.selectOption('team-tomorrow');
      // Assert
      await expect(approval).toContainText('Teamtag 07.12.2030');
      await expect(approval).toContainText('Bestätigung als gesendet markiert');
      await expectSchedulingLocked(page, 'admin-booking-grace');
      // Act
      await page.keyboard.press('Escape');
      // Assert
      await expect(approval).toHaveCount(0);
      await expect(select).toHaveValue('');
      await expect(select).toBeFocused();
      await expectActiveBooking(page, 'admin-booking-grace');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      expect((await adminBackend({ action: 'snapshot' })).bookings[1].confirmation).toEqual(
        scenario.bookings[1].confirmation,
      );
      // Act
      await select.selectOption('team-tomorrow');
      await page.getByTestId('confirm-dialog-confirm').focus();
      await page.keyboard.press('Enter');
      await startImmediateSave(page);
      // Assert
      await expect(select).toHaveValue('team-tomorrow');
      await expect(select).toBeFocused();
      await expectActiveBooking(page, 'admin-booking-grace');
      const saved = await adminBackend({ action: 'snapshot' });
      expect(assignmentRequests(saved).map(({ body }) => body)).toEqual([
        {
          data: {
            booking: 'admin-booking-grace',
            assigned_time_slot: 'admin-slot-2',
            assigned_team: 'team-tomorrow',
            assigned_time_slot_overwrite: effective,
          },
        },
      ]);
      expect(saved.bookings[1].confirmation).toMatchObject({
        assigned_time_slot: { documentId: 'admin-slot-2' },
        assigned_team: { documentId: 'team-tomorrow', date: '2030-12-07' },
        assigned_time_slot_overwrite: effective,
        confirmation_sent: false,
      });
      // Act
      await reloadAssignment(page);
      // Assert
      await expect(select).toHaveValue('team-tomorrow');
      await expect(graceTeam(page, 'admin-slot-1')).toHaveValue('');
      const details = await openBookingDetails(page, 'admin-booking-grace');
      await expectBookingDetail(details, 'Termin', '05.12.2030 18:00 Uhr');
      await expectBookingDetail(details, 'Team', 'Tomorrow (07.12.2030)');
      const originalRange = details.getByTestId('original-slot-reference').locator('s');
      await expect(originalRange).toBeVisible();
      await expect(originalRange).toHaveText('05.12.2030 19:00 - 19:30 Uhr');
    },
  );

  adminTest(
    'optional native removal offers no assignment targets, fits mobile and retains booking focus when the select disappears',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = teamAssignmentScenario();
      scenario.bookings[2].confirmation = {
        ...scenario.bookings[1].confirmation!,
        id: 903,
        documentId: 'admin-confirmation-linus',
        assigned_team: scenario.teams[1],
        assigned_time_slot_overwrite: '2030-12-05T18:15:43.987Z',
        confirmation_sent: true,
      };
      await adminBackend({ action: 'reset', scenario });
      await page.setViewportSize({ width: 375, height: 900 });
      await openAssignment(page);
      await page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ }).click();
      const row = page
        .getByTestId('optional-bookings')
        .getByRole('group', { name: 'Linus Charlie', exact: true });
      const select = row.getByRole('combobox', { name: 'Team: Linus Charlie', exact: true });
      // Assert
      expect(await select.evaluate((element) => element.tagName)).toBe('SELECT');
      await expect(select.locator('optgroup')).toHaveCount(0);
      await expect(select.locator('option')).toHaveCount(2);
      expect(
        await select
          .locator('option[value="team-today"]')
          .evaluate((option: HTMLOptionElement) => option.disabled),
      ).toBe(true);
      await expect(select.locator('option[data-remove-team]')).toHaveText(
        'Team entfernen · Termin und Zeitslot bleiben erhalten',
      );
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      // Act
      await select.focus();
      await select.selectOption({ label: 'Team entfernen · Termin und Zeitslot bleiben erhalten' });
      await startImmediateSave(page);
      // Assert
      await expect(select).toHaveCount(0);
      await expect(
        row.getByLabel('Geplante Uhrzeit: Linus Charlie', { exact: true }),
      ).toBeFocused();
      await expectActiveBooking(page, 'admin-booking-linus');
      const details = await openBookingDetails(page, 'admin-booking-linus');
      await expectAppointmentCopies(page, 'admin-booking-linus', '05.12.2030 19:15 Uhr');
      await expectBookingDetail(details, 'Team', null);
      await closeBookingDetails(page);
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-linus')).toBeChecked();
      const saved = await adminBackend({ action: 'snapshot' });
      expect(assignmentRequests(saved).map(({ body }) => body)).toEqual([
        { data: { booking: 'admin-booking-linus', assigned_team: null } },
      ]);
      expect(saved.bookings[2].confirmation).toEqual({
        ...scenario.bookings[2].confirmation,
        assigned_team: null,
      });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
    },
  );

  adminTest(
    'sent appointment change shows acknowledged pending feedback through reload and follows up without selecting or sending',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = assignedGraceScenario();
      scenario.bookings[1].confirmation!.confirmation_sent = true;
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const status = page.getByTestId('booking-details').getByTestId('confirmation-status');
      const pending = page.getByRole('button', {
        name: /Bestätigung ausstehend:/,
        includeHidden: true,
      });
      await expect(pending).toContainText(': 0');
      // Act
      await graceTime(page).fill('19:15');
      // Assert
      await expect(page.getByRole('dialog')).toContainText('aktualisierte Bestätigung');
      // Act
      await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      // Assert
      await openBookingDetails(page, 'admin-booking-grace');
      await expect(status).toHaveText('Als gesendet markiert');
      await closeBookingDetails(page);
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(0);
      // Act
      await graceTime(page).fill('19:15');
      await adminBackend({ action: 'hold-assignment' });
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await startImmediateSave(page);
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      try {
        // Assert
        await openBookingDetails(page, 'admin-booking-grace');
        await expect(status).toHaveText('Als gesendet markiert');
        await expect(pending).toContainText(': 0');
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      // Assert
      await expect(pending).toContainText(': 1');
      await expect(status).toHaveText('Bestätigung ausstehend');
      // Act
      await reloadAssignment(page);
      // Assert
      await expect(pending).toContainText(': 1');
      await openBookingDetails(page, 'admin-booking-grace');
      await expect(status).toHaveText('Bestätigung ausstehend');
      async function expectEmailFollowUp(): Promise<void> {
        await expect(page).toHaveURL(/\/admin\/send-emails\?bookingId=admin-booking-grace$/);
        const target = page
          .getByTestId('booking-row')
          .filter({ has: page.getByRole('checkbox', { name: 'Auswählen: Grace Bravo' }) });
        await expect(target).toBeFocused();
        await expect(target.getByRole('checkbox')).not.toBeChecked();
        await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
        expect(
          (await adminBackend({ action: 'snapshot' })).requests.filter((request) =>
            /\/(send-emails|preview-email)$/.test(request.path),
          ),
        ).toEqual([]);
      }

      // Act
      await followInternalLink(
        page,
        page.getByTestId('booking-details').getByRole('link', { name: 'Bestätigung vorbereiten' }),
      );
      // Assert
      await expectEmailFollowUp();
      // Act
      await page.reload();
      // Assert
      await expectEmailFollowUp();
    },
  );

  adminTest(
    'branding internal route exit with unfinished work retains cancelled edits and discards only unsaved input after approval',
    async ({ page, adminBackend }) => {
      // Arrange
      await adminBackend({ action: 'reset', scenario: assignedGraceScenario() });
      await openAssignment(page);
      await unfinishedTime(graceTime(page));
      const exitLink = page.getByRole('link', {
        name: 'KjG Admin Verwaltung der Nikolaus-Buchungen',
        exact: true,
      });
      const selection = bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace');
      const dialogs: string[] = [];
      let approveExit = false;
      page.on('dialog', async (dialog) => {
        dialogs.push(dialog.type());
        expect(dialog.message()).toMatch(/nicht gespeicherte Zuweisungs- oder Teamänderungen/i);
        if (approveExit) await dialog.accept();
        else await dialog.dismiss();
      });

      // Act
      await followInternalLink(page, exitLink);
      // Assert
      await expect(page).toHaveURL(/\/admin\/assign-slots$/);
      expect(dialogs).toEqual(['confirm']);
      await expect(selection).toBeChecked();
      await expect(graceTime(page)).toHaveValue('');
      await expect(
        page.getByRole('group', {
          name: 'Nicht gespeichert: Grace Bravo',
          exact: true,
          includeHidden: true,
        }),
      ).toBeVisible();
      expect(await hasUnsavedWarning(page)).toBe(true);
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(0);

      // Act
      approveExit = true;
      await followInternalLink(page, exitLink);
      // Assert
      await expect(page).toHaveURL(/\/admin$/);
      expect(dialogs).toEqual(['confirm', 'confirm']);
      expect(await hasUnsavedWarning(page)).toBe(false);
      await startImmediateSave(page);
      const snapshot = await adminBackend({ action: 'snapshot' });
      expect(assignmentRequests(snapshot)).toHaveLength(0);
      expect(snapshot.bookings[1].confirmation?.assigned_time_slot?.documentId).toBe(
        'admin-slot-1',
      );

      // Act
      await page.goBack();
      // Assert
      await expect(page).toHaveURL(/\/admin\/assign-slots$/);
      await expect(selection).toBeChecked();
      await expect(
        page.getByRole('group', { name: 'Nicht gespeichert: Grace Bravo', exact: true }),
      ).toHaveCount(0);
    },
  );

  adminTest(
    'accepted internal exit can acknowledge a held save while the destination load is held',
    async ({ page, adminBackend }) => {
      // Arrange
      await adminBackend({ action: 'reset', scenario: assignmentScenario() });
      await openAssignment(page);
      await page.evaluate(() => {
        const link = document.createElement('a');
        link.href = '/admin';
        link.textContent = 'Leave assignment';
        link.dataset.sveltekitPreloadData = 'off';
        document.body.append(link);
        const hashLink = document.createElement('a');
        hashLink.href = '#assignments';
        hashLink.textContent = 'Assignment section';
        document.body.append(hashLink);
      });
      await adminBackend({ action: 'hold-assignment' });
      await bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace').click();
      await startImmediateSave(page);
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      let releaseDestination!: () => void;
      const destinationLoad = new Promise<void>((resolve) => {
        releaseDestination = resolve;
      });
      let destinationRequested = false;
      await page.route('**/admin/__data.json*', async (route) => {
        destinationRequested = true;
        await destinationLoad;
        await route.continue();
      });
      const dialogs: Array<{ type: string; message: string }> = [];
      page.on('dialog', async (dialog) => {
        dialogs.push({ type: dialog.type(), message: dialog.message() });
        await dialog.accept();
      });
      let assignmentReleased = false;
      try {
        // Act
        await page.getByRole('link', { name: 'Assignment section', exact: true }).click();
        // Assert
        await expect(page).toHaveURL(/\/admin\/assign-slots#assignments$/);
        expect(dialogs).toEqual([]);
        const pending = await adminBackend({ action: 'snapshot' });
        expect(pending.heldAssignments).toBe(1);
        expect(assignmentRequests(pending)).toHaveLength(1);
        await expect(
          bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace'),
        ).not.toBeChecked();
        expect(await hasUnsavedWarning(page)).toBe(true);

        // Act
        await followInternalLink(
          page,
          page.getByRole('link', { name: 'Leave assignment', exact: true }),
        );
        // Assert
        await expect.poll(() => destinationRequested).toBe(true);
        expect(dialogs).toEqual([
          {
            type: 'confirm',
            message:
              'Nicht gespeicherte Zuweisungs- oder Teamänderungen können verloren gehen. Möchtest du diese Seite verlassen? Ausstehende Speichervorgänge können noch beginnen oder abgeschlossen werden, bevor der Seitenwechsel abgeschlossen ist.',
          },
        ]);
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
        await expect(
          bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace'),
        ).not.toBeChecked();
        expect(await hasUnsavedWarning(page)).toBe(true);
        // Act
        await adminBackend({ action: 'release-assignment' });
        assignmentReleased = true;
        // Assert
        await expectSavedAssignment('admin-booking-grace', 'admin-slot-1', 1);
        await expect(page.getByTestId('autosave-success')).toBeVisible();
        await expect(page).toHaveURL(/\/admin\/assign-slots#assignments$/);
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
        expect(await hasUnsavedWarning(page)).toBe(false);
      } finally {
        if (!assignmentReleased) await adminBackend({ action: 'release-assignment' });
        releaseDestination();
      }
      // Assert
      await expect(page).toHaveURL(/\/admin$/);
      expect(await hasUnsavedWarning(page)).toBe(false);
      expect(dialogs).toHaveLength(1);
      // Act
      await page.goBack();
      // Assert
      await expect(page).toHaveURL(/\/admin\/assign-slots#assignments$/);
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-1', 1);
      expect(await hasUnsavedWarning(page)).toBe(false);
    },
  );

  for (const destination of ['full document', 'external'] as const) {
    adminTest(
      `${destination} navigation with unfinished time uses only the existing unload warning`,
      async ({ page, adminBackend }) => {
        // Arrange
        await adminBackend({ action: 'reset', scenario: assignedGraceScenario() });
        await openAssignment(page);
        await page.evaluate((destination) => {
          const link = document.createElement('a');
          link.href = '/admin';
          link.textContent = 'Leave assignment';
          if (destination === 'full document') link.dataset.sveltekitReload = '';
          else link.rel = 'external';
          document.body.append(link);
        }, destination);
        await unfinishedTime(graceTime(page));
        const dialogs: string[] = [];
        let approveExit = false;
        page.on('dialog', async (dialog) => {
          dialogs.push(dialog.type());
          if (approveExit) await dialog.accept();
          else await dialog.dismiss();
        });
        // Act
        await page.getByRole('link', { name: 'Leave assignment', exact: true }).click();
        // Assert
        await expect(page).toHaveURL(/\/admin\/assign-slots$/);
        expect(dialogs).toEqual(['beforeunload']);
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
        await expect(graceTime(page)).toHaveValue('');
        expect(await hasUnsavedWarning(page)).toBe(true);
        // Act
        approveExit = true;
        await page.getByRole('link', { name: 'Leave assignment', exact: true }).click();
        // Assert
        await expect(page).toHaveURL(/\/admin$/);
        expect(dialogs).toEqual(['beforeunload', 'beforeunload']);
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      },
    );
  }

  adminTest(
    'immediately creates a missing confirmation through a private action and reloads the later-page slot',
    async ({ page, adminBackend, isMobile }) => {
      // Arrange
      await adminBackend({ action: 'reset', scenario: assignmentScenario() });
      await loginAdmin(page);
      await page.goto('/admin/assign-slots');
      const actionRequests: Array<{
        url: string;
        authorization: string | undefined;
        body: string;
      }> = [];
      page.on('request', (request) => {
        if (request.method() === 'POST')
          actionRequests.push({
            url: request.url(),
            authorization: request.headers().authorization,
            body: request.postData() ?? '',
          });
      });
      // Assert
      await expect(
        page.getByRole('heading', { name: 'Zeitslot-Zuweisung', exact: true }),
      ).toBeVisible();
      await expect(page.getByTestId('deadline-gate-editable')).toBeVisible();
      await expect(page.getByTestId('day-label')).toHaveCount(1);
      await expect(page.getByTestId('time-slot-label')).toHaveText([
        '05.12.2030 18:00 - 18:30 Uhr',
        '05.12.2030 19:00 - 19:30 Uhr',
        '05.12.2030 20:00 - 20:30 Uhr',
      ]);
      await expect(page.getByTestId('booking-checkbox-item')).toHaveCount(9);
      await expect(page.locator('[data-booking-id].bg-blue-50')).toHaveCount(0);
      const adaElsewhere = slotCell(page, 'admin-slot-1').locator(
        '[data-booking-id="admin-booking-ada"]',
      );
      await expect(adaElsewhere).toHaveClass(/text-gray-400/);
      await expect(adaElsewhere.getByText('Ada Alpha', { exact: true })).toHaveClass(
        /line-through/,
      );
      if (!isMobile) {
        // Act
        await adaElsewhere.hover();
        // Assert
        await expect(page.locator('[data-booking-id].bg-blue-50')).toHaveCount(0);
      }
      // Act
      const address = adaElsewhere.getByTestId('booking-address');
      if (isMobile) await address.tap();
      else await address.click();
      // Assert
      await expect(adaElsewhere.getByRole('checkbox')).toHaveCount(0);
      await expect(bookingCopies(page, 'admin-booking-ada')).toHaveCount(3);
      await expectActiveBooking(page, 'admin-booking-ada');
      // Act
      const scrollBefore_px = await page.evaluate(() => window.scrollY);
      await page.evaluate(() => window.scrollBy(0, window.innerHeight));
      // Assert
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore_px);
      await expectActiveBooking(page, 'admin-booking-ada');
      // Act
      if (!isMobile) {
        await bookingCopies(page, 'admin-booking-grace').first().hover();
        // Assert
        await expectActiveBooking(page, 'admin-booking-ada');
        // Act
        await page.getByTestId('day-label').hover();
      }
      await page.getByRole('heading', { name: 'Zeitslot-Zuweisung', exact: true }).click();
      await page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ }).focus();
      // Assert
      await expectActiveBooking(page, 'admin-booking-ada');
      // Act
      if (isMobile) await address.tap();
      else await address.click();
      // Assert
      await expectActiveBooking(page, 'admin-booking-ada');
      // Act
      const disclosure = adaElsewhere.getByRole('button', {
        name: 'Aufklappen: Ada Alpha',
        exact: true,
      });
      await disclosure.focus();
      await disclosure.press('Enter');
      // Assert
      await expectActiveBooking(page, 'admin-booking-ada');
      await expect(adaElsewhere.getByRole('checkbox')).not.toBeChecked();
      // Act
      await bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace').focus();
      // Assert
      await expectActiveBooking(page, 'admin-booking-grace');
      // Act
      const teamlessName = page.getByTestId('teamless-bookings').getByText('Ada Alpha', {
        exact: true,
      });
      if (isMobile) await teamlessName.tap();
      else await teamlessName.click();
      // Assert
      await expectActiveBooking(page, 'admin-booking-ada');
      // Act
      await expandSchedulingRows(page);
      // Assert
      await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-ada')).toBeChecked();
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-ada')).not.toBeChecked();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const inventory = await adminBackend({ action: 'snapshot' });
      // Login loads the overview inventory before assignment loads the same native pages.
      expect(
        inventory.requests
          .filter((request) => request.path === '/api/time-slots')
          .map((request) => new URLSearchParams(request.query).get('pagination[page]')),
      ).toEqual(['1', '2', '1', '2']);
      expect(assignmentRequests(inventory)).toEqual([]);
      expect(actionRequests).toEqual([]);
      // Act
      await page.clock.pauseAt(new Date('2030-11-16T18:01:00.000Z'));
      await adminBackend({ action: 'hold-assignment' });
      await bookingCheckbox(page, 'admin-slot-3', 'admin-booking-grace').click();
      await startImmediateSave(page);
      // Assert
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      try {
        await expect(
          bookingCheckbox(page, 'admin-slot-3', 'admin-booking-grace'),
        ).not.toBeChecked();
        await expect(
          page.getByRole('group', { name: 'Nicht gespeichert: Grace Bravo', exact: true }),
        ).toBeVisible();
        await expectSchedulingLocked(page, 'admin-booking-grace');
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-3', 1);
      await expect(page.getByTestId('autosave-success')).toBeVisible();
      const snapshot = await adminBackend({ action: 'snapshot' });
      const [write] = assignmentRequests(snapshot);
      expect(write.method).toBe('POST');
      expect(write.status).toBe(201);
      expect(write.body).toEqual({
        data: { booking: 'admin-booking-grace', assigned_time_slot: 'admin-slot-3' },
      });
      expect(write.headers.authorization).toMatch(/^Bearer ey/);
      expect(write.headers.cookie).toBeUndefined();
      expect(actionRequests).toHaveLength(1);
      expect(new URL(actionRequests[0].url).pathname).toBe('/admin/assign-slots');
      expect(new URL(actionRequests[0].url).search).toBe('?/saveAssignment');
      expect(actionRequests[0].authorization).toBeUndefined();
      expect(actionRequests[0].body).toContain('bookingId');
      expect(actionRequests[0].body).toContain('admin-booking-grace');
      expect(actionRequests[0].body).toContain('timeSlotId');
      expect(actionRequests[0].body).toContain('admin-slot-3');
      const jwt = write.headers.authorization!.slice(7);
      expect(await page.content()).not.toContain(jwt);
      expect(await page.evaluate(() => document.cookie)).not.toContain(jwt);
      expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(jwt);
      await reloadAssignment(page);
      await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-grace')).toBeChecked();
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).not.toBeChecked();
    },
  );

  adminTest(
    'future deadline permits read-only details but disables keyboard editing and rejects direct assignment writes',
    async ({ page, adminBackend, baseURL }) => {
      // Arrange
      const scenario = createAdminScenario();
      scenario.teams = [
        { id: 1101, documentId: 'team-first', name: 'Read-only team', date: '2030-12-05' },
      ];
      await adminBackend({ action: 'reset', scenario });
      await loginAdmin(page);
      // Act
      await page.goto('/admin/assign-slots');
      // Assert
      await expect(page.getByTestId('time-slot-cell')).toHaveCount(3);
      await expect(page.getByTestId('deadline-gate-warning')).toBeVisible();
      await expandSchedulingRows(page);
      const team = teamCard(page, 'team-first');
      await expect(team.getByLabel('Teamname: Read-only team', { exact: true })).toHaveValue(
        'Read-only team',
      );
      await expect(team.getByRole('textbox')).toBeDisabled();
      await expect(
        team.getByRole('button', { name: 'Team löschen: Read-only team', exact: true }),
      ).toBeDisabled();
      await expect(
        page.getByRole('button', { name: 'Team erstellen: 05.12.2030', exact: true }),
      ).toBeDisabled();
      await expect(page.getByTestId('booking-checkbox')).toHaveCount(9);
      for (const checkbox of await page.getByTestId('booking-checkbox').all())
        await expect(checkbox).toBeDisabled();
      const optionalClock = page.getByTestId('optional-bookings').locator('input[type="time"]');
      await expect(optionalClock).toHaveCount(1);
      await expect(optionalClock).toBeDisabled();
      const preferredCopyCount = scenario.bookings.reduce(
        (count, booking) => count + booking.time_slots.length,
        0,
      );
      const controlsPerPreferredCopy = 2;
      await expect(page.locator('[data-booking-id] select, input[type="time"]')).toHaveCount(
        preferredCopyCount * controlsPerPreferredCopy + (await optionalClock.count()),
      );
      for (const control of await page
        .locator('[data-booking-id] select, input[type="time"]')
        .all())
        await expect(control).toBeDisabled();
      const unassigned = bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace');
      const assigned = bookingCheckbox(page, 'admin-slot-3', 'admin-booking-ada');
      for (const checkbox of [unassigned, assigned]) {
        await checkbox.focus();
        await expect(checkbox).not.toBeFocused();
        await page.keyboard.press('Space');
      }
      await expect(unassigned).not.toBeChecked();
      await expect(assigned).toBeChecked();
      // Act
      const detailsButton = slotCell(page, 'admin-slot-3').getByRole('button', {
        name: 'Details: Ada Alpha',
        exact: true,
      });
      await detailsButton.click();
      // Assert
      const details = page.getByRole('dialog', { name: 'Buchungsdetails: Ada Alpha' });
      await expect(details).toBeVisible();
      for (const field of [
        'zebra@example.test',
        '+49 123 456789',
        'Main Street 1',
        '93077 Bad Abbach',
        'Behind the garage',
        'Mila',
        'Blue coat',
        'Very helpful',
        'Gewählte Zeitfenster',
      ]) {
        await expect(details).toContainText(field);
      }
      await expect(details.locator('input:not([type="time"]), textarea')).toHaveCount(0);
      await expect(
        details.getByLabel('Geplante Uhrzeit: Ada Alpha', { exact: true }),
      ).toBeDisabled();
      await expect(
        details.getByRole('combobox', { name: 'Zeitslot: Ada Alpha', exact: true }),
      ).toBeDisabled();
      // Act
      await page.getByRole('button', { name: 'Schließen', exact: true }).click();
      // Assert
      await expect(detailsButton).toBeFocused();
      await expect(assigned).toBeChecked();
      await expect(assigned).toBeDisabled();
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      const rejected = await page.request.post('/admin/assign-slots?/saveAssignment', {
        headers: { Origin: baseURL! },
        form: { bookingId: 'admin-booking-grace', timeSlotId: 'admin-slot-1' },
      });
      expect(await rejected.json()).toMatchObject({ type: 'failure', status: 403 });
      const snapshot = await adminBackend({ action: 'snapshot' });
      expect(assignmentRequests(snapshot).map((request) => request.status)).toEqual([403]);
      expect(teamWrites(snapshot)).toEqual([]);
      expect(snapshot.teams).toEqual(scenario.teams);
      expect(snapshot.bookings[1].confirmation).toBeNull();
    },
  );
  adminTest.describe('browser-local grouping', () => {
    adminTest.use({ timezoneId: 'Asia/Tokyo' });

    adminTest(
      'later-page slot crosses the local day boundary without changing assignment identity',
      async ({ page, adminBackend }) => {
        // Arrange
        const scenario = assignmentScenario();
        scenario.timeSlots[0].start = '2030-12-05T14:00:00.000Z';
        scenario.timeSlots[0].end = '2030-12-05T14:30:00.000Z';
        scenario.timeSlots[2].start = '2030-12-05T23:30:00.000Z';
        scenario.timeSlots[2].end = '2030-12-06T00:00:00.000Z';
        await adminBackend({ action: 'reset', scenario });
        // Act
        await openAssignment(page);
        // Assert
        await expect(page.getByTestId('day-label')).toHaveCount(2);
        await expect(page.getByTestId('day-label').first()).toHaveText('05.12.2030');
        await expect(page.getByTestId('day-label').last()).toHaveText('06.12.2030');
        await expect(slotCell(page, 'admin-slot-3').getByTestId('time-slot-label')).toHaveText(
          '06.12.2030 08:30 - 09:00 Uhr',
        );
        await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-ada')).toBeChecked();
        await bookingCheckbox(page, 'admin-slot-3', 'admin-booking-grace').click();
        await startImmediateSave(page);
        await expectSavedAssignment('admin-booking-grace', 'admin-slot-3', 1);
        await expect(page.getByTestId('autosave-success')).toBeVisible();
        await reloadAssignment(page);
        await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-grace')).toBeChecked();
      },
    );
  });
});

adminTest.describe('assignment time in Asia/Tokyo', () => {
  adminTest.use({ timezoneId: 'Asia/Tokyo' });

  const zone = {
    originalTime: '08:30',
    originalAppointment: '06.12.2030 08:30 Uhr',
    nearbyTime: '08:45',
    nearbyAppointment: '06.12.2030 08:45 Uhr',
  };

  adminTest(
    'unfinished input locks other copies without writing and original local minute restores the exact slot instant',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = assignedGraceScenario();
      const originalTimestamp = '2030-12-05T23:30:47.123Z';
      scenario.timeSlots[0].start = originalTimestamp;
      scenario.timeSlots[0].end = '2030-12-06T00:00:47.123Z';
      scenario.bookings[1].confirmation!.assigned_time_slot_overwrite = '2030-12-05T23:45:58.999Z';
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const input = graceTime(page);
      const copies = bookingCopies(page, 'admin-booking-grace');
      const unsaved = page.getByRole('group', {
        name: 'Nicht gespeichert: Grace Bravo',
        exact: true,
      });
      // Act
      await input.focus();
      await unfinishedTime(input);
      const beyondFormerDebounce_ms = 2001;
      await page.clock.runFor(beyondFormerDebounce_ms);
      // Assert
      await expect(input).toBeEditable();
      await expect(input).toHaveValue('');
      await expect(unsaved).toContainText('Uhrzeit noch nicht abgeschlossen');
      await expect(copies).toHaveCount(3);
      for (const copy of await copies.all()) {
        await expect(copy.getByTestId('booking-checkbox')).toBeDisabled();
        await expect(copy.getByRole('combobox')).toHaveCount(1);
        for (const chooser of await copy.getByRole('combobox').all())
          await expect(chooser).toBeDisabled();
      }
      for (const slotId of ['admin-slot-2', 'admin-slot-3'])
        await expect(
          slotCell(page, slotId).getByLabel('Geplante Uhrzeit: Grace Bravo', { exact: true }),
        ).toBeDisabled();
      await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-zoe')).toBeEnabled();
      await expectAppointmentCopies(page, 'admin-booking-grace', zone.nearbyAppointment);
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      expect(await hasUnsavedWarning(page)).toBe(true);
      // Act
      await unsaved.getByRole('button', { name: 'Gespeicherten Wert wiederherstellen' }).click();
      // Assert
      await expect(unsaved).toHaveCount(0);
      await expect(input).toHaveValue(zone.nearbyTime);
      expect(await hasUnsavedWarning(page)).toBe(false);
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      // Act
      await adminBackend({ action: 'hold-assignment' });
      const actionRequest = expectTimeAction(page, null);
      await input.fill(zone.originalTime);
      await startImmediateSave(page);
      // Assert
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      try {
        await actionRequest;
        await expectSchedulingLocked(page, 'admin-booking-grace');
        await expectAppointmentCopies(page, 'admin-booking-grace', zone.nearbyAppointment);
        await expect(unsaved).toBeVisible();
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))[0].body).toEqual({
          data: { booking: 'admin-booking-grace', assigned_time_slot_overwrite: null },
        });
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      await expect(unsaved).toHaveCount(0);
      await expectAppointmentCopies(page, 'admin-booking-grace', zone.originalAppointment);
      const details = await openBookingDetails(page, 'admin-booking-grace');
      await expect(details.getByTestId('original-slot-reference')).toHaveCount(0);
      await closeBookingDetails(page);
      const saved = (await adminBackend({ action: 'snapshot' })).bookings[1].confirmation;
      expect(saved?.assigned_time_slot_overwrite).toBeNull();
      expect(saved?.assigned_time_slot?.start).toBe(originalTimestamp);
      // Act
      await reloadAssignment(page);
      await input.focus();
      await input.blur();
      await input.fill(zone.originalTime);
      await startImmediateSave(page);
      // Assert
      await expect(input).toHaveValue(zone.originalTime);
      await expectAppointmentCopies(page, 'admin-booking-grace', zone.originalAppointment);
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
      expect(await hasUnsavedWarning(page)).toBe(false);
    },
  );
});
