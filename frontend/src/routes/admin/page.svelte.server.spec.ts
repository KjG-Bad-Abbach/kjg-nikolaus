import { describe, it, vi } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import { Window, type HTMLInputElement } from 'happy-dom';
import { within } from 'storybook/test';
import AdminLayout from './+layout.svelte';
import AdminPage from './+page.svelte';

const { route } = vi.hoisted(() => ({ route: { id: '/admin' } }));
const backLinkName = { name: 'Zur Übersicht' };

vi.mock('$app/state', () => ({
  navigating: { to: null },
  page: { route },
}));

describe('Admin dashboard SSR', () => {
  const data = {
    publicConfig: { externalApiBaseUrl: 'https://api.example.test', externalApiToken: '' },
    user: {
      id: 1,
      username: 'Admin',
      email: 'admin@example.com',
      role: { id: 1, name: 'Admin', type: 'admin' },
    },
    logoutUnconfirmed: false,
    timeSlots: [
      {
        documentId: 'slot-a',
        start: '2026-12-05T23:45:00Z',
        end: '2026-12-06T00:15:00Z',
        available_reservations: 0,
      },
    ],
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

  it.for([
    ['/admin', false],
    ['/admin/assign-slots', true],
    ['/admin/send-emails', true],
  ] as const)(
    'AdminLayout_Route%s_Expect_BrandingDestinationAndBackPresence%s',
    ([routeId, showBack], { expect }) => {
      // Arrange
      route.id = routeId;
      const children = createRawSnippet(() => ({ render: () => '<p>Admin route content</p>' }));
      const { document } = new Window();

      // Act
      document.body.innerHTML = render(AdminLayout, { props: { data, children } }).body;

      // Assert
      const dashboard = within(document.body as unknown as HTMLElement);
      const header = within(dashboard.getByRole('banner'));
      expect(
        header
          .getByRole('link', { name: 'KjG Admin Verwaltung der Nikolaus-Buchungen' })
          .getAttribute('href'),
      ).toBe('/admin');
      if (showBack) {
        expect(header.getByRole('link', backLinkName).getAttribute('href')).toBe('/admin');
      } else {
        expect(dashboard.queryByRole('link', backLinkName)).toBeNull();
      }
    },
  );

  it('AdminPage_NativeInventory_Expect_BrowserTimezonePlaceholderWithoutServerDateGrouping', ({
    expect,
  }) => {
    // Arrange
    const window = new Window();
    // Act
    window.document.body.innerHTML = render(AdminPage, { props: { data } }).body;
    // Assert
    const document = window.document;
    const inventory = document.querySelector(
      'section[aria-labelledby="time-slot-overview-heading"]',
    );
    const bookings = document.querySelector('section#bookings');
    expect(inventory).not.toBeNull();
    expect(bookings).not.toBeNull();
    if (!inventory || !bookings) throw new Error('Expected inventory and bookings sections');
    expect(inventory.textContent).toContain('Zeitslots werden geladen');
    expect(inventory.textContent).not.toContain('ausgebucht');
    expect(inventory.textContent).not.toContain('23:45');
    expect(inventory.querySelector('h3')).toBeNull();
    expect(inventory.querySelector('li')).toBeNull();
    expect(inventory.querySelector('input[type="checkbox"]')).toBeNull();
    expect(
      inventory.compareDocumentPosition(bookings) & window.Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(window.Node.DOCUMENT_POSITION_FOLLOWING);
    const table = bookings.querySelector('[data-testid="booking-table"] table');
    expect(table).not.toBeNull();
    if (!table) throw new Error('Expected booking table');
    const searchInputs = Array.from(
      table.querySelectorAll<HTMLInputElement>('input[type="search"]'),
    );
    const searchLabels = [
      'Nach Name suchen',
      'Nach E-Mail suchen',
      'Nach Bestätigungshinweis suchen',
    ];
    expect(searchInputs).toHaveLength(searchLabels.length);
    for (const [index, label] of searchLabels.entries()) {
      const input = searchInputs[index];
      expect(input.labels).toHaveLength(1);
      expect(input.labels[0].textContent?.replace(/\s+/g, ' ').trim()).toBe(label);
      expect(input.placeholder).toBe('Suchen …');
    }
    for (const groupName of ['Planung', 'Details']) {
      const group = Array.from(table.querySelectorAll('fieldset')).find(
        (fieldset) => fieldset.querySelector('legend')?.textContent?.trim() === groupName,
      );
      expect(group).toBeDefined();
      if (!group) throw new Error(`Expected ${groupName} filter group`);
      const checkboxes = Array.from(
        group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
      );
      for (const label of ['Leer', 'Teilweise', 'Vollständig']) {
        const checkbox = checkboxes.find(
          (input) => input.labels?.[0]?.textContent?.replace(/\s+/g, ' ').trim() === label,
        );
        expect(checkbox).toBeDefined();
        if (!checkbox) throw new Error(`Expected ${label} checkbox in ${groupName}`);
        expect(checkbox.checked).toBe(true);
      }
    }
    for (const [label, href] of [
      ['Zeitslots zuweisen', '/admin/assign-slots'],
      ['E-Mails versenden', '/admin/send-emails'],
    ]) {
      const link = Array.from(document.querySelectorAll('a')).find(
        (anchor) => anchor.textContent?.replace(/\s+/g, ' ').trim() === label,
      );
      expect(link?.getAttribute('href')).toBe(href);
    }
    const overview = within(document.body as unknown as HTMLElement);
    const link = overview.getByRole('link', { name: 'Zu den Buchungen' });
    expect(link.getAttribute('href')).toBe('/admin#bookings');
    expect(overview.getByRole('region', { name: 'Buchungsübersicht' })).toBe(bookings);
    expect(overview.queryByRole('link', backLinkName)).toBeNull();
  });
});
