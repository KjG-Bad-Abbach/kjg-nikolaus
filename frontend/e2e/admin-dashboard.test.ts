import type { Locator, Page } from '@playwright/test';
import { createAdminScenario } from './fixtures/adminHttpBackend';
import { expect, followInternalLink, loginAdmin, test } from './fixtures/adminTest';

test.use({ timezoneId: 'Europe/Berlin' });

async function expectUnknownSummary(page: Page): Promise<void> {
  await expect(page.getByTestId('completion-counts')).toHaveText([
    'Buchungsstand unbekannt',
    'Buchungsstand unbekannt',
  ]);
  for (const testId of ['booking-work-focus', 'assignment-work-focus', 'email-work-focus']) {
    await expect(page.getByTestId(testId)).not.toHaveClass(/bg-green/);
  }
}

async function expectRecoveredSummary(page: Page): Promise<void> {
  for (const [card, complete, partial] of [
    ['planning-deadline-card', 3, 1],
    ['final-deadline-card', 2, 2],
  ] as const) {
    const counts = page.getByTestId(card).getByTestId('completion-counts');
    await expect(counts).toContainText(`Vollständig: ${complete}`);
    await expect(counts).toContainText(`Teilweise: ${partial}`);
    await expect(counts).toContainText('Leer: 0');
    await expect(counts).not.toContainText('Buchungsstand unbekannt');
  }
}

test('removed dashboard URL returns not found without a compatibility redirect', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  for (const authenticated of [false, true]) {
    if (authenticated) await loginAdmin(page);
    const before = await adminBackend({ action: 'snapshot' });
    // Act
    const response = await page.goto('/admin/dashboard');
    // Assert
    expect(response?.status()).toBe(404);
    await expect(page).toHaveURL('/admin/dashboard');
    await expect(page.getByTestId('booking-table')).toHaveCount(0);
    expect((await adminBackend({ action: 'snapshot' })).requests).toEqual(before.requests);
  }
});

for (const [timeZone, days, labels, deadlines] of [
  [
    'Europe/Berlin',
    ['05.12.2030', '06.12.2030'],
    [
      '05.12.2030 23:30 - 06.12.2030 00:00 Uhr',
      '06.12.2030 00:30 - 01:00 Uhr',
      '06.12.2030 09:00 - 09:30 Uhr',
    ],
    ['20.11.2030 23:00 Uhr', '01.12.2030 23:00 Uhr'],
  ],
  [
    'Asia/Tokyo',
    ['06.12.2030'],
    [
      '06.12.2030 07:30 - 08:00 Uhr',
      '06.12.2030 08:30 - 09:00 Uhr',
      '06.12.2030 17:00 - 17:30 Uhr',
    ],
    ['21.11.2030 07:00 Uhr', '02.12.2030 07:00 Uhr'],
  ],
] as const) {
  test.describe(`overview inventory in ${timeZone}`, () => {
    test.use({ timezoneId: timeZone });
    test('shows native paginated availability read-only with local day and time formatting', async ({
      page,
      adminBackend,
    }) => {
      // Arrange
      const scenario = createAdminScenario();
      const times = [
        ['2030-12-05T22:30:00Z', '2030-12-05T23:00:00Z', 0],
        ['2030-12-05T23:30:00Z', '2030-12-06T00:00:00Z', 2],
        ['2030-12-06T08:00:00Z', '2030-12-06T08:30:00Z', -1],
      ] as const;
      scenario.timeSlots.forEach((slot, index) => {
        const [start, end, available] = times[index];
        Object.assign(slot, { start, end, available_reservations: available });
      });
      await adminBackend({ action: 'reset', scenario });
      const hydrationErrors: string[] = [];
      page.on('console', (message) => {
        if (/hydration/i.test(message.text())) hydrationErrors.push(message.text());
      });
      page.on('pageerror', (error) => hydrationErrors.push(error.message));
      // Act
      await loginAdmin(page);
      // Assert
      const notice = page.getByTestId('time-zone-notice');
      if (timeZone === scenario.config.time_zone) {
        await expect(notice).toHaveCount(0);
      } else {
        await expect(notice).toHaveCount(1);
        await expect(notice).toContainText(timeZone);
        await expect(notice).toContainText(scenario.config.time_zone);
      }
      const inventory = page.getByRole('region', { name: 'Zeitslot-Übersicht' });
      await expect(inventory.getByRole('heading', { level: 3 })).toHaveText([...days]);
      const slots = inventory.getByRole('listitem');
      await expect(slots).toHaveCount(3);
      for (const [index, label] of labels.entries()) {
        await expect(slots.nth(index).getByText(label, { exact: true })).toBeVisible();
        if (index === 1) await expect(slots.nth(index)).not.toContainText('ausgebucht');
        else {
          const fullLabel = slots.nth(index).getByText('ausgebucht', { exact: true });
          await expect(fullLabel).toBeVisible();
          await expect(fullLabel).toHaveCSS('color', 'rgb(181, 73, 8)');
        }
      }
      await expect(inventory.locator('input, button, form')).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Zu den Buchungen', exact: true })).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Zeitslots zuweisen', exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'E-Mails versenden', exact: true }),
      ).toBeVisible();
      const snapshot = await adminBackend({ action: 'snapshot' });
      const reads = snapshot.requests.filter(({ path }) => path === '/api/time-slots');
      expect(reads.map(({ query }) => new URLSearchParams(query).get('pagination[page]'))).toEqual([
        '1',
        '2',
      ]);
      expect(reads.every(({ headers }) => /^Bearer ey/.test(headers.authorization ?? ''))).toBe(
        true,
      );
      const bookingReads = snapshot.requests.filter(({ path }) => path === '/api/bookings');
      expect(
        bookingReads.map(({ query }) => new URLSearchParams(query).get('pagination[page]')),
      ).toEqual(['1', '2']);
      expect(snapshot.requests.filter(({ path }) => path === '/api/config')).toHaveLength(1);
      await expect(
        page.getByTestId('planning-deadline-card').getByText(deadlines[0], { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByTestId('final-deadline-card').getByText(deadlines[1], { exact: true }),
      ).toBeVisible();
      const bookings = page.getByRole('region', { name: 'Buchungsübersicht' });
      expect(
        await inventory.evaluate(
          (element) =>
            !!(
              element.compareDocumentPosition(document.getElementById('bookings')!) &
              Node.DOCUMENT_POSITION_FOLLOWING
            ),
        ),
      ).toBe(true);
      await page.getByRole('link', { name: 'Zu den Buchungen', exact: true }).click();
      await expect(page).toHaveURL('/admin#bookings');
      await expect(bookings.getByTestId('booking-table')).toBeVisible();
      expect(hydrationErrors).toEqual([]);
    });
  });
}

test('overview inventory unavailable has a distinct German state and still allows read-only inspection', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.failures.push({ stage: 'time-slots', page: 2, outcome: 503, once: true });
  scenario.bookings[0].additional_notes = Array(30).fill('Please ring quietly').join('\n');
  const team = { id: 1101, documentId: 'overview-team', name: 'Overview team', date: '2030-12-05' };
  scenario.teams.push(team);
  scenario.bookings[1].confirmation = {
    ...scenario.bookings[0].confirmation!,
    id: 902,
    documentId: 'admin-confirmation-grace',
    assigned_team: team,
    confirmation_sent: false,
  };
  await adminBackend({ action: 'reset', scenario });
  const width_px = 390;
  const height_px = 640;
  const backdropInset_px = 1;
  const destinationDataRequests: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (/\/admin\/(?:assign-slots|send-emails)\/__data\.json$/.test(pathname)) {
      destinationDataRequests.push(pathname);
    }
  });
  // Act
  await loginAdmin(page);
  // Assert
  const inventory = page.getByRole('region', { name: 'Zeitslot-Übersicht' });
  await expect(inventory.getByRole('listitem')).toHaveCount(0);
  await expect(inventory.getByRole('alert')).toHaveText(
    'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.',
  );
  await expect(inventory).not.toContainText('Keine Zeitslots vorhanden.');
  await expect(page.getByRole('link', { name: 'Zeitslots zuweisen', exact: true })).toBeVisible();
  await expect(page.getByTestId('booking-row')).toHaveCount(4);
  await expect(page.getByTestId('error-message')).toHaveCount(0);

  // Act
  await page.setViewportSize({ width: width_px, height: height_px });
  const beforeDetails = (await adminBackend({ action: 'snapshot' })).requests;
  const search = page.getByRole('searchbox', { name: 'Nach Name suchen' });
  await page.getByTestId('sort-email').click();
  await search.fill('a a');
  await expect(page.getByTestId('booking-name')).toHaveText(['Ada Alpha']);
  const trigger = page.getByRole('button', { name: 'Details: Ada Alpha' });
  const scroller = page.getByRole('table').locator('..');
  await trigger.scrollIntoViewIfNeeded();
  await trigger.focus();
  // Start off-center so recentering a visible trigger would change the scroll position.
  const visibleTriggerInset_px = 24;
  const triggerLeft_px = (await trigger.boundingBox())!.x;
  const scrollerLeft_px = (await scroller.boundingBox())!.x;
  await scroller.evaluate(
    (element, shift_px) => {
      element.scrollLeft += shift_px;
    },
    triggerLeft_px - scrollerLeft_px - visibleTriggerInset_px,
  );
  await expect(trigger).toBeInViewport({ ratio: 0.99 });
  const beforeKeyboardOpen_px = await scroller.evaluate((element) => element.scrollLeft);
  await trigger.press('Enter');

  // Assert
  const dialog = page.getByRole('dialog', { name: 'Buchungsdetails: Ada Alpha' });
  const panel = dialog.getByTestId('booking-details');
  await expect(dialog.getByTestId('confirmation-status')).toHaveText('Als gesendet markiert');
  const assignmentLink = dialog.getByRole('link', { name: 'Zur Zeitslot-Zuweisung' });
  await expect(assignmentLink).toHaveAttribute('href', '/admin/assign-slots');
  await expect(dialog.getByLabel('Besuchstermin', { exact: true })).toBeDisabled();
  await expect(dialog.getByRole('combobox', { name: 'Team', exact: true })).toBeDisabled();
  await expect(dialog.locator('form')).toHaveCount(0);
  await expect(panel).toHaveCSS('overflow-y', 'auto');
  expect(
    await panel.evaluate(
      (element) =>
        element.scrollHeight > element.clientHeight && element.scrollWidth === element.clientWidth,
    ),
  ).toBe(true);

  // Act
  await assignmentLink.hover();
  // SvelteKit waits for the pointer to settle (20 ms) before preloading route data.
  const hoverSettle_ms = 50;
  await page.clock.runFor(hoverSettle_ms);
  await page.keyboard.press('Escape');

  // Assert
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await scroller.evaluate((element) => element.scrollLeft)).toBe(beforeKeyboardOpen_px);

  // Act
  const deliveryStatus = page.getByTestId('booking-row').getByTestId('confirmed-sent');
  await deliveryStatus.scrollIntoViewIfNeeded();
  await deliveryStatus.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');

  // Assert
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport({ ratio: 0.99 });
  await expect(trigger).toHaveCSS('outline-style', 'solid');
  await expect(search).toHaveValue('a a');
  await expect(page.getByRole('columnheader', { name: 'E-Mail' })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );

  // Act
  await search.fill('Grace');
  await expect(page.getByTestId('booking-name')).toHaveText(['Grace Bravo']);
  const readyTrigger = page.getByRole('button', { name: 'Details: Grace Bravo' });
  await readyTrigger.click();
  const readyDialog = page.getByRole('dialog', { name: 'Buchungsdetails: Grace Bravo' });
  const confirmationLink = readyDialog.getByRole('link', { name: 'Bestätigung vorbereiten' });
  await expect(confirmationLink).toHaveAttribute(
    'href',
    '/admin/send-emails?bookingId=admin-booking-grace',
  );
  await confirmationLink.hover();
  await page.clock.runFor(hoverSettle_ms);
  await readyDialog.click({ position: { x: backdropInset_px, y: backdropInset_px } });

  // Assert
  await expect(readyDialog).toHaveCount(0);
  await expect(readyTrigger).toBeFocused();
  expect(destinationDataRequests).toEqual([]);
  expect((await adminBackend({ action: 'snapshot' })).requests).toEqual(beforeDetails);

  // Act
  await page.reload();
  // Assert
  await expect(inventory.getByRole('listitem')).toHaveCount(3);
  await expect(inventory.getByRole('alert')).toHaveCount(0);
});

test('overview reports both failed reads distinctly and recovers both sections on reload', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.failures.push(
    { stage: 'bookings', page: 2, outcome: 503, once: true },
    { stage: 'time-slots', page: 2, outcome: 503, once: true },
  );
  await adminBackend({ action: 'reset', scenario });
  // Act
  await loginAdmin(page);
  // Assert
  const inventory = page.getByRole('region', { name: 'Zeitslot-Übersicht' });
  await expect(inventory.getByRole('alert')).toHaveText(
    'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.',
  );
  await expect(page.getByTestId('error-message')).toContainText(
    'Buchungsübersicht nicht verfügbar. Bitte Daten neu laden.',
  );
  await expect(page.getByTestId('bookings-error')).toBeVisible();
  await expect(page.getByTestId('config-error')).toHaveCount(0);
  await expect(inventory.getByRole('listitem')).toHaveCount(0);
  await expect(page.getByTestId('booking-row')).toHaveCount(0);
  await expectUnknownSummary(page);
  await expect(
    page.getByTestId('planning-deadline-card').getByText('20.11.2030 23:00 Uhr', { exact: true }),
  ).toBeVisible();
  const snapshot = await adminBackend({ action: 'snapshot' });
  for (const path of ['/api/bookings', '/api/time-slots']) {
    const reads = snapshot.requests.filter((request) => request.path === path);
    expect(reads.map(({ status }) => status)).toEqual([200, 503]);
    expect(new URLSearchParams(reads[1].query).get('pagination[page]')).toBe('2');
  }
  expect(
    snapshot.requests.filter(({ path }) => path === '/api/config').map(({ status }) => status),
  ).toEqual([200]);
  // Act
  await page.reload();
  // Assert
  await expect(inventory.getByRole('alert')).toHaveCount(0);
  await expect(page.getByTestId('error-message')).toHaveCount(0);
  await expect(inventory.getByRole('listitem')).toHaveCount(3);
  await expect(page.getByTestId('booking-row')).toHaveCount(4);
  await expectRecoveredSummary(page);
});

async function tabToLink(page: Page, link: Locator): Promise<void> {
  const maxTabPresses = 20;
  for (let press = 0; press < maxTabPresses; press++) {
    await page.keyboard.press('Tab');
    if (await link.and(page.locator(':focus')).count()) return;
  }
}

test('keyboard journey returns from assignment and jumps to bookings', async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'chromium',
    'Keyboard journey is tracked on desktop Chromium.',
  );

  // Arrange
  await loginAdmin(page);
  await page.goto('/admin/assign-slots');
  const back = page.getByRole('link', { name: 'Zur Übersicht', exact: true });
  const bookingsLink = page.getByRole('link', { name: 'Zu den Buchungen', exact: true });
  const bookingsHeading = page.getByRole('heading', { name: 'Buchungsübersicht', exact: true });

  // Act
  await tabToLink(page, back);

  // Assert
  await expect(back).toBeFocused();
  await expect(back).toBeInViewport();
  const outline = await back.evaluate((element) => {
    const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(element);
    // Let the browser resolve alpha for both legacy and modern CSS color formats.
    const canvas = document.createElement('canvas');
    const sampleSize_px = 1;
    canvas.width = canvas.height = sampleSize_px;
    const context = canvas.getContext('2d')!;
    context.fillStyle = outlineColor;
    context.fillRect(0, 0, sampleSize_px, sampleSize_px);
    const [, , , alpha] = context.getImageData(0, 0, sampleSize_px, sampleSize_px).data;
    return { style: outlineStyle, width_px: parseFloat(outlineWidth), alpha };
  });
  expect(outline.style).toBe('solid');
  expect(outline.width_px).toBeGreaterThan(0);
  expect(outline.alpha).toBeGreaterThan(0);

  // Act
  await page.keyboard.press('Enter');

  // Assert
  await expect(page).toHaveURL('/admin');

  // Act
  await tabToLink(page, bookingsLink);

  // Assert
  await expect(bookingsLink).toBeFocused();

  // Act
  const beforeJump_px = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('Enter');

  // Assert
  await expect(page).toHaveURL('/admin#bookings');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(beforeJump_px);
  await expect(bookingsHeading).toBeInViewport();
});

test('email table and stepper fill Step 1, pinned columns stay visible, and Step 2 remains narrow', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  const scenario = createAdminScenario();
  const booking = scenario.bookings[1];
  const team = { id: 1101, documentId: 'layout-team', name: 'Layout team', date: '2030-12-05' };
  scenario.teams.push(team);
  booking.contact_person.last_name = 'Schwarzenberger-Sonnenhausen-Hinteroberstein';
  const name = `${booking.contact_person.first_name} ${booking.contact_person.last_name}`;
  const hint = 'Ein längerer Hinweis für die Familie mit gut sichtbarem Text.';
  booking.confirmation = {
    ...scenario.bookings[0].confirmation!,
    documentId: 'confirmation-grace',
    id: 902,
    assigned_team: team,
    confirmation_sent: false,
    additional_hint_text: hint,
  };
  await adminBackend({ action: 'reset', scenario });
  await loginAdmin(page);
  await page.goto('/admin');
  const body = page.locator('body');
  const main = page.getByRole('main');
  const table = page.getByTestId('booking-table').getByRole('table');
  const progress = page.getByTestId('email-wizard-progress');
  const narrowWidth_px = 375;
  const viewportHeight_px = 900;
  const minimumExposedWidth_px = 64;

  async function expectPinnedColumns(hasSelection: boolean): Promise<void> {
    const column = table.getByRole('columnheader', { name: 'Name', exact: true });
    const longName = page.getByTestId('booking-name').filter({ hasText: name });
    const row = table.getByRole('row').filter({ has: longName });
    const nameCell = row.getByRole('cell').filter({ has: longName });
    await row.evaluate((element) => {
      element.scrollIntoView({ block: 'center', inline: 'nearest' });
      element.closest('table')!.parentElement!.scrollLeft = 0;
    });
    const before = (await column.boundingBox())!.x;
    const scrolled = await table.evaluate((element) => {
      const scroller = element.parentElement!;
      scroller.scrollLeft = scroller.scrollWidth;
      return {
        distance_px: scroller.scrollLeft,
        edge_px: scroller.getBoundingClientRect().left,
        right_px: scroller.getBoundingClientRect().right,
      };
    });
    const nameHeader = (await column.boundingBox())!;
    const nameBody = (await nameCell.boundingBox())!;
    let expectedNameLeft_px = scrolled.edge_px;
    if (hasSelection) {
      const header = (await table.getByRole('columnheader', { name: 'Auswahl' }).boundingBox())!;
      const cell = (await row
        .getByRole('cell')
        .filter({
          has: page.getByRole('checkbox', { name: /^Auswählen:/ }),
        })
        .first()
        .boundingBox())!;
      expect(header.x).toBeCloseTo(scrolled.edge_px, 0);
      expect(cell.x).toBeCloseTo(header.x, 0);
      expect(cell.width).toBeCloseTo(header.width, 0);
      expectedNameLeft_px += header.width;
    }
    expect(scrolled.distance_px).toBeGreaterThan(before - expectedNameLeft_px);
    expect(before).toBeGreaterThan(expectedNameLeft_px);
    expect(nameHeader.x).toBeCloseTo(expectedNameLeft_px, 0);
    expect(nameBody.x).toBeCloseTo(expectedNameLeft_px, 0);
    expect(await longName.evaluate((element) => element.getClientRects().length)).toBeGreaterThan(
      1,
    );
    const pinnedRight_px = nameBody.x + nameBody.width;
    const nonstickyHint = row.getByText(hint, { exact: true });
    const hintExposure = await nonstickyHint.evaluate(
      (element, { pinnedRight_px, scrollerRight_px }) => {
        const { left, right, top, height } = element.getBoundingClientRect();
        const exposedLeft_px = Math.max(left, pinnedRight_px);
        const exposedRight_px = Math.min(right, scrollerRight_px);
        const width_px = Math.max(0, exposedRight_px - exposedLeft_px);
        if (width_px === 0) return { width_px, hitHint: false };
        const hit = document.elementFromPoint(
          (exposedLeft_px + exposedRight_px) / 2,
          top + height / 2,
        );
        return { width_px, hitHint: element.contains(hit) };
      },
      { pinnedRight_px, scrollerRight_px: scrolled.right_px },
    );
    expect(hintExposure.width_px).toBeGreaterThanOrEqual(minimumExposedWidth_px);
    expect(hintExposure.hitHint).toBe(true);
  }

  // Act
  await page.getByRole('link', { name: 'E-Mails versenden', exact: true }).click();

  // Assert
  await expect(page).toHaveURL('/admin/send-emails');
  await expect(body).toHaveCSS('margin-top', '0px');
  await expect(body).toHaveCSS('margin-bottom', '0px');
  await expect(body).toHaveCSS('padding', '0px');
  const adminBackground = await page
    .locator('header')
    .locator('..')
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  await expect(body).toHaveCSS('background-color', adminBackground);
  for (const { width_px, padding_px } of [
    { width_px: narrowWidth_px, padding_px: 16 },
    { width_px: 640, padding_px: 24 },
    { width_px: 1024, padding_px: 32 },
    { width_px: 1440, padding_px: 32 },
  ]) {
    // Act
    await page.setViewportSize({ width: width_px, height: viewportHeight_px });

    // Assert
    await expect(main).toHaveCSS('max-width', 'none');
    await expect(main).toHaveCSS('padding-left', `${padding_px}px`);
    await expect(main).toHaveCSS('padding-right', `${padding_px}px`);
    await expect(main).toHaveCSS('padding-top', '32px');
    await expect(main).toHaveCSS('padding-bottom', '32px');
    const viewportWidth_px = await page.evaluate(() => document.documentElement.clientWidth);
    const contentWidth_px = viewportWidth_px - 2 * padding_px;
    expect((await main.boundingBox())!.width).toBe(viewportWidth_px);
    expect((await page.getByTestId('booking-table').boundingBox())!.width).toBe(contentWidth_px);
    expect((await progress.boundingBox())!.width).toBe(contentWidth_px);
    if (width_px === narrowWidth_px) await expectPinnedColumns(true);
  }

  // Act
  await page.getByRole('checkbox', { name: `Auswählen: ${name}`, exact: true }).check();
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();

  // Assert
  await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
  await expect(main).toHaveCSS('max-width', '1280px');
  const laterBounds = (await main.boundingBox())!;
  const viewportWidth_px = await page.evaluate(() => document.documentElement.clientWidth);
  expect(laterBounds.width).toBe(1280);
  expect(laterBounds.x).toBe((viewportWidth_px - laterBounds.width) / 2);
  const desktopPadding_px = 32;
  expect((await progress.boundingBox())!.width).toBe(laterBounds.width - 2 * desktopPadding_px);

  // Act
  await page.setViewportSize({ width: narrowWidth_px, height: viewportHeight_px });
  await page.goBack();

  // Assert
  await expect(page).toHaveURL('/admin');
  await expect(main).toHaveCSS('padding', '24px');
  await expect(main).toHaveCSS('max-width', 'none');
  await expect(body).toHaveCSS('background-color', 'rgb(0, 182, 190)');
  await expect(body).toHaveCSS('margin-top', '0px');
  await expectPinnedColumns(false);
});

test('overview loads all paginated documents and nested relations through private server requests', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.bookings[1].contact_person.phone_number = '';
  await adminBackend({ action: 'reset', scenario });
  // Act
  await loginAdmin(page);
  // Assert
  await expect(page.getByRole('heading', { name: 'Buchungsübersicht', exact: true })).toBeVisible();
  await expect(page.getByTestId('booking-row')).toHaveCount(4);
  await expect(page.getByTestId('booking-name')).toHaveText([
    'Ada Alpha',
    'Grace Bravo',
    'Linus Charlie',
    'Zoe Delta',
  ]);
  await expect(page.getByTestId('booking-count')).toHaveText('4 von 4 Buchungen');
  const columnNames = [
    'Adresse',
    'Gewählte Zeitfenster',
    'Name',
    'E-Mail',
    'Kontakt',
    'Geschenkablage',
    'Kinder',
    'Gesamtstatus',
    'Zugewiesener Zeitslot',
    'Versandstatus',
    'Bestätigungshinweis',
  ];
  const headers = page.getByRole('columnheader');
  await expect(headers).toHaveCount(columnNames.length);
  for (const [index, name] of columnNames.entries()) {
    await expect(headers.nth(index)).toContainText(name);
  }
  const ada = page.getByTestId('booking-row').filter({ hasText: 'zebra@example.test' });
  await expect(ada.getByRole('cell', { name: 'Vollständig', exact: true })).toHaveCount(4);
  await expect(ada.getByTestId('time-slot-selection-badge')).toHaveText('3 / 3 gewählt');
  const grace = page.getByTestId('booking-row').filter({ hasText: 'acorn@example.test' });
  await expect(grace.getByRole('cell', { name: 'Teilweise', exact: true })).toHaveCount(1);
  await expect(grace.getByRole('cell').nth(0)).toHaveText('Vollständig');
  await expect(grace.getByRole('cell').nth(5)).toBeEmpty();
  await expect(grace.getByTestId('status-badge')).toHaveClass(/yellow/);
  await expect(
    page
      .getByTestId('booking-row')
      .filter({ hasText: 'maple@example.test' })
      .getByTestId('status-badge'),
  ).toHaveClass(/red/);
  await expect(ada.getByTestId('assigned-slot')).toHaveText('05.12.2030 20:00 - 20:30 Uhr');
  await expect(ada.getByTestId('confirmed-sent')).toHaveText('✓ Versendet');
  await expect(page.getByTestId('not-confirmed')).toHaveCount(3);
  await expect(page.getByTestId('status-badge')).toHaveCount(4);
  await expect(page.getByTestId('planning-deadline-card')).toContainText('Routenplanungsfrist');
  await expect(page.getByTestId('final-deadline-card')).toContainText('Endgültige Änderungsfrist');
  await expect(
    page.getByTestId('planning-deadline-card').getByTestId('countdown-timer'),
  ).toContainText(/\d+ T/);
  const search = page.getByRole('searchbox', { name: 'Nach E-Mail suchen' });
  const nameSearch = page.getByRole('searchbox', { name: 'Nach Name suchen' });
  const filter = page.getByRole('group', { name: 'Versandstatus' });
  const notSent = filter.getByRole('checkbox', { name: 'Nicht versendet', exact: true });
  const names = page.getByTestId('booking-name');
  // Act
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBe(0);
  const localStorageBefore = await page.evaluate(() => ({ ...localStorage }));
  const sortByEmail = page.getByTestId('sort-email');
  const emailHeader = page.getByRole('columnheader', { name: 'E-Mail', exact: true });
  const namesByDescendingEmail = ['Ada Alpha', 'Linus Charlie', 'Zoe Delta', 'Grace Bravo'];
  // Act
  await notSent.uncheck();
  const sent = filter.getByRole('checkbox', { name: 'Versendet', exact: true });
  await sent.uncheck();
  await sortByEmail.click();
  await sortByEmail.click();
  const rawName = '  gRaCe  ';
  const rawEmail = '  @EXAMPLE.TEST  ';
  await page.clock.pauseAt('2030-11-15T18:05:00Z');
  await nameSearch.fill(rawName);
  await search.fill(rawEmail);

  // Assert
  await expect(emailHeader).toHaveAttribute('aria-sort', 'descending');
  await expect(names).toHaveText(namesByDescendingEmail);
  await expect(page).toHaveURL('/admin');
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(localStorageBefore);
  const snapshot = await adminBackend({ action: 'snapshot' });
  const reads = snapshot.requests.filter((request) => request.path === '/api/bookings');
  expect(
    reads.map((request) => new URLSearchParams(request.query).get('pagination[page]') ?? '1'),
  ).toEqual(['1', '2']);
  expect(
    reads.every(
      (request) =>
        new URLSearchParams(request.query).get(
          'populate[confirmation][populate][assigned_time_slot]',
        ) === 'true',
    ),
  ).toBe(true);
  for (const request of snapshot.requests.filter((request) =>
    ['/api/bookings', '/api/config'].includes(request.path),
  )) {
    expect(request.headers.authorization).toMatch(/^Bearer ey/);
    expect(request.status).toBe(200);
  }
  expect(scenario.bookings.every((booking) => booking.documentId !== String(booking.id))).toBe(
    true,
  );

  // Act
  const leaveOverview = page.getByRole('link', { name: 'E-Mails versenden', exact: true });
  const returnToOverview = page.getByRole('link', { name: 'Zur Übersicht', exact: true });
  // The repaint advance stays below the 300 ms search debounce.
  await followInternalLink(page, leaveOverview);
  await expect(page).toHaveURL('/admin/send-emails');
  await followInternalLink(page, returnToOverview);

  // Assert
  await expect(page).toHaveURL('/admin');
  await expect(names).toHaveText(['Grace Bravo']);
  await expect(nameSearch).toHaveValue(rawName);
  await expect(search).toHaveValue(rawEmail);
  await expect(notSent).not.toBeChecked();
  await expect(sent).not.toBeChecked();
  await expect(emailHeader).toHaveAttribute('aria-sort', 'descending');

  // Act
  await page.reload();

  // Assert
  await expect(names).toHaveText(['Grace Bravo']);
  await expect(nameSearch).toHaveValue(rawName);
  await expect(search).toHaveValue(rawEmail);
  await expect(notSent).not.toBeChecked();
  await expect(sent).not.toBeChecked();
  await expect(emailHeader).toHaveAttribute('aria-sort', 'descending');

  // Act
  const beforeLocalEdits = (await adminBackend({ action: 'snapshot' })).requests;
  const searchDebounce_ms = 300;
  await search.fill('nonexistent-search-term');
  await page.clock.runFor(searchDebounce_ms);

  // Assert
  await expect(names).toHaveCount(0);
  expect((await adminBackend({ action: 'snapshot' })).requests).toEqual(beforeLocalEdits);

  // Act
  await nameSearch.fill('Zoe');
  await page.getByRole('button', { name: 'Alle Filter zurücksetzen' }).click();

  // Assert
  await expect(names).toHaveText(namesByDescendingEmail);
  await expect(emailHeader).toHaveAttribute('aria-sort', 'descending');
  expect((await adminBackend({ action: 'snapshot' })).requests).toEqual(beforeLocalEdits);

  // Act
  await followInternalLink(page, leaveOverview);
  await expect(page).toHaveURL('/admin/send-emails');
  await followInternalLink(page, returnToOverview);

  // Assert
  await expect(page).toHaveURL('/admin');
  await expect(names).toHaveText(namesByDescendingEmail);
  await expect(emailHeader).toHaveAttribute('aria-sort', 'descending');
  await expect(nameSearch).toBeEmpty();
  await expect(search).toBeEmpty();
  await expect(notSent).toBeChecked();
  await expect(sent).toBeChecked();

  // Act
  await page.reload();

  // Assert
  await expect(names).toHaveText(namesByDescendingEmail);
  await expect(emailHeader).toHaveAttribute('aria-sort', 'descending');
  await expect(nameSearch).toBeEmpty();
  await expect(search).toBeEmpty();
  await expect(notSent).toBeChecked();
  await expect(sent).toBeChecked();
});

test('shared deadlines and table family phases at 2030-11-16T18:00:00.000Z retain independent workflow columns and keyboard sorting', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.config.route_planning_deadline = '2030-11-16T18:00:00.000Z';
  scenario.config.final_deadline = '2030-11-17T18:00:00.000Z';
  await adminBackend({ action: 'reset', scenario });
  await page.clock.pauseAt(new Date(scenario.config.route_planning_deadline));
  // Act
  await loginAdmin(page);
  // Assert
  const planning = page.getByTestId('planning-deadline-card');
  const final = page.getByTestId('final-deadline-card');
  for (const [card, background] of [
    [planning, /bg-gray-50/],
    [final, /bg-blue-50/],
  ] as const) {
    await expect(card).toHaveClass(background);
    await expect(card).not.toHaveClass(/bg-green/);
  }
  await expect(planning.getByTestId('countdown-timer')).toHaveText('abgelaufen');
  const headers = page.getByRole('columnheader');
  for (const index of [0, 1])
    await expect(headers.nth(index)).toHaveAttribute('data-phase', 'closed');
  for (const index of [2, 3, 4, 5, 6])
    await expect(headers.nth(index)).toHaveAttribute('data-phase', 'active');
  for (const index of [7, 8, 9])
    await expect(headers.nth(index)).toHaveAttribute('data-phase', 'normal');
  const cells = page.getByTestId('booking-row').first().getByRole('cell');
  await expect(cells.nth(0)).toHaveAttribute('data-phase', 'closed');
  await expect(cells.nth(5)).toHaveAttribute('data-phase', 'active');
  await expect(headers.nth(0)).toContainText('Familienbearbeitung geschlossen');
  const fullBadge = cells.nth(0).locator('span');
  await expect(fullBadge).toHaveText('Vollständig');
  await expect(fullBadge).toHaveClass(/bg-green-100/);
  // Act
  const sort = page.getByTestId('sort-name');
  // Enter from the adjacent search field, independent of native scroll-container tab stops.
  await page.getByRole('searchbox', { name: 'Nach Name suchen' }).focus();
  await page.keyboard.press('Shift+Tab');
  // Assert
  await expect(sort).toBeFocused();
  await expect(sort).toHaveCSS('outline-style', 'solid');
  // Act
  await page.keyboard.press('Enter');
  // Assert
  await expect(page.getByTestId('booking-name').first()).toHaveText('Zoe Delta');
  await expect(headers.nth(2)).toHaveAttribute('aria-sort', 'descending');
});

test('assigned incomplete booking recommends email with final deadline missing and reuses shared reads', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.config.route_planning_deadline = '2000-01-01T00:00:00Z';
  scenario.config.final_deadline = '';
  const team = { id: 501, documentId: 'team-a', name: 'Team A', date: '2030-12-05' };
  scenario.teams.push(team);
  scenario.bookings[1].confirmation = {
    ...scenario.bookings[0].confirmation!,
    id: 902,
    documentId: 'admin-confirmation-grace',
    assigned_time_slot: null,
    assigned_time_slot_overwrite: scenario.timeSlots[0].start,
    assigned_team: team,
    confirmation_sent: false,
  };
  await adminBackend({ action: 'reset', scenario });
  // Act
  await loginAdmin(page);
  // Assert
  await expect(page.getByTestId('email-work-focus')).toHaveClass(/bg-blue-50/);
  await expect(page.getByTestId('email-work-focus')).toContainText('1 Buchung mit Termin und Team');
  await expect(page.getByTestId('booking-work-focus')).not.toContainText('Angaben vollständig');
  await expect(page.getByTestId('assignment-work-focus')).toContainText('Zeitslots zuweisen');
  await expect(page.getByTestId('final-deadline-card')).toContainText('Frist nicht verfügbar');
  const before = (await adminBackend({ action: 'snapshot' })).requests.length;
  // Act
  await page.getByRole('link', { name: 'E-Mails versenden', exact: true }).click();
  // Assert
  await expect(page.getByTestId('deadline-summary')).toHaveCount(1);
  await expect(page.getByTestId('booking-name')).toHaveText(['Grace Bravo']);
  const requests = (await adminBackend({ action: 'snapshot' })).requests.slice(before);
  expect(requests.filter(({ path }) => path === '/api/config')).toHaveLength(1);
  expect(
    requests
      .filter(({ path }) => path === '/api/bookings')
      .map(({ query }) => new URLSearchParams(query).get('pagination[page]')),
  ).toEqual(['1', '2']);
});
