import type { Locator, Page } from '@playwright/test';
import { createAdminScenario, type AdminSnapshot } from './fixtures/adminHttpBackend';
import { controlAdminBackend, expect, loginAdmin, test as adminTest } from './fixtures/adminTest';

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

function capacityOverrideScenario(): ReturnType<typeof createAdminScenario> {
  const scenario = teamAssignmentScenario();
  for (const slot of scenario.timeSlots) slot.max_bookings = 1;
  return scenario;
}

function slotCell(page: Page, slotId: string): Locator {
  return page.locator(`[data-testid="time-slot-cell"][data-slot-id="${slotId}"]`);
}

function capacityOverride(page: Page, slotId: string): Locator {
  return slotCell(page, slotId).getByRole('checkbox', {
    name: 'Zusätzliche Buchungen erlauben',
    exact: true,
  });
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

async function expectRouteOrder(route: Locator, bookingIds: string[]): Promise<void> {
  await expect
    .poll(() =>
      route
        .getByTestId('team-route-visit')
        .evaluateAll((visits) =>
          visits.map((visit) => visit.getAttribute('data-route-booking-id')),
        ),
    )
    .toEqual(bookingIds);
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

async function expectAppointmentCopies(
  page: Page,
  bookingId: string,
  appointment: string,
): Promise<void> {
  await expect(bookingCopies(page, bookingId).getByTestId('effective-appointment')).toHaveCount(0);
  const alreadyOpen = await page.getByTestId('booking-details').isVisible();
  const details = alreadyOpen
    ? page.getByTestId('booking-details')
    : await openBookingDetails(page, bookingId);
  await expect(details.getByTestId('effective-appointment')).toHaveText(`Termin: ${appointment}`);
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

async function followInternalLink(page: Page, link: Locator): Promise<void> {
  await link.click({ noWaitAfter: true });
  // SvelteKit waits for a repaint (with a timer fallback) before intercepting internal links.
  const repaintDelay_ms = 100;
  await page.clock.runFor(repaintDelay_ms);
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
    'inline creation cancels without writes, suggests the first free number and persists trimmed CRUD through reload',
    async ({ page, adminBackend }) => {
      // Arrange
      await adminBackend({ action: 'reset', scenario: assignmentScenario() });
      await openAssignment(page);
      const day = dayGroup(page, '2030-12-05');
      const create = day.getByRole('button', { name: 'Team erstellen: 2030-12-05', exact: true });
      const input = day.getByLabel('Neuer Teamname: 2030-12-05', { exact: true });
      // Act
      for (const cancellation of ['Escape', 'Abbrechen']) {
        await create.click();
        // Assert
        await expect(input).toHaveValue('Team 1');
        // Act
        await input.fill('Discarded draft');
        if (cancellation === 'Escape') await input.press('Escape');
        else await day.getByRole('button', { name: cancellation, exact: true }).click();
        // Assert
        await expect(input).toHaveCount(0);
        await expect(create).toBeFocused();
        expect(teamWrites(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      }
      // Act
      for (const name of ['Team 1', 'Team 2']) {
        await create.click();
        // Assert
        await expect(input).toHaveValue(name);
        // Act
        await input.press('Enter');
        // Assert
        await expect(day.getByLabel(`Teamname: ${name}`, { exact: true })).toHaveValue(name);
        await expect(day.getByLabel(`Teamname: ${name}`, { exact: true })).toBeFocused();
      }
      await expectTeamNames(['Team 1', 'Team 2']);
      const [first, second] = (await adminBackend({ action: 'snapshot' })).teams;
      const firstCard = teamCard(page, first.documentId);
      // Act
      await firstCard.getByLabel('Teamname: Team 1', { exact: true }).fill('  Evening team  ');
      await firstCard.getByLabel('Teamname: Team 1', { exact: true }).press('Enter');
      // Assert
      await expectTeamNames(['Evening team', 'Team 2']);
      await expect(firstCard.getByLabel('Teamname: Evening team', { exact: true })).toHaveValue(
        'Evening team',
      );
      await expect(firstCard.getByLabel('Teamname: Evening team', { exact: true })).toBeFocused();
      expect(
        teamWrites(await adminBackend({ action: 'snapshot' })).map(({ method, body }) => ({
          method,
          body,
        })),
      ).toEqual([
        { method: 'POST', body: { data: { name: 'Team 1', date: '2030-12-05' } } },
        { method: 'POST', body: { data: { name: 'Team 2', date: '2030-12-05' } } },
        {
          method: 'PUT',
          body: { data: { name: expect.stringMatching(/^\s*Evening team\s*$/) } },
        },
      ]);
      // Act
      await firstCard
        .getByLabel('Teamname: Evening team', { exact: true })
        .fill('Discarded rename');
      await firstCard.getByLabel('Teamname: Evening team', { exact: true }).press('Escape');
      await create.click();
      // Assert
      await expect(input).toHaveValue('Team 1');
      // Act
      await input.fill('  Evening team  ');
      await day.getByRole('button', { name: 'Team erstellen', exact: true }).click();
      // Assert
      await expectTeamNames(['Evening team', 'Team 2', 'Evening team']);
      await expect(day.getByTestId('team-card')).toHaveCount(3);
      // Act
      await reloadAssignment(page);
      // Assert
      await expect(day.getByTestId('team-card')).toHaveCount(3);
      await expect(firstCard.getByLabel('Teamname: Evening team', { exact: true })).toHaveValue(
        'Evening team',
      );
      const reads = (await adminBackend({ action: 'snapshot' })).requests.filter(
        ({ path, method }) => path === '/api/teams' && method === 'GET',
      );
      expect(
        reads.some(({ query }) => new URLSearchParams(query).get('pagination[page]') === '2'),
      ).toBe(true);
      // Act
      await teamCard(page, second.documentId)
        .getByRole('button', { name: 'Team löschen: Team 2', exact: true })
        .click();
      // Assert
      await expectTeamNames(['Evening team', 'Evening team']);
      await expect(teamCard(page, second.documentId)).toHaveCount(0);
      // Act
      await reloadAssignment(page);
      // Assert
      await expect(day.getByTestId('team-card')).toHaveCount(2);
      expect(
        teamWrites(await adminBackend({ action: 'snapshot' })).map(({ method, status }) => ({
          method,
          status,
        })),
      ).toEqual([
        { method: 'POST', status: 201 },
        { method: 'POST', status: 201 },
        { method: 'PUT', status: 200 },
        { method: 'POST', status: 201 },
        { method: 'DELETE', status: 204 },
      ]);
    },
  );

  adminTest(
    'held team acknowledgment locks only that team while another team and booking save independently',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = assignmentScenario();
      scenario.teams = [
        { id: 1101, documentId: 'team-first', name: 'First', date: '2030-12-05' },
        { id: 1102, documentId: 'team-second', name: 'Second', date: '2030-12-05' },
      ];
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const first = teamCard(page, 'team-first');
      const second = teamCard(page, 'team-second');
      await adminBackend({ action: 'hold-team-write' });
      // Act
      await first.getByLabel('Teamname: First', { exact: true }).fill('First saved');
      await first.getByLabel('Teamname: First', { exact: true }).press('Enter');
      // Assert
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldTeamWrites)
        .toBe(1);
      try {
        await expect(first.getByRole('textbox')).toBeDisabled();
        await expect(
          first.getByRole('button', { name: 'Team löschen: First', exact: true }),
        ).toBeDisabled();
        await expect(second.getByRole('textbox')).toBeEditable();
        await expect(
          second.getByRole('button', { name: 'Team löschen: Second', exact: true }),
        ).toBeEnabled();
        expect(await hasUnsavedWarning(page)).toBe(true);
        // Act
        await second.getByLabel('Teamname: Second', { exact: true }).fill('Second saved');
        await second.getByLabel('Teamname: Second', { exact: true }).blur();
        await bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace').click();
        await startImmediateSave(page);
        // Assert
        await expect(second.getByLabel('Teamname: Second saved', { exact: true })).toBeEditable();
        await expectSavedAssignment('admin-booking-grace', 'admin-slot-1', 1);
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
        await bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace').focus();
        await expect(first.getByRole('textbox')).toBeDisabled();
        expect(teamWrites(await adminBackend({ action: 'snapshot' }))).toHaveLength(2);
      } finally {
        await adminBackend({ action: 'release-team-write' });
      }
      // Assert
      await expect(first.getByLabel('Teamname: First saved', { exact: true })).toBeEditable();
      await expect(first.getByLabel('Teamname: First saved', { exact: true })).not.toBeFocused();
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeFocused();
      expect(await hasUnsavedWarning(page)).toBe(false);
      // Act
      await reloadAssignment(page);
      // Assert
      await expect(first.getByRole('textbox')).toHaveValue('First saved');
      await expect(second.getByRole('textbox')).toHaveValue('Second saved');
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
    },
  );

  for (const recovery of ['retry', 'restore'] as const) {
    adminTest(
      `failed team rename retains unsaved input and supports ${recovery} without acknowledging rejected work`,
      async ({ page, adminBackend }) => {
        // Arrange
        const scenario = assignmentScenario();
        scenario.teams = [
          { id: 1101, documentId: 'team-first', name: 'Saved name', date: '2030-12-05' },
          { id: 1102, documentId: 'team-second', name: 'Independent team', date: '2030-12-05' },
        ];
        await adminBackend({ action: 'reset', scenario });
        await openAssignment(page);
        const card = teamCard(page, 'team-first');
        await adminBackend({
          action: 'fail',
          failure: { stage: 'team-write', outcome: 503, once: true },
        });
        // Act
        await card.getByLabel('Teamname: Saved name', { exact: true }).fill('New name');
        await card.getByLabel('Teamname: Saved name', { exact: true }).blur();
        // Assert
        await expect(
          card.getByRole('button', { name: 'Erneut versuchen', exact: true }),
        ).toBeVisible();
        await expect(card.getByRole('textbox')).toHaveValue('New name');
        await expect(card.getByRole('textbox')).toBeDisabled();
        await expect(
          card.getByRole('button', { name: 'Team löschen: Saved name', exact: true }),
        ).toBeDisabled();
        const independent = teamCard(page, 'team-second');
        await expect(independent.getByRole('textbox')).toBeEditable();
        await expect(
          independent.getByRole('button', { name: 'Team löschen: Independent team', exact: true }),
        ).toBeEnabled();
        await expectTeamNames(['Saved name', 'Independent team']);
        expect(await hasUnsavedWarning(page)).toBe(true);
        expect(teamWrites(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
        // Act
        await card
          .getByRole('button', {
            name: recovery === 'retry' ? 'Erneut versuchen' : 'Gespeicherten Wert wiederherstellen',
            exact: true,
          })
          .click();
        // Assert
        const name = recovery === 'retry' ? 'New name' : 'Saved name';
        await expect(card.getByLabel(`Teamname: ${name}`, { exact: true })).toHaveValue(name);
        await expect(card.getByRole('textbox')).toBeEditable();
        await expectTeamNames([name, 'Independent team']);
        expect(await hasUnsavedWarning(page)).toBe(false);
        expect(teamWrites(await adminBackend({ action: 'snapshot' }))).toHaveLength(
          recovery === 'retry' ? 2 : 1,
        );
        // Act
        await reloadAssignment(page);
        // Assert
        await expect(card.getByRole('textbox')).toHaveValue(name);
      },
    );
  }

  adminTest(
    'unfinished team input protects internal navigation and Escape restores without a write',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = assignmentScenario();
      scenario.teams = [
        { id: 1101, documentId: 'team-first', name: 'Saved name', date: '2030-12-05' },
      ];
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const input = teamCard(page, 'team-first').getByRole('textbox');
      const dialogs: string[] = [];
      page.on('dialog', async (dialog) => {
        dialogs.push(dialog.type());
        await dialog.dismiss();
      });
      // Act
      await input.fill('Unfinished name');
      // Assert
      expect(await hasUnsavedWarning(page)).toBe(true);
      // Act
      // Dispatch the link without blurring: the draft must still be unfinished when navigation begins.
      await page
        .getByRole('link', { name: 'Zur Übersicht', exact: true })
        .evaluate((link: HTMLAnchorElement) => link.click());
      const repaintDelay_ms = 100;
      await page.clock.runFor(repaintDelay_ms);
      // Assert
      await expect(page).toHaveURL(/\/admin\/assign-slots$/);
      expect(dialogs).toEqual(['confirm']);
      await expect(input).toHaveValue('Unfinished name');
      expect(teamWrites(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      // Act
      await input.press('Escape');
      // Assert
      await expect(input).toHaveValue('Saved name');
      expect(await hasUnsavedWarning(page)).toBe(false);
      // Act
      await followInternalLink(
        page,
        page.getByRole('link', { name: 'Zur Übersicht', exact: true }),
      );
      // Assert
      await expect(page).toHaveURL(/\/admin$/);
      expect(dialogs).toEqual(['confirm']);
      expect(teamWrites(await adminBackend({ action: 'snapshot' }))).toEqual([]);
    },
  );

  for (const width_px of [1440, 375]) {
    adminTest(
      `uneven team cards precede slots with ${width_px === 1440 ? 'aligned desktop rows' : '375px day-major layout'}`,
      async ({ page, adminBackend }) => {
        // Arrange
        const scenario = assignmentScenario();
        scenario.timeSlots[2].start = '2030-12-06T17:00:00.000Z';
        scenario.timeSlots[2].end = '2030-12-06T17:30:00.000Z';
        scenario.teams = Array.from({ length: 4 }, (_, index) => ({
          id: 1101 + index,
          documentId: `team-${index}`,
          name: `Team ${index + 1}`,
          date: index < 3 ? '2030-12-05' : '2030-12-06',
        }));
        await adminBackend({ action: 'reset', scenario });
        await page.setViewportSize({ width: width_px, height: 900 });
        // Act
        await openAssignment(page);
        // Assert
        const firstDay = dayGroup(page, '2030-12-05');
        const secondDay = dayGroup(page, '2030-12-06');
        await expect(firstDay.getByTestId('team-card')).toHaveCount(3);
        await expect(secondDay.getByTestId('team-card')).toHaveCount(1);
        const firstSlot = (await slotCell(page, 'admin-slot-1').boundingBox())!;
        const secondSlot = (await slotCell(page, 'admin-slot-3').boundingBox())!;
        const alignmentTolerance_px = 1;
        for (const [day, slot] of [
          [firstDay, firstSlot],
          [secondDay, secondSlot],
        ] as const) {
          const lastCard = (await day.getByTestId('team-card').last().boundingBox())!;
          expect(lastCard.y + lastCard.height).toBeLessThanOrEqual(slot.y);
        }
        if (width_px === 1440) {
          expect(Math.abs(firstSlot.y - secondSlot.y)).toBeLessThanOrEqual(alignmentTolerance_px);
          expect(firstSlot.x + firstSlot.width).toBeLessThan(secondSlot.x);
        } else {
          const finalFirstDaySlot = (await slotCell(page, 'admin-slot-2').boundingBox())!;
          const secondDayHeader = (await secondDay.getByTestId('day-label').boundingBox())!;
          expect(finalFirstDaySlot.y + finalFirstDaySlot.height).toBeLessThan(secondDayHeader.y);
          expect(Math.abs(firstSlot.x - secondSlot.x)).toBeLessThanOrEqual(alignmentTolerance_px);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          ).toBe(true);
        }
      },
    );
  }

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
        .getByRole('button', { name: 'Team erstellen: 2030-12-06', exact: true })
        .click();
      await originalDay.getByLabel('Neuer Teamname: 2030-12-06', { exact: true }).press('Enter');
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
        await expect(teamOnlyDay.getByTestId('day-label')).toContainText('6. Dezember');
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
    'Phase 6 work groups follow saved membership while Details reviews an overridden overlap and resolves touching endpoints through reload',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = assignedGraceScenario();
      const team = { id: 1101, documentId: 'team-today', name: 'Today', date: '2030-12-05' };
      scenario.teams = [team];
      scenario.bookings[2].confirmation = {
        ...scenario.bookings[1].confirmation!,
        id: 903,
        documentId: 'admin-confirmation-linus',
        assigned_team: team,
        assigned_time_slot_overwrite: '2030-12-05T18:15:00.000Z',
      };
      scenario.bookings[1].confirmation = null;
      scenario.bookings[1].location.house_number = '20';
      scenario.bookings[3].location.house_number = '3';
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const remaining = page.getByTestId('remaining-bookings');
      const teamless = page.getByTestId('teamless-bookings');
      const card = teamCard(page, team.documentId);
      const route = card.getByTestId('team-route');
      const graceWork = remaining.locator('[data-booking-id="admin-booking-grace"]');
      const approval = page.getByRole('dialog', {
        name: 'Bestätigung erforderlich',
        exact: true,
      });
      // Assert
      expect(
        await page
          .locator(
            '[data-testid="time-slot-cell"], [data-work-group], [data-testid="optional-bookings"]',
          )
          .evaluateAll((elements) =>
            elements.map(
              (element) =>
                element.getAttribute('data-slot-id') ??
                element.getAttribute('data-work-group') ??
                'optional',
            ),
          ),
      ).toEqual([
        'admin-slot-1',
        'admin-slot-2',
        'admin-slot-3',
        'remaining',
        'teamless',
        'optional',
      ]);
      await expect(remaining.getByRole('heading')).toHaveText('Ohne zugewiesenen Zeitslot (2)');
      await expect(teamless.getByRole('heading')).toHaveText('Mit Zeitslot, ohne Team (1)');
      expect(
        await remaining
          .getByTestId('planning-work-item')
          .evaluateAll((items) => items.map((item) => item.getAttribute('data-booking-id'))),
      ).toEqual(['admin-booking-zoe', 'admin-booking-grace']);
      await expect(graceWork).toContainText('Main Street 20, 93077 Bad Abbach');
      await expect(teamless).toContainText('Ada Alpha');
      for (const group of [remaining, teamless])
        await expect(group).not.toContainText('Linus Charlie');
      await expect(page.getByTestId('optional-bookings')).not.toHaveAttribute('open');
      // Act
      await graceWork.getByRole('button', { name: 'Details: Grace Bravo', exact: true }).click();
      const details = page.getByTestId('booking-details');
      const chooser = details.getByRole('combobox', { name: 'Zeitslot: Grace Bravo', exact: true });
      const teamSelect = details.getByRole('combobox', { name: 'Team: Grace Bravo', exact: true });
      const clock = details.getByLabel('Geplante Uhrzeit: Grace Bravo', { exact: true });
      // Assert
      await expect(chooser).toHaveValue('');
      await expect(teamSelect).toBeDisabled();
      await expect(clock).toBeDisabled();
      await expect(graceTeam(page, 'admin-slot-2')).toHaveCount(1);
      // Act
      await adminBackend({ action: 'hold-assignment' });
      await chooser.selectOption('admin-slot-2');
      await startImmediateSave(page);
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      try {
        // Assert
        await expect(graceWork).toBeVisible();
        await expect(teamless.getByRole('heading')).toHaveText('Mit Zeitslot, ohne Team (1)');
        await expectSchedulingLocked(page, 'admin-booking-grace');
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      // Assert
      await expect(chooser).toHaveValue('admin-slot-2');
      await expect(remaining.getByRole('heading')).toHaveText('Ohne zugewiesenen Zeitslot (1)');
      await expect(teamless.getByRole('heading')).toHaveText('Mit Zeitslot, ohne Team (2)');
      await expect(clock).toHaveValue('19:00');
      await expect(teamSelect.locator('option[value="team-today"]')).toContainText(
        'Zeitkonflikte: 1',
      );
      // Act
      await teamSelect.focus();
      await teamSelect.selectOption(team.documentId);
      // Assert
      await expect(approval).toContainText('Zeitkonflikt im Team Today');
      await expect(approval).toContainText('Linus Charlie');
      await expect(approval).toContainText('19:15 Uhr');
      await expect(approval).toContainText('19:45 Uhr');
      await expect(approval).toContainText('Dauer des ursprünglichen Zeitslots');
      await expect(approval).toContainText('Fahrtzeiten, Verfügbarkeit und Pausen');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
      // Act
      await page.keyboard.press('Escape');
      // Assert
      await expect(teamSelect).toBeFocused();
      await expect(teamSelect).toHaveValue('');
      await expect(teamless.getByRole('heading')).toHaveText('Mit Zeitslot, ohne Team (2)');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
      // Act
      await teamSelect.selectOption(team.documentId);
      await page.getByTestId('confirm-dialog-confirm').click();
      await startImmediateSave(page);
      // Assert
      await expect(teamSelect).toHaveValue(team.documentId);
      await expect(teamSelect).toBeFocused();
      await expect(teamless.getByRole('heading')).toHaveText('Mit Zeitslot, ohne Team (1)');
      await expect(card).toContainText('Besuche mit Zeitkonflikt: 2');
      await expect(details.getByTestId('booking-conflicts')).toContainText('Zeitkonflikte (1)');
      await expect(details.getByTestId('booking-conflicts')).toContainText('Linus Charlie');
      await expect(chooser).toHaveValue('admin-slot-2');
      await closeBookingDetails(page);
      await expandBookingCopies(page, 'admin-booking-grace');
      await expect(graceTeam(page, 'admin-slot-2')).toHaveValue(team.documentId);
      await expect(graceTeam(page, 'admin-slot-1')).toHaveValue('');
      await expect(
        slotCell(page, 'admin-slot-2').getByLabel('Geplante Uhrzeit: Grace Bravo', { exact: true }),
      ).toHaveValue('19:00');
      await route.locator('summary').click();
      await expectRouteOrder(route, ['admin-booking-grace', 'admin-booking-linus']);
      await expect(route).toContainText('Zeitkonflikte: Linus Charlie');
      // Act
      await reloadAssignment(page);
      await openBookingDetails(page, 'admin-booking-grace');
      // Assert
      await expect(card).toContainText('Besuche mit Zeitkonflikt: 2');
      await expect(details.getByTestId('booking-conflicts')).toContainText('Linus Charlie');
      // Act
      await clock.fill('19:45');
      await startImmediateSave(page);
      // Assert
      await expect(clock).toBeEditable();
      await expect(clock).toHaveValue('19:45');
      await expect(approval).toHaveCount(0);
      await expect(details.getByTestId('booking-conflicts')).toHaveCount(0);
      await expect(card).not.toContainText('Besuche mit Zeitkonflikt');
      await expect(details.getByTestId('original-slot-reference')).toContainText('19:00');
      const saved = await adminBackend({ action: 'snapshot' });
      expect(assignmentRequests(saved).map(({ body }) => body)).toEqual([
        { data: { booking: 'admin-booking-grace', assigned_time_slot: 'admin-slot-2' } },
        { data: { booking: 'admin-booking-grace', assigned_team: team.documentId } },
        {
          data: {
            booking: 'admin-booking-grace',
            assigned_time_slot_overwrite: '2030-12-05T18:45:00.000Z',
          },
        },
      ]);
      // Act
      await closeBookingDetails(page);
      await reloadAssignment(page);
      await route.locator('summary').click();
      // Assert
      await expectRouteOrder(route, ['admin-booking-linus', 'admin-booking-grace']);
      await expect(card).not.toContainText('Zeitkonflikt');
      await expect(remaining.getByRole('heading')).toHaveText('Ohne zugewiesenen Zeitslot (1)');
      await expect(teamless.getByRole('heading')).toHaveText('Mit Zeitslot, ohne Team (1)');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(3);
    },
  );

  adminTest(
    'Phase 6 sent without appointment composes a new team appointment but retains its flag through cancellation and failure until approved acknowledgment',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = teamAssignmentScenario();
      Object.assign(scenario.bookings[1].confirmation!, {
        assigned_time_slot: null,
        confirmation_sent: true,
      });
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const select = graceTeam(page, 'admin-slot-2');
      const approval = page.getByRole('dialog', {
        name: 'Bestätigung erforderlich',
        exact: true,
      });
      const unsaved = page.getByRole('group', {
        name: 'Nicht gespeichert: Grace Bravo',
        exact: true,
      });
      // Assert
      await expect(select).not.toContainText('Konfliktprüfung nicht verfügbar');
      // Act
      await select.focus();
      await select.selectOption('team-tomorrow');
      // Assert
      await expect(approval).toContainText('Bestätigung als gesendet markiert');
      await expect(approval).toContainText('Bisher: Kein Termin zugewiesen');
      await expect(approval).toContainText('Danach: Samstag 07.12.2030 um 19:00 Uhr');
      await expect(approval).not.toContainText('Der vollständige bisherige Termin bleibt erhalten');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      // Act
      await page.keyboard.press('Escape');
      // Assert
      await expect(select).toBeFocused();
      expect((await adminBackend({ action: 'snapshot' })).bookings[1].confirmation).toEqual(
        scenario.bookings[1].confirmation,
      );
      // Act
      await adminBackend({
        action: 'fail',
        failure: { stage: 'assignment', outcome: 503, once: true },
      });
      await select.selectOption('team-tomorrow');
      await page.getByTestId('confirm-dialog-confirm').click();
      await startImmediateSave(page);
      // Assert
      await expect(page.getByTestId('autosave-error')).toBeVisible();
      await expectSchedulingLocked(page, 'admin-booking-grace');
      expect((await adminBackend({ action: 'snapshot' })).bookings[1].confirmation).toEqual(
        scenario.bookings[1].confirmation,
      );
      // Act
      await unsaved.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      // Assert
      await expect(approval).toContainText('Bestätigung als gesendet markiert');
      // Act
      await adminBackend({ action: 'hold-assignment' });
      await page.getByTestId('confirm-dialog-confirm').click();
      await startImmediateSave(page);
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      try {
        // Act
        const details = await openBookingDetails(page, 'admin-booking-grace');
        // Assert
        await expect(details.getByTestId('confirmation-status')).toHaveText(
          'Als gesendet markiert',
        );
        await expect(details.getByTestId('effective-appointment')).toContainText(
          'Kein Termin zugewiesen',
        );
        await expectSchedulingLocked(page, 'admin-booking-grace');
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      // Assert
      await expect(
        page.getByTestId('booking-details').getByTestId('confirmation-status'),
      ).toHaveText('Bestätigung ausstehend');
      const saved = await adminBackend({ action: 'snapshot' });
      expect(assignmentRequests(saved).map(({ status, body }) => ({ status, body }))).toEqual(
        [503, 201].map((status) => ({
          status,
          body: {
            data: {
              booking: 'admin-booking-grace',
              assigned_time_slot: 'admin-slot-2',
              assigned_team: 'team-tomorrow',
              assigned_time_slot_overwrite: '2030-12-07T18:00:00.000Z',
            },
          },
        })),
      );
      expect(saved.bookings[1].confirmation).toMatchObject({
        assigned_time_slot: { documentId: 'admin-slot-2' },
        assigned_team: { documentId: 'team-tomorrow' },
        assigned_time_slot_overwrite: '2030-12-07T18:00:00.000Z',
        confirmation_sent: false,
      });
      // Act
      await closeBookingDetails(page);
      await reloadAssignment(page);
      // Assert
      await expect(select).toHaveValue('team-tomorrow');
      await expectAppointmentCopies(
        page,
        'admin-booking-grace',
        'Samstag 07.12.2030 um 19:00 Uhr · Team: Tomorrow (2030-12-07)',
      );
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(2);
    },
  );

  for (const width_px of [1440, 375]) {
    adminTest(
      `compact ${width_px}px rows retain aligned identity, centered separators and keyboard reassignment`,
      async ({ page, adminBackend }) => {
        // Arrange
        await adminBackend({ action: 'reset', scenario: assignedGraceScenario() });
        await page.setViewportSize({ width: width_px, height: 900 });
        await loginAdmin(page);
        await page.goto('/admin/assign-slots');
        await expect(page.getByTestId('time-slot-cell')).toHaveCount(3);
        await page.clock.pauseAt(new Date('2030-11-16T18:01:00.000Z'));
        const row = slotCell(page, 'admin-slot-2').getByRole('group', {
          name: 'Grace Bravo',
          exact: true,
        });
        const expand = row.getByRole('button', { name: 'Aufklappen: Grace Bravo', exact: true });
        const address = row.getByTestId('booking-address');
        // Assert
        await expect(expand).toHaveAttribute('aria-expanded', 'false');
        await expect(row.locator('input, select')).toHaveCount(0);
        await expect(
          row.getByRole('button', { name: 'Details: Grace Bravo', exact: true }),
        ).toHaveCount(0);
        await expect(address).toHaveText('Main Street 1, 93077 Bad Abbach');
        const nameBounds = (await row.getByText('Grace Bravo', { exact: true }).boundingBox())!;
        const addressBounds = (await address.boundingBox())!;
        expect(nameBounds.x + nameBounds.width).toBeLessThanOrEqual(addressBounds.x);
        expect(Math.max(nameBounds.y, addressBounds.y)).toBeLessThan(
          Math.min(nameBounds.y + nameBounds.height, addressBounds.y + addressBounds.height),
        );
        const group = slotCell(page, 'admin-slot-2').getByTestId('booking-checkbox-group');
        const separators = group.getByRole('separator');
        await expect(separators).toHaveCount(2);
        const groupBounds = (await group.boundingBox())!;
        const alignmentTolerance_px = 1;
        for (const separator of await separators.all()) {
          const bounds = (await separator.boundingBox())!;
          expect(
            Math.abs(bounds.x + bounds.width / 2 - groupBounds.x - groupBounds.width / 2),
          ).toBeLessThanOrEqual(alignmentTolerance_px);
        }
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
        // Act
        await expand.focus();
        await page.keyboard.press('Enter');
        // Assert
        const collapse = row.getByRole('button', { name: 'Einklappen: Grace Bravo', exact: true });
        await expect(collapse).toHaveAttribute('aria-expanded', 'true');
        await expect(collapse).toBeFocused();
        await expect(
          row.getByLabel('Geplante Uhrzeit: Grace Bravo', { exact: true }),
        ).toBeEditable();
        // Act
        await page.keyboard.press('Shift+Tab');
        // Assert
        const checkbox = bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace');
        await expect(checkbox).toBeFocused();
        // Act
        await page.keyboard.press('Space');
        await startImmediateSave(page);
        // Assert
        await expectSavedAssignment('admin-booking-grace', 'admin-slot-2', 1);
        await expect(checkbox).toBeChecked();
        await expect(checkbox).toBeFocused();
        await expectActiveBooking(page, 'admin-booking-grace');
        const oldRow = slotCell(page, 'admin-slot-1').getByRole('group', {
          name: 'Grace Bravo',
          exact: true,
        });
        await expect(
          oldRow.getByRole('button', { name: 'Aufklappen: Grace Bravo', exact: true }),
        ).toHaveAttribute('aria-expanded', 'false');
        await expect(oldRow.locator('input, select')).toHaveCount(0);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
      },
    );
  }

  for (const recovery of ['retry', 'restore'] as const) {
    adminTest(
      `popup slot editing retains capacity, stacked approval and saved state through failed save ${recovery}`,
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
        await expect(details.getByTestId('confirmation-status')).toHaveText(
          'Als gesendet markiert',
        );
        await expectAppointmentCopies(
          page,
          'admin-booking-ada',
          'Donnerstag 05.12.2030 um 20:00 Uhr',
        );
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
        // Act
        await unsaved
          .getByRole('button', {
            name: recovery === 'retry' ? 'Erneut versuchen' : 'Gespeicherten Wert wiederherstellen',
            exact: true,
          })
          .click();
        if (recovery === 'retry') {
          // Assert
          await expect(approval).toContainText('Bestätigung als gesendet markiert');
          expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
          // Act
          await page.getByTestId('confirm-dialog-confirm').press('Enter');
          await startImmediateSave(page);
        }
        // Assert
        const savedSlotId = recovery === 'retry' ? 'admin-slot-2' : 'admin-slot-3';
        await expectSavedAssignment('admin-booking-ada', savedSlotId, recovery === 'retry' ? 2 : 1);
        await expect(chooser).toHaveValue(savedSlotId);
        await expect(chooser).toBeEnabled();
        await expect(details.getByTestId('confirmation-status')).toHaveText(
          recovery === 'retry' ? 'Bestätigung ausstehend' : 'Als gesendet markiert',
        );
        expect(await hasUnsavedWarning(page)).toBe(false);
        // Act
        await page.keyboard.press('Escape');
        // Assert
        await expect(details).toBeHidden();
        if (recovery === 'retry') await expect(origin).toBeFocused();
        else
          await expect(
            origin.getByRole('button', { name: 'Details: Ada Alpha', exact: true }),
          ).toBeFocused();
        // Act
        await reloadAssignment(page);
        const reloaded = await openBookingDetails(page, 'admin-booking-ada');
        // Assert
        await expect(
          reloaded.getByRole('combobox', { name: 'Zeitslot: Ada Alpha', exact: true }),
        ).toHaveValue(savedSlotId);
        expect(
          (await adminBackend({ action: 'snapshot' })).bookings[0].confirmation?.confirmation_sent,
        ).toBe(recovery !== 'retry');
      },
    );
  }

  adminTest(
    'saved routes independently disclose unique visits, local minute order, full addresses and mismatched optional details through reload',
    async ({ page, adminBackend, isMobile }) => {
      // Arrange
      const scenario = teamAssignmentScenario();
      scenario.config.time_zone = 'America/New_York';
      scenario.teams[1].date = '2030-12-06';
      scenario.timeSlots[0].start = '2030-12-05T23:30:47.123Z';
      scenario.timeSlots[0].end = '2030-12-06T00:00:47.123Z';
      scenario.timeSlots[1].start = '2030-12-06T00:00:00.000Z';
      scenario.timeSlots[1].end = '2030-12-06T00:30:00.000Z';
      scenario.timeSlots[2].start = '2030-12-07T17:00:00.000Z';
      scenario.timeSlots[2].end = '2030-12-07T17:30:00.000Z';
      Object.assign(scenario.bookings[0].confirmation!, {
        assigned_time_slot: scenario.timeSlots[0],
        assigned_team: scenario.teams[1],
      });
      Object.assign(scenario.bookings[1].confirmation!, {
        assigned_team: scenario.teams[1],
        assigned_time_slot_overwrite: '2030-12-05T23:30:01.000Z',
      });
      scenario.bookings[2].confirmation = {
        ...scenario.bookings[1].confirmation!,
        id: 903,
        documentId: 'admin-confirmation-linus',
        assigned_time_slot_overwrite: '2030-12-06T23:15:00.000Z',
      };
      scenario.bookings[2].location = {
        street: 'Long Village Street',
        house_number: '12a',
        zip_code: '93077',
        place: 'Bad Abbach',
      };
      scenario.bookings[3].confirmation = {
        ...scenario.bookings[1].confirmation!,
        id: 904,
        documentId: 'admin-confirmation-zoe',
        assigned_time_slot: scenario.timeSlots[2],
        assigned_team: scenario.teams[2],
        assigned_time_slot_overwrite: null,
      };
      await adminBackend({ action: 'reset', scenario });
      await page.setViewportSize({ width: isMobile ? 375 : 1440, height: 900 });
      await openAssignment(page);
      const today = teamCard(page, 'team-today');
      const tomorrow = teamCard(page, 'team-tomorrow');
      const todayRoute = today.locator('details[data-testid="team-route"]');
      const tomorrowRoute = tomorrow.locator('details[data-testid="team-route"]');
      const linus = todayRoute.locator('[data-route-booking-id="admin-booking-linus"]');
      const order = ['admin-booking-ada', 'admin-booking-grace', 'admin-booking-linus'];
      for (const reload of [false, true]) {
        // Act
        if (reload) await reloadAssignment(page);
        // Assert
        for (const route of [todayRoute, tomorrowRoute])
          await expect(route).not.toHaveAttribute('open');
        await expect(todayRoute.locator('summary')).toHaveText('Besuche: 3');
        await expect(tomorrowRoute.locator('summary')).toHaveText('Besuche: 1');
        await expect(
          teamCard(page, 'team-later').locator('details[data-testid="team-route"] summary'),
        ).toHaveText('Besuche: 0');
        await expect(
          today.getByRole('button', { name: 'Team löschen: Today', exact: true }),
        ).toBeDisabled();
        await expect(
          teamCard(page, 'team-later').getByRole('button', {
            name: 'Team löschen: Later',
            exact: true,
          }),
        ).toBeEnabled();
        // Act
        await todayRoute.locator('summary').click();
        await tomorrowRoute.locator('summary').click();
        // Assert
        for (const route of [todayRoute, tomorrowRoute])
          await expect(route).toHaveAttribute('open', '');
        await expectRouteOrder(todayRoute, order);
        await expectRouteOrder(tomorrowRoute, ['admin-booking-zoe']);
        await expect(todayRoute.getByTestId('route-appointment')).toHaveText([
          'Freitag 06.12.2030 um 00:30 Uhr',
          'Freitag 06.12.2030 um 00:30 Uhr',
          'Samstag 07.12.2030 um 00:15 Uhr',
        ]);
        await expect(linus.getByTestId('route-address')).toHaveText(
          'Long Village Street 12a, 93077 Bad Abbach',
        );
        await expect(linus).toContainText(/Teamtag.*2030-12-06/);
        for (const bookingId of order.slice(0, 2))
          await expect(
            todayRoute.locator(`[data-route-booking-id="${bookingId}"]`),
          ).not.toContainText('Teamtag');
        await expect(todayRoute.locator('input, select, textarea')).toHaveCount(0);
        await expect(page.getByTestId('optional-bookings')).not.toHaveAttribute('open');
        await expect(page.getByTestId('time-zone-notice')).toHaveCount(1);
        await expect(page.getByTestId('time-zone-notice')).toContainText('America/New_York');
        // Act
        await slotCell(page, 'admin-slot-1')
          .locator('[data-booking-id="admin-booking-linus"]')
          .getByTestId('booking-address')
          .click();
        await page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ }).click();
        // Assert
        await expectActiveBooking(page, 'admin-booking-linus');
        // Act
        await slotCell(page, 'admin-slot-1')
          .locator('[data-booking-id="admin-booking-ada"]')
          .getByTestId('booking-address')
          .click();
        // Assert
        await expectActiveBooking(page, 'admin-booking-ada');
        // Act
        await page.getByTestId('optional-bookings').getByTestId('booking-address').click();
        // Assert
        await expectActiveBooking(page, 'admin-booking-linus');
        await expect(linus).not.toHaveClass(/bg-blue-50/);
        // Act
        await page.getByTestId('optional-bookings').locator('summary').click();
        if (reload) continue;
        // Act
        await todayRoute.locator('summary').click();
        // Assert
        await expect(todayRoute).not.toHaveAttribute('open');
        await expect(tomorrowRoute).toHaveAttribute('open', '');
        // Act
        await todayRoute.locator('summary').click();
        const detailsButton = linus.getByRole('button', {
          name: 'Details: Linus Charlie',
          exact: true,
        });
        await detailsButton.click();
        // Assert
        const details = page.getByRole('dialog', {
          name: 'Buchungsdetails: Linus Charlie',
          exact: true,
        });
        await expect(details).toContainText('Keine Zeitfenster gewählt');
        await expect(details).toContainText('Long Village Street 12a');
        await expect(details).toContainText('Very helpful');
        await expect(details.locator('input:not([type="time"]), textarea')).toHaveCount(0);
        await expect(
          details.getByLabel('Geplante Uhrzeit: Linus Charlie', { exact: true }),
        ).toBeEditable();
        await expect(
          details.getByRole('combobox', { name: 'Zeitslot: Linus Charlie', exact: true }),
        ).toBeEnabled();
        // Act
        await details.getByRole('button', { name: 'Schließen', exact: true }).click();
        // Assert
        await expect(detailsButton).toBeFocused();
        const firstSlot = (await slotCell(page, 'admin-slot-1').boundingBox())!;
        const secondDaySlot = (await slotCell(page, 'admin-slot-3').boundingBox())!;
        const alignmentTolerance_px = 1;
        for (const [card, slot] of [
          [today, firstSlot],
          [tomorrow, secondDaySlot],
        ] as const) {
          const bounds = (await card.boundingBox())!;
          expect(bounds.y + bounds.height).toBeLessThanOrEqual(slot.y);
        }
        if (isMobile) {
          const finalFirstDaySlot = (await slotCell(page, 'admin-slot-2').boundingBox())!;
          const secondDayHeader = (await dayGroup(page, '2030-12-07')
            .getByTestId('day-label')
            .boundingBox())!;
          expect(finalFirstDaySlot.y + finalFirstDaySlot.height).toBeLessThan(secondDayHeader.y);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          ).toBe(true);
        } else {
          expect(Math.abs(firstSlot.y - secondDaySlot.y)).toBeLessThanOrEqual(
            alignmentTolerance_px,
          );
        }
      }
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
    },
  );

  adminTest(
    'routes retain acknowledged order during a persisted held save, then resort and update membership counts through reload',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = teamAssignmentScenario();
      scenario.teams[2].date = '2030-12-05';
      scenario.bookings[0].confirmation!.assigned_team = scenario.teams[1];
      scenario.bookings[1].confirmation!.assigned_team = scenario.teams[1];
      scenario.bookings[2].confirmation = {
        ...scenario.bookings[1].confirmation!,
        id: 903,
        documentId: 'admin-confirmation-linus',
        assigned_time_slot: scenario.timeSlots[1],
      };
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const todayRoute = teamCard(page, 'team-today').locator('details[data-testid="team-route"]');
      const tomorrowRoute = teamCard(page, 'team-tomorrow').locator(
        'details[data-testid="team-route"]',
      );
      const initialOrder = ['admin-booking-grace', 'admin-booking-linus', 'admin-booking-ada'];
      const savedOrder = ['admin-booking-linus', 'admin-booking-ada', 'admin-booking-grace'];
      await todayRoute.locator('summary').click();
      await expectRouteOrder(todayRoute, initialOrder);
      let releaseAcknowledgment!: () => void;
      const acknowledgment = new Promise<void>((resolve) => {
        releaseAcknowledgment = resolve;
      });
      let responseHeld = false;
      await page.route(
        (url) => url.pathname === '/admin/assign-slots' && url.search === '?/saveAssignment',
        async (route) => {
          const response = await route.fetch();
          responseHeld = true;
          await acknowledgment;
          await route.fulfill({ response });
        },
        { times: 1 },
      );
      try {
        // Act
        await graceTime(page).fill('21:00');
        await startImmediateSave(page);
        // Assert
        await expect.poll(() => responseHeld).toBe(true);
        const persisted = await adminBackend({ action: 'snapshot' });
        expect(persisted.bookings[1].confirmation?.assigned_time_slot_overwrite).toBe(
          '2030-12-05T20:00:00.000Z',
        );
        await expectSchedulingLocked(page, 'admin-booking-grace');
        await expect(todayRoute.locator('summary')).toHaveText('Besuche: 3');
        await expectRouteOrder(todayRoute, initialOrder);
        await expect(
          todayRoute
            .locator('[data-route-booking-id="admin-booking-grace"]')
            .getByTestId('route-appointment'),
        ).toHaveText('Donnerstag 05.12.2030 um 18:00 Uhr');
      } finally {
        releaseAcknowledgment();
      }
      // Assert
      await expectRouteOrder(todayRoute, savedOrder);
      await expect(todayRoute.locator('summary')).toHaveText('Besuche: 3');
      await expect(
        todayRoute
          .locator('[data-route-booking-id="admin-booking-grace"]')
          .getByTestId('route-appointment'),
      ).toHaveText('Donnerstag 05.12.2030 um 21:00 Uhr');
      // Act
      await reloadAssignment(page);
      await todayRoute.locator('summary').click();
      // Assert
      await expectRouteOrder(todayRoute, savedOrder);
      // Act
      await graceTeam(page, 'admin-slot-1').selectOption('team-tomorrow');
      await startImmediateSave(page);
      // Assert
      await expect(todayRoute.locator('summary')).toHaveText('Besuche: 2');
      await expect(tomorrowRoute.locator('summary')).toHaveText('Besuche: 1');
      await expectRouteOrder(todayRoute, ['admin-booking-linus', 'admin-booking-ada']);
      await expectRouteOrder(tomorrowRoute, ['admin-booking-grace']);
      // Act
      await reloadAssignment(page);
      // Assert
      await expect(todayRoute.locator('summary')).toHaveText('Besuche: 2');
      await expect(tomorrowRoute.locator('summary')).toHaveText('Besuche: 1');
      await expectRouteOrder(todayRoute, ['admin-booking-linus', 'admin-booking-ada']);
      await expectRouteOrder(tomorrowRoute, ['admin-booking-grace']);
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(2);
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
      ).toEqual(['2030-12-05', '2030-12-07']);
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
        await expectAppointmentCopies(page, 'admin-booking-grace', 'Kein Termin zugewiesen');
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
      await expectAppointmentCopies(
        page,
        'admin-booking-grace',
        'Donnerstag 05.12.2030 um 19:00 Uhr · Team: Today (2030-12-05)',
      );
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

  for (const override of [null, '2030-12-08T20:45:43.987Z']) {
    adminTest(
      `sent native team reassignment preserves the full ${override === null ? 'slot instant as a materialized override' : 'saved override'} after keyboard cancellation and approval`,
      async ({ page, adminBackend }) => {
        // Arrange
        const scenario = teamAssignmentScenario();
        scenario.timeSlots[0].start = '2030-12-05T17:00:47.123Z';
        Object.assign(scenario.bookings[1].confirmation!, {
          confirmation_sent: true,
          assigned_time_slot_overwrite: override,
        });
        const effective = override ?? scenario.timeSlots[0].start;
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
        await expect(approval).toContainText('Teamtag 2030-12-07');
        await expect(approval).toContainText('Der vollständige bisherige Termin bleibt erhalten');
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
              ...(override === null ? { assigned_time_slot_overwrite: effective } : {}),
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
        const summary = details.getByTestId('effective-appointment');
        await expect(summary).toContainText(
          override === null ? '05.12.2030 um 18:00' : '08.12.2030 um 21:45',
        );
        await expect(summary).toContainText('Team: Tomorrow (2030-12-07)');
      },
    );
  }

  for (const override of [null, '2030-12-05T18:15:43.987Z']) {
    adminTest(
      `team-only sent change with ${override === null ? 'no override' : 'a saved override'} keeps slot, appointment, hint and sent status without a warning`,
      async ({ page, adminBackend }) => {
        // Arrange
        const scenario = teamAssignmentScenario();
        scenario.teams[0].date = '2030-12-05';
        scenario.timeSlots[0].max_bookings = 1;
        if (override !== null)
          scenario.bookings[0].confirmation!.assigned_time_slot = scenario.timeSlots[0];
        Object.assign(scenario.bookings[1].confirmation!, {
          assigned_team: scenario.teams[1],
          assigned_time_slot_overwrite: override,
          additional_hint_text: 'Saved family hint',
          confirmation_sent: true,
        });
        await adminBackend({ action: 'reset', scenario });
        await openAssignment(page);
        const select = graceTeam(page, 'admin-slot-1');
        await expect(slotCell(page, 'admin-slot-1').getByTestId('capacity-warning')).toContainText(
          override === null ? '(1/1)' : '(2/1)',
        );
        await expect(select).toBeEnabled();
        // Act
        await select.focus();
        await select.selectOption('team-later');
        await startImmediateSave(page);
        // Assert
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(select).toHaveValue('team-later');
        await expect(select).toBeFocused();
        const saved = await adminBackend({ action: 'snapshot' });
        expect(assignmentRequests(saved).map(({ body }) => body)).toEqual([
          { data: { booking: 'admin-booking-grace', assigned_team: 'team-later' } },
        ]);
        expect(saved.bookings[1].confirmation).toEqual({
          ...scenario.bookings[1].confirmation,
          assigned_team: scenario.teams[0],
        });
        const details = await openBookingDetails(page, 'admin-booking-grace');
        await expect(details.getByTestId('confirmation-status')).toHaveText(
          'Als gesendet markiert',
        );
        // Act
        await reloadAssignment(page);
        // Assert
        await expect(select).toHaveValue('team-later');
        await openBookingDetails(page, 'admin-booking-grace');
        await expect(
          page.getByTestId('booking-details').getByTestId('effective-appointment'),
        ).toContainText('Team: Later (2030-12-05)');
      },
    );
  }

  for (const sent of [true, false]) {
    adminTest(
      `native team removal ${sent ? 'preserves a sent override without approval' : 'cancels then approves an unsent cross-day reset'} and retains its slot through reload`,
      async ({ page, adminBackend }) => {
        // Arrange
        const scenario = teamAssignmentScenario();
        const override = '2030-12-07T20:45:43.987Z';
        Object.assign(scenario.bookings[1].confirmation!, {
          assigned_team: scenario.teams[2],
          assigned_time_slot_overwrite: override,
          confirmation_sent: sent,
        });
        await adminBackend({ action: 'reset', scenario });
        await openAssignment(page);
        const select = graceTeam(page, 'admin-slot-1');
        const removalLabel = sent
          ? 'Team entfernen · Termin und Zeitslot bleiben erhalten'
          : 'Team entfernen · Abweichende Terminzeit verwerfen; Zeitslot beibehalten';
        const previousAppointment = 'Samstag 07.12.2030 um 21:45 Uhr · Team: Tomorrow (2030-12-07)';
        const approval = page.getByRole('dialog', {
          name: 'Bestätigung erforderlich',
          exact: true,
        });
        const copies = bookingCopies(page, 'admin-booking-grace');
        const teamSelects = copies.getByRole('combobox', {
          name: 'Team: Grace Bravo',
          exact: true,
        });
        await expect(teamSelects).toHaveCount(await copies.count());
        for (const copy of await teamSelects.all())
          await expect(copy.locator('option[data-remove-team]')).toHaveText(removalLabel);
        // Act
        await graceTeam(page, 'admin-slot-2').selectOption('');
        await startImmediateSave(page);
        // Assert
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
        await expect(select).toHaveValue('team-tomorrow');
        if (!sent) {
          // Act
          await select.focus();
          await select.selectOption({ label: removalLabel });
          // Assert
          await expect(approval).toContainText('anderen Tag');
          await expect(approval).toContainText('Bisher: Samstag 07.12.2030 um 21:45 Uhr');
          await expect(approval).toContainText('Danach: Donnerstag 05.12.2030 um 18:00 Uhr');
          await expect(approval).not.toContainText('Bestätigung als gesendet markiert');
          await expectSchedulingLocked(page, 'admin-booking-grace');
          expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
          // Act
          await page.keyboard.press('Escape');
          // Assert
          await expect(approval).toHaveCount(0);
          await expect(select).toBeFocused();
          await expect(select).toHaveValue('team-tomorrow');
          await expectAppointmentCopies(page, 'admin-booking-grace', previousAppointment);
          expect((await adminBackend({ action: 'snapshot' })).bookings[1].confirmation).toEqual(
            scenario.bookings[1].confirmation,
          );
          expect(await hasUnsavedWarning(page)).toBe(false);
        }
        await adminBackend({ action: 'hold-assignment' });
        const actionRequest = page.waitForRequest(
          (request) =>
            request.method() === 'POST' && new URL(request.url()).search === '?/saveAssignment',
        );
        // Act
        await select.focus();
        await select.selectOption({ label: removalLabel });
        if (!sent) {
          await page.getByTestId('confirm-dialog-confirm').focus();
          await page.keyboard.press('Enter');
        }
        await startImmediateSave(page);
        await expect
          .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
          .toBe(1);
        try {
          // Assert
          await expect(approval).toHaveCount(0);
          await expectSchedulingLocked(page, 'admin-booking-grace');
          await expectAppointmentCopies(page, 'admin-booking-grace', previousAppointment);
          await expect(select).toHaveValue('team-tomorrow');
          await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
          const request = await actionRequest;
          expect(request.postData()).toContain('name="bookingId"');
          expect(request.postData()).toContain('admin-booking-grace');
          expect(request.postData()).toContain('name="teamId"\r\n\r\n\r\n');
          expect(request.postData()).not.toContain('name="timeSlotId"');
          expect(request.postData()).not.toContain('name="assigned_time_slot_overwrite"');
          expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))[0].body).toEqual({
            data: { booking: 'admin-booking-grace', assigned_team: null },
          });
        } finally {
          await adminBackend({ action: 'release-assignment' });
        }
        // Assert
        await expect(select).toHaveValue('');
        await expect(select).toBeEnabled();
        const appointment = sent
          ? 'Samstag 07.12.2030 um 21:45 Uhr'
          : 'Donnerstag 05.12.2030 um 18:00 Uhr';
        await expectAppointmentCopies(page, 'admin-booking-grace', appointment);
        await expect(select.locator('option[data-remove-team]')).toHaveCount(0);
        const saved = await adminBackend({ action: 'snapshot' });
        expect(saved.bookings[1].confirmation).toEqual({
          ...scenario.bookings[1].confirmation,
          assigned_team: null,
          assigned_time_slot_overwrite: sent ? override : null,
        });
        expect(assignmentRequests(saved)).toHaveLength(1);
        expect(await hasUnsavedWarning(page)).toBe(false);
        // Act
        await reloadAssignment(page);
        // Assert
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
        await expect(select).toHaveValue('');
        await expectAppointmentCopies(page, 'admin-booking-grace', appointment);
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
      },
    );
  }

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
      await expectAppointmentCopies(
        page,
        'admin-booking-linus',
        'Donnerstag 05.12.2030 um 19:15 Uhr',
      );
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
    'failed removal rereads the filtered booking after an independent hint save and retains intent when fresh day approval is cancelled',
    async ({ page, adminBackend, baseURL }) => {
      // Arrange
      const scenario = teamAssignmentScenario();
      Object.assign(scenario.bookings[1].confirmation!, {
        assigned_team: scenario.teams[2],
        assigned_time_slot_overwrite: '2030-12-07T20:45:43.987Z',
        confirmation_sent: true,
      });
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      await adminBackend({
        action: 'fail',
        failure: { stage: 'assignment', outcome: 503, once: true },
      });
      const select = graceTeam(page, 'admin-slot-1');
      const unsaved = page.getByRole('group', {
        name: 'Nicht gespeichert: Grace Bravo',
        exact: true,
      });
      const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
      const actions: string[] = [];
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (request.method() === 'POST' && url.pathname === '/admin/assign-slots')
          actions.push(url.search);
      });
      // Act
      await select.selectOption({ label: 'Team entfernen · Termin und Zeitslot bleiben erhalten' });
      await startImmediateSave(page);
      // Assert
      await expect(
        unsaved.getByRole('button', { name: 'Erneut versuchen', exact: true }),
      ).toBeVisible();
      await expectSchedulingLocked(page, 'admin-booking-grace');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
      // Act
      const ownerId = (await adminBackend({ action: 'snapshot' })).sessions[0].userId;
      const hintSave = await page.request.post('/admin/send-emails?/saveCustomization', {
        headers: { Origin: baseURL!, Accept: 'application/json' },
        form: {
          bookingId: 'admin-booking-grace',
          expectedOwnerId: String(ownerId),
          customization: JSON.stringify({ additional_hint_text: 'Independently saved hint' }),
        },
      });
      // Assert
      expect(await hintSave.json()).toMatchObject({ type: 'success' });
      const changed = await adminBackend({ action: 'snapshot' });
      expect(changed.bookings[1].confirmation).toEqual({
        ...scenario.bookings[1].confirmation,
        additional_hint_text: 'Independently saved hint',
        confirmation_sent: false,
      });
      // Act
      await unsaved.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      // Assert
      await expect(approval).toContainText('anderen Tag');
      await expect(approval).toContainText('Bisher: Samstag 07.12.2030 um 21:45 Uhr');
      await expect(approval).toContainText('Danach: Donnerstag 05.12.2030 um 18:00 Uhr');
      await expect(approval).toContainText(
        'Abweichende Terminzeit verwerfen; Zeitslot beibehalten',
      );
      await expect(approval).not.toContainText('Bestätigung als gesendet markiert');
      await expectSchedulingLocked(page, 'admin-booking-grace');
      const refreshed = await adminBackend({ action: 'snapshot' });
      const filteredReads = refreshed.requests.filter(
        ({ path, method, query }) =>
          path === '/api/bookings' &&
          method === 'GET' &&
          new URLSearchParams(query).get('filters[documentId][$eq]') === 'admin-booking-grace',
      );
      expect(filteredReads).toHaveLength(1);
      expect(filteredReads[0].status).toBe(200);
      expect(
        new URLSearchParams(filteredReads[0].query).get(
          'populate[confirmation][populate][assigned_team]',
        ),
      ).toBe('true');
      expect(assignmentRequests(refreshed)).toHaveLength(2);
      expect(actions).toEqual(['?/saveAssignment', '?/refreshAssignment']);
      // Act
      await page.keyboard.press('Escape');
      await startImmediateSave(page);
      // Assert
      await expect(approval).toHaveCount(0);
      await expect(unsaved).toBeVisible();
      await expectSchedulingLocked(page, 'admin-booking-grace');
      await expect(select.locator('option[data-remove-team]')).toHaveText(
        'Team entfernen · Abweichende Terminzeit verwerfen; Zeitslot beibehalten',
      );
      await expectAppointmentCopies(
        page,
        'admin-booking-grace',
        'Samstag 07.12.2030 um 21:45 Uhr · Team: Tomorrow (2030-12-07)',
      );
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(2);
      expect(await hasUnsavedWarning(page)).toBe(true);
      // Act
      await unsaved.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      await expect(approval).toContainText('anderen Tag');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(2);
      await page.getByTestId('confirm-dialog-confirm').focus();
      await page.keyboard.press('Enter');
      await startImmediateSave(page);
      // Assert
      await expect(unsaved).toHaveCount(0);
      await expect(select).toHaveValue('');
      await expect(select).toBeEnabled();
      await expectAppointmentCopies(
        page,
        'admin-booking-grace',
        'Donnerstag 05.12.2030 um 18:00 Uhr',
      );
      const saved = await adminBackend({ action: 'snapshot' });
      expect(actions).toEqual([
        '?/saveAssignment',
        '?/refreshAssignment',
        '?/refreshAssignment',
        '?/saveAssignment',
      ]);
      expect(assignmentRequests(saved).map(({ status, body }) => ({ status, body }))).toEqual([
        { status: 503, body: { data: { booking: 'admin-booking-grace', assigned_team: null } } },
        {
          status: 201,
          body: {
            data: {
              booking: 'admin-booking-grace',
              additional_hint_text: 'Independently saved hint',
            },
          },
        },
        { status: 201, body: { data: { booking: 'admin-booking-grace', assigned_team: null } } },
      ]);
      expect(saved.bookings[1].confirmation).toEqual({
        ...changed.bookings[1].confirmation,
        assigned_team: null,
        assigned_time_slot_overwrite: null,
      });
      expect(await hasUnsavedWarning(page)).toBe(false);
      // Act
      await reloadAssignment(page);
      // Assert
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
      await expect(select).toHaveValue('');
      await expectAppointmentCopies(
        page,
        'admin-booking-grace',
        'Donnerstag 05.12.2030 um 18:00 Uhr',
      );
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
      // Act
      await followInternalLink(
        page,
        page.getByTestId('booking-details').getByRole('link', { name: 'Bestätigung vorbereiten' }),
      );
      // Assert
      await expect(page).toHaveURL(/\/admin\/send-emails\?bookingId=admin-booking-grace$/);
      const target = page
        .locator('.booking-list')
        .getByRole('group', { name: 'Grace Bravo', exact: true });
      await expect(target).toBeFocused();
      await expect(target.getByRole('checkbox')).not.toBeChecked();
      await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
      expect(
        (await adminBackend({ action: 'snapshot' })).requests.filter((request) =>
          /\/(send-emails|preview-email)$/.test(request.path),
        ),
      ).toEqual([]);
    },
  );

  adminTest(
    'explicit exception and optional assignments preserve copies, approval, counts and reload state',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = assignmentScenario();
      scenario.bookings[1].time_slots = [scenario.timeSlots[0]];
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const details = await openBookingDetails(page, 'admin-booking-grace');
      const graceChooser = details.getByRole('combobox', {
        name: 'Zeitslot: Grace Bravo',
        exact: true,
      });
      const supplementary = page.getByTestId('optional-bookings');
      await expect(supplementary).not.toHaveAttribute('open');

      // Act
      await graceChooser.selectOption('admin-slot-3');
      // Assert
      const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
      await expect(approval).toContainText('außerhalb der gewählten Wunschzeiten');
      await expect(graceChooser).toHaveValue('');
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(0);
      // Act
      await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      await graceChooser.selectOption('admin-slot-3');
      await adminBackend({ action: 'hold-assignment' });
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await startImmediateSave(page);
      // Assert
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      try {
        await expect(graceChooser).toHaveValue('');
        await expect(
          bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace'),
        ).not.toBeChecked();
        await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-grace')).toHaveCount(0);
        await expect(
          page.getByRole('button', { name: /Auffällige Zuweisungen:/, includeHidden: true }),
        ).toContainText(': 0');
        await expectSchedulingLocked(page, 'admin-booking-grace');
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-3', 1);
      await expect(graceChooser).toHaveValue('admin-slot-3');
      await closeBookingDetails(page);
      await expandBookingCopies(page, 'admin-booking-grace');
      for (const slotId of ['admin-slot-1', 'admin-slot-3']) {
        await slotCell(page, slotId)
          .getByRole('button', { name: 'Details: Grace Bravo', exact: true })
          .click();
        await expect(
          page.getByTestId('booking-details').getByRole('combobox', {
            name: 'Zeitslot: Grace Bravo',
            exact: true,
          }),
        ).toHaveValue('admin-slot-3');
        await closeBookingDetails(page);
      }
      await expect(page.getByRole('button', { name: /Auffällige Zuweisungen:/ })).toContainText(
        ': 1',
      );
      // Act
      await reloadAssignment(page);
      await page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ }).click();
      await supplementary
        .getByRole('button', { name: 'Details: Linus Charlie', exact: true })
        .click();
      const optionalChooser = page.getByTestId('booking-details').getByRole('combobox', {
        name: 'Zeitslot: Linus Charlie',
        exact: true,
      });
      await optionalChooser.selectOption('admin-slot-2');
      await startImmediateSave(page);
      // Assert
      await expectSavedAssignment('admin-booking-linus', 'admin-slot-2', 2);
      await expect(
        page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/, includeHidden: true }),
      ).toContainText('1 · davon unzugewiesen: 0');
      await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-linus')).toBeChecked();
      // Assert
      await expect(page.getByRole('dialog')).toContainText('Keine Zeitfenster gewählt');
      // Act
      await page.getByRole('button', { name: 'Schließen', exact: true }).click();
      await reloadAssignment(page);
      // Assert
      await expect(supplementary).not.toHaveAttribute('open');
      await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-linus')).toBeChecked();
      // Act
      await page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ }).click();
      await supplementary
        .getByRole('button', { name: 'Details: Linus Charlie', exact: true })
        .click();
      await adminBackend({ action: 'hold-assignment' });
      await optionalChooser.selectOption('');
      await startImmediateSave(page);
      // Assert
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      try {
        await expect(optionalChooser).toHaveValue('admin-slot-2');
        await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-linus')).toBeChecked();
        await expect(
          page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/, includeHidden: true }),
        ).toContainText('1 · davon unzugewiesen: 0');
        await expectSchedulingLocked(page, 'admin-booking-linus');
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      await expectSavedAssignment('admin-booking-linus', null, 3);
      await expect(optionalChooser).toHaveValue('');
      await expect(
        page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/, includeHidden: true }),
      ).toContainText('1 · davon unzugewiesen: 1');
      await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-linus')).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: /Auffällige Zuweisungen:/, includeHidden: true }),
      ).toContainText(': 1');
    },
  );

  for (const [state, control, linkName] of [
    ['unfinished', 'branding', 'KjG Admin Verwaltung der Nikolaus-Buchungen'],
    ['unfinished', 'back', 'Zur Übersicht'],
    ['failed', 'branding', 'KjG Admin Verwaltung der Nikolaus-Buchungen'],
    ['running', 'back', 'Zur Übersicht'],
    ['unfinished', 'followup', 'Bestätigung vorbereiten'],
    ['failed', 'followup', 'Bestätigung vorbereiten'],
  ] as const) {
    adminTest(
      `${control} internal route exit with ${state} work retains cancelled edits and discards only unsaved input after approval`,
      async ({ page, adminBackend }) => {
        // Arrange
        const scenario = state === 'unfinished' ? assignedGraceScenario() : assignmentScenario();
        if (control === 'followup') scenario.bookings[0].confirmation!.confirmation_sent = false;
        await adminBackend({ action: 'reset', scenario });
        await openAssignment(page);
        if (state === 'failed')
          await adminBackend({
            action: 'fail',
            failure: { stage: 'assignment', outcome: 503, once: true },
          });
        if (state === 'running') await adminBackend({ action: 'hold-assignment' });
        if (state === 'unfinished') await unfinishedTime(graceTime(page));
        else {
          await bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace').click();
          await startImmediateSave(page);
        }
        if (state === 'failed') await expect(page.getByTestId('autosave-error')).toBeVisible();
        if (state === 'running') {
          await expect
            .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
            .toBe(1);
          await expectSchedulingLocked(page, 'admin-booking-grace');
        }
        if (control === 'followup') await openBookingDetails(page, 'admin-booking-ada');
        const exitLink =
          control === 'followup'
            ? page.getByTestId('booking-details').getByRole('link', { name: linkName, exact: true })
            : page.getByRole('link', { name: linkName, exact: true });
        const dialogs: string[] = [];
        let approveExit = false;
        page.on('dialog', async (dialog) => {
          dialogs.push(dialog.type());
          expect(dialog.message()).toMatch(/nicht gespeicherte Zuweisungs- oder Teamänderungen/i);
          if (approveExit) await dialog.accept();
          else await dialog.dismiss();
        });
        try {
          // Act
          await followInternalLink(page, exitLink);
          // Assert
          await expect(page).toHaveURL(/\/admin\/assign-slots$/);
          expect(dialogs).toEqual(['confirm']);
          const savedSelection = expect(
            bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace'),
          );
          if (state === 'unfinished') {
            await savedSelection.toBeChecked();
            await expect(graceTime(page)).toHaveValue('');
          } else await savedSelection.not.toBeChecked();
          await expect(
            page.getByRole('group', {
              name: 'Nicht gespeichert: Grace Bravo',
              exact: true,
              includeHidden: true,
            }),
          ).toBeVisible();
          expect(await hasUnsavedWarning(page)).toBe(true);
          expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(
            state === 'unfinished' ? 0 : 1,
          );
          if (state === 'failed')
            await expect(
              page.getByRole('button', { name: 'Erneut versuchen', includeHidden: true }),
            ).toBeVisible();
          // Act
          approveExit = true;
          await followInternalLink(page, exitLink);
          // Assert
          await expect(page).toHaveURL(
            control === 'followup'
              ? /\/admin\/send-emails\?bookingId=admin-booking-ada$/
              : /\/admin$/,
          );
          if (control === 'followup') {
            const target = page
              .locator('.booking-list')
              .getByRole('group', { name: 'Ada Alpha', exact: true });
            await expect(target).toBeFocused();
            await expect(target.getByRole('checkbox')).not.toBeChecked();
            await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
          }
          expect(dialogs).toEqual(['confirm', 'confirm']);
          expect(await hasUnsavedWarning(page)).toBe(false);
        } finally {
          if (state === 'running') await adminBackend({ action: 'release-assignment' });
        }
        await startImmediateSave(page);
        const snapshot = await adminBackend({ action: 'snapshot' });
        expect(assignmentRequests(snapshot)).toHaveLength(state === 'unfinished' ? 0 : 1);
        expect(snapshot.bookings[1].confirmation?.assigned_time_slot?.documentId ?? null).toBe(
          state === 'failed' ? null : 'admin-slot-1',
        );
        await page.goBack();
        await expect(page).toHaveURL(/\/admin\/assign-slots$/);
        const selection = expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace'));
        if (state !== 'failed') await selection.toBeChecked();
        else await selection.not.toBeChecked();
        await expect(
          page.getByRole('group', { name: 'Nicht gespeichert: Grace Bravo', exact: true }),
        ).toHaveCount(0);
      },
    );
  }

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
        await expect(page).toHaveURL(/\/admin\/assign-slots$/);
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
      await expect(page).toHaveURL(/\/admin\/assign-slots$/);
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-1', 1);
      expect(await hasUnsavedWarning(page)).toBe(false);
    },
  );

  adminTest(
    'clean exit and same-route hash navigation need no confirmation or work discard',
    async ({ page, adminBackend }) => {
      // Arrange
      await adminBackend({ action: 'reset', scenario: assignmentScenario() });
      await openAssignment(page);
      const dialogs: string[] = [];
      page.on('dialog', async (dialog) => {
        dialogs.push(dialog.type());
        await dialog.dismiss();
      });
      await page.evaluate(() => {
        const link = document.createElement('a');
        link.href = '/admin';
        link.textContent = 'Leave assignment';
        document.body.append(link);
      });
      // Act
      await followInternalLink(
        page,
        page.getByRole('link', { name: 'Leave assignment', exact: true }),
      );
      // Assert
      await expect(page).toHaveURL(/\/admin$/);
      expect(dialogs).toEqual([]);
      // Act
      await page.goBack();
      await expect(page.getByTestId('time-slot-cell')).toHaveCount(3);
      await page.evaluate(() => {
        const link = document.createElement('a');
        link.href = '#assignments';
        link.textContent = 'Assignment section';
        document.body.append(link);
      });
      await adminBackend({ action: 'hold-assignment' });
      await bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace').click();
      await startImmediateSave(page);
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      try {
        await page.getByRole('link', { name: 'Assignment section', exact: true }).click();
        // Assert
        await expect(page).toHaveURL(/\/admin\/assign-slots#assignments$/);
        expect(dialogs).toEqual([]);
        await expect(
          bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace'),
        ).not.toBeChecked();
        expect(await hasUnsavedWarning(page)).toBe(true);
        // Act
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      // Assert
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-1', 1);
      await expect(page.getByTestId('autosave-success')).toBeVisible();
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
    'renders nonempty paginated inventory with existing selections and persistent booking activation',
    async ({ page, adminBackend, isMobile }) => {
      // Arrange
      await adminBackend({ action: 'reset', scenario: assignmentScenario() });
      // Act
      await loginAdmin(page);
      await page.goto('/admin/assign-slots');
      // Assert
      await expect(
        page.getByRole('heading', { name: 'Zeitslot-Zuweisung', exact: true }),
      ).toBeVisible();
      await expect(page.getByTestId('deadline-gate-editable')).toBeVisible();
      await expect(page.getByTestId('day-label')).toHaveCount(1);
      await expect(page.getByTestId('time-slot-label')).toHaveText([
        '18:00 - 18:30',
        '19:00 - 19:30',
        '20:00 - 20:30',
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
      const snapshot = await adminBackend({ action: 'snapshot' });
      // Login loads the overview inventory before assignment loads the same native pages.
      expect(
        snapshot.requests
          .filter((request) => request.path === '/api/time-slots')
          .map((request) => new URLSearchParams(request.query).get('pagination[page]')),
      ).toEqual(['1', '2', '1', '2']);
      expect(assignmentRequests(snapshot)).toEqual([]);
    },
  );

  adminTest(
    'compact name and checkbox each assign once while address and trailing whitespace only activate',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = assignmentScenario();
      scenario.bookings[1].contact_person.first_name = 'G';
      scenario.bookings[1].contact_person.last_name = 'B';
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const row = slotCell(page, 'admin-slot-1').locator('[data-booking-id="admin-booking-grace"]');
      const checkbox = row.getByTestId('booking-checkbox');
      const name = row.getByText('G B', { exact: true });
      // Act
      await row.getByTestId('booking-address').click();
      await startImmediateSave(page);
      // Assert
      await expectActiveBooking(page, 'admin-booking-grace');
      await expect(checkbox).not.toBeChecked();
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      // Act
      await bookingCopies(page, 'admin-booking-ada').first().getByTestId('booking-address').click();
      await name.scrollIntoViewIfNeeded();
      const label = checkbox.locator('..');
      const labelBounds = (await label.boundingBox())!;
      const wrapperBounds = (await label.locator('..').boundingBox())!;
      const labelRight_px = labelBounds.x + labelBounds.width;
      const wrapperRight_px = wrapperBounds.x + wrapperBounds.width;
      const minimumBlankWidth_px = 4;
      // Assert
      expect(wrapperRight_px - labelRight_px).toBeGreaterThan(minimumBlankWidth_px);
      // Act
      await page.mouse.click(
        (labelRight_px + wrapperRight_px) / 2,
        labelBounds.y + labelBounds.height / 2,
      );
      await startImmediateSave(page);
      // Assert
      await expectActiveBooking(page, 'admin-booking-grace');
      await expect(checkbox).not.toBeChecked();
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
      // Act
      await name.click();
      await startImmediateSave(page);
      // Assert
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-1', 1);
      await expect(checkbox).toBeChecked();
      await expectActiveBooking(page, 'admin-booking-grace');
      // Act
      await checkbox.click();
      await startImmediateSave(page);
      // Assert
      await expectSavedAssignment('admin-booking-grace', null, 2);
      await expect(checkbox).not.toBeChecked();
      await expectActiveBooking(page, 'admin-booking-grace');
    },
  );

  adminTest(
    'immediately creates a missing confirmation through a private action and reloads the later-page slot',
    async ({ page, adminBackend }) => {
      // Arrange
      await adminBackend({ action: 'reset', scenario: assignmentScenario() });
      await openAssignment(page);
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
      // Act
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
        ).toContainText('Danach:');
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

  for (const editor of ['checkbox', 'team', 'details'] as const) {
    adminTest(
      `page-local capacity exception permits ${editor} assignment only in its slot and resets on reload without removing saved visits`,
      async ({ page, adminBackend }) => {
        // Arrange
        await adminBackend({ action: 'reset', scenario: capacityOverrideScenario() });
        await openAssignment(page);
        const first = slotCell(page, 'admin-slot-1');
        const override = capacityOverride(page, 'admin-slot-1');
        const zoe = bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe');
        const zoeTeam = first.getByRole('combobox', { name: 'Team: Zoe Delta', exact: true });
        // Assert
        await expect(first.getByTestId('capacity-warning')).toContainText('(1/1)');
        await expect(override).not.toBeChecked();
        await expect(capacityOverride(page, 'admin-slot-3')).not.toBeChecked();
        await expect(zoe).toBeDisabled();
        await expect(zoeTeam).toBeDisabled();
        // Act
        const details = await openBookingDetails(page, 'admin-booking-zoe');
        const chooser = details.getByRole('combobox', { name: 'Zeitslot: Zoe Delta', exact: true });
        // Assert
        for (const slotId of ['admin-slot-1', 'admin-slot-3'])
          await expect(chooser.locator(`option[value="${slotId}"]`)).toHaveJSProperty(
            'disabled',
            true,
          );
        // Act
        await closeBookingDetails(page);
        await override.check();
        // Assert
        await expect(zoe).toBeEnabled();
        await expect(zoeTeam).toBeEnabled();
        await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-zoe')).toBeDisabled();
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
        // Act
        await openBookingDetails(page, 'admin-booking-zoe');
        // Assert
        await expect(chooser.locator('option[value="admin-slot-1"]')).toHaveJSProperty(
          'disabled',
          false,
        );
        await expect(chooser.locator('option[value="admin-slot-3"]')).toHaveJSProperty(
          'disabled',
          true,
        );
        // Act
        if (editor === 'details') await chooser.selectOption('admin-slot-1');
        else {
          await closeBookingDetails(page);
          if (editor === 'team') await zoeTeam.selectOption('team-today');
          else await zoe.click();
        }
        await startImmediateSave(page);
        // Assert
        await expectSavedAssignment('admin-booking-zoe', 'admin-slot-1', 1);
        // Act
        if (editor === 'details') {
          await expect(chooser).toBeEnabled();
          await closeBookingDetails(page);
        }
        // Assert
        await expect(zoe).toBeChecked();
        await expect(first.getByTestId('capacity-warning')).toContainText('(2/1)');
        await expect(override).toBeChecked();
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))[0].body).toEqual({
          data: {
            booking: 'admin-booking-zoe',
            assigned_time_slot: 'admin-slot-1',
            ...(editor === 'team' ? { assigned_team: 'team-today' } : {}),
            allow_capacity_override: true,
          },
        });
        // Act
        await override.uncheck();
        // Assert
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-ada')).toBeDisabled();
        await expect(zoe).toBeChecked();
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
        await expect(first.getByTestId('capacity-warning')).toContainText('(2/1)');
        // Act
        await override.check();
        await zoe.click();
        await startImmediateSave(page);
        // Assert
        await expectSavedAssignment('admin-booking-zoe', null, 2);
        // Act
        await bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace').click();
        await startImmediateSave(page);
        // Assert
        await expectSavedAssignment('admin-booking-grace', null, 3);
        await expect(first.getByTestId('capacity-warning')).toHaveCount(0);
        await expect(override).toBeVisible();
        await expect(override).toBeChecked();
        await expect(override).toBeEnabled();
        // Act
        await bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace').click();
        await startImmediateSave(page);
        // Assert
        await expectSavedAssignment('admin-booking-grace', 'admin-slot-1', 4);
        // Act
        await zoe.click();
        await startImmediateSave(page);
        // Assert
        await expectSavedAssignment('admin-booking-zoe', 'admin-slot-1', 5);
        await expect(first.getByTestId('capacity-warning')).toContainText('(2/1)');
        // Act
        await reloadAssignment(page);
        // Assert
        await expect(override).not.toBeChecked();
        await expect(first.getByTestId('capacity-warning')).toContainText('(2/1)');
        await expect(zoe).toBeChecked();
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-ada')).toBeDisabled();
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(5);
      },
    );
  }

  adminTest(
    'failed over-capacity assignment retries use the current slot checkbox rather than stale override intent',
    async ({ page, adminBackend }) => {
      // Arrange
      await adminBackend({ action: 'reset', scenario: capacityOverrideScenario() });
      await openAssignment(page);
      const override = capacityOverride(page, 'admin-slot-1');
      const zoe = bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe');
      const unsaved = page.getByRole('group', {
        name: 'Nicht gespeichert: Zoe Delta',
        exact: true,
      });
      await override.check();
      await adminBackend({
        action: 'fail',
        failure: { stage: 'assignment', outcome: 503, once: true },
      });
      // Act
      await zoe.click();
      await startImmediateSave(page);
      // Assert
      await expect(
        unsaved.getByRole('button', { name: 'Erneut versuchen', exact: true }),
      ).toBeVisible();
      await expect(zoe).not.toBeChecked();
      await expectSavedAssignment('admin-booking-zoe', null, 1);
      // Act
      await override.uncheck();
      await unsaved.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      await startImmediateSave(page);
      // Assert
      await expect(unsaved).toContainText('Dieser Zeitslot ist voll.');
      await expectSavedAssignment('admin-booking-zoe', null, 1);
      // Act
      await override.check();
      await unsaved.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      await startImmediateSave(page);
      // Assert
      await expectSavedAssignment('admin-booking-zoe', 'admin-slot-1', 2);
      await expect(zoe).toBeChecked();
      await expect(unsaved).toHaveCount(0);
      await expect(slotCell(page, 'admin-slot-1').getByTestId('capacity-warning')).toContainText(
        '(2/1)',
      );
      const writes = assignmentRequests(await adminBackend({ action: 'snapshot' }));
      expect(writes.map(({ status }) => status)).toEqual([503, 201]);
      for (const { body } of writes)
        expect(body).toEqual({
          data: {
            booking: 'admin-booking-zoe',
            assigned_time_slot: 'admin-slot-1',
            allow_capacity_override: true,
          },
        });
    },
  );

  adminTest(
    'distinct slot capacities above the preference count remain usable through direct team assignment and the details chooser',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = teamAssignmentScenario();
      scenario.config.max_time_slots = 1;
      scenario.timeSlots[0].max_bookings = 1;
      scenario.timeSlots[1].max_bookings = 3;
      scenario.timeSlots[2].max_bookings = 2;
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const first = slotCell(page, 'admin-slot-1');
      const last = slotCell(page, 'admin-slot-3');
      // Assert
      await expect(first.getByTestId('capacity-warning')).toContainText('(1/1)');
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe')).toBeDisabled();
      await expect(last.getByTestId('capacity-warning')).toHaveCount(0);
      await expect(graceTeam(page, 'admin-slot-3')).toBeEnabled();
      // Act
      await graceTeam(page, 'admin-slot-3').selectOption('team-today');
      await startImmediateSave(page);
      // Assert
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-3', 1);
      await expect(last.getByTestId('capacity-warning')).toContainText('(2/2)');
      await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-zoe')).toBeDisabled();
      await expect(first.getByTestId('capacity-warning')).toHaveCount(0);
      // Act
      const details = await openBookingDetails(page, 'admin-booking-grace');
      const chooser = details.getByRole('combobox', { name: 'Zeitslot: Grace Bravo', exact: true });
      // Assert
      await expect(chooser.locator('option[value="admin-slot-3"]')).toHaveJSProperty(
        'disabled',
        false,
      );
      // Act
      await chooser.selectOption('admin-slot-2');
      await startImmediateSave(page);
      // Assert
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-2', 2);
      await expect(chooser).toBeEnabled();
      await closeBookingDetails(page);
      // Act
      const zoeDetails = await openBookingDetails(page, 'admin-booking-zoe');
      const zoeChooser = zoeDetails.getByRole('combobox', {
        name: 'Zeitslot: Zoe Delta',
        exact: true,
      });
      // Assert
      await expect(zoeChooser.locator('option[value="admin-slot-3"]')).toHaveJSProperty(
        'disabled',
        false,
      );
      // Act
      await zoeChooser.selectOption('admin-slot-3');
      await startImmediateSave(page);
      // Assert
      await expectSavedAssignment('admin-booking-zoe', 'admin-slot-3', 3);
      await expect(last.getByTestId('capacity-warning')).toContainText('(2/2)');
      await expect(slotCell(page, 'admin-slot-2').getByTestId('capacity-warning')).toHaveCount(0);
      // Act
      await reloadAssignment(page);
      // Assert
      await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace')).toBeChecked();
      await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-zoe')).toBeChecked();
      await expect(last.getByTestId('capacity-warning')).toContainText('(2/2)');
      expect(
        assignmentRequests(await adminBackend({ action: 'snapshot' })).map(({ status }) => status),
      ).toEqual([201, 201, 201]);
    },
  );

  adminTest(
    'overfull saved assignments remain viewable and removable without admitting another booking',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = assignedGraceScenario();
      scenario.timeSlots[0].max_bookings = 1;
      scenario.bookings[0].confirmation!.assigned_time_slot = scenario.timeSlots[0];
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      const first = slotCell(page, 'admin-slot-1');
      // Assert
      await expect(first.getByTestId('capacity-warning')).toContainText('(2/1)');
      for (const bookingId of ['admin-booking-ada', 'admin-booking-grace']) {
        await expect(bookingCheckbox(page, 'admin-slot-1', bookingId)).toBeChecked();
        await expect(bookingCheckbox(page, 'admin-slot-1', bookingId)).toBeEnabled();
      }
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe')).toBeDisabled();
      // Act
      const details = await openBookingDetails(page, 'admin-booking-grace');
      const chooser = details.getByRole('combobox', { name: 'Zeitslot: Grace Bravo', exact: true });
      // Assert
      await expect(chooser).toHaveValue('admin-slot-1');
      await expect(chooser.locator('option[value="admin-slot-1"]')).toHaveJSProperty(
        'disabled',
        false,
      );
      await expect(chooser.locator('option[value=""]')).toHaveJSProperty('disabled', false);
      // Act
      await chooser.selectOption('');
      await startImmediateSave(page);
      // Assert
      await expectSavedAssignment('admin-booking-grace', null, 1);
      await expect(chooser).toHaveValue('');
      await expect(chooser.locator('option[value="admin-slot-1"]')).toHaveJSProperty(
        'disabled',
        true,
      );
      await expect(first.getByTestId('capacity-warning')).toContainText('(1/1)');
      // Act
      await reloadAssignment(page);
      // Assert
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).not.toBeChecked();
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-ada')).toBeChecked();
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe')).toBeDisabled();
    },
  );

  adminTest(
    'enforces capacity, frees the old slot on reassignment and persists unassignment',
    async ({ page, adminBackend }) => {
      // Arrange
      const scenario = assignmentScenario();
      for (const slot of scenario.timeSlots) slot.max_bookings = 1;
      await adminBackend({ action: 'reset', scenario });
      await openAssignment(page);
      // Act
      await adminBackend({ action: 'hold-assignment' });
      await bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace').click();
      await startImmediateSave(page);
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      // Assert
      try {
        await expect(slotCell(page, 'admin-slot-1').getByTestId('capacity-warning')).toHaveCount(0);
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe')).toBeEnabled();
        await expectSchedulingLocked(page, 'admin-booking-grace');
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-1', 1);
      await expect(slotCell(page, 'admin-slot-1').getByTestId('capacity-warning')).toContainText(
        '(1/1)',
      );
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe')).toBeDisabled();
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeEnabled();
      await expect(page.getByTestId('autosave-success')).toBeVisible();
      await expandBookingCopies(page, 'admin-booking-grace');
      await bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace').click();
      await startImmediateSave(page);
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-2', 2);
      await expandBookingCopies(page, 'admin-booking-grace');
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).not.toBeChecked();
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe')).toBeEnabled();
      await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-zoe')).toBeDisabled();
      await expect(page.getByTestId('autosave-success')).toBeVisible();
      await bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace').click();
      await startImmediateSave(page);
      await expectSavedAssignment('admin-booking-grace', null, 3);
      await expect(page.getByTestId('autosave-success')).toBeVisible();
      expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))[2].body).toEqual({
        data: { booking: 'admin-booking-grace', assigned_time_slot: null },
      });
      await reloadAssignment(page);
      for (const slotId of ['admin-slot-1', 'admin-slot-2', 'admin-slot-3'])
        await expect(bookingCheckbox(page, slotId, 'admin-booking-grace')).not.toBeChecked();
    },
  );

  for (const outcome of ['cancel', 'approve', 'failure'] as const) {
    adminTest(
      `sent assignment ${outcome} preserves or resets sent status only after persistence`,
      async ({ page, adminBackend }) => {
        // Arrange
        await adminBackend({ action: 'reset', scenario: assignmentScenario() });
        await openAssignment(page);
        if (outcome === 'failure')
          await adminBackend({
            action: 'fail',
            failure: { stage: 'assignment', outcome: 500, once: true },
          });
        // Act
        await bookingCheckbox(page, 'admin-slot-1', 'admin-booking-ada').click();
        // Assert
        await expect(
          page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true }),
        ).toContainText('Ada Alpha');
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
        await page
          .getByTestId(outcome === 'cancel' ? 'confirm-dialog-cancel' : 'confirm-dialog-confirm')
          .click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await startImmediateSave(page);
        if (outcome === 'approve') {
          await expectSavedAssignment('admin-booking-ada', 'admin-slot-1', 1);
          await expect(page.getByTestId('autosave-success')).toBeVisible();
        } else if (outcome === 'failure') {
          await expect(page.getByTestId('autosave-error')).toBeVisible();
          expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
          await expect(
            bookingCheckbox(page, 'admin-slot-1', 'admin-booking-ada'),
          ).not.toBeChecked();
          await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-ada')).toBeChecked();
          await expectSchedulingLocked(page, 'admin-booking-ada');
          expect(await hasUnsavedWarning(page)).toBe(true);
        } else {
          expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
          await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-ada')).toBeChecked();
          await expect(
            bookingCheckbox(page, 'admin-slot-1', 'admin-booking-ada'),
          ).not.toBeChecked();
          expect(await hasUnsavedWarning(page)).toBe(false);
        }
        const confirmation = (await adminBackend({ action: 'snapshot' })).bookings[0].confirmation;
        expect(confirmation?.confirmation_sent).toBe(outcome !== 'approve');
        expect(confirmation?.assigned_time_slot?.documentId).toBe(
          outcome === 'approve' ? 'admin-slot-1' : 'admin-slot-3',
        );
        if (outcome !== 'failure') {
          await reloadAssignment(page);
          await expect(
            bookingCheckbox(
              page,
              outcome === 'approve' ? 'admin-slot-1' : 'admin-slot-3',
              'admin-booking-ada',
            ),
          ).toBeChecked();
        }
      },
    );
  }

  for (const recovery of ['retry', 'restore'] as const) {
    adminTest(
      `team assignment failure retains saved membership and counts until explicit ${recovery}`,
      async ({ page, adminBackend }) => {
        // Arrange
        const scenario = teamAssignmentScenario();
        scenario.bookings[1].confirmation = null;
        await adminBackend({ action: 'reset', scenario });
        await openAssignment(page);
        const select = graceTeam(page, 'admin-slot-2');
        await adminBackend({
          action: 'fail',
          failure: { stage: 'assignment', outcome: 503, once: true },
        });
        // Act
        await select.focus();
        await select.selectOption('team-today');
        await startImmediateSave(page);
        // Assert
        await expect(page.getByTestId('autosave-error')).toBeVisible();
        await expect(
          bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace'),
        ).not.toBeChecked();
        const unsaved = page.getByRole('group', {
          name: 'Nicht gespeichert: Grace Bravo',
          exact: true,
        });
        await expect(unsaved).toContainText('Danach:');
        await expect(unsaved).toContainText('Team danach: Today');
        await expectSchedulingLocked(page, 'admin-booking-grace');
        await expect(select).toHaveValue('');
        await expect(select.locator('option[value="team-today"]')).toHaveText(
          'Today · Besuche: 0 · Frei in diesem Zeitslot',
        );
        expect((await adminBackend({ action: 'snapshot' })).bookings[1].confirmation).toBeNull();
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
        expect(await hasUnsavedWarning(page)).toBe(true);
        // Act
        await unsaved
          .getByRole('button', {
            name: recovery === 'retry' ? 'Erneut versuchen' : 'Gespeicherten Wert wiederherstellen',
            exact: true,
          })
          .click();
        await startImmediateSave(page);
        // Assert
        await expectSavedAssignment(
          'admin-booking-grace',
          recovery === 'retry' ? 'admin-slot-2' : null,
          recovery === 'retry' ? 2 : 1,
        );
        await expect(select).toHaveValue(recovery === 'retry' ? 'team-today' : '');
        await expect(select).toBeEnabled();
        await expect(select.locator('option[value="team-today"]')).toHaveText(
          recovery === 'retry'
            ? 'Today · Besuche: 1 · Aktuelles Team'
            : 'Today · Besuche: 0 · Frei in diesem Zeitslot',
        );
        if (recovery === 'retry') await expect(page.getByTestId('autosave-success')).toBeVisible();
        await expect(page.getByTestId('autosave-error')).toBeHidden();
        expect(await hasUnsavedWarning(page)).toBe(false);
        const writes = assignmentRequests(await adminBackend({ action: 'snapshot' }));
        expect(writes.map(({ status }) => status)).toEqual(
          recovery === 'retry' ? [503, 201] : [503],
        );
        for (const write of writes)
          expect(write.body).toEqual({
            data: {
              booking: 'admin-booking-grace',
              assigned_time_slot: 'admin-slot-2',
              assigned_team: 'team-today',
            },
          });
        // Act
        await reloadAssignment(page);
        // Assert
        await expect(select).toHaveValue(recovery === 'retry' ? 'team-today' : '');
        const checkbox = expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace'));
        if (recovery === 'retry') await checkbox.toBeChecked();
        else await checkbox.not.toBeChecked();
      },
    );
  }

  for (const recovery of ['restore', 'retry cancel', 'retry approve'] as const) {
    adminTest(
      `failed sent time edit supports ${recovery} without changing saved values before acknowledgment`,
      async ({ page, adminBackend }) => {
        // Arrange
        await adminBackend({ action: 'reset', scenario: assignmentScenario() });
        await openAssignment(page);
        await adminBackend({
          action: 'fail',
          failure: { stage: 'assignment', outcome: 503, once: true },
        });
        const input = slotCell(page, 'admin-slot-3').getByLabel('Geplante Uhrzeit: Ada Alpha', {
          exact: true,
        });
        const unsaved = page.getByRole('group', {
          name: 'Nicht gespeichert: Ada Alpha',
          exact: true,
        });
        // Act
        await input.fill('21:15');
        // Assert
        const approval = page.getByRole('dialog', {
          name: 'Bestätigung erforderlich',
          exact: true,
        });
        await expect(approval).toContainText('Bisher:');
        await expect(approval).toContainText('Danach:');
        await expect(approval).toContainText('20:00');
        await expect(approval).toContainText('21:15');
        await expectSchedulingLocked(page, 'admin-booking-ada');
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(0);
        // Act
        await page.getByTestId('confirm-dialog-confirm').click();
        await startImmediateSave(page);
        // Assert
        await expect(page.getByTestId('autosave-error')).toBeVisible();
        await expect(unsaved).toContainText('21:15');
        await expectSchedulingLocked(page, 'admin-booking-ada');
        await expectAppointmentCopies(
          page,
          'admin-booking-ada',
          'Donnerstag 05.12.2030 um 20:00 Uhr',
        );
        const failed = (await adminBackend({ action: 'snapshot' })).bookings[0].confirmation;
        expect(failed?.assigned_time_slot_overwrite).toBeNull();
        expect(failed?.confirmation_sent).toBe(true);
        expect(await hasUnsavedWarning(page)).toBe(true);
        // Act
        if (recovery === 'restore') {
          await unsaved
            .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen' })
            .click();
        } else {
          await unsaved.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
          // Assert
          await expect(approval).toContainText('Bestätigung als gesendet markiert');
          await expect(approval).toContainText('aktualisierte Bestätigung');
          await expect(approval).toContainText('Bisher:');
          await expect(approval).toContainText('Danach:');
          expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
          await expectSchedulingLocked(page, 'admin-booking-ada');
          // Act
          await page
            .getByTestId(
              recovery === 'retry approve' ? 'confirm-dialog-confirm' : 'confirm-dialog-cancel',
            )
            .click();
          await startImmediateSave(page);
        }
        // Assert
        await expect(unsaved).toHaveCount(0);
        await expect(page.getByTestId('autosave-error')).toBeHidden();
        await expect(input).toHaveValue(recovery === 'retry approve' ? '21:15' : '20:00');
        await expect(input).toBeEditable();
        expect(await hasUnsavedWarning(page)).toBe(false);
        const snapshot = await adminBackend({ action: 'snapshot' });
        expect(assignmentRequests(snapshot)).toHaveLength(recovery === 'retry approve' ? 2 : 1);
        expect(snapshot.bookings[0].confirmation?.assigned_time_slot_overwrite).toBe(
          recovery === 'retry approve' ? '2030-12-05T20:15:00.000Z' : null,
        );
        expect(snapshot.bookings[0].confirmation?.confirmation_sent).toBe(
          recovery !== 'retry approve',
        );
        // Act
        await reloadAssignment(page);
        // Assert
        await expect(input).toHaveValue(recovery === 'retry approve' ? '21:15' : '20:00');
      },
    );
  }

  adminTest(
    'held acknowledgment locks every scheduling copy while unrelated bookings save and later edits wait for acknowledgment',
    async ({ page, adminBackend }) => {
      // Arrange
      await adminBackend({ action: 'reset', scenario: assignedGraceScenario() });
      await openAssignment(page);
      await adminBackend({ action: 'hold-assignment' });
      // Act
      await bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace').click();
      await startImmediateSave(page);
      // Assert
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      try {
        await expect(page.getByTestId('autosave-loading')).toBeVisible();
        await expect(page.getByTestId('autosave-success')).toBeHidden();
        expect(await hasUnsavedWarning(page)).toBe(true);
        await expectSchedulingLocked(page, 'admin-booking-grace');
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
        await expect(
          bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace'),
        ).not.toBeChecked();
        const details = await openBookingDetails(page, 'admin-booking-grace');
        await expect(
          details.getByRole('combobox', { name: 'Zeitslot: Grace Bravo', exact: true }),
        ).toHaveValue('admin-slot-1');
        await closeBookingDetails(page);
        await expectAppointmentCopies(
          page,
          'admin-booking-grace',
          'Donnerstag 05.12.2030 um 18:00 Uhr',
        );
        const unsaved = page.getByRole('group', {
          name: 'Nicht gespeichert: Grace Bravo',
          exact: true,
        });
        await expect(unsaved).toContainText('Bisher:');
        await expect(unsaved).toContainText('Danach:');
        await expect(unsaved).toContainText('18:00');
        await expect(unsaved).toContainText('19:00');
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe')).toBeEnabled();
        const zoeDetails = await openBookingDetails(page, 'admin-booking-zoe');
        await expect(
          zoeDetails.getByRole('combobox', { name: 'Zeitslot: Zoe Delta' }),
        ).toBeEnabled();
        await closeBookingDetails(page);
        // Act
        await bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe').click();
        await startImmediateSave(page);
        // Assert
        await expectSavedAssignment('admin-booking-zoe', 'admin-slot-1', 2);
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe')).toBeChecked();
        await expectSchedulingLocked(page, 'admin-booking-grace');
        expect(await hasUnsavedWarning(page)).toBe(true);
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-2', 2);
      await expandBookingCopies(page, 'admin-booking-grace');
      await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace')).toBeChecked();
      await expect(graceTime(page)).toBeEditable();
      // Act
      await adminBackend({ action: 'hold-assignment' });
      await bookingCheckbox(page, 'admin-slot-3', 'admin-booking-grace').click();
      await startImmediateSave(page);
      // Assert
      await expect
        .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
        .toBe(1);
      try {
        await expect(page.getByTestId('autosave-loading')).toBeVisible();
        await expect(page.getByTestId('autosave-success')).toBeHidden();
        await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace')).toBeChecked();
        await expect(
          bookingCheckbox(page, 'admin-slot-3', 'admin-booking-grace'),
        ).not.toBeChecked();
        await expectSchedulingLocked(page, 'admin-booking-grace');
        expect(await hasUnsavedWarning(page)).toBe(true);
      } finally {
        await adminBackend({ action: 'release-assignment' });
      }
      await expectSavedAssignment('admin-booking-grace', 'admin-slot-3', 3);
      await expandBookingCopies(page, 'admin-booking-grace');
      await expect(page.getByTestId('autosave-success')).toBeVisible();
      expect(await hasUnsavedWarning(page)).toBe(false);
      await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).not.toBeChecked();
      await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-grace')).toBeChecked();
      await reloadAssignment(page);
      await expect(bookingCheckbox(page, 'admin-slot-3', 'admin-booking-grace')).toBeChecked();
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
        page.getByRole('button', { name: 'Team erstellen: 2030-12-05', exact: true }),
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
  for (const outcome of [503, 'disconnect'] as const) {
    adminTest(
      `later inventory page ${outcome} reports failure and recovers on reload`,
      async ({ page, adminBackend }) => {
        // Arrange
        await loginAdmin(page);
        await adminBackend({
          action: 'fail',
          failure: { stage: 'time-slots', page: 2, outcome, once: true },
        });
        // Act
        await page.goto('/admin/assign-slots');
        // Assert
        await expect(
          page.getByText('Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.'),
        ).toBeVisible();
        await expect(page.getByTestId('time-slot-cell')).toHaveCount(0);
        const reads = (await adminBackend({ action: 'snapshot' })).requests.filter(
          (request) => request.path === '/api/time-slots',
        );
        expect(reads.map((request) => request.status)).toEqual([
          200,
          200,
          200,
          outcome === 'disconnect' ? 0 : 503,
        ]);
        await reloadAssignment(page);
        await expect(page.getByTestId('time-slot-cell')).toHaveCount(3);
        await expect(page.getByTestId('booking-checkbox-item')).toHaveCount(9);
      },
    );
  }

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
        await expect(page.getByTestId('day-label').first()).toContainText('5. Dezember');
        await expect(page.getByTestId('day-label').last()).toContainText('6. Dezember');
        await expect(slotCell(page, 'admin-slot-3').getByTestId('time-slot-label')).toHaveText(
          '08:30 - 09:00',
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

for (const zone of [
  {
    timezoneId: 'Europe/Berlin',
    originalTime: '00:30',
    originalDate: '06.12.2030',
    originalAppointment: 'Freitag 06.12.2030 um 00:30 Uhr',
    nearbyTime: '00:45',
    nearbyAppointment: 'Freitag 06.12.2030 um 00:45 Uhr',
    overrideTime: '03:15',
    overrideAppointment: 'Samstag 07.12.2030 um 03:15 Uhr',
    editedAppointment: 'Samstag 07.12.2030 um 00:30 Uhr',
    reassignedAppointment: 'Donnerstag 05.12.2030 um 19:00 Uhr',
    teamRowTime: '00:30',
    composedTeamTimestamp: '2030-12-06T23:30:00.000Z',
    editedTeamTimestamp: '2030-12-07T09:15:00.000Z',
    otherRowTeamTimestamp: '2030-12-07T17:00:00.000Z',
    otherRowTeamTime: '18:00',
  },
  {
    timezoneId: 'America/New_York',
    originalTime: '18:30',
    originalDate: '05.12.2030',
    originalAppointment: 'Donnerstag 05.12.2030 um 18:30 Uhr',
    nearbyTime: '18:45',
    nearbyAppointment: 'Donnerstag 05.12.2030 um 18:45 Uhr',
    overrideTime: '21:15',
    overrideAppointment: 'Freitag 06.12.2030 um 21:15 Uhr',
    editedAppointment: 'Freitag 06.12.2030 um 18:30 Uhr',
    reassignedAppointment: 'Donnerstag 05.12.2030 um 13:00 Uhr',
    teamRowTime: '18:30',
    composedTeamTimestamp: '2030-12-07T23:30:00.000Z',
    editedTeamTimestamp: '2030-12-07T15:15:00.000Z',
    otherRowTeamTimestamp: '2030-12-07T17:00:00.000Z',
    otherRowTeamTime: '12:00',
  },
  {
    timezoneId: 'Asia/Tokyo',
    originalTime: '08:30',
    originalDate: '06.12.2030',
    originalAppointment: 'Freitag 06.12.2030 um 08:30 Uhr',
    nearbyTime: '08:45',
    nearbyAppointment: 'Freitag 06.12.2030 um 08:45 Uhr',
    overrideTime: '11:15',
    overrideAppointment: 'Samstag 07.12.2030 um 11:15 Uhr',
    editedAppointment: 'Samstag 07.12.2030 um 08:30 Uhr',
    reassignedAppointment: 'Freitag 06.12.2030 um 03:00 Uhr',
    teamRowTime: '08:30',
    composedTeamTimestamp: '2030-12-06T23:30:00.000Z',
    editedTeamTimestamp: '2030-12-07T01:15:00.000Z',
    otherRowTeamTimestamp: '2030-12-06T17:00:00.000Z',
    otherRowTeamTime: '02:00',
  },
]) {
  adminTest.describe(`assignment time in ${zone.timezoneId}`, () => {
    adminTest.use({ timezoneId: zone.timezoneId });

    adminTest(
      'unsent row team changes compose the fixed calendar label, preserve no-ops and explicitly resubmit a required unchanged override',
      async ({ page, adminBackend }) => {
        // Arrange
        const scenario = teamAssignmentScenario();
        scenario.timeSlots[1].start = '2030-12-05T23:30:47.123Z';
        scenario.timeSlots[1].end = '2030-12-06T00:00:47.123Z';
        scenario.bookings[1].confirmation!.assigned_time_slot_overwrite =
          '2030-12-09T20:45:43.987Z';
        await adminBackend({ action: 'reset', scenario });
        await openAssignment(page);
        const select = graceTeam(page, 'admin-slot-2');
        const input = slotCell(page, 'admin-slot-2').getByLabel('Geplante Uhrzeit: Grace Bravo', {
          exact: true,
        });
        const approval = page.getByRole('dialog', {
          name: 'Bestätigung erforderlich',
          exact: true,
        });
        // Act
        await select.focus();
        await select.selectOption('team-tomorrow');
        // Assert
        await expect(approval).toContainText('anderen Tag');
        await expect(approval).not.toContainText('Bestätigung als gesendet markiert');
        await expect(approval).toContainText(`Samstag 07.12.2030 um ${zone.teamRowTime} Uhr`);
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
        // Act
        await page.getByTestId('confirm-dialog-cancel').press('Enter');
        // Assert
        await expect(select).toHaveValue('');
        await expect(select).toBeFocused();
        expect((await adminBackend({ action: 'snapshot' })).bookings[1].confirmation).toEqual(
          scenario.bookings[1].confirmation,
        );
        // Act
        await select.selectOption('team-tomorrow');
        await page.getByTestId('confirm-dialog-confirm').press('Enter');
        await startImmediateSave(page);
        // Assert
        await expect(select).toHaveValue('team-tomorrow');
        await expect(select).toBeFocused();
        await expandBookingCopies(page, 'admin-booking-grace');
        await expect(graceTeam(page, 'admin-slot-1')).toHaveValue('');
        await expect(input).toHaveValue(zone.teamRowTime);
        const assigned = await adminBackend({ action: 'snapshot' });
        expect(assignmentRequests(assigned).map(({ body }) => body)).toEqual([
          {
            data: {
              booking: 'admin-booking-grace',
              assigned_time_slot: 'admin-slot-2',
              assigned_team: 'team-tomorrow',
              assigned_time_slot_overwrite: zone.composedTeamTimestamp,
            },
          },
        ]);
        expect(assigned.bookings[1].confirmation?.assigned_time_slot_overwrite).toBe(
          zone.composedTeamTimestamp,
        );
        // Act
        await input.fill('10:15');
        await startImmediateSave(page);
        // Assert
        await expect(input).toBeEditable();
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))[1].body).toEqual({
          data: {
            booking: 'admin-booking-grace',
            assigned_time_slot_overwrite: zone.editedTeamTimestamp,
          },
        });
        // Act
        await select.selectOption('team-tomorrow');
        await startImmediateSave(page);
        // Assert
        await expect(input).toHaveValue('10:15');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(2);
        // Act
        await input.fill(zone.teamRowTime);
        await startImmediateSave(page);
        // Assert
        await expect(input).toBeEditable();
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))[2].body).toEqual({
          data: {
            booking: 'admin-booking-grace',
            assigned_time_slot_overwrite: zone.composedTeamTimestamp,
          },
        });
        // Act
        await select.focus();
        await select.selectOption('team-later');
        // Assert
        await expect(approval).toContainText('Teamtag 2030-12-07');
        await expect(approval).toContainText('nicht zum Tag des gewählten Zeitslots');
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(3);
        // Act
        await page.keyboard.press('Escape');
        // Assert
        await expect(select).toHaveValue('team-tomorrow');
        await expect(select).toBeFocused();
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(3);
        // Act
        await select.selectOption('team-later');
        await page.getByTestId('confirm-dialog-confirm').press('Enter');
        await startImmediateSave(page);
        // Assert
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(select).toHaveValue('team-later');
        await expect(select).toBeFocused();
        const switched = await adminBackend({ action: 'snapshot' });
        expect(assignmentRequests(switched)[3].body).toEqual({
          data: {
            booking: 'admin-booking-grace',
            assigned_team: 'team-later',
            assigned_time_slot_overwrite: zone.composedTeamTimestamp,
          },
        });
        expect(switched.bookings[1].confirmation?.assigned_time_slot_overwrite).toBe(
          zone.composedTeamTimestamp,
        );
        // Act
        await reloadAssignment(page);
        // Assert
        await expect(select).toHaveValue('team-later');
        await expect(input).toHaveValue(zone.teamRowTime);
        await expect(select.locator('option[value="team-later"]')).toHaveText(
          'Anderer Tag: Later · Besuche: 1 · Aktuelles Team',
        );
        const otherRow = graceTeam(page, 'admin-slot-1');
        await expect(otherRow).toHaveValue('');
        // Act
        await otherRow.focus();
        await otherRow.selectOption('team-later');
        // Assert
        await expect(approval).toContainText('Teamtag 2030-12-07');
        await expect(approval).toContainText('nicht zum Tag des gewählten Zeitslots');
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(4);
        // Act
        await page.keyboard.press('Escape');
        // Assert
        await expect(otherRow).toHaveValue('');
        await expect(otherRow).toBeFocused();
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(4);
        // Act
        await otherRow.selectOption('team-later');
        await page.getByTestId('confirm-dialog-confirm').press('Enter');
        await startImmediateSave(page);
        // Assert
        await expect(otherRow).toHaveValue('team-later');
        await expect(otherRow).toBeFocused();
        await expandBookingCopies(page, 'admin-booking-grace');
        await expect(select).toHaveValue('');
        await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-grace')).toBeChecked();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        const moved = await adminBackend({ action: 'snapshot' });
        expect(assignmentRequests(moved)[4].body).toEqual({
          data: {
            booking: 'admin-booking-grace',
            assigned_time_slot: 'admin-slot-1',
            assigned_time_slot_overwrite: zone.otherRowTeamTimestamp,
          },
        });
        expect(moved.bookings[1].confirmation).toMatchObject({
          assigned_team: { documentId: 'team-later', date: '2030-12-07' },
          assigned_time_slot_overwrite: zone.otherRowTeamTimestamp,
        });
        // Act
        await reloadAssignment(page);
        // Assert
        await expect(otherRow).toHaveValue('team-later');
        await expect(select).toHaveValue('');
        await expectAppointmentCopies(
          page,
          'admin-booking-grace',
          `Samstag 07.12.2030 um ${zone.otherRowTeamTime} Uhr · Team: Later (2030-12-07)`,
        );
      },
    );

    adminTest(
      'time-only completion keeps the effective local date and unsent reassignment resets its override',
      async ({ page, adminBackend }) => {
        // Arrange
        const scenario = assignedGraceScenario();
        scenario.timeSlots[0].start = '2030-12-05T23:30:47.123Z';
        scenario.timeSlots[0].end = '2030-12-06T00:00:47.123Z';
        scenario.bookings[1].time_slots = [scenario.timeSlots[0], scenario.timeSlots[2]];
        scenario.bookings[1].confirmation!.assigned_time_slot_overwrite =
          '2030-12-07T02:15:43.987Z';
        const editedTimestamp = '2030-12-06T23:30:00.000Z';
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
        await input.blur();
        await startImmediateSave(page);
        // Assert
        expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(
          zone.timezoneId,
        );
        await expect(input).toHaveAttribute('type', 'time');
        await expect(input).toHaveAttribute('step', '60');
        await expect(input).toHaveValue(zone.overrideTime);
        await expect(copies).toHaveCount(2);
        await expectAppointmentCopies(page, 'admin-booking-grace', zone.overrideAppointment);
        const details = await openBookingDetails(page, 'admin-booking-grace');
        const reference = details.getByTestId('original-slot-reference');
        await expect(reference).toHaveCount(1);
        await expect(reference).toContainText(zone.originalDate);
        await expect(reference).toContainText(zone.originalTime);
        await closeBookingDetails(page);
        await expect(
          slotCell(page, 'admin-slot-1').getByLabel('Geplante Uhrzeit: Zoe Delta', { exact: true }),
        ).toBeDisabled();
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toEqual([]);
        // Act
        await adminBackend({ action: 'hold-assignment' });
        const actionRequest = expectTimeAction(page, editedTimestamp);
        // The original clock on a different effective day must not clear the override.
        await input.fill(zone.originalTime);
        await startImmediateSave(page);
        // Assert
        await expect
          .poll(async () => (await adminBackend({ action: 'snapshot' })).heldAssignments)
          .toBe(1);
        try {
          await actionRequest;
          await expectSchedulingLocked(page, 'admin-booking-grace');
          await expectAppointmentCopies(page, 'admin-booking-grace', zone.overrideAppointment);
          await expect(unsaved).toContainText(`Bisher: ${zone.overrideAppointment}`);
          await expect(unsaved).toContainText(`Danach: ${zone.editedAppointment}`);
          await expect(bookingCheckbox(page, 'admin-slot-1', 'admin-booking-zoe')).toBeEnabled();
          expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))[0].body).toEqual({
            data: {
              booking: 'admin-booking-grace',
              assigned_time_slot_overwrite: editedTimestamp,
            },
          });
        } finally {
          await adminBackend({ action: 'release-assignment' });
        }
        await expect(unsaved).toHaveCount(0);
        await expectAppointmentCopies(page, 'admin-booking-grace', zone.editedAppointment);
        // Act
        await openBookingDetails(page, 'admin-booking-grace');
        await page
          .getByTestId('booking-details')
          .getByRole('combobox', { name: 'Zeitslot: Grace Bravo', exact: true })
          .selectOption('admin-slot-2');
        // Assert
        const approval = page.getByRole('dialog', {
          name: 'Bestätigung erforderlich',
          exact: true,
        });
        await expect(approval).toContainText('außerhalb der gewählten Wunschzeiten');
        await expect(approval).toContainText(`Bisher: ${zone.editedAppointment}`);
        await expect(approval).toContainText(`Danach: ${zone.reassignedAppointment}`);
        await expect(approval).not.toContainText(
          'Der vollständige bisherige Termin bleibt erhalten',
        );
        await expectSchedulingLocked(page, 'admin-booking-grace');
        await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace')).toHaveCount(0);
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(1);
        // Act
        await page.getByTestId('confirm-dialog-confirm').click();
        await startImmediateSave(page);
        // Assert
        await expectSavedAssignment('admin-booking-grace', 'admin-slot-2', 2);
        await expect(copies).toHaveCount(3);
        await expectAppointmentCopies(page, 'admin-booking-grace', zone.reassignedAppointment);
        await closeBookingDetails(page);
        const snapshot = await adminBackend({ action: 'snapshot' });
        expect(assignmentRequests(snapshot)[1].body).toEqual({
          data: {
            booking: 'admin-booking-grace',
            assigned_time_slot: 'admin-slot-2',
            assigned_time_slot_overwrite: null,
          },
        });
        expect(snapshot.bookings[1].confirmation?.assigned_time_slot_overwrite).toBeNull();
        // Act
        await reloadAssignment(page);
        await input.focus();
        await input.blur();
        await startImmediateSave(page);
        // Assert
        await expectAppointmentCopies(page, 'admin-booking-grace', zone.reassignedAppointment);
        await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace')).toBeChecked();
        expect(assignmentRequests(await adminBackend({ action: 'snapshot' }))).toHaveLength(2);
        // Act
        await openBookingDetails(page, 'admin-booking-grace');
        await page
          .getByTestId('booking-details')
          .getByRole('combobox', { name: 'Zeitslot: Grace Bravo', exact: true })
          .selectOption('');
        await startImmediateSave(page);
        // Assert
        await expectSavedAssignment('admin-booking-grace', null, 3);
        await expect(copies).toHaveCount(2);
        await expectAppointmentCopies(page, 'admin-booking-grace', 'Kein Termin zugewiesen');
        await expect(input).toBeDisabled();
        await expect(reference).toHaveCount(0);
        await expect(bookingCheckbox(page, 'admin-slot-2', 'admin-booking-grace')).toHaveCount(0);
        const cleared = await adminBackend({ action: 'snapshot' });
        expect(cleared.bookings[1].confirmation?.assigned_time_slot_overwrite).toBeNull();
        expect(assignmentRequests(cleared)[2].body).toEqual({
          data: { booking: 'admin-booking-grace', assigned_time_slot: null },
        });
      },
    );

    adminTest(
      'unfinished input locks other copies without writing and original local minute restores the exact slot instant',
      async ({ page, adminBackend }) => {
        // Arrange
        const scenario = assignedGraceScenario();
        const originalTimestamp = '2030-12-05T23:30:47.123Z';
        scenario.timeSlots[0].start = originalTimestamp;
        scenario.timeSlots[0].end = '2030-12-06T00:00:47.123Z';
        scenario.bookings[1].confirmation!.assigned_time_slot_overwrite =
          '2030-12-05T23:45:58.999Z';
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
          await expect(unsaved).toContainText(`Danach: ${zone.originalAppointment}`);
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
}
