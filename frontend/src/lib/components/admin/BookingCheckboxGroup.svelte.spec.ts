import { page } from 'vitest/browser';
import { describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { userEvent } from '@vitest/browser/context';
import BookingCheckboxGroup from './BookingCheckboxGroup.svelte';
import type { AdminBooking } from '$lib/types/admin';

const createMockBooking = (id: string, firstName: string, lastName: string): AdminBooking => ({
  id,
  documentId: id,
  contact_person: {
    first_name: firstName,
    last_name: lastName,
    email: `${firstName.toLowerCase()}@example.com`,
  },
});

const timeSlots = ['slot-1', 'slot-2'].map((documentId) => ({
  documentId,
  start: '2026-12-06T17:00:00Z',
  end: '2026-12-06T17:30:00Z',
}));

describe('BookingCheckboxGroup', () => {
  it.each([
    [undefined, undefined, 'Straße fehlt Hausnummer fehlt, PLZ fehlt Ort fehlt', false],
    [null, null, 'Straße fehlt Hausnummer fehlt, PLZ fehlt Ort fehlt', false],
    [
      { street: ' Bachweg ', house_number: null, zip_code: ' ', place: ' Dorf ' },
      '   ',
      'Bachweg Hausnummer fehlt, PLZ fehlt Dorf',
      false,
    ],
    [
      { street: 'Bachweg', house_number: '2', zip_code: '12345', place: 'Dorf' },
      'Ring quietly',
      'Bachweg 2, 12345 Dorf',
      true,
    ],
  ])(
    'BookingCheckboxGroup_Address%jAndNotes%j_Expect_ExplicitMissingPartsAndFilledNotesCue',
    async (location, notes, expectedAddress, notesPresent) => {
      // Arrange
      const booking = {
        ...createMockBooking('doc-1', '', ''),
        location,
        additional_notes: notes,
      } as AdminBooking;
      const onAssign = vi.fn();
      const onShowDetails = vi.fn();

      // Act
      render(BookingCheckboxGroup, {
        timeSlots,
        timeZone: 'UTC',
        bookings: [booking],
        timeSlotId: 'slot-1',
        assignments: new Map(),
        loadingBookings: new Set<string>(),
        maxBookings: 1,
        canEdit: false,
        onAssign,
        onShowDetails,
        onHoverChange: vi.fn(),
      });
      await page.getByRole('button', { name: 'Details: Unbenannt', exact: true }).click();

      // Assert
      await expect.element(page.getByTestId('booking-address')).toHaveTextContent(expectedAddress);
      await expect
        .element(page.getByRole('checkbox', { name: 'Unbenannt', exact: true }))
        .toBeDisabled();
      expect(page.getByTestId('booking-notes-cue').all()).toHaveLength(notesPresent ? 1 : 0);
      expect(onShowDetails).toHaveBeenCalledExactlyOnceWith('doc-1');
      expect(onAssign).not.toHaveBeenCalled();
    },
  );

  it('shows "No bookings" message when bookings array is empty', async () => {
    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings: [],
      timeSlotId: 'slot-1',
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    await expect.element(page.getByTestId('no-bookings')).toBeInTheDocument();
    await expect.element(page.getByText('Keine Buchungen')).toBeInTheDocument();
  });

  it('renders checkbox items for each booking', async () => {
    const bookings = [
      createMockBooking('1', 'Alice', 'Smith'),
      createMockBooking('2', 'Bob', 'Jones'),
    ];

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    const items = page.getByTestId('booking-checkbox-item').all();
    expect(items).toHaveLength(2);
    await expect.element(page.getByText('Alice Smith')).toBeInTheDocument();
    await expect.element(page.getByText('Bob Jones')).toBeInTheDocument();
  });

  it('checks checkbox when booking is assigned to this slot', async () => {
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const assignments = new Map([['1', 'slot-1']]);

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments,
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    const checkbox = page.getByTestId('booking-checkbox');
    await expect.element(checkbox).toBeInTheDocument();
    expect(checkbox).toBeChecked();
  });

  it('does not check checkbox when booking is assigned to different slot', async () => {
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const assignments = new Map([['1', 'slot-2']]);

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments,
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    const checkbox = page.getByTestId('booking-checkbox');
    await expect.element(checkbox).toBeInTheDocument();
    expect(checkbox).not.toBeChecked();
  });

  it('grays out bookings assigned to different slots', async () => {
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const assignments = new Map([['1', 'slot-2']]);

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments,
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    const label = page.getByTestId('booking-checkbox-item');
    await expect.element(label).toHaveClass('text-gray-400');

    const name = page.getByText('Alice Smith');
    await expect.element(name).toHaveClass('line-through');
  });

  it('disables checkboxes when slot is at capacity', async () => {
    const bookings = [
      createMockBooking('1', 'Alice', 'Smith'),
      createMockBooking('2', 'Bob', 'Jones'),
      createMockBooking('3', 'Carol', 'White'),
      createMockBooking('4', 'Dave', 'Brown'),
    ];

    const assignments = new Map([
      ['1', 'slot-1'],
      ['2', 'slot-1'],
      ['3', 'slot-1'],
    ]);

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments,
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    const checkboxes = page.getByTestId('booking-checkbox').all();
    await expect.element(checkboxes[3]).toBeDisabled();
  });

  it('does not disable assigned checkbox even when at capacity', () => {
    const bookings = [
      createMockBooking('1', 'Alice', 'Smith'),
      createMockBooking('2', 'Bob', 'Jones'),
      createMockBooking('3', 'Carol', 'White'),
    ];

    const assignments = new Map([
      ['1', 'slot-1'],
      ['2', 'slot-1'],
      ['3', 'slot-1'],
    ]);

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments,
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    const checkboxes = page.getByTestId('booking-checkbox').all();
    for (const checkbox of checkboxes) {
      expect(checkbox).not.toBeDisabled();
    }
  });

  it('shows capacity warning when at capacity', async () => {
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const assignments = new Map([['1', 'slot-1']]);

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments,
      loadingBookings: new Set<string>(),
      maxBookings: 1,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    const warning = page.getByTestId('capacity-warning');
    await expect.element(warning).toBeInTheDocument();
    expect(warning).toHaveTextContent('Maximale Kapazität erreicht (1/1)');
  });

  it('calls onAssign with slot ID when checkbox is checked', async () => {
    const onAssign = vi.fn();
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign,
      onHoverChange: vi.fn(),
    });

    const checkbox = page.getByTestId('booking-checkbox');
    await userEvent.click(checkbox.element());

    expect(onAssign).toHaveBeenCalledWith('1', 'slot-1');
  });

  it('calls onAssign with null when checkbox is unchecked', async () => {
    const onAssign = vi.fn();
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const assignments = new Map([['1', 'slot-1']]);

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments,
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign,
      onHoverChange: vi.fn(),
    });

    const checkbox = page.getByTestId('booking-checkbox');
    await userEvent.click(checkbox.element());

    expect(onAssign).toHaveBeenCalledWith('1', null);
  });

  it('calls onHoverChange when mouse enters label', async () => {
    const onHoverChange = vi.fn();
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange,
    });

    const label = page.getByTestId('booking-checkbox-item');
    await userEvent.hover(label.element());

    expect(onHoverChange).toHaveBeenCalledWith('1');
  });

  it('calls onHoverChange with null when mouse leaves label', async () => {
    const onHoverChange = vi.fn();
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange,
    });

    const label = page.getByTestId('booking-checkbox-item');
    await userEvent.unhover(label.element());

    expect(onHoverChange).toHaveBeenCalledWith(null);
  });

  it('highlights label when booking is hovered', async () => {
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      hoveredBookingId: '1',
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    const label = page.getByTestId('booking-checkbox-item');
    await expect.element(label).toHaveClass('bg-blue-50');
  });

  it('shows loading spinner when booking is being saved', async () => {
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const loadingBookings = new Set(['1']);

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments: new Map(),
      loadingBookings,
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    const label = page.getByTestId('booking-checkbox-item');
    await expect.element(label).toHaveClass('opacity-50');

    const spinner = label.element().querySelector('svg.animate-spin');
    expect(spinner).toBeInTheDocument();
  });

  it('BookingCheckboxGroup_InFlightSave_Expect_NewerEditsRemainEnabled', async () => {
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const loadingBookings = new Set(['1']);

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      timeSlotId: 'slot-1',
      assignments: new Map(),
      loadingBookings,
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    const checkbox = page.getByTestId('booking-checkbox');
    await expect.element(checkbox).toBeInTheDocument();
    expect(checkbox).not.toBeDisabled();
  });

  it('handles booking with missing name gracefully', async () => {
    const booking: AdminBooking = {
      id: '1',
      documentId: 'doc-1',
      contact_person: {
        first_name: '',
        last_name: '',
        email: 'test@example.com',
      },
    };

    render(BookingCheckboxGroup, {
      timeSlots,
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings: [booking],
      timeSlotId: 'slot-1',
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    await expect.element(page.getByText('Unbenannt')).toBeInTheDocument();
  });
});
