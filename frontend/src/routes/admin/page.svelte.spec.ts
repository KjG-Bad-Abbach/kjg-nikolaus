import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { PageData } from './$types';
import AdminPage from './+page.svelte';

const timeSlots = [0, 1, 2].map((index) => ({
  documentId: `slot-${index}`,
  start: `2026-12-0${index === 0 ? 5 : 6}T${17 + index}:00:00Z`,
  end: `2026-12-0${index === 0 ? 5 : 6}T${17 + index}:30:00Z`,
  available_reservations: index - 1,
}));

const data: PageData = {
  publicConfig: { externalApiBaseUrl: 'https://api.example.test', externalApiToken: '' },
  user: {
    id: 1,
    username: 'Alex Admin',
    email: 'alex@example.com',
    role: { id: 1, name: 'Admin', type: 'admin' },
  },
  logoutUnconfirmed: false,
  timeSlots: [],
  bookingsError: null,
  configError: null,
  bookings: [],
  config: {
    time_zone: 'Europe/Berlin',
    max_time_slots: 2,
    route_planning_deadline: '2026-12-01T12:00:00Z',
    final_deadline: '2026-12-04T12:00:00Z',
    external_frontend_url: null,
    usesDefaultTemplates: false,
  },
  inventoryError: null,
};

describe('AdminPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AdminPage_Inventory_Expect_LocalDayGroupsLabelsAndNativeFullBadgesWithoutControls', async () => {
    // Arrange
    const utc = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC' }).resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue(utc);
    const labels = [
      '05.12.2026 17:00 - 17:30 Uhr',
      '06.12.2026 18:00 - 18:30 Uhr',
      '06.12.2026 19:00 - 19:30 Uhr',
    ];
    // Act
    render(AdminPage, { data: { ...data, timeSlots } });
    // Assert
    const inventory = page.getByRole('region', { name: 'Zeitslot-Übersicht' });
    await expect.element(inventory).toBeVisible();
    expect(
      inventory
        .getByRole('heading', { level: 3 })
        .elements()
        .map((element) => element.textContent),
    ).toEqual(['05.12.2026', '06.12.2026']);
    const slots = inventory.getByRole('listitem');
    expect(slots.elements()).toHaveLength(3);
    for (const [index, slot] of timeSlots.entries()) {
      await expect
        .element(slots.nth(index).getByText(labels[index], { exact: true }))
        .toBeVisible();
      if (slot.available_reservations <= 0)
        await expect.element(slots.nth(index)).toHaveTextContent('ausgebucht');
      else await expect.element(slots.nth(index)).not.toHaveTextContent('ausgebucht');
    }
    await expect.element(inventory.getByRole('checkbox')).not.toBeInTheDocument();
    await expect.element(inventory.getByRole('button')).not.toBeInTheDocument();
  });

  it.each([
    [null, 'Keine Zeitslots vorhanden.'],
    [
      'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.',
      'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.',
    ],
  ] as const)('AdminPage_InventoryError%s_Expect_DistinctState%s', async (error, message) => {
    // Arrange
    // Act
    render(AdminPage, {
      data: error === null ? data : { ...data, timeSlots: [], inventoryError: error },
    });
    // Assert
    const inventory = page.getByRole('region', { name: 'Zeitslot-Übersicht' });
    await expect.element(inventory.getByText(message, { exact: true })).toBeVisible();
    await expect.element(inventory.getByRole('listitem')).not.toBeInTheDocument();
    if (error) await expect.element(inventory.getByRole('alert')).toHaveTextContent(message);
    else await expect.element(inventory.getByRole('alert')).not.toBeInTheDocument();
  });

  it('AdminPage_VerifiedUser_Expect_PersonalGreetingAndExistingNavigationTargets', async () => {
    // Arrange
    // Act
    render(AdminPage, { data });

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Übersicht', exact: true }))
      .toBeVisible();
    await expect
      .element(
        page.getByText('Willkommen im KjG-Nikolaus-Verwaltungsbereich, Alex Admin!', {
          exact: true,
        }),
      )
      .toBeVisible();
    await expect
      .element(page.getByRole('heading', { name: 'Buchungen verwalten', exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByText('Alle Buchungen anzeigen und verwalten', { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByRole('heading', { name: 'Zeitslots zuweisen', exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByText('Endgültige Zeitslots zu Buchungen zuweisen', { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByRole('heading', { name: 'Bestätigungs-E-Mails', exact: true }))
      .toBeVisible();
    await expect
      .element(
        page.getByText('Bestätigungs-E-Mails für Buchungen prüfen und versenden', { exact: true }),
      )
      .toBeVisible();
    for (const [name, href] of [
      ['Zu den Buchungen', '/admin#bookings'],
      ['Zeitslots zuweisen', '/admin/assign-slots'],
      ['E-Mails versenden', '/admin/send-emails'],
    ]) {
      const link = page.getByRole('link', { name, exact: true });
      await expect.element(link).toBeVisible();
      await expect.element(link).toHaveAttribute('href', href);
    }
  });

  it('AdminPage_UpdatedVerifiedUser_Expect_GreetingUsesCurrentPageData', async () => {
    // Arrange
    const { rerender } = render(AdminPage, { data });

    // Act
    await rerender({ data: { ...data, user: { ...data.user!, username: 'Robin Admin' } } });

    // Assert
    await expect
      .element(
        page.getByText('Willkommen im KjG-Nikolaus-Verwaltungsbereich, Robin Admin!', {
          exact: true,
        }),
      )
      .toBeVisible();
    await expect.element(page.getByText('Alex Admin', { exact: false })).not.toBeInTheDocument();
  });

  it('AdminPage_BookingManagement_Expect_SearchFiltersAndTableAfterInventoryWithSamePageLink', async () => {
    // Arrange
    // Act
    render(AdminPage, { data });
    // Assert
    const inventory = page.getByRole('region', { name: 'Zeitslot-Übersicht' }).element();
    const bookings = page.getByRole('region', { name: 'Buchungsübersicht' }).element();
    expect(inventory.compareDocumentPosition(bookings) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    await expect
      .element(page.getByRole('link', { name: 'Zu den Buchungen' }))
      .toHaveAttribute('href', '/admin#bookings');
    const bookingsRegion = page.getByRole('region', { name: 'Buchungsübersicht' });
    const searchLabels = [
      'Nach Name suchen',
      'Nach E-Mail suchen',
      'Nach Bestätigungshinweis suchen',
    ];
    expect(bookingsRegion.getByRole('searchbox').elements()).toHaveLength(searchLabels.length);
    await expect.element(bookingsRegion.getByRole('combobox')).not.toBeInTheDocument();
    for (const name of searchLabels) {
      const search = bookingsRegion.getByRole('searchbox', { name });
      await expect.element(search).toBeVisible();
      await expect.element(search).toHaveAttribute('placeholder', 'Suchen …');
    }
    for (const groupName of ['Planung', 'Details']) {
      const group = bookingsRegion.getByRole('group', { name: groupName, exact: true });
      for (const checkboxName of ['Leer', 'Teilweise', 'Vollständig'])
        await expect
          .element(group.getByRole('checkbox', { name: checkboxName, exact: true }))
          .toBeChecked();
    }
    await expect.element(bookingsRegion.getByTestId('booking-table')).toBeVisible();
  });
});
