import process from 'node:process';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import BookingTable from './BookingTable.svelte';
import type { AdminBooking } from '$lib/types/admin';
import { createBookingFilters, createBookingSortOrder } from '$lib/utils/adminOverview';

describe('BookingTable SSR', () => {
  it('BookingTable_UTCServer_Expect_NeutralAssignedSlotUntilBrowserZoneIsKnown', () => {
    // Arrange
    const previousTimeZone = process.env.TZ;
    process.env.TZ = 'UTC';
    const format = vi.spyOn(Date.prototype, 'toLocaleString');
    const booking: AdminBooking = {
      id: 'booking',
      documentId: 'booking',
      contact_person: { first_name: 'John', last_name: 'Doe', email: 'john@example.com' },
      confirmation: {
        id: 'confirmation',
        confirmation_sent: true,
        assigned_time_slot: {
          documentId: 'slot',
          start: '2026-12-05T23:30:00Z',
          end: '2026-12-06T00:00:00Z',
        },
      },
    };

    try {
      // Act
      const result = render(BookingTable, {
        props: {
          bookings: [booking],
          routePlanningDeadline: '2026-12-01T18:00:00Z',
          finalDeadline: '2026-12-03T18:00:00Z',
          filters: createBookingFilters(),
          searches: { name: '', email: '', hint: '' },
          sortOrder: createBookingSortOrder(),
          resetFilters: vi.fn(),
          onOpenDetails: vi.fn(),
        },
      });

      // Assert
      expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('UTC');
      expect(result.body).toMatch(/data-testid="assigned-slot">\s*<\/span>/);
      expect(result.body).not.toContain('5.12.2026');
      expect(result.body).not.toContain('6.12.2026');
      const row = result.body.match(/<tr\b[^>]*data-testid="booking-row"[^>]*>[\s\S]*?<\/tr>/)?.[0];
      expect(row).toBeDefined();
      expect(row).not.toContain('Nicht zugewiesen');
      expect(format).not.toHaveBeenCalled();
      expect(result.body).toContain('Familienbearbeitungsphase unbekannt');
      expect(result.body).not.toMatch(/<th\b[^>]*>.*?Familienbearbeitung geschlossen/);
      expect(result.body).not.toContain('data-phase="active"');
      expect(result.body).not.toContain('data-phase="closed"');
    } finally {
      if (previousTimeZone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimeZone;
      format.mockRestore();
    }
  });
});
