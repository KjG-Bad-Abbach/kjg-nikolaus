import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import TimeSlotGrid from './TimeSlotGrid.svelte';
import type { AdminBooking, AssignmentInput, TeamInput, TimeSlot } from '$lib/types/admin';

const schedulingProps = {
  schedulingInputs: new Map<string, AssignmentInput>(),
  onTimeEdit: vi.fn(),
  onAssignTeam: vi.fn(),
  teams: [],
  teamInputs: new Map<string, TeamInput>(),
  canEditTeams: true,
  onCreateTeam: vi.fn(),
  onTeamName: vi.fn(),
  onDeleteTeam: vi.fn(),
  onRetryTeam: vi.fn(),
  onRestoreTeam: vi.fn(),
};

const dateTimeFormatter = Intl.DateTimeFormat;

function useBrowserTimeZone(timeZone: string): void {
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
    return new dateTimeFormatter(locales, { timeZone, ...options });
  });
}

const createMockTimeSlot = (id: string, start: string, end: string): TimeSlot => ({
  id,
  documentId: id,
  start,
  end,
});

const createMockBooking = (
  id: string,
  firstName: string,
  lastName: string,
  timeSlotIds: string[],
): AdminBooking => ({
  id,
  documentId: id,
  contact_person: {
    first_name: firstName,
    last_name: lastName,
    email: `${firstName.toLowerCase()}@example.com`,
  },
  time_slots: timeSlotIds.map((slotId) =>
    createMockTimeSlot(slotId, '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
  ),
});

describe('TimeSlotGrid', () => {
  it('TimeSlotGrid_SavedTeamRoutes_Expect_IndependentCollapsedReadOnlyVisitsAndEmptyOnlyDeletion', async () => {
    // Arrange
    const slots = [
      createMockTimeSlot('slot-1', '2026-12-06T18:00:00Z', '2026-12-06T18:30:00Z'),
      createMockTimeSlot('slot-2', '2026-12-06T19:00:00Z', '2026-12-06T19:30:00Z'),
    ];
    const teams = [
      { documentId: 'team-north', name: 'North', date: '2026-12-06' },
      { documentId: 'team-south', name: 'South', date: '2026-12-07' },
      { documentId: 'team-empty', name: 'Empty', date: '2026-12-07' },
    ];
    const bookings = [
      {
        ...createMockBooking('preferred', 'Alex', 'Family', ['slot-1', 'slot-2']),
        location: { street: 'Bachweg', house_number: '12a', zip_code: '12345', place: 'Aachen' },
        confirmation: {
          id: 'confirmation-preferred',
          assigned_time_slot: slots[0],
          assigned_team: teams[0],
          confirmation_sent: false,
        },
      },
      {
        ...createMockBooking('optional', 'Optional', 'Family', []),
        location: { street: 'Amselweg', house_number: '3', zip_code: '54321', place: 'Bonn' },
        confirmation: {
          id: 'confirmation-optional',
          assigned_time_slot: slots[1],
          assigned_team: teams[0],
          assigned_time_slot_overwrite: '2026-12-07T17:15:00Z',
          confirmation_sent: false,
        },
      },
      {
        ...createMockBooking('south', '', '', []),
        confirmation: {
          id: 'confirmation-south',
          assigned_time_slot: slots[0],
          assigned_team: teams[1],
          assigned_time_slot_overwrite: '2026-12-07T16:00:00Z',
          confirmation_sent: false,
        },
      },
    ];
    const onShowDetails = vi.fn();
    const onDeleteTeam = vi.fn();
    const view = render(TimeSlotGrid, {
      ...schedulingProps,
      timeSlots: slots,
      teams,
      bookings,
      assignments: new Map(
        bookings.map((booking) => [
          booking.documentId,
          booking.confirmation.assigned_time_slot.documentId,
        ]),
      ),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      canEdit: false,
      onAssign: vi.fn(),
      onShowDetails,
      onDeleteTeam,
    });
    const cards = teams.map((_, index) => page.getByTestId('team-card').nth(index));
    const north = cards[0].getByTestId('team-route');
    const south = cards[1].getByTestId('team-route');
    const empty = cards[2].getByTestId('team-route');

    // Assert
    for (const route of [north, south, empty]) {
      expect(route.element().tagName).toBe('DETAILS');
      await expect.element(route).not.toHaveAttribute('open');
    }
    await expect.element(north).toHaveAttribute('aria-label', 'Route: North');
    await expect.element(north.getByText('Besuche: 2', { exact: true })).toBeVisible();
    await expect.element(south.getByText('Besuche: 1', { exact: true })).toBeVisible();
    await expect.element(empty.getByText('Besuche: 0', { exact: true })).toBeVisible();
    await expect
      .element(cards[0].getByRole('button', { name: 'Team löschen: North' }))
      .toBeDisabled();
    await expect.element(cards[0]).toHaveTextContent('Nur leere Teams können gelöscht werden.');
    await expect
      .element(cards[2].getByRole('button', { name: 'Team löschen: Empty' }))
      .toBeEnabled();

    // Act
    await north.getByText('Besuche: 2', { exact: true }).click();
    await south.getByText('Besuche: 1', { exact: true }).click();

    // Assert
    await expect.element(north).toHaveAttribute('open');
    await expect.element(south).toHaveAttribute('open');
    const visits = north.getByTestId('team-route-visit').all();
    expect(visits.map((visit) => visit.element().getAttribute('data-route-booking-id'))).toEqual([
      'preferred',
      'optional',
    ]);
    expect(north.element().querySelector('[data-booking-id],input,select')).toBeNull();
    await expect.element(visits[0]).toHaveTextContent('Alex Family');
    await expect.element(visits[0]).toHaveTextContent('Sonntag 06.12.2026 um 18:00 Uhr');
    await expect.element(visits[0]).toHaveTextContent('Bachweg 12a, 12345 Aachen');
    await expect.element(visits[1]).toHaveTextContent('Montag 07.12.2026 um 17:15 Uhr');
    await expect.element(visits[1]).toHaveTextContent('Abweichung vom Teamtag 2026-12-06');
    await expect.element(visits[1]).toHaveTextContent('Amselweg 3, 54321 Bonn');
    expect(south.getByTestId('team-route-visit').all()).toHaveLength(1);
    await expect.element(south).toHaveTextContent('Unbenannt');
    await expect
      .element(south)
      .toHaveTextContent('Straße fehlt Hausnummer fehlt, PLZ fehlt Ort fehlt');

    // Act
    await visits[1].getByRole('button', { name: 'Details: Optional Family', exact: true }).click();
    await cards[2].getByRole('button', { name: 'Team löschen: Empty' }).click();

    // Assert
    expect(onShowDetails).toHaveBeenCalledExactlyOnceWith('optional');
    expect(onDeleteTeam).toHaveBeenCalledExactlyOnceWith('team-empty');

    for (const operation of ['delete', 'rename'] as const) {
      // Act
      await view.rerender({
        teamInputs: new Map([
          [teams[0].documentId, { ...teams[0], operation, phase: 'failed', error: 'Retry failed' }],
        ]),
      });

      // Assert
      const retry = cards[0].getByRole('button', { name: 'Erneut versuchen', exact: true });
      if (operation === 'delete') await expect.element(retry).toBeDisabled();
      else await expect.element(retry).toBeEnabled();
    }
  });

  it('TimeSlotGrid_TeamSelection_Expect_ChronologicalNativeGroupsUniqueSavedCountsAndRowIdentity', async () => {
    // Arrange
    useBrowserTimeZone('America/Los_Angeles');
    const slots = [
      createMockTimeSlot('slot-1', '2026-12-06T01:00:00Z', '2026-12-06T01:30:00Z'),
      createMockTimeSlot('slot-2', '2026-12-06T02:00:00Z', '2026-12-06T02:30:00Z'),
    ];
    const teams = [
      { documentId: 'team-later', name: 'Later', date: '2026-12-07' },
      { documentId: 'team-first', name: 'First', date: '2026-12-06' },
    ];
    const assigned = createMockBooking('booking-1', 'Alice', 'Family', ['slot-1', 'slot-2']);
    assigned.confirmation = {
      id: 'confirmation-1',
      assigned_time_slot: slots[0],
      assigned_team: teams[0],
      confirmation_sent: false,
    };
    const optional = createMockBooking('booking-optional', 'Optional', 'Family', []);
    optional.confirmation = {
      ...assigned.confirmation,
      id: 'confirmation-optional',
      assigned_time_slot: slots[1],
    };
    const onAssignTeam = vi.fn();
    render(TimeSlotGrid, {
      ...schedulingProps,
      timeSlots: slots,
      teams,
      bookings: [assigned, optional],
      assignments: new Map([
        ['booking-1', 'slot-1'],
        ['booking-optional', 'slot-2'],
      ]),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      canEdit: true,
      onAssign: vi.fn(),
      onAssignTeam,
      onShowDetails: vi.fn(),
    });
    const selects = page.getByRole('combobox', { name: 'Team: Alice Family', exact: true });

    // Assert
    await expect.element(selects.nth(0)).toHaveValue('team-later');
    await expect.element(selects.nth(1)).toHaveValue('');
    const select = selects.nth(1).element() as HTMLSelectElement;
    expect([...select.querySelectorAll('optgroup')].map((group) => group.label)).toEqual([
      '2026-12-06',
      '2026-12-07',
    ]);
    expect(select.querySelector('[value="team-later"]')?.textContent).toContain(
      'Besuche: 2 · Aktuelles Team',
    );

    // Act
    await selects.nth(1).selectOptions('team-later');

    // Assert
    expect(onAssignTeam).toHaveBeenCalledExactlyOnceWith('booking-1', 'slot-2', 'team-later');
    expect(select.value).toBe('');
  });

  it.each([
    ['UTC', '2026-12-06'],
    ['America/Los_Angeles', '2026-12-05'],
    ['Asia/Tokyo', '2026-12-06'],
  ])(
    'TimeSlotGrid_DeviceZone%s_Expect_SlotLocalDayAndFixedTeamOnlyCalendarDay',
    async (zone, slotDay) => {
      // Arrange
      useBrowserTimeZone(zone);
      const teamDay = '2026-12-07';
      // Act
      render(TimeSlotGrid, {
        ...schedulingProps,
        timeSlots: [createMockTimeSlot('slot', '2026-12-06T00:30:00Z', '2026-12-06T01:00:00Z')],
        bookings: [],
        assignments: new Map(),
        loadingBookings: new Set<string>(),
        maxBookings: 2,
        canEdit: true,
        onAssign: vi.fn(),
        onShowDetails: vi.fn(),
        teams: [{ documentId: 'team', name: 'North', date: teamDay }],
      });
      // Assert
      await expect.element(page.getByTestId('team-card')).toBeVisible();
      expect(
        page
          .getByTestId('day-group')
          .all()
          .map((group) => group.element().getAttribute('data-date')),
      ).toEqual([slotDay, teamDay]);
      await expect
        .element(page.getByTestId('day-label').nth(1))
        .toHaveTextContent('Montag, 7. Dezember 2026');
      await expect
        .element(page.getByRole('button', { name: `Team erstellen: ${teamDay}`, exact: true }))
        .toBeEnabled();
      expect(page.getByTestId('day-group').nth(1).getByTestId('time-slot-cell').all()).toHaveLength(
        0,
      );
    },
  );

  it('TimeSlotGrid_SavedConfirmationWork_Expect_UniquePendingCountConsistentCopiesAndOptionalSlotGuidance', async () => {
    // Arrange
    const timeSlots = ['slot-1', 'slot-2'].map((id) =>
      createMockTimeSlot(id, '2026-12-06T18:00:00Z', '2026-12-06T18:30:00Z'),
    );
    const pending = {
      ...createMockBooking('pending', 'Pending', 'Family', ['slot-1', 'slot-2']),
      confirmation: {
        id: 'confirmation-pending',
        assigned_time_slot: timeSlots[0],
        confirmation_sent: false,
      },
    };
    const bookings = [
      pending,
      {
        ...pending,
        id: 'sent',
        documentId: 'sent',
        contact_person: { first_name: 'Sent', last_name: 'Family', email: 'sent@example.test' },
        confirmation: { ...pending.confirmation, confirmation_sent: true },
      },
      {
        ...createMockBooking('optional-assigned', 'Optional', 'Assigned', []),
        confirmation: { ...pending.confirmation, id: 'confirmation-optional' },
      },
      createMockBooking('optional', 'Optional', 'Family', []),
    ];
    // Act
    const view = render(TimeSlotGrid, {
      ...schedulingProps,
      timeSlots,
      bookings,
      assignments: new Map([
        ['pending', 'slot-1'],
        ['sent', 'slot-1'],
        ['optional-assigned', 'slot-1'],
      ]),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      canEdit: true,
      onAssign: vi.fn(),
      onShowDetails: vi.fn(),
    });
    // Assert
    const progress = page.getByRole('button', { name: /Bestätigung ausstehend:/ });
    await expect.element(progress).toHaveTextContent(': 2');
    // Act
    await progress.click();
    // Assert
    expect(document.activeElement?.getAttribute('data-booking-id')).toBe('pending');
    // Act
    await page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ }).click();
    // Assert
    for (const [name, bookingId] of [
      ['Pending Family', 'pending'],
      ['Optional Assigned', 'optional-assigned'],
    ]) {
      const copies = page.getByRole('group', { name, exact: true }).all();
      expect(copies).toHaveLength(2);
      for (const row of copies) {
        await expect
          .element(row.getByTestId('confirmation-status'))
          .toHaveTextContent('Bestätigung ausstehend');
        await expect
          .element(row.getByRole('link', { name: 'Bestätigung vorbereiten' }))
          .toHaveAttribute('href', `/admin/send-emails?bookingId=${bookingId}`);
      }
    }
    expect(page.getByRole('link', { name: 'Bestätigung vorbereiten' }).all()).toHaveLength(4);
    const optional = page.getByRole('group', { name: 'Optional Family', exact: true });
    await expect
      .element(optional.getByTestId('confirmation-status'))
      .toHaveTextContent('Vor einer Bestätigung ist ein Zeitslot nötig');
    expect(optional.getByRole('link', { name: 'Bestätigung vorbereiten' }).all()).toHaveLength(0);
    // Act
    await view.rerender({
      bookings: bookings.map((booking) =>
        booking.confirmation
          ? { ...booking, confirmation: { ...booking.confirmation, confirmation_sent: true } }
          : booking,
      ),
    });
    // Assert
    await expect.element(progress).toHaveTextContent(': 0');
    await expect.element(progress).toBeDisabled();
    expect(page.getByRole('link', { name: 'Bestätigung vorbereiten' }).all()).toHaveLength(0);
  });

  it('TimeSlotGrid_SharedAssignmentsAndWork_Expect_UniqueCountsMembershipAndFocusedReveal', async () => {
    // Arrange
    const timeSlots = ['slot-1', 'slot-2', 'slot-3'].map((id, index) =>
      createMockTimeSlot(id, `2024-12-05T${18 + index}:00:00Z`, `2024-12-05T${18 + index}:30:00Z`),
    );
    const bookings = [
      createMockBooking('flagged', 'Flagged', 'Family', ['slot-1', 'slot-2']),
      createMockBooking('remaining', 'Remaining', 'Family', ['slot-1', 'slot-2']),
      createMockBooking('optional-assigned', 'Optional', 'Assigned', []),
      createMockBooking('optional-open', 'Optional', 'Open', []),
    ];
    const onAssign = vi.fn();
    const view = render(TimeSlotGrid, {
      ...schedulingProps,
      timeSlots,
      bookings,
      assignments: new Map([
        ['flagged', 'slot-3'],
        ['optional-assigned', 'slot-2'],
      ]),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      canEdit: true,
      onAssign,
      onShowDetails: vi.fn(),
    });

    // Assert
    const remaining = page.getByRole('button', { name: /Noch mit Wunschzeit zuzuweisen:/ });
    const flagged = page.getByRole('button', { name: /Außerhalb der Wunschzeiten:/ });
    const optional = page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ });
    await expect.element(remaining).toHaveTextContent(': 1');
    await expect.element(flagged).toHaveTextContent(': 1');
    await expect.element(optional).toHaveTextContent('2 · davon unzugewiesen: 1');
    expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(6);
    const cells = page.getByTestId('time-slot-cell').all();
    for (const cell of cells) {
      expect(
        cell.getByRole('combobox', { name: 'Zeitslot: Flagged Family', exact: true }).all(),
      ).toHaveLength(1);
    }
    await expect
      .element(cells[2].getByRole('checkbox', { name: 'Flagged Family', exact: true }))
      .toBeChecked();
    for (const select of page
      .getByRole('combobox', { name: 'Zeitslot: Flagged Family', exact: true })
      .all()) {
      await expect.element(select).toHaveValue('slot-3');
    }

    // Act
    await remaining.click();

    // Assert
    expect(document.activeElement?.getAttribute('data-booking-id')).toBe('remaining');

    // Act
    await flagged.click();

    // Assert
    expect(document.activeElement?.getAttribute('data-booking-id')).toBe('flagged');

    // Act
    await optional.click();
    await cells[1].getByRole('group', { name: 'Optional Assigned', exact: true }).hover();

    // Assert
    const supplementary = page.getByTestId('optional-bookings');
    await expect.element(supplementary).toHaveAttribute('open');
    const optionalCopy = supplementary.getByTestId('optional-booking-item').all()[0];
    await expect.element(optionalCopy).toHaveClass('bg-blue-50');
    await expect.element(optionalCopy.getByRole('combobox')).toHaveValue('slot-2');
    expect(onAssign).not.toHaveBeenCalled();

    // Act
    await view.rerender({ assignments: new Map([['flagged', 'slot-2']]) });

    // Assert
    await expect.element(flagged).toHaveTextContent(': 0');
    await expect.element(flagged).toBeDisabled();
    await expect.element(optional).toHaveTextContent('2 · davon unzugewiesen: 2');
    expect(
      cells[1].getByRole('checkbox', { name: 'Flagged Family', exact: true }).all(),
    ).toHaveLength(1);
    expect(cells[2].getByTestId('booking-checkbox-item').all()).toHaveLength(0);
  });

  it('TimeSlotGrid_Locations_Expect_VillageStreetNaturalNumberAndStableIdentityOrder', async () => {
    // Arrange
    const timeSlots = [
      createMockTimeSlot('slot-1', '2024-12-05T18:00:00Z', '2024-12-05T18:30:00Z'),
    ];
    const bookings = [
      ['z', 'Amy', 'Bonn', 'Bachweg', '2'],
      ['d', 'Zoe', 'Aachen', 'Bachweg', '10'],
      ['c', 'Zoe', 'Aachen', 'Bachweg', '2b'],
      ['b', 'Zoe', 'Aachen', 'Bachweg', '2'],
      ['a', 'Zoe', 'Aachen', 'Bachweg', '2'],
      ['name', 'Amy', 'Aachen', 'Bachweg', '2'],
      ['street', 'Zoe', 'Aachen', 'Amselweg', '99'],
    ].map(([id, name, place, street, houseNumber]) => ({
      ...createMockBooking(id, name, 'Family', ['slot-1']),
      location: { place, street, house_number: houseNumber, zip_code: '12345' },
    }));
    const originalOrder = bookings.map((booking) => booking.documentId);

    // Act
    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    // Assert
    expect(
      page
        .getByTestId('booking-checkbox-item')
        .all()
        .map((row) => row.element().getAttribute('data-booking-id')),
    ).toEqual(['street', 'name', 'a', 'b', 'c', 'd', 'z']);
    expect(bookings.map((booking) => booking.documentId)).toEqual(originalOrder);
  });

  beforeEach(async () => {
    useBrowserTimeZone('UTC');
    await page.viewport(1280, 720);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('TimeSlotGrid_BrowserZoneMidnight_Expect_ConsistentDaysAndRanges', async () => {
    // Arrange
    useBrowserTimeZone('Asia/Tokyo');
    const timeSlots = [
      createMockTimeSlot('late', '2024-12-05T23:30:00Z', '2024-12-06T00:00:00Z'),
      createMockTimeSlot('early', '2024-12-05T14:30:00Z', '2024-12-05T15:00:00Z'),
    ];

    // Act
    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    // Assert
    const groups = page.getByTestId('day-group').all();
    expect(groups).toHaveLength(2);
    await expect.element(groups[0]).toHaveAttribute('data-date', '2024-12-05');
    await expect.element(groups[1]).toHaveAttribute('data-date', '2024-12-06');
    await expect
      .element(groups[0].getByTestId('day-label'))
      .toHaveTextContent('Donnerstag, 5. Dezember 2024');
    await expect
      .element(groups[1].getByTestId('day-label'))
      .toHaveTextContent('Freitag, 6. Dezember 2024');
    await expect
      .element(groups[0].getByTestId('time-slot-label'))
      .toHaveTextContent('23:30 - 00:00');
    await expect
      .element(groups[1].getByTestId('time-slot-label'))
      .toHaveTextContent('08:30 - 09:00');
  });

  it('TimeSlotGrid_MixedRawIdentities_Expect_DocumentSelectionAndCallbacks', async () => {
    // Arrange
    const timeSlots = [
      { ...createMockTimeSlot('slot-a', '2024-12-05T18:00:00Z', '2024-12-05T18:30:00Z'), id: '17' },
      { ...createMockTimeSlot('slot-b', '2024-12-05T19:00:00Z', '2024-12-05T19:30:00Z'), id: '18' },
    ];
    const bookings = [
      {
        ...createMockBooking('booking-a', 'Alice', 'Smith', []),
        id: '42',
        time_slots: timeSlots.map((slot) => ({ ...slot, id: 'different-raw-id' })),
      },
      createMockBooking('booking-b', 'Bob', 'Jones', ['slot-a']),
    ];
    const onAssign = vi.fn();

    // Act
    const view = render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings,
      assignments: new Map([['booking-a', 'slot-a']]),
      loadingBookings: new Set<string>(),
      maxBookings: 1,
      onAssign,
    });

    // Assert
    const cells = page.getByTestId('time-slot-cell').all();
    const aliceItems = cells.map((cell) => cell.getByTestId('booking-checkbox-item').all()[0]);
    await expect.element(cells[0]).toHaveAttribute('data-slot-id', 'slot-a');
    await expect.element(aliceItems[0]).toHaveAttribute('data-booking-id', 'booking-a');
    await expect.element(cells[0].getByRole('checkbox', { name: 'Alice Smith' })).toBeChecked();
    await expect
      .element(cells[0].getByRole('checkbox', { name: 'Alice Smith' }))
      .not.toBeDisabled();
    await expect.element(cells[0].getByRole('checkbox', { name: 'Bob Jones' })).toBeDisabled();
    await expect.element(cells[0].getByTestId('capacity-warning')).toHaveTextContent('(1/1)');
    await expect
      .element(cells[1].getByTestId('booking-checkbox-item'))
      .toHaveClass('text-gray-400');
    await expect.element(cells[1].getByRole('checkbox')).not.toBeDisabled();
    await cells[1].getByTestId('booking-checkbox-item').hover();
    for (const item of aliceItems) {
      await expect.element(item).toHaveClass('bg-blue-50');
    }
    await cells[1].getByRole('checkbox').click();
    expect(onAssign).toHaveBeenLastCalledWith('booking-a', 'slot-b');
    await view.rerender({ assignments: new Map([['booking-a', 'slot-b']]) });
    await expect.element(cells[0].getByRole('checkbox', { name: 'Alice Smith' })).not.toBeChecked();
    await expect.element(cells[0].getByRole('checkbox', { name: 'Bob Jones' })).not.toBeDisabled();
    await expect.element(cells[0].getByTestId('capacity-warning')).not.toBeInTheDocument();
    await expect.element(cells[1].getByTestId('capacity-warning')).toHaveTextContent('(1/1)');
    await expect.element(cells[1].getByRole('checkbox')).toBeChecked();
    await cells[1].getByRole('checkbox').click();
    expect(onAssign).toHaveBeenLastCalledWith('booking-a', null);
    await view.rerender({ loadingBookings: new Set(['booking-a']) });
    for (const cell of cells) {
      await expect.element(cell.getByRole('checkbox', { name: 'Alice Smith' })).not.toBeDisabled();
      expect(
        cell
          .getByRole('checkbox', { name: 'Alice Smith' })
          .element()
          .closest('label')
          ?.querySelector('svg.animate-spin'),
      ).toBeInTheDocument();
    }
  });
  it('shows empty state when no time slots', async () => {
    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots: [],
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    await expect.element(page.getByText('Keine Zeitslots verfügbar')).toBeInTheDocument();
    const dayGroups = await page.getByTestId('day-group').all();
    expect(dayGroups.length).toBe(0);
  });

  it('groups time slots by day', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
      createMockTimeSlot('2', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00'),
      createMockTimeSlot('3', '2024-12-06T19:00:00+01:00', '2024-12-06T19:30:00+01:00'),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const dayGroups = await page.getByTestId('day-group').all();
    expect(dayGroups).toHaveLength(2);
    await expect.element(dayGroups[0]).toHaveAttribute('data-date', '2024-12-05');
    await expect.element(dayGroups[1]).toHaveAttribute('data-date', '2024-12-06');
  });

  it('displays day labels in German format', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    await expect
      .element(page.getByTestId('day-label'))
      .toHaveTextContent(/Donnerstag.*5.*Dezember.*2024/);
  });

  it('sorts time slots within each day by start time', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00'),
      createMockTimeSlot('2', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
      createMockTimeSlot('3', '2024-12-05T21:00:00+01:00', '2024-12-05T21:30:00+01:00'),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const cells = await page.getByTestId('time-slot-cell').all();
    await expect.element(cells[0]).toHaveAttribute('data-slot-id', '2');
    await expect.element(cells[1]).toHaveAttribute('data-slot-id', '1');
    await expect.element(cells[2]).toHaveAttribute('data-slot-id', '3');
  });

  it('sorts day groups chronologically', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-07T19:00:00+01:00', '2024-12-07T19:30:00+01:00'),
      createMockTimeSlot('2', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
      createMockTimeSlot('3', '2024-12-06T19:00:00+01:00', '2024-12-06T19:30:00+01:00'),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const dayGroups = await page.getByTestId('day-group').all();
    await expect.element(dayGroups[0]).toHaveAttribute('data-date', '2024-12-05');
    await expect.element(dayGroups[1]).toHaveAttribute('data-date', '2024-12-06');
    await expect.element(dayGroups[2]).toHaveAttribute('data-date', '2024-12-07');
  });

  it('renders TimeSlotCell for each time slot', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
      createMockTimeSlot('2', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00'),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const cells = await page.getByTestId('time-slot-cell').all();
    expect(cells).toHaveLength(2);
  });

  it('filters bookings for each time slot correctly', async () => {
    const timeSlots = [
      createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
      createMockTimeSlot('slot-2', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00'),
    ];

    const bookings = [
      createMockBooking('1', 'Alice', 'Smith', ['slot-1']),
      createMockBooking('2', 'Bob', 'Jones', ['slot-2']),
      createMockBooking('3', 'Carol', 'White', ['slot-1', 'slot-2']),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const cells = page.getByTestId('time-slot-cell').all();

    const slot1Checkboxes = cells[0].getByTestId('booking-checkbox-item').all();
    expect(slot1Checkboxes).toHaveLength(2);

    const slot2Checkboxes = cells[1].getByTestId('booking-checkbox-item').all();
    expect(slot2Checkboxes).toHaveLength(2);
  });

  it('passes assignments and loading state to cells', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
    ];
    const bookings = [createMockBooking('1', 'Alice', 'Smith', ['1'])];
    const assignments = new Map([['1', '1']]);
    const loadingBookings = new Set(['1']);

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings,
      assignments,
      loadingBookings,
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const checkbox = page.getByTestId('booking-checkbox');
    await expect.element(checkbox).toBeChecked();
    await expect.element(checkbox).not.toBeDisabled();
    expect(
      checkbox.element().closest('label')?.querySelector('svg.animate-spin'),
    ).toBeInTheDocument();
  });

  it.each([1280, 1279, 390])(
    'TimeSlotGrid_Viewport%ipx_Expect_DayColumnsOrDayMajorStack',
    async (width_px) => {
      // Arrange
      await page.viewport(width_px, 900);
      const timeSlots = [
        createMockTimeSlot('3', '2024-12-06T16:00:00Z', '2024-12-06T16:30:00Z'),
        createMockTimeSlot('1', '2024-12-05T18:00:00Z', '2024-12-05T18:30:00Z'),
        createMockTimeSlot('5', '2024-12-06T21:00:00Z', '2024-12-06T21:30:00Z'),
        createMockTimeSlot('2', '2024-12-05T19:00:00Z', '2024-12-05T19:30:00Z'),
        createMockTimeSlot('4', '2024-12-06T18:45:00Z', '2024-12-06T19:15:00Z'),
      ];
      // Act
      render(TimeSlotGrid, {
        ...schedulingProps,
        canEdit: true,
        onShowDetails: vi.fn(),
        timeSlots,
        bookings: Array.from({ length: 6 }, (_, index) =>
          createMockBooking(`booking-${index}`, 'Alice', 'Smith', ['1']),
        ),
        assignments: new Map(),
        loadingBookings: new Set<string>(),
        maxBookings: 3,
        onAssign: vi.fn(),
      });

      // Assert
      const cells = page.getByTestId('time-slot-cell').all();
      expect(cells.map((cell) => cell.element().getAttribute('data-slot-id'))).toEqual([
        '1',
        '2',
        '3',
        '4',
        '5',
      ]);
      const bounds = cells.map((cell) => cell.element().getBoundingClientRect());
      const headers = page
        .getByTestId('day-label')
        .all()
        .map((label) => label.element().getBoundingClientRect());
      if (width_px >= 1280) {
        expect(headers[0].top).toBe(headers[1].top);
        expect(headers[0].left).toBe(bounds[0].left);
        expect(headers[1].left).toBe(bounds[2].left);
        expect(bounds[0].top).toBe(bounds[2].top);
        expect(bounds[1].top).toBe(bounds[3].top);
        expect(bounds[0].left).toBe(bounds[1].left);
        expect(bounds[2].left).toBe(bounds[4].left);
        expect(bounds[2].left).toBeGreaterThanOrEqual(bounds[0].right);
        expect(bounds[1].top).toBeGreaterThanOrEqual(bounds[0].bottom);
        expect(bounds[4].top).toBeGreaterThanOrEqual(bounds[3].bottom);
      } else {
        expect(headers[1].top).toBeGreaterThanOrEqual(bounds[1].bottom);
        expect(headers[1].bottom).toBeLessThanOrEqual(bounds[2].top);
        for (let index = 1; index < bounds.length; index++) {
          expect(bounds[index].left).toBe(bounds[0].left);
          expect(bounds[index].top).toBeGreaterThanOrEqual(bounds[index - 1].bottom);
        }
      }
    },
  );

  it('handles time slots without id field', async () => {
    const timeSlots: TimeSlot[] = [
      {
        documentId: 'doc-slot-1',
        start: '2024-12-05T19:00:00+01:00',
        end: '2024-12-05T19:30:00+01:00',
      },
    ];

    const bookings = [
      {
        ...createMockBooking('1', 'Alice', 'Smith', []),
        time_slots: [
          {
            id: 'some-id',
            documentId: 'doc-slot-1',
            start: '2024-12-05T19:00:00+01:00',
            end: '2024-12-05T19:30:00+01:00',
          },
        ],
      },
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const items = await page.getByTestId('booking-checkbox-item').all();
    expect(items).toHaveLength(1);
  });

  it('handles bookings matching by documentId', async () => {
    const timeSlots = [
      {
        ...createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
        documentId: 'doc-slot-1',
      },
    ];

    const bookings = [
      {
        ...createMockBooking('1', 'Alice', 'Smith', []),
        time_slots: [
          {
            ...createMockTimeSlot(
              'different-id',
              '2024-12-05T19:00:00+01:00',
              '2024-12-05T19:30:00+01:00',
            ),
            documentId: 'doc-slot-1',
          },
        ],
      },
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const items = await page.getByTestId('booking-checkbox-item').all();
    expect(items).toHaveLength(1);
  });

  it('handles bookings with id match', async () => {
    const timeSlots = [
      createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
    ];

    const bookings = [
      {
        ...createMockBooking('1', 'Alice', 'Smith', []),
        time_slots: [
          createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
        ],
      },
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const items = await page.getByTestId('booking-checkbox-item').all();
    expect(items).toHaveLength(1);
  });

  it('TimeSlotGrid_HoverSharedBooking_Expect_HighlightAllOccurrencesUntilLeave', async () => {
    // Arrange
    const timeSlots = [
      createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
      createMockTimeSlot('slot-2', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00'),
    ];

    const bookings = [createMockBooking('1', 'Alice', 'Smith', ['slot-1', 'slot-2'])];

    // Act
    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const items = page.getByTestId('booking-checkbox-item').all();
    await items[0].hover();

    // Assert
    for (const item of items) {
      await expect.element(item).toHaveClass('bg-blue-50');
    }
    await page.getByTestId('day-label').hover();
    for (const item of items) {
      await expect.element(item).not.toHaveClass('bg-blue-50');
    }
  });

  it('handles multiple days with multiple slots each', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
      createMockTimeSlot('2', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00'),
      createMockTimeSlot('3', '2024-12-05T21:00:00+01:00', '2024-12-05T21:30:00+01:00'),
      createMockTimeSlot('4', '2024-12-06T19:00:00+01:00', '2024-12-06T19:30:00+01:00'),
      createMockTimeSlot('5', '2024-12-06T20:00:00+01:00', '2024-12-06T20:30:00+01:00'),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const dayGroups = await page.getByTestId('day-group').all();
    expect(dayGroups).toHaveLength(2);

    const allCells = await page.getByTestId('time-slot-cell').all();
    expect(allCells).toHaveLength(5);
  });

  it('passes onAssign callback to TimeSlotCell', async () => {
    // Arrange
    const onAssign = vi.fn();
    const timeSlots = [
      createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
    ];

    const bookings = [createMockBooking('1', 'Alice', 'Smith', ['slot-1'])];

    // Act
    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign,
    });

    await page.getByRole('checkbox').click();

    // Assert
    expect(onAssign).toHaveBeenCalledWith('1', 'slot-1');
  });

  it('groups slots correctly when they span across months', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-11-30T19:00:00+01:00', '2024-11-30T19:30:00+01:00'),
      createMockTimeSlot('2', '2024-12-01T19:00:00+01:00', '2024-12-01T19:30:00+01:00'),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const dayGroups = await page.getByTestId('day-group').all();
    expect(dayGroups).toHaveLength(2);
    await expect.element(dayGroups[0]).toHaveAttribute('data-date', '2024-11-30');
    await expect.element(dayGroups[1]).toHaveAttribute('data-date', '2024-12-01');
  });

  it('TimeSlotGrid_RawIdCollision_Expect_NoDocumentMatch', async () => {
    // Arrange
    const timeSlots = [
      {
        id: 'slot-1',
        documentId: 'doc-slot-1',
        start: '2024-12-05T19:00:00+01:00',
        end: '2024-12-05T19:30:00+01:00',
      },
    ];

    const bookings = [
      {
        ...createMockBooking('1', 'Alice', 'Smith', []),
        time_slots: [
          {
            id: 'slot-1',
            documentId: 'doc-different',
            start: '2024-12-05T19:00:00+01:00',
            end: '2024-12-05T19:30:00+01:00',
          },
        ],
      },
    ];

    // Act
    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    // Assert
    const items = await page.getByTestId('booking-checkbox-item').all();
    expect(items).toHaveLength(0);
  });

  it('filters bookings that do not match any time slot', async () => {
    const timeSlots = [
      createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
    ];

    const bookings = [
      createMockBooking('1', 'Alice', 'Smith', ['slot-1']),
      createMockBooking('2', 'Bob', 'Jones', ['slot-2']),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const checkboxItems = page.getByTestId('booking-checkbox-item').all();
    expect(checkboxItems).toHaveLength(1);
  });

  it('renders with correct grid spacing classes', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00'),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
    });

    const grid = page.getByTestId('time-slot-grid');
    expect(getComputedStyle(grid.element()).gap).toBe('16px');
  });
});
