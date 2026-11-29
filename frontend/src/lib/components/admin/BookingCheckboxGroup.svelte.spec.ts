import { page } from 'vitest/browser';
import { describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { userEvent } from '@vitest/browser/context';
import BookingCheckboxGroup from './BookingCheckboxGroup.svelte';
import type { AdminBooking, AssignmentInput } from '$lib/types/admin';

const schedulingProps = {
  schedulingInputs: new Map<string, AssignmentInput>(),
  onTimeEdit: vi.fn(),
  onAssignTeam: vi.fn(),
  teams: [],
  teamCounts: new Map<string, number>(),
};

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
    [null, true, true],
    ['slot-2', true, true],
    [null, false, true],
    ['slot-2', false, true],
    [null, true, false],
    ['slot-2', true, false],
  ] as const)(
    'BookingCheckboxGroup_RemoveFrom%sEditable%sCatalogAvailable%s_Expect_RemovalOnlySupplementaryOrCapacitySafeChoice',
    async (sourceSlotId, canEdit, catalogAvailable) => {
      // Arrange
      const team = { documentId: 'team-a', name: 'North', date: '2026-12-07' };
      const booking = createMockBooking('1', 'Alice', 'Smith');
      booking.confirmation = {
        id: 'confirmation-1',
        assigned_time_slot: timeSlots[0],
        assigned_team: team,
        assigned_time_slot_overwrite: '2026-12-07T18:45:00.000Z',
        confirmation_sent: true,
      };
      const onAssignTeam = vi.fn();
      render(BookingCheckboxGroup, {
        ...schedulingProps,
        bookings: [booking],
        timeSlotId: sourceSlotId,
        timeSlots,
        timeZone: 'UTC',
        teams: catalogAvailable ? [team] : null,
        teamCounts: new Map([['team-a', 1]]),
        assignments: new Map([
          ['1', 'slot-1'],
          ['2', 'slot-2'],
        ]),
        loadingBookings: new Set<string>(),
        maxBookings: 1,
        canEdit,
        onAssign: vi.fn(),
        onAssignTeam,
        onShowDetails: vi.fn(),
        onHoverChange: vi.fn(),
      });
      const select = page.getByRole('combobox', { name: 'Team: Alice Smith', exact: true });
      const element = select.element() as HTMLSelectElement;
      const remove = element.querySelector<HTMLOptionElement>('option[data-remove-team]')!;

      // Assert
      expect(remove.textContent).toContain('Termin und Zeitslot bleiben erhalten');
      if (canEdit) await expect.element(select).toBeEnabled();
      else await expect.element(select).toBeDisabled();
      await expect
        .element(page.getByTestId('effective-appointment'))
        .toHaveTextContent('07.12.2026 um 18:45');
      if (sourceSlotId === null) {
        expect(element.options).toHaveLength(2);
        await expect.element(select).toHaveValue(team.documentId);
      } else {
        await expect.element(page.getByRole('checkbox')).toBeDisabled();
      }
      if (sourceSlotId === null || !catalogAvailable) {
        expect(element.querySelectorAll('optgroup')).toHaveLength(0);
      }
      expect(
        element.querySelector<HTMLOptionElement>(`option[value="${team.documentId}"]`)!.disabled,
      ).toBe(true);
      await expect
        .element(page.getByTestId('effective-appointment'))
        .toHaveTextContent('Team: North');

      // Act
      element.selectedIndex = remove.index;
      element.dispatchEvent(new Event('change', { bubbles: true }));

      // Assert
      if (canEdit) expect(onAssignTeam).toHaveBeenCalledExactlyOnceWith('1', sourceSlotId, null);
      else expect(onAssignTeam).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['approval', 'slot-1', true, false],
    ['saving', 'slot-1', true, false],
    ['failed', 'slot-1', true, false],
    ['refreshing', 'slot-1', true, false],
    ['retry-approval', 'slot-1', true, false],
    ['input', 'slot-1', true, true],
    ['input', 'slot-2', true, false],
    ['saving', 'slot-1', false, false],
  ] as const)(
    'BookingCheckboxGroup_%sFrom%sWithSavedOverride%s_Expect_BookingScopedLocksAndSavedAppointment',
    async (phase, sourceSlotId, savedOverride, timeEditable) => {
      // Arrange
      const slots = [
        timeSlots[0],
        {
          ...timeSlots[1],
          start: '2026-12-08T20:00:00Z',
          end: '2026-12-08T20:30:00Z',
        },
      ];
      const bookings: AdminBooking[] = [
        createMockBooking('1', 'Alice', 'Smith'),
        createMockBooking('2', 'Bob', 'Jones'),
      ].map((booking) => ({
        ...booking,
        confirmation: {
          id: `confirmation-${booking.documentId}`,
          confirmation_sent: false,
          assigned_time_slot: slots[0],
          assigned_team: { documentId: 'team-a', name: 'North', date: '2026-12-06' },
          assigned_time_slot_overwrite:
            savedOverride && booking.documentId === '1' ? '2026-12-07T18:45:00Z' : null,
        },
      }));
      const onAssign = vi.fn();
      const onTimeEdit = vi.fn();
      const onAssignTeam = vi.fn();

      // Act
      render(BookingCheckboxGroup, {
        timeSlots: slots,
        timeZone: 'UTC',
        bookings,
        timeSlotId: 'slot-1',
        assignments: new Map([
          ['1', 'slot-2'],
          ['2', 'slot-1'],
        ]),
        schedulingInputs: new Map<string, AssignmentInput>([
          [
            '1',
            {
              phase,
              sourceSlotId,
              timeValue: '19:15',
              patch: { assigned_time_slot_overwrite: '2026-12-07T19:15:00Z' },
            },
          ],
        ]),
        loadingBookings: new Set<string>(),
        maxBookings: 3,
        canEdit: true,
        onAssign,
        onTimeEdit,
        onAssignTeam,
        teams: [{ documentId: 'team-a', name: 'North', date: '2026-12-06' }],
        teamCounts: new Map<string, number>(),
        onShowDetails: vi.fn(),
        onHoverChange: vi.fn(),
      });

      // Assert
      const alice = page.getByRole('group', { name: 'Alice Smith', exact: true });
      const checkbox = alice.getByRole('checkbox');
      const chooser = alice.getByRole('combobox', { name: 'Zeitslot: Alice Smith', exact: true });
      const time = alice.getByLabelText('Geplante Uhrzeit: Alice Smith', { exact: true });
      await expect.element(checkbox).toBeDisabled();
      await expect.element(chooser).toBeDisabled();
      await expect
        .element(alice.getByRole('combobox', { name: 'Team: Alice Smith', exact: true }))
        .toBeDisabled();
      await expect.element(time).toHaveValue('19:15');
      if (timeEditable) {
        await expect.element(time).not.toBeDisabled();
      } else {
        await expect.element(time).toBeDisabled();
      }
      await expect
        .element(alice.getByTestId('effective-appointment'))
        .toHaveTextContent(
          savedOverride
            ? 'Termin: Montag 07.12.2026 um 18:45 Uhr'
            : 'Termin: Sonntag 06.12.2026 um 17:00 Uhr',
        );
      if (savedOverride) {
        await expect
          .element(alice.getByTestId('original-slot-reference'))
          .toHaveTextContent(/Ursprünglicher Zeitslot:.*06\.12\.2026.*17:00/);
      } else {
        expect(alice.getByTestId('original-slot-reference').all()).toHaveLength(0);
      }
      expect(alice.getByText('Nicht gespeichert', { exact: true }).all()).toHaveLength(
        phase === 'approval' ? 0 : 1,
      );
      const bob = page.getByRole('group', { name: 'Bob Jones', exact: true });
      await expect.element(bob.getByRole('checkbox')).not.toBeDisabled();
      await expect
        .element(bob.getByRole('combobox', { name: 'Zeitslot: Bob Jones', exact: true }))
        .not.toBeDisabled();
      await expect
        .element(bob.getByLabelText('Geplante Uhrzeit: Bob Jones', { exact: true }))
        .not.toBeDisabled();

      // Act
      const checkboxElement = checkbox.element() as HTMLInputElement;
      checkboxElement.checked = true;
      checkboxElement.dispatchEvent(new Event('change', { bubbles: true }));
      const chooserElement = chooser.element() as HTMLSelectElement;
      chooserElement.value = 'slot-1';
      chooserElement.dispatchEvent(new Event('change', { bubbles: true }));
      const teamSelect = alice
        .getByRole('combobox', { name: 'Team: Alice Smith', exact: true })
        .element() as HTMLSelectElement;
      teamSelect.value = 'team-a';
      teamSelect.dispatchEvent(new Event('change', { bubbles: true }));
      teamSelect.selectedIndex = teamSelect.querySelector<HTMLOptionElement>(
        'option[data-remove-team]',
      )!.index;
      teamSelect.dispatchEvent(new Event('change', { bubbles: true }));

      // Assert
      expect(onAssign).not.toHaveBeenCalled();
      expect(onAssignTeam).not.toHaveBeenCalled();
      await expect.element(checkbox).not.toBeChecked();
      await expect.element(chooser).toHaveValue('slot-2');

      // Act
      await bob.getByRole('checkbox').click();
      if (timeEditable) {
        const timeElement = time.element() as HTMLInputElement;
        timeElement.value = '19:20';
        timeElement.dispatchEvent(new Event('input', { bubbles: true }));
        timeElement.dispatchEvent(new Event('change', { bubbles: true }));
      }

      // Assert
      expect(onAssign).toHaveBeenCalledExactlyOnceWith('2', null);
      if (timeEditable) {
        expect(onTimeEdit.mock.calls).toEqual([
          ['1', '19:20', 'slot-1', false],
          ['1', '19:20', 'slot-1', true],
        ]);
      } else {
        expect(onTimeEdit).not.toHaveBeenCalled();
      }
    },
  );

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
        ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
      ...schedulingProps,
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
