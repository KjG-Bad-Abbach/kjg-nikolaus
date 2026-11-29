import type { Locator, Page } from '@playwright/test';
import { createAdminScenario } from './fixtures/adminHttpBackend';
import { expect, loginAdmin, test } from './fixtures/adminTest';

const seededBookingNames = ['Ada Alpha', 'Grace Bravo', 'Linus Charlie', 'Zoe Delta'];
const graceId = 'admin-booking-grace';

function bookingRow(page: Page, name: string): Locator {
  return page.locator('.booking-list > div').filter({ has: page.getByText(name, { exact: true }) });
}

async function openEmailSelection(page: Page, bookingNames: string[]): Promise<void> {
  // Login first
  await loginAdmin(page);
  // Navigate to send emails page
  await page.goto('/admin/send-emails');
  await expect(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' })).toBeVisible();
  await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(
    bookingNames.length,
  );
  for (const name of bookingNames) {
    await expect(bookingRow(page, name)).toBeVisible();
  }
  await expect(
    page.getByText(`${bookingNames.length} von ${bookingNames.length} Buchungen gefunden`, {
      exact: true,
    }),
  ).toBeVisible();
}

async function enterReviewedPreview(page: Page): Promise<void> {
  // Step 1 -> 2
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
  // Step 2 -> 3
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Schritt 3: Vorschau' })).toBeVisible();
  await expect(page.getByLabel('Vorschau für:')).toHaveValue(graceId);
  await expect(page.getByTestId('email-preview-subject')).toHaveText('Canonical Grace subject');
  await expect(page.getByTestId('email-preview-text')).toHaveText('Canonical Grace plain text');
  await expect(
    page.getByTitle('HTML-E-Mail-Vorschau').contentFrame().getByText('Canonical Grace HTML'),
  ).toBeVisible();
  // The iframe load acknowledges the reviewed zone before confirmation becomes available.
  await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeEnabled();
}

test.describe('Admin Send Emails Workflow', () => {
  test.use({ timezoneId: 'Europe/Berlin' });

  test.beforeEach(async ({ adminBackend }) => {
    const scenario = createAdminScenario();
    scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
    await adminBackend({ action: 'reset', scenario });
  });

  test.afterEach(async ({ adminBackend }) => {
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(
      snapshot.requests.filter(
        (request) => request.path === '/api/booking-confirmations/send-emails',
      ),
    ).toEqual([]);
  });

  for (const [bookingId, name, isSent] of [
    ['admin-booking-ada', 'Ada Alpha', true],
    [graceId, 'Grace Bravo', false],
    ['admin-booking-linus', 'Linus Charlie', false],
  ] as const) {
    test(`booking follow-up focuses ${name} without selecting or making email requests`, async ({
      page,
      adminBackend,
    }) => {
      // Arrange
      await loginAdmin(page);
      // Act
      await page.goto(`/admin/send-emails?bookingId=${bookingId}`);
      // Assert
      const target = bookingRow(page, name);
      await expect(target).toBeFocused();
      await expect(target.getByRole('checkbox')).not.toBeChecked();
      if (isSent) await expect(target.getByRole('checkbox')).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
      // Act
      const search = page.getByRole('textbox', { name: 'Suchen (Name, E-Mail)', exact: true });
      await search.fill('does not match');
      // Assert
      await expect(target).toHaveCount(0);
      await expect(search).toBeFocused();
      expect(
        (await adminBackend({ action: 'snapshot' })).requests.filter((request) =>
          request.path.startsWith('/api/booking-confirmations'),
        ),
      ).toEqual([]);
    });
  }

  test('unavailable booking follow-up gives safe recovery guidance without selecting', async ({
    page,
  }) => {
    // Arrange
    await loginAdmin(page);
    // Act
    await page.goto('/admin/send-emails?bookingId=unavailable');
    // Assert
    await expect(page.getByRole('status')).toContainText(
      'Die angefragte Buchung ist nicht verfügbar',
    );
    await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
    await expect(
      page.locator('.booking-list').getByRole('checkbox', { checked: true }),
    ).toHaveCount(0);
  });

  test('should display email wizard with step indicators', async ({ page }) => {
    // Arrange
    await openEmailSelection(page, seededBookingNames);
    // Act
    const progress = page.getByTestId('email-wizard-progress');
    // Assert
    // Check that wizard is visible
    await expect(
      page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }),
    ).toBeVisible();
    // Check step indicators
    await expect(progress).toBeVisible();
    await expect(progress.getByRole('button')).toHaveText([
      '1 Auswahl',
      '2 Anpassungen',
      '3 Vorschau',
      '4 Bestätigung',
      '5 Ergebnisse',
    ]);
  });

  test('should select booking and navigate to step 2', async ({ page }) => {
    // Arrange
    await openEmailSelection(page, seededBookingNames);
    const checkbox = bookingRow(page, 'Grace Bravo').getByRole('checkbox');
    await expect(checkbox).toBeEnabled();
    // Act
    await checkbox.check();
    // Assert
    // Verify selection counter updates
    await expect(checkbox).toBeChecked();
    await expect(
      page.getByText('1 ausgewählt (0 zugewiesen / 3 mit Zeitslots / 4 gesamt)', { exact: true }),
    ).toBeVisible();
    // Click next button
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    // Verify we moved to step 2
    await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
    await expect(page.getByTestId(`booking-name-${graceId}`)).toHaveText('Grace Bravo');
    await expect(page.getByTestId('bookings-scroll-container').locator(':scope > div')).toHaveCount(
      1,
    );
  });

  test('should show customization fields in step 2', async ({ page }) => {
    // Arrange
    await openEmailSelection(page, seededBookingNames);
    await bookingRow(page, 'Grace Bravo').getByRole('checkbox').check();
    // Act
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    // Assert
    // Check for customization fields
    await expect(page.getByRole('heading', { name: 'Anpassungen pro Buchung' })).toBeVisible();
    const card = page.getByTestId(`booking-card-${graceId}`);
    await expect(card.getByTestId(`booking-name-${graceId}`)).toHaveText('Grace Bravo');
    await expect(card.getByTestId(`booking-email-${graceId}`)).toHaveText('acorn@example.test');
    const appointmentOverwrite = card.getByLabel('Termin überschreiben (optional)', {
      exact: true,
    });
    await expect(appointmentOverwrite).toBeDisabled();
    await expect(appointmentOverwrite).toHaveAttribute('type', 'datetime-local');
    await expect(
      card.getByRole('textbox', { name: 'Zusätzlicher Hinweis (optional)', exact: true }),
    ).toBeEditable();
    await expect(card.getByTestId(`timeslot-overwrite-input-${graceId}`)).toHaveValue('');
    await expect(card.getByTestId(`additional-hint-textarea-${graceId}`)).toHaveValue('');
  });

  test('should filter bookings using search and filter', async ({ page }) => {
    // Arrange
    await openEmailSelection(page, seededBookingNames);
    // Check for search input
    const searchInput = page.getByRole('textbox', { name: 'Suchen (Name, E-Mail)', exact: true });
    await expect(searchInput).toBeVisible();
    // Check for filter dropdown
    const filterSelect = page.getByRole('combobox', { name: 'Filtern nach Status', exact: true });
    await expect(filterSelect).toBeVisible();
    // Act
    // Try searching for a booking
    await searchInput.fill('Grace');
    // Assert
    // Verify search results updated
    await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(1);
    await expect(bookingRow(page, 'Grace Bravo')).toBeVisible();
    await expect(page.getByText('1 von 4 Buchungen gefunden', { exact: true })).toBeVisible();
    await searchInput.fill('acorn@example.test');
    await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(1);
    await expect(bookingRow(page, 'Grace Bravo')).toBeVisible();
    await filterSelect.selectOption('sent');
    await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(0);
    await expect(page.getByText('0 von 4 Buchungen gefunden', { exact: true })).toBeVisible();
    await expect(page.getByText('Keine Buchungen gefunden', { exact: true })).toBeVisible();
    await searchInput.clear();
    await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(1);
    await expect(bookingRow(page, 'Ada Alpha')).toBeVisible();
    await expect(bookingRow(page, 'Ada Alpha').getByRole('checkbox')).toBeDisabled();
    await expect(page.getByText('1 von 4 Buchungen gefunden', { exact: true })).toBeVisible();
    await filterSelect.selectOption('incomplete');
    await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(3);
    for (const name of ['Grace Bravo', 'Linus Charlie', 'Zoe Delta']) {
      await expect(bookingRow(page, name)).toBeVisible();
    }
    await expect(page.getByText('3 von 4 Buchungen gefunden', { exact: true })).toBeVisible();
  });

  test('should have next button disabled when no selections', async ({ page }) => {
    // Arrange
    await openEmailSelection(page, seededBookingNames);
    // Get next button
    const nextButton = page.getByRole('button', { name: 'Weiter', exact: true });
    // Act
    await bookingRow(page, 'Grace Bravo').getByRole('checkbox').check();
    await expect(nextButton).toBeEnabled();
    await bookingRow(page, 'Grace Bravo').getByRole('checkbox').uncheck();
    // Assert
    // Check if it's disabled (no selections)
    await expect(nextButton).toBeDisabled();
    await expect(
      page.getByText('0 ausgewählt (0 zugewiesen / 3 mit Zeitslots / 4 gesamt)', { exact: true }),
    ).toBeVisible();
  });

  test('should navigate through all wizard steps', async ({ page, adminBackend }) => {
    // Arrange
    await openEmailSelection(page, seededBookingNames);
    // Select a booking
    await bookingRow(page, 'Grace Bravo').getByRole('checkbox').check();
    // Act
    await enterReviewedPreview(page);
    // Step 3 -> 4
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    // Assert
    await expect(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' })).toBeVisible();
    await expect(
      page.getByText('Du wirst 1 Bestätigungs-E-Mails versenden.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Jetzt versenden', exact: true })).toBeEnabled();
    const snapshot = await adminBackend({ action: 'snapshot' });
    expect(
      snapshot.requests
        .filter((request) => request.path === '/api/booking-confirmations/preview-email')
        .map((request) => request.body),
    ).toEqual([{ bookingId: graceId, timeZone: 'Europe/Berlin' }]);
  });

  test('should show confirmation dialog when clicking send', async ({ page }) => {
    // Arrange
    await openEmailSelection(page, seededBookingNames);
    // Select a booking and advance to step 4
    await bookingRow(page, 'Grace Bravo').getByRole('checkbox').check();
    // Navigate to step 4
    await enterReviewedPreview(page);
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' })).toBeVisible();
    // Act
    // Click send button to open dialog
    await page.getByRole('button', { name: 'Jetzt versenden', exact: true }).click();
    // Assert
    // Check for confirmation dialog
    const dialogHeading = page.getByRole('heading', { name: 'E-Mails wirklich versenden?' });
    await expect(dialogHeading).toBeVisible();
    await expect(
      page.getByText('Du bist dabei, 1 Bestätigungs-E-Mails zu versenden.', { exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await expect(dialogHeading).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' })).toBeVisible();
  });

  test('should navigate back through wizard steps', async ({ page }) => {
    // Arrange
    await openEmailSelection(page, seededBookingNames);
    // Select and advance one step
    await bookingRow(page, 'Grace Bravo').getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    // Verify we're on step 2
    await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
    // Act
    // Go back
    await page.getByRole('button', { name: 'Zurück', exact: true }).click();
    // Assert
    // Verify we're back on step 1
    await expect(
      page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }),
    ).toBeVisible();
    await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(4);
    await expect(bookingRow(page, 'Grace Bravo').getByRole('checkbox')).toBeChecked();
    await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeEnabled();
  });

  test('should display booking information', async ({ page }) => {
    // Arrange
    await openEmailSelection(page, seededBookingNames);
    // Act
    const grace = bookingRow(page, 'Grace Bravo');
    // Assert
    // Check if bookings are displayed
    await expect(grace.getByText('Grace Bravo', { exact: true })).toBeVisible();
    // Check for email display
    await expect(grace.getByText('acorn@example.test', { exact: true })).toBeVisible();
    await expect(grace.getByText('Kein Zeitslot zugewiesen', { exact: true })).toBeVisible();
    const ada = bookingRow(page, 'Ada Alpha');
    await expect(ada.getByText('zebra@example.test', { exact: true })).toBeVisible();
    await expect(ada.getByText('Bereits gesendet', { exact: true })).toBeVisible();
    await expect(ada.getByRole('checkbox')).toBeDisabled();
    await grace.getByRole('checkbox').check();
    await enterReviewedPreview(page);
    const details = page.getByTestId('email-preview-details');
    await expect(details).toContainText('Name: Grace Bravo');
    await expect(details).toContainText('E-Mail: acorn@example.test');
    await expect(details).toContainText('Zeitslot: Kein Zeitslot zugewiesen');
    await expect(details).toContainText('Kinder (1): Mila');
  });

  test('should handle empty state gracefully', async ({ page, adminBackend }) => {
    // Arrange
    const scenario = createAdminScenario();
    scenario.bookings = [];
    await adminBackend({ action: 'reset', scenario });
    // Act
    await openEmailSelection(page, []);
    // Assert
    // Even if no bookings, wizard should display
    await expect(
      page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }),
    ).toBeVisible();
    await expect(page.getByText('Keine Buchungen gefunden', { exact: true })).toBeVisible();
    await expect(
      page.getByText('0 ausgewählt (0 zugewiesen / 0 mit Zeitslots / 0 gesamt)', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Alle sichtbaren auswählen', exact: true }),
    ).toBeDisabled();
    // Next button should be disabled
    await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
  });
});
