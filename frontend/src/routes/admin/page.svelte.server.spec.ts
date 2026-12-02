import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { Window, type HTMLInputElement } from 'happy-dom';
import AdminPage from './+page.svelte';

describe('AdminPage SSR', () => {
  it('AdminPage_NativeInventory_Expect_BrowserTimezonePlaceholderWithoutServerDateGrouping', () => {
    // Arrange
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
    // Act
    const html = render(AdminPage, { props: { data } }).body;
    // Assert
    const window = new Window();
    window.document.body.innerHTML = html;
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
    expect(searchInputs).toHaveLength(2);
    for (const [index, label] of ['Nach Name suchen', 'Nach E-Mail suchen'].entries()) {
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
      ['Zu den Buchungen', '/admin#bookings'],
      ['Zeitslots zuweisen', '/admin/assign-slots'],
      ['E-Mails versenden', '/admin/send-emails'],
    ]) {
      const link = Array.from(document.querySelectorAll('a')).find(
        (anchor) => anchor.textContent?.replace(/\s+/g, ' ').trim() === label,
      );
      expect(link?.getAttribute('href')).toBe(href);
    }
  });
});
