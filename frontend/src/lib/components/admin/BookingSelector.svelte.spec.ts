import { page, userEvent } from 'vitest/browser';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import BookingSelector from './BookingSelector.svelte';
import type { AdminBooking } from '$lib/types/admin';
import { formatAdminDateTimeRange } from '$lib/utils/dateFormat';

describe('BookingSelector', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const mockBookings: AdminBooking[] = [
    {
      id: '1',
      documentId: 'booking-1',
      contact_person: {
        first_name: 'John',
        last_name: 'Doe',
        email: 'john@example.com',
      },
      confirmation: {
        id: 'conf-1',
        assigned_time_slot: {
          id: 'slot-1',
          documentId: 'slot-1',
          start: '2024-12-05T19:30:00+01:00',
          end: '2024-12-05T20:00:00+01:00',
        },
        confirmation_sent: false,
      },
    },
    {
      id: '2',
      documentId: 'booking-2',
      contact_person: {
        first_name: 'Jane',
        last_name: 'Smith',
        email: 'jane@example.com',
      },
      confirmation: {
        id: 'conf-2',
        assigned_time_slot: {
          id: 'slot-2',
          documentId: 'slot-2',
          start: '2024-12-06T18:00:00+01:00',
          end: '2024-12-06T18:30:00+01:00',
        },
        confirmation_sent: true,
      },
    },
    {
      id: '3',
      documentId: 'booking-3',
      contact_person: {
        first_name: 'Bob',
        last_name: 'Johnson',
        email: 'bob@example.com',
      },
      time_slots: [
        {
          id: 'slot-3',
          documentId: 'slot-3',
          start: '2024-12-07T17:00:00+01:00',
          end: '2024-12-07T17:30:00+01:00',
        },
      ],
    },
  ];

  describe('rendering', () => {
    it.each([320, 1024])(
      'BookingSelector_VisibleBookingsAt%ipx_Expect_ContactNamesVisible',
      async (width_px) => {
        // Arrange
        const originalWidth_px = window.innerWidth;
        const height_px = window.innerHeight;
        const longSurname = 'Donaudampfschifffahrtsgesellschaftskapitän';
        const bookings = [
          {
            ...mockBookings[0],
            contact_person: { ...mockBookings[0].contact_person, last_name: longSurname },
          },
          ...mockBookings.slice(1),
        ];
        await page.viewport(width_px, height_px);

        try {
          // Act
          render(BookingSelector, {
            focusBookingId: null,
            maxTimeSlots: 3,
            bookings,
            visibleBookings: bookings,
            totalBookings: bookings.length,
          });

          // Assert
          for (const name of [`John ${longSurname}`, 'Jane Smith', 'Bob Johnson']) {
            const label = page.getByText(name, { exact: true });
            await expect.element(label).toBeVisible();
            const { scrollWidth: scrollWidth_px, clientWidth: clientWidth_px } = label.element();
            expect(scrollWidth_px).toBeLessThanOrEqual(clientWidth_px);
          }
        } finally {
          await page.viewport(originalWidth_px, height_px);
        }
      },
    );

    it('BookingSelector_VisibleBookings_Expect_EmailAddresses', async () => {
      // Arrange
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      // Assert
      await expect.element(page.getByText('john@example.com')).toBeInTheDocument();
      await expect.element(page.getByText('jane@example.com')).toBeInTheDocument();
    });

    it('BookingSelector_NoBookings_Expect_EmptyState', async () => {
      // Arrange
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: [],
        visibleBookings: [],
        totalBookings: 0,
      });

      // Assert
      await expect.element(page.getByText('Keine Buchungen gefunden')).toBeInTheDocument();
    });
  });

  describe('selection counter', () => {
    it('BookingSelector_InitialSelection_Expect_ZeroSelected', async () => {
      // Arrange
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      // Assert
      await expect.element(page.getByText(/0.*ausgewählt/)).toBeInTheDocument();
    });

    it('BookingSelector_CheckboxSelected_Expect_SelectedCounterUpdated', async () => {
      // Arrange
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      const checkbox_0 = page.getByRole('checkbox').first();
      await expect.element(checkbox_0).toBeInTheDocument();
      // Act
      await userEvent.click(checkbox_0.element());

      // Assert
      await expect.element(page.getByText(/1.*ausgewählt/)).toBeInTheDocument();
    });

    it('BookingSelector_AssignedBookingSelected_Expect_AssignedCounterUpdated', async () => {
      // Arrange
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      const checkbox_0 = page.getByRole('checkbox').first();
      await expect.element(checkbox_0).toBeInTheDocument();
      // Act
      await userEvent.click(checkbox_0.element()); // booking-1 has assigned slot
      // Assert
      await expect.element(page.getByText(/1 zugewiesen/)).toBeInTheDocument();
    });

    it('BookingSelector_VisiblePreferences_Expect_PreferenceCounter', async () => {
      // Arrange
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      // Only booking-3 has preferences; assigned slots do not count.
      // Assert
      await expect.element(page.getByText(/1 mit Zeitslots/)).toBeInTheDocument();
    });

    it('BookingSelector_FilteredInventory_Expect_UnfilteredTotalCounter', async () => {
      // Arrange
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings.slice(0, 2),
        totalBookings: 5,
      });

      // Assert
      await expect.element(page.getByText(/5 gesamt/)).toBeInTheDocument();
    });
  });

  describe('selection interaction', () => {
    it('BookingSelector_CheckboxClickedTwice_Expect_SelectedThenDeselected', async () => {
      // Arrange
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      const checkbox_0 = page.getByRole('checkbox').first();
      await expect.element(checkbox_0).toBeInTheDocument();
      // Act
      await userEvent.click(checkbox_0.element());
      // Assert
      await expect.element(checkbox_0).toBeChecked();

      // Act
      await userEvent.click(checkbox_0.element());
      // Assert
      await expect.element(checkbox_0).not.toBeChecked();
    });

    it('BookingSelector_SelectAllVisible_Expect_OnlyEligibleVisibleBookingsSelected', async () => {
      // Arrange
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings.slice(0, 2),
        totalBookings: mockBookings.length,
      });

      const selectAllButton = page.getByText('Alle sichtbaren auswählen');
      // Act
      await userEvent.click(selectAllButton.element());

      // Assert
      await expect.element(page.getByText(/1.*ausgewählt/)).toBeInTheDocument();
      const checkboxes = page.getByRole('checkbox').all();
      await expect.element(checkboxes[0]).toBeChecked();
      await expect.element(checkboxes[1]).toBeDisabled();
      await expect.element(checkboxes[1]).not.toBeChecked();
    });

    it('BookingSelector_ClearSelection_Expect_ZeroSelected', async () => {
      // Arrange
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      const selectAllButton = page.getByText('Alle sichtbaren auswählen');
      await userEvent.click(selectAllButton.element());

      const clearButton = page.getByText('Auswahl aufheben');
      // Act
      await userEvent.click(clearButton.element());

      // Assert
      await expect.element(page.getByText(/0.*ausgewählt/)).toBeInTheDocument();
    });

    it('BookingSelector_NoVisibleBookings_Expect_SelectAllDisabled', async () => {
      // Arrange
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: [],
        visibleBookings: [],
        totalBookings: 0,
      });

      const selectAllButton = page.getByText('Alle sichtbaren auswählen');
      // Assert
      await expect.element(selectAllButton).toBeDisabled();
    });

    it('BookingSelector_NoSelection_Expect_ClearDisabled', async () => {
      // Arrange
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      const clearButton = page.getByText('Auswahl aufheben');
      // Assert
      await expect.element(clearButton).toBeDisabled();
    });
  });

  describe('confirmation_sent handling', () => {
    it('BookingSelector_SentBooking_Expect_CheckboxDisabled', async () => {
      // Arrange
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      const checkboxes = page.getByRole('checkbox').all();
      // Assert
      await expect.element(checkboxes[1]).toBeDisabled(); // booking-2 has confirmation_sent = true
    });

    it('BookingSelector_SentBooking_Expect_SentStatus', async () => {
      // Arrange
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      // Assert
      await expect.element(page.getByText('Bereits gesendet')).toBeInTheDocument();
    });

    it('BookingSelector_AssignedUnsentBooking_Expect_ReadyStatus', async () => {
      // Arrange
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      const readyTexts = page.getByText('Bereit zum Senden').all();
      // Assert
      expect(readyTexts.length).toBeGreaterThan(0);
    });

    it('BookingSelector_UnassignedBooking_Expect_NoSlotStatus', async () => {
      // Arrange
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      // Assert
      await expect.element(page.getByText('Kein Zeitslot zugewiesen')).toBeInTheDocument();
    });
  });

  describe('visual feedback', () => {
    it('BookingSelector_BookingSelected_Expect_Highlighted', async () => {
      // Arrange
      const { container } = render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      const checkboxes = page.getByRole('checkbox').all();
      // Act
      await userEvent.click(checkboxes[0].element());

      // Assert
      const selectedItem = container.querySelector('.bg-blue-50');
      expect(selectedItem).toBeInTheDocument();
    });

    it('BookingSelector_SentBooking_Expect_ReducedOpacity', () => {
      // Arrange
      // Act
      const { container } = render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      const disabledItem = container.querySelector('.opacity-60');
      // Assert
      expect(disabledItem).toBeInTheDocument();
    });

    it('BookingSelector_AssignedSlot_Expect_FormattedInBrowserTimeZone', async () => {
      // Arrange
      const timeZone = 'Asia/Tokyo';
      const dateTimeFormatter = Intl.DateTimeFormat;
      vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
        return new dateTimeFormatter(locales, { timeZone, ...options });
      });
      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      // Assert
      // Check for German formatted date
      await expect
        .element(page.getByText('06.12.2024 03:30 - 04:00 Uhr', { exact: true }))
        .toBeInTheDocument();
    });

    it('BookingSelector_AssignmentOverride_Expect_OverrideDisplayed', async () => {
      // Arrange
      const options = Intl.DateTimeFormat().resolvedOptions();
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
        ...options,
        timeZone: 'Europe/Berlin',
      });
      const bookingsWithOverwrite = [
        {
          ...mockBookings[0],
          confirmation: {
            ...mockBookings[0].confirmation!,
            assigned_time_slot_overwrite: '2024-12-06T18:30:00.000Z',
          },
        },
      ];

      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: bookingsWithOverwrite,
        visibleBookings: bookingsWithOverwrite,
        totalBookings: 1,
      });

      // Assert
      await expect
        .element(page.getByText('06.12.2024 19:30 Uhr', { exact: true }))
        .toBeInTheDocument();
      await expect.element(page.getByText('2024-12-06T18:30:00.000Z')).not.toBeInTheDocument();
    });

    it.each(['', 'Freitag 19:30 Uhr'])(
      'BookingSelector_MalformedOverride_%s_Expect_ActionableErrorWithoutRawValueOrSlotFallback',
      async (overwrite) => {
        // Arrange
        const booking = {
          ...mockBookings[0],
          confirmation: {
            ...mockBookings[0].confirmation!,
            assigned_time_slot_overwrite: overwrite,
          },
        };
        const slot = booking.confirmation.assigned_time_slot!;
        const slotLabel = formatAdminDateTimeRange(
          slot.start,
          slot.end,
          Intl.DateTimeFormat().resolvedOptions().timeZone,
        );

        // Act
        render(BookingSelector, {
          focusBookingId: null,
          maxTimeSlots: 3,
          bookings: [booking],
          visibleBookings: [booking],
          totalBookings: 1,
        });

        // Assert
        await expect
          .element(page.getByRole('alert'))
          .toHaveTextContent(
            'Ungültiger Besuchstermin. Bitte unter Anpassungen neu auswählen oder löschen.',
          );
        await expect.element(page.getByText(slotLabel, { exact: true })).not.toBeInTheDocument();
        if (overwrite)
          await expect.element(page.getByText(overwrite, { exact: true })).not.toBeInTheDocument();
      },
    );
  });

  describe('edge cases', () => {
    it('BookingSelector_ConfiguredPreferenceCount_Expect_StatusUsesCurrentThreshold', async () => {
      // Arrange
      const booking: AdminBooking = {
        ...mockBookings[2],
        present_location: 'Hallway',
        contact_person: { ...mockBookings[2].contact_person, phone_number: '123456789' },
        location: { street: 'Main Street', house_number: '1', zip_code: '12345', place: 'City' },
        children: [
          { id: 'child-1', name: 'Child', identification_trait: 'Trait', speech: 'Speech' },
        ],
      };
      const { rerender } = render(BookingSelector, {
        focusBookingId: null,
        bookings: [booking],
        visibleBookings: [booking],
        totalBookings: 1,
        maxTimeSlots: 1,
      });
      await expect.element(page.getByTestId('status-badge')).toHaveTextContent('Vollständig');

      // Act
      await rerender({ maxTimeSlots: 2 });

      // Assert
      await expect.element(page.getByTestId('status-badge')).toHaveTextContent('Unvollständig');
    });

    it('BookingSelector_OptionalInventoryOmitted_Expect_EmptyListAndZeroCounters', async () => {
      // Arrange
      render(BookingSelector, { focusBookingId: null, totalBookings: 0, maxTimeSlots: 3 });

      // Act
      const selectAll = page.getByRole('button', { name: 'Alle sichtbaren auswählen' });

      // Assert
      await expect.element(page.getByText('Keine Buchungen gefunden')).toBeInTheDocument();
      await expect.element(page.getByText(/0 mit Zeitslots/)).toBeInTheDocument();
      await expect.element(selectAll).toBeDisabled();
    });

    it('BookingSelector_IndependentRoots_Expect_SelectionChangesStayLocal', async () => {
      // Arrange
      const props = {
        focusBookingId: null,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
        maxTimeSlots: 3,
      };
      const first = render(BookingSelector, props);
      const second = render(BookingSelector, props);
      const firstCheckbox = first.locator.getByRole('checkbox').first();
      const secondCheckbox = second.locator.getByRole('checkbox').first();

      // Act
      await firstCheckbox.click();

      // Assert
      await expect.element(firstCheckbox).toBeChecked();
      await expect.element(secondCheckbox).not.toBeChecked();
      await expect.element(first.locator.getByText(/1.*ausgewählt/)).toBeInTheDocument();
      await expect.element(second.locator.getByText(/0.*ausgewählt/)).toBeInTheDocument();
    });

    it('BookingSelector_NoPreferences_Expect_ZeroPreferenceCounter', async () => {
      // Arrange
      const bookingsWithoutTimeSlots: AdminBooking[] = [
        {
          id: '1',
          documentId: 'booking-1',
          contact_person: {
            first_name: 'Test',
            last_name: 'User',
            email: 'test@example.com',
          },
        },
      ];

      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: bookingsWithoutTimeSlots,
        visibleBookings: bookingsWithoutTimeSlots,
        totalBookings: 1,
      });

      // Assert
      await expect.element(page.getByText(/0 mit Zeitslots/)).toBeInTheDocument();
    });

    it('BookingSelector_VariedContactNames_Expect_FullNamesDisplayed', async () => {
      // Arrange
      const variedBookings: AdminBooking[] = [
        {
          id: '1',
          documentId: 'booking-1',
          contact_person: {
            first_name: 'A',
            last_name: 'B',
            email: 'ab@example.com',
          },
        },
        {
          id: '2',
          documentId: 'booking-2',
          contact_person: {
            first_name: 'Very Long First Name',
            last_name: 'Very Long Last Name',
            email: 'long@example.com',
          },
        },
      ];

      // Act
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: variedBookings,
        visibleBookings: variedBookings,
        totalBookings: 2,
      });

      // Assert
      await expect.element(page.getByText('A B')).toBeInTheDocument();
      await expect
        .element(page.getByText('Very Long First Name Very Long Last Name'))
        .toBeInTheDocument();
    });

    it('BookingSelector_AssignedSelection_Expect_AssignedCounter', async () => {
      // Arrange
      render(BookingSelector, {
        focusBookingId: null,
        maxTimeSlots: 3,
        bookings: mockBookings,
        visibleBookings: mockBookings,
        totalBookings: mockBookings.length,
      });

      const checkbox_0 = page.getByRole('checkbox').first();
      // Act
      await userEvent.click(checkbox_0.element()); // booking-1 with assigned slot

      // Assert
      await expect.element(page.getByText(/1 zugewiesen/)).toBeInTheDocument();
    });
  });
});
