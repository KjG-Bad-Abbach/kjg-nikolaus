import type { Page } from '@playwright/test';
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

for (const [timeZone, days, labels] of [
  [
    'Europe/Berlin',
    ['Do 5.12.', 'Fr 6.12.'],
    [
      'Do 5.12. 23:30 - Fr 6.12. 00:00 Uhr',
      'Fr 6.12. 00:30 - 01:00 Uhr',
      'Fr 6.12. 09:00 - 09:30 Uhr',
    ],
  ],
  [
    'Asia/Tokyo',
    ['Fr 6.12.'],
    ['Fr 6.12. 07:30 - 08:00 Uhr', 'Fr 6.12. 08:30 - 09:00 Uhr', 'Fr 6.12. 17:00 - 17:30 Uhr'],
  ],
] as const) {
  test.describe(`overview inventory in ${timeZone}`, () => {
    test.use({ timezoneId: timeZone });
    test('shows native paginated availability read-only with wizard day and time formatting', async ({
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
        await expect(slots.nth(index)).toContainText(label);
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
      await expect(page.getByTestId('planning-deadline-card')).toContainText(
        new Date(scenario.config.route_planning_deadline).toLocaleString('de-DE', { timeZone }),
      );
      await expect(page.getByTestId('final-deadline-card')).toContainText(
        new Date(scenario.config.final_deadline).toLocaleString('de-DE', { timeZone }),
      );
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
  scenario.bookings[1].confirmation = {
    ...scenario.bookings[0].confirmation!,
    id: 902,
    documentId: 'admin-confirmation-grace',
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
  await expect(dialog.locator('input, select, textarea, form')).toHaveCount(0);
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
  await expect(trigger).not.toBeInViewport();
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
  await expect(page.getByTestId('planning-deadline-card')).toContainText(
    new Date(scenario.config.route_planning_deadline).toLocaleString('de-DE', {
      timeZone: 'Europe/Berlin',
    }),
  );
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

for (const route of ['', 'assign-slots', 'send-emails']) {
  for (const [control, name] of [
    ['branding', 'KjG Admin Verwaltung der Nikolaus-Buchungen'],
    ['back', 'Zur Übersicht'],
  ] as const) {
    const isBookingCard = !route && control === 'back';
    const linkName = isBookingCard ? 'Zu den Buchungen' : name;
    test(`${isBookingCard ? 'booking section' : control} navigates from ${route || 'overview'} with keyboard focus`, async ({
      page,
    }) => {
      // Arrange
      await loginAdmin(page);
      await page.goto(route ? `/admin/${route}` : '/admin');
      await expect(page.getByTestId('deadline-summary')).toHaveCount(1);
      await expect(page.getByTestId('planning-deadline-card')).toHaveCount(1);
      await expect(page.getByTestId('final-deadline-card')).toHaveCount(1);
      const link = page.getByRole('link', { name: linkName, exact: true });
      const header = page.getByRole('banner');
      const back = header.getByRole('link', { name: 'Zur Übersicht', exact: true });
      const branding = header.getByRole('link', {
        name: 'KjG Admin Verwaltung der Nikolaus-Buchungen',
        exact: true,
      });
      // Capture header geometry before keyboard focus can scroll to an overview card.
      const bounds = await Promise.all(
        (route
          ? [back, branding, header.getByRole('button')]
          : [branding, header.getByRole('button')]
        ).map(async (control) => {
          const bounds = await control.boundingBox();
          expect(bounds).not.toBeNull();
          return bounds!;
        }),
      );

      // Act
      await page.keyboard.press('Tab');
      if (route && control !== 'back') await page.keyboard.press('Tab');
      if (isBookingCard) {
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
      }

      // Assert
      await expect(link).toBeFocused();
      await expect(back).toHaveCount(route ? 1 : 0);
      if (isBookingCard) {
        await expect(link).not.toHaveCSS('outline-style', 'none');
      } else {
        await expect(link).toHaveCSS('outline-style', 'solid');
      }
      expect(
        await link.evaluate((element) => parseFloat(getComputedStyle(element).outlineWidth)),
      ).toBeGreaterThan(0);
      const viewport = page.viewportSize()!;
      for (const [index, control] of bounds.entries()) {
        expect(control.x).toBeGreaterThanOrEqual(0);
        expect(control.x + control.width).toBeLessThanOrEqual(viewport.width);
        expect(control.y).toBeGreaterThanOrEqual(0);
        expect(control.y + control.height).toBeLessThanOrEqual(viewport.height);
        for (const other of bounds.slice(index + 1)) {
          expect(
            control.x + control.width <= other.x ||
              other.x + other.width <= control.x ||
              control.y + control.height <= other.y ||
              other.y + other.height <= control.y,
          ).toBe(true);
        }
      }
      expect(
        bounds[0].x + bounds[0].width <= bounds[1].x ||
          bounds[0].y + bounds[0].height <= bounds[1].y,
      ).toBe(true);

      // Act
      await page.keyboard.press('Enter');

      // Assert
      await expect(page).toHaveURL(isBookingCard ? '/admin#bookings' : '/admin');
      if (isBookingCard) {
        await expect(
          page.getByRole('heading', { name: 'Buchungsübersicht', exact: true }),
        ).toBeInViewport();
      }
      await expect(page.getByRole('heading', { name: 'Übersicht', exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Zur Übersicht', exact: true })).toHaveCount(0);
      await expect(
        page.getByRole('link', {
          name: 'KjG Admin Verwaltung der Nikolaus-Buchungen',
          exact: true,
        }),
      ).toHaveAttribute('href', '/admin');
    });
  }
}

test('email main layout follows responsive breakpoints without leaking to sibling admin routes', async ({
  page,
}) => {
  // Arrange
  await loginAdmin(page);
  await page.goto('/admin');
  const body = page.locator('body');
  const main = page.getByRole('main');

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
    { width_px: 375, padding_px: 16 },
    { width_px: 640, padding_px: 24 },
    { width_px: 1024, padding_px: 32 },
    { width_px: 1440, padding_px: 32 },
  ]) {
    // Act
    await page.setViewportSize({ width: width_px, height: 900 });

    // Assert
    await expect(main).toHaveCSS('max-width', '1280px');
    await expect(main).toHaveCSS('padding-left', `${padding_px}px`);
    await expect(main).toHaveCSS('padding-right', `${padding_px}px`);
    await expect(main).toHaveCSS('padding-top', '32px');
    await expect(main).toHaveCSS('padding-bottom', '32px');
    const bounds = await main.boundingBox();
    expect(bounds!.width).toBe(Math.min(width_px, 1280));
    expect(bounds!.x).toBe((width_px - bounds!.width) / 2);
  }

  // Act
  await page.goBack();

  // Assert
  await expect(page).toHaveURL('/admin');
  await expect(main).toHaveCSS('padding', '24px');
  await expect(main).toHaveCSS('max-width', 'none');
  await expect(body).toHaveCSS('background-color', 'rgb(0, 182, 190)');
  await expect(body).toHaveCSS('margin-top', '0px');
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
  await expect(ada.getByTestId('assigned-slot')).toHaveText('5.12.2030, 20:00:00');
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
  await expect(search).toBeVisible();
  await expect(nameSearch).toBeVisible();
  await expect(filter).toBeVisible();
  // Act
  await search.fill('acorn@example.test');
  // Assert
  await expect(names).toHaveText(['Grace Bravo']);
  await expect(page.getByTestId('booking-count')).toHaveText('1 von 4 Buchungen');
  // Act
  await search.fill('nonexistent-search-term');
  // Assert
  await expect(page.getByTestId('no-bookings-message')).toBeVisible();
  await expect(page.getByTestId('booking-row')).toHaveCount(0);
  // Act
  await search.clear();
  // Assert
  await expect(names).toHaveCount(4);
  await expect(page.getByTestId('booking-count')).toHaveText('4 von 4 Buchungen');
  // Act
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBe(0);
  await notSent.uncheck();
  // Assert
  await expect(names).toHaveText(['Ada Alpha']);
  await expect(ada.getByTestId('confirmed-sent')).toHaveText('✓ Versendet');
  await expect(ada.getByTestId('status-badge')).toHaveClass(/green/);
  // Act
  await nameSearch.fill('Grace');
  await expect(page.getByTestId('no-bookings-message')).toBeVisible();
  await page.getByRole('button', { name: 'Alle Filter zurücksetzen' }).click();
  // Assert
  await expect(names).toHaveCount(4);
  await expect(nameSearch).toBeEmpty();
  await expect(notSent).toBeChecked();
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
  await nameSearch.fill('Zoe');
  await page.getByRole('button', { name: 'Alle Filter zurücksetzen' }).click();

  // Assert
  await expect(names).toHaveText(namesByDescendingEmail);
  await expect(emailHeader).toHaveAttribute('aria-sort', 'descending');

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

for (const { stage, page: failedPage } of [
  { stage: 'bookings', page: 1 },
  { stage: 'bookings', page: 2 },
  { stage: 'config', page: undefined },
] as const) {
  for (const outcome of [503, 'disconnect'] as const) {
    test(`overview reports ${stage} page ${failedPage ?? 'single'} ${outcome} instead of claiming a successful overview`, async ({
      page,
      adminBackend,
    }) => {
      // Arrange
      await loginAdmin(page);
      const before = (await adminBackend({ action: 'snapshot' })).requests.length;
      await adminBackend({
        action: 'fail',
        failure: { stage, page: failedPage, outcome, once: true },
      });
      // Act
      await page.reload();
      // Assert
      await expect(page.getByTestId('error-message')).toBeVisible();
      const inventory = page.getByRole('region', { name: 'Zeitslot-Übersicht' });
      await expect(inventory.getByRole('listitem')).toHaveCount(3);
      await expect(inventory.getByRole('alert')).toHaveCount(0);
      const snapshot = await adminBackend({ action: 'snapshot' });
      if (stage === 'config' && outcome === 503) {
        await expect(page.getByTestId('config-error')).toBeVisible();
        await expect(page.getByTestId('bookings-error')).toHaveCount(0);
        await expectUnknownSummary(page);
        expect(
          snapshot.requests
            .slice(before)
            .filter(({ path }) => path === '/api/bookings')
            .map(({ status }) => status),
        ).toEqual([200, 200]);
      }
      expect(
        snapshot.requests.some(
          (request) =>
            request.path === `/api/${stage}` &&
            request.status === (outcome === 'disconnect' ? 0 : 503),
        ),
      ).toBe(true);
      if (failedPage === 2) {
        const reads = snapshot.requests
          .slice(before)
          .filter((request) => request.path === '/api/bookings');
        expect(reads.map((request) => request.status)).toEqual([
          200,
          outcome === 'disconnect' ? 0 : 503,
        ]);
        expect(new URLSearchParams(reads[1].query).get('pagination[page]')).toBe('2');
      }
      await page.reload();
      await expect(page.getByTestId('error-message')).toBeHidden();
      await expect(page.getByTestId('booking-row')).toHaveCount(4);
      if (stage === 'config' && outcome === 503) await expectRecoveredSummary(page);
    });
  }
}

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
  scenario.bookings[1].confirmation = {
    ...scenario.bookings[0].confirmation!,
    id: 902,
    documentId: 'admin-confirmation-grace',
    assigned_time_slot: scenario.timeSlots[0],
    confirmation_sent: false,
  };
  await adminBackend({ action: 'reset', scenario });
  // Act
  await loginAdmin(page);
  // Assert
  await expect(page.getByTestId('email-work-focus')).toHaveClass(/bg-blue-50/);
  await expect(page.getByTestId('email-work-focus')).toContainText('1 Buchung mit Zeitslot');
  await expect(page.getByTestId('booking-work-focus')).not.toContainText('Angaben vollständig');
  await expect(page.getByTestId('assignment-work-focus')).toContainText('Zeitslots zuweisen');
  await expect(page.getByTestId('final-deadline-card')).toContainText('Frist nicht verfügbar');
  const before = (await adminBackend({ action: 'snapshot' })).requests.length;
  // Act
  await page.getByRole('link', { name: 'E-Mails versenden', exact: true }).click();
  await page.getByLabel('Filtern nach Status').selectOption('ready');
  // Assert
  await expect(page.getByTestId('deadline-summary')).toHaveCount(1);
  await expect(page.locator('.booking-list > div')).toHaveCount(1);
  await expect(page.locator('.booking-list')).toContainText('Grace Bravo');
  const requests = (await adminBackend({ action: 'snapshot' })).requests.slice(before);
  expect(requests.filter(({ path }) => path === '/api/config')).toHaveLength(1);
  expect(
    requests
      .filter(({ path }) => path === '/api/bookings')
      .map(({ query }) => new URLSearchParams(query).get('pagination[page]')),
  ).toEqual(['1', '2']);
});
