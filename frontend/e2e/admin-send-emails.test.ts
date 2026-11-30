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

  test('booking follow-up focuses Grace Bravo without selecting or making email requests', async ({
    page,
    adminBackend,
  }) => {
    // Arrange
    await loginAdmin(page);
    // Act
    await page.goto(`/admin/send-emails?bookingId=${graceId}`);
    // Assert
    const target = bookingRow(page, 'Grace Bravo');
    await expect(target).toBeFocused();
    await expect(target.getByRole('checkbox')).not.toBeChecked();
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

  test('should display booking information', async ({ page, adminBackend }) => {
    // Arrange
    await openEmailSelection(page, seededBookingNames);
    // Act
    const grace = bookingRow(page, 'Grace Bravo');
    const checkbox = grace.getByRole('checkbox');
    const nextButton = page.getByRole('button', { name: 'Weiter', exact: true });
    const progress = page.getByTestId('email-wizard-progress');
    // Assert
    // Check step indicators
    await expect(progress).toBeVisible();
    await expect(progress.getByRole('button')).toHaveText([
      '1 Auswahl',
      '2 Anpassungen',
      '3 Vorschau',
      '4 Bestätigung',
      '5 Ergebnisse',
    ]);
    await expect(nextButton).toBeDisabled();
    await expect(checkbox).not.toBeChecked();
    await expect(
      page.getByText('0 ausgewählt (0 zugewiesen / 3 mit Zeitslots / 4 gesamt)', { exact: true }),
    ).toBeVisible();
    // Check if bookings are displayed
    await expect(grace.getByText('Grace Bravo', { exact: true })).toBeVisible();
    // Check for email display
    await expect(grace.getByText('acorn@example.test', { exact: true })).toBeVisible();
    await expect(grace.getByText('Kein Zeitslot zugewiesen', { exact: true })).toBeVisible();
    const ada = bookingRow(page, 'Ada Alpha');
    await expect(ada.getByText('zebra@example.test', { exact: true })).toBeVisible();
    await expect(ada.getByText('Bereits gesendet', { exact: true })).toBeVisible();
    await expect(ada.getByRole('checkbox')).toBeDisabled();

    // Act
    await expect(checkbox).toBeEnabled();
    await checkbox.check();
    // Assert
    // Verify selection counter updates
    await expect(checkbox).toBeChecked();
    await expect(nextButton).toBeEnabled();
    await expect(
      page.getByText('1 ausgewählt (0 zugewiesen / 3 mit Zeitslots / 4 gesamt)', { exact: true }),
    ).toBeVisible();

    // Act
    await checkbox.uncheck();
    // Assert
    // Check if it's disabled (no selections)
    await expect(checkbox).not.toBeChecked();
    await expect(nextButton).toBeDisabled();
    await expect(
      page.getByText('0 ausgewählt (0 zugewiesen / 3 mit Zeitslots / 4 gesamt)', { exact: true }),
    ).toBeVisible();

    // Act
    await checkbox.check();
    await nextButton.click();
    // Assert
    await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Anpassungen pro Buchung' })).toBeVisible();
    await expect(page.getByTestId('bookings-scroll-container').locator(':scope > div')).toHaveCount(
      1,
    );
    // Check for customization fields
    const card = page.getByTestId(`booking-card-${graceId}`);
    await expect(card.getByTestId(`booking-name-${graceId}`)).toHaveText('Grace Bravo');
    await expect(card.getByTestId(`booking-email-${graceId}`)).toHaveText('acorn@example.test');
    const appointmentOverwrite = card.getByLabel('Termin überschreiben (optional)', {
      exact: true,
    });
    await expect(appointmentOverwrite).toBeDisabled();
    await expect(appointmentOverwrite).toHaveAttribute('type', 'datetime-local');
    await expect(
      card.getByRole('textbox', { name: 'Nachricht an die Familie (optional)', exact: true }),
    ).toBeEditable();
    await expect(card.getByTestId(`timeslot-overwrite-input-${graceId}`)).toHaveValue('');
    await expect(card.getByTestId(`additional-hint-textarea-${graceId}`)).toHaveValue('');

    // Act
    // Go back
    await page.getByRole('button', { name: 'Zurück', exact: true }).click();
    // Assert
    // Verify we're back on step 1
    await expect(
      page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }),
    ).toBeVisible();
    await expect(page.locator('.booking-list').getByRole('checkbox')).toHaveCount(4);
    await expect(checkbox).toBeChecked();
    await expect(nextButton).toBeEnabled();
    await expect(
      page.getByText('1 ausgewählt (0 zugewiesen / 3 mit Zeitslots / 4 gesamt)', { exact: true }),
    ).toBeVisible();

    // Act
    // Step 1 -> 2
    await nextButton.click();
    await expect(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' })).toBeVisible();
    // Step 2 -> 3
    await nextButton.click();
    // Assert
    await expect(page.getByRole('heading', { name: 'Schritt 3: Vorschau' })).toBeVisible();
    await expect(page.getByLabel('Vorschau für:')).toHaveValue(graceId);
    await expect(page.getByTestId('email-preview-subject')).toHaveText('Canonical Grace subject');
    await expect(page.getByTestId('email-preview-text')).toHaveText('Canonical Grace plain text');
    await expect(
      page.getByTitle('HTML-E-Mail-Vorschau').contentFrame().getByText('Canonical Grace HTML'),
    ).toBeVisible();
    // The iframe load acknowledges the reviewed zone before confirmation becomes available.
    await expect(nextButton).toBeEnabled();
    const details = page.getByTestId('email-preview-details');
    await expect(details).toContainText('Name: Grace Bravo');
    await expect(details).toContainText('E-Mail: acorn@example.test');
    await expect(details).toContainText('Zeitslot: Kein Zeitslot zugewiesen');
    await expect(details).toContainText('Kinder (1): Mila');

    // Act
    // Step 3 -> 4
    await nextButton.click();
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

    // Act
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    // Assert
    await expect(dialogHeading).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' })).toBeVisible();
  });
});
