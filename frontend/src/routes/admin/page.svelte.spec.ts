import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { PageData } from './$types';
import AdminPage from './+page.svelte';
import { formatDateTimeRange, formatTimeSlotGroup } from '$lib/utils/dateFormat';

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
  it('AdminPage_Inventory_Expect_WizardDayGroupsLabelsAndNativeFullBadgesWithoutControls', async () => {
    // Arrange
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
    ).toEqual(
      [timeSlots[0], timeSlots[1]].map((slot) => formatTimeSlotGroup(new Date(slot.start))),
    );
    const slots = inventory.getByRole('listitem');
    expect(slots.elements()).toHaveLength(3);
    for (const [index, slot] of timeSlots.entries()) {
      await expect
        .element(slots.nth(index))
        .toHaveTextContent(formatDateTimeRange(new Date(slot.start), new Date(slot.end)));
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
    expect(bookingsRegion.getByRole('searchbox').elements()).toHaveLength(2);
    await expect.element(bookingsRegion.getByRole('combobox')).not.toBeInTheDocument();
    for (const name of ['Nach Name suchen', 'Nach E-Mail suchen']) {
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
