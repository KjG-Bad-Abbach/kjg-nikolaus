import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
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
        usesDefaultTemplates: false,
      },
      inventoryError: null,
    };
    // Act
    const html = render(AdminPage, { props: { data } }).body;
    // Assert
    expect(html).toContain('Zeitslots werden geladen');
    expect(html).not.toContain('ausgebucht');
    expect(html).not.toContain('23:45');
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain('data-testid="search-input"');
    expect(html).toContain('data-testid="status-filter"');
    expect(html).toContain('data-testid="booking-table"');
    expect(html.indexOf('time-slot-overview-heading')).toBeLessThan(html.indexOf('id="bookings"'));
    expect(html).toContain('Zu den Buchungen');
    expect(html).toContain('Zeitslots zuweisen');
    expect(html).toContain('E-Mails versenden');
  });
});
