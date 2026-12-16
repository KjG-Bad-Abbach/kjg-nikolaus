import { createAdminScenario } from './fixtures/adminHttpBackend';
import { expect, loginAdmin, test } from './fixtures/adminTest';

test('opens a booking history from its dashboard details and highlights a child edit', async ({
  page,
  adminBackend,
}) => {
  // Arrange
  const scenario = createAdminScenario();
  const [ada, grace] = scenario.bookings;
  const adaBefore = {
    ...ada,
    children: [{ ...ada.children[0], speech: 'Enjoys drawing' }],
  };
  ada.children[0].speech = 'Enjoys painting';
  scenario.bookingHistories = [
    {
      id: 1,
      documentId: 'ada-before',
      timestamp: '2030-11-12T10:00:00Z',
      booking: ada.documentId,
      state: adaBefore,
    },
    {
      id: 2,
      documentId: 'grace-created',
      timestamp: '2030-11-13T10:00:00Z',
      booking: grace.documentId,
      state: grace,
    },
    {
      id: 3,
      documentId: 'ada-after',
      timestamp: '2030-11-14T10:00:00Z',
      booking: ada.documentId,
      state: ada,
    },
  ];
  await adminBackend({ action: 'reset', scenario });

  // Act
  await loginAdmin(page);
  await page.getByRole('button', { name: 'Details: Ada Alpha' }).click();
  await page
    .getByRole('dialog', { name: 'Buchungsdetails: Ada Alpha' })
    .getByRole('link', { name: 'Buchungsverlauf anzeigen' })
    .click();

  // Assert
  await expect(page).toHaveURL(`/admin/history?bookingId=${ada.documentId}`);
  const adaHistory = page.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'Ada Alpha', exact: true }),
  });
  const graceHeading = page.getByRole('heading', { name: 'Grace Bravo', exact: true });
  await expect(adaHistory).toBeVisible();
  await expect(graceHeading).toHaveCount(0);

  // Act
  await adaHistory
    .getByRole('listitem')
    .filter({ has: page.getByText('Kinder', { exact: true }) })
    .getByRole('button', { name: 'Vergleichen' })
    .click();

  // Assert
  const comparison = page.getByRole('region', { name: 'Änderungsvergleich' });
  await expect(comparison.locator('del')).toHaveText('drawing');
  await expect(comparison.locator('ins')).toHaveText('painting');

  // Act
  await page.getByRole('link', { name: 'Verlauf aller Buchungen anzeigen' }).click();

  // Assert
  await expect(page).toHaveURL('/admin/history');
  await expect(graceHeading).toBeVisible();
});
