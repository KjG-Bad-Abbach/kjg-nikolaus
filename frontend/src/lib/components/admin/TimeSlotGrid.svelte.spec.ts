import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import TimeSlotGrid from './TimeSlotGrid.svelte';
import type { AdminBooking, AssignmentInput, TeamInput, PlanningTimeSlot } from '$lib/types/admin';

const schedulingProps = {
  capacityOverrides: new Set<string>(),
  onCapacityOverride: vi.fn(),
  schedulingInputs: new Map<string, AssignmentInput>(),
  onTimeEdit: vi.fn(),
  gridTimeRestore: undefined,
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

async function getSlotCell(slotId: string): Promise<ReturnType<typeof page.getByTestId>> {
  // Keep the locator independent of the cell text, which changes when a copy expands.
  const cells = page.getByTestId('time-slot-cell');
  const findCellIndex = () =>
    cells.elements().findIndex((cell) => cell.getAttribute('data-slot-id') === slotId);
  await expect.poll(findCellIndex).toBeGreaterThanOrEqual(0);
  return cells.nth(findCellIndex());
}

const createMockTimeSlot = (
  id: string,
  start: string,
  end: string,
  maxBookings: number,
): PlanningTimeSlot => ({
  id,
  documentId: id,
  start,
  end,
  max_bookings: maxBookings,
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
  time_slots: timeSlotIds.map((slotId) => ({
    id: slotId,
    documentId: slotId,
    start: '2024-12-05T19:00:00+01:00',
    end: '2024-12-05T19:30:00+01:00',
  })),
});

describe('TimeSlotGrid', () => {
  it('TimeSlotGrid_SavedTeamRoutes_Expect_IndependentCollapsedReadOnlyVisitsAndEmptyOnlyDeletion', async () => {
    // Arrange
    const slots = [
      createMockTimeSlot('slot-1', '2026-12-06T18:00:00Z', '2026-12-06T18:30:00Z', 3),
      createMockTimeSlot('slot-2', '2026-12-06T19:00:00Z', '2026-12-06T19:30:00Z', 3),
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
      canEdit: false,
      onAssign: vi.fn(),
      onShowDetails,
      onDeleteTeam,
    });
    const cards = teams.map((team) =>
      page
        .getByTestId('team-card')
        .all()
        .find((card) => card.element().getAttribute('data-team-id') === team.documentId)!,
    );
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
    await expect
      .element(visits[0].getByTestId('route-appointment'))
      .toHaveTextContent('06.12.2026 18:00 - 18:30 Uhr');
    await expect.element(visits[0]).toHaveTextContent('Bachweg 12a, 12345 Aachen');
    await expect
      .element(visits[1].getByTestId('route-appointment'))
      .toHaveTextContent('07.12.2026 17:15 - 17:45 Uhr');
    await expect.element(visits[1]).toHaveTextContent('Abweichung vom Teamtag 06.12.2026');
    await expect.element(visits[1]).toHaveTextContent('Amselweg 3, 54321 Bonn');
    expect(south.getByTestId('team-route-visit').all()).toHaveLength(1);
    await expect.element(south).toHaveTextContent('Unbenannt');
    await expect.element(south.getByText('Adresse fehlt', { exact: true })).toBeVisible();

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
      const retry = page
        .getByTestId('team-card')
        .nth(0)
        .getByRole('button', { name: 'Erneut versuchen', exact: true });
      if (operation === 'delete') await expect.element(retry).toBeDisabled();
      else await expect.element(retry).toBeEnabled();
    }
  });

  it.each([
    ['BookingEditsDisabled', false, true],
    ['TeamEditsDisabled', true, false],
    ['AllEditsDisabled', false, false],
    ['AllEditsEnabled', true, true],
  ] as const)(
    'TimeSlotGrid_ExpandDailyTeamVisits%s_Expect_SelectedDayAndTeamOnlyRoutesWithoutMutations',
    async (_, canEdit, canEditTeams) => {
      // Arrange
      const timeSlot = createMockTimeSlot(
        'slot',
        '2026-12-06T18:00:00Z',
        '2026-12-06T18:30:00Z',
        3,
      );
      const laterTimeSlot = createMockTimeSlot(
        'slot-later',
        '2026-12-06T19:00:00Z',
        '2026-12-06T19:30:00Z',
        3,
      );
      const teams = [
        { documentId: 'team-north', name: 'North', date: '2026-12-06' },
        { documentId: 'team-south', name: 'South', date: '2026-12-06' },
        { documentId: 'team-tomorrow', name: 'Tomorrow', date: '2026-12-07' },
      ];
      const routeBookings = teams.slice(0, 2).map((team) => ({
        ...createMockBooking(`booking-${team.documentId}`, team.name, 'Family', [
          'slot',
          'slot-later',
        ]),
        confirmation: {
          id: `confirmation-${team.documentId}`,
          assigned_time_slot: timeSlot,
          assigned_team: team,
          confirmation_sent: false,
        },
      }));
      const callbacks = {
        onAssign: vi.fn(),
        onAssignTeam: vi.fn(),
        onTimeEdit: vi.fn(),
        onCapacityOverride: vi.fn(),
        onCreateTeam: vi.fn(),
        onTeamName: vi.fn(),
        onDeleteTeam: vi.fn(),
        onRetryTeam: vi.fn(),
        onRestoreTeam: vi.fn(),
      };
      render(TimeSlotGrid, {
        ...schedulingProps,
        ...callbacks,
        timeSlots: [timeSlot, laterTimeSlot],
        teams,
        bookings: [...routeBookings, createMockBooking('optional', 'Optional', 'Family', [])],
        assignments: new Map(routeBookings.map((booking) => [booking.documentId, 'slot'])),
        loadingBookings: new Set<string>(),
        canEdit,
        canEditTeams,
        onShowDetails: vi.fn(),
      });
      const dayGroups = page.getByTestId('day-group').all();
      const selectedDay = dayGroups.find(
        (group) => group.element().getAttribute('data-date') === '2026-12-06',
      )!;
      const teamOnlyDay = dayGroups.find(
        (group) => group.element().getAttribute('data-date') === '2026-12-07',
      )!;
      const selectedRoutes = selectedDay.getByTestId('team-route').all();
      const teamOnlyRoute = teamOnlyDay.getByTestId('team-route');
      const optionalBookings = page.getByTestId('optional-bookings');
      const laterSlot = await getSlotCell(laterTimeSlot.documentId);
      const northBookingDisclosure = laterSlot.getByRole('button', {
        name: /^(Aufklappen|Einklappen): North Family$/,
      });

      // Assert
      expect(selectedRoutes).toHaveLength(2);
      await expect
        .element(selectedDay.getByRole('button', { name: 'Alle Besuche aufklappen: 06.12.2026' }))
        .toBeEnabled();
      await expect
        .element(teamOnlyDay.getByRole('button', { name: 'Alle Besuche aufklappen: 07.12.2026' }))
        .toBeEnabled();

      // Act
      await selectedDay
        .getByRole('button', { name: 'Alle Besuche aufklappen: 06.12.2026' })
        .click();

      // Assert
      for (const route of selectedRoutes) await expect.element(route).toHaveAttribute('open');
      await expect.element(teamOnlyRoute).not.toHaveAttribute('open');
      await expect.element(optionalBookings).not.toHaveAttribute('open');
      await expect.element(northBookingDisclosure).toHaveAttribute('aria-expanded', 'false');

      // Act
      await optionalBookings.getByText('Ohne Wunschzeit – optionale Buchungen (1)').click();
      await northBookingDisclosure.click();
      await selectedRoutes[0].getByText('Besuche: 1', { exact: true }).click();

      // Assert
      await expect.element(selectedRoutes[0]).not.toHaveAttribute('open');
      await expect.element(optionalBookings).toHaveAttribute('open');
      await expect.element(northBookingDisclosure).toHaveAttribute('aria-expanded', 'true');

      // Act
      await selectedDay
        .getByRole('button', { name: 'Alle Besuche aufklappen: 06.12.2026' })
        .click();

      // Assert
      for (const route of selectedRoutes) await expect.element(route).toHaveAttribute('open');
      await expect.element(teamOnlyRoute).not.toHaveAttribute('open');
      await expect.element(optionalBookings).toHaveAttribute('open');
      await expect.element(northBookingDisclosure).toHaveAttribute('aria-expanded', 'true');

      // Act
      await teamOnlyDay
        .getByRole('button', { name: 'Alle Besuche aufklappen: 07.12.2026' })
        .click();

      // Assert
      await expect.element(teamOnlyRoute).toHaveAttribute('open');
      for (const callback of Object.values(callbacks)) expect(callback).not.toHaveBeenCalled();
    },
  );

  it('TimeSlotGrid_TeamSelection_Expect_ChronologicalNativeGroupsUniqueSavedCountsAndRowIdentity', async () => {
    // Arrange
    useBrowserTimeZone('America/Los_Angeles');
    const slots = [
      createMockTimeSlot('slot-1', '2026-12-06T01:00:00Z', '2026-12-06T01:30:00Z', 3),
      createMockTimeSlot('slot-2', '2026-12-06T02:00:00Z', '2026-12-06T02:30:00Z', 3),
    ];
    const teams = [
      { documentId: 'team-later', name: 'Later', date: '2026-12-07' },
      { documentId: 'team-first', name: 'First', date: '2026-12-06' },
      { documentId: 'team-zebra', name: 'Zebra', date: '2026-12-05' },
      { documentId: 'team-alpha', name: 'Alpha', date: '2026-12-05' },
      { documentId: 'team-before-first', name: 'Before First', date: '2026-12-06' },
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
      canEdit: true,
      onAssign: vi.fn(),
      onAssignTeam,
      onShowDetails: vi.fn(),
    });
    // Act
    await page.getByRole('button', { name: 'Aufklappen: Alice Family', exact: true }).click();
    const selects = page.getByRole('combobox', { name: 'Team: Alice Family', exact: true });

    // Assert
    await expect.element(selects.nth(0)).toHaveValue('team-later');
    await expect.element(selects.nth(1)).toHaveValue('');
    const select = selects.nth(1).element() as HTMLSelectElement;
    expect([...select.querySelectorAll('optgroup')].map((group) => group.label)).toEqual([
      '05.12.2026',
      '06.12.2026',
      '07.12.2026',
    ]);
    const expectedTeamOrder = [
      'team-alpha',
      'team-zebra',
      'team-before-first',
      'team-first',
      'team-later',
    ];
    expect(
      [...select.querySelectorAll('optgroup option')].map((option) => option.getAttribute('value')),
    ).toEqual(expectedTeamOrder);
    expect(
      page
        .getByTestId('team-card')
        .all()
        .map((card) => card.element().getAttribute('data-team-id')),
    ).toEqual(expectedTeamOrder);
    expect(select.querySelector('[value="team-alpha"]')?.textContent).not.toContain('Anderer Tag:');
    expect(select.querySelector('[value="team-first"]')?.textContent).toContain(
      'Anderer Tag: First',
    );
    expect(select.querySelector('[value="team-later"]')?.textContent).toContain(
      'Anderer Tag: Later · Besuche: 2 · Aktuelles Team',
    );

    // Act
    await selects.nth(1).selectOptions('team-later');

    // Assert
    expect(onAssignTeam).toHaveBeenCalledExactlyOnceWith('booking-1', 'slot-2', 'team-later');
    expect(select.value).toBe('');
  });

  it('TimeSlotGrid_SavedExactOccupancy_Expect_OptionalVisitsIncludedSelfAndOtherSlotsExcludedWithoutRestrictingSelection', async () => {
    // Arrange
    const slots = [
      createMockTimeSlot('slot-1', '2026-12-06T18:00:00Z', '2026-12-06T18:30:00Z', 4),
      createMockTimeSlot('slot-2', '2026-12-06T18:15:00Z', '2026-12-06T18:45:00Z', 4),
    ];
    const teams = ['Current', 'Busy', 'Free'].map((name) => ({
      documentId: `team-${name.toLowerCase()}`,
      name,
      date: '2026-12-06',
    }));
    const bookings = [
      {
        ...createMockBooking('current', 'Current', 'Family', ['slot-1']),
        confirmation: {
          id: 'confirmation-current',
          assigned_time_slot: slots[0],
          assigned_team: teams[0],
          confirmation_sent: false,
        },
      },
      {
        ...createMockBooking('optional', 'Optional', 'Family', []),
        confirmation: {
          id: 'confirmation-optional',
          assigned_time_slot: slots[0],
          assigned_team: teams[1],
          confirmation_sent: false,
        },
      },
      {
        ...createMockBooking('other-slot', 'Other', 'Family', ['slot-1', 'slot-2']),
        confirmation: {
          id: 'confirmation-other-slot',
          assigned_time_slot: slots[1],
          assigned_team: teams[2],
          confirmation_sent: false,
        },
      },
    ];
    const onAssignTeam = vi.fn();

    // Act
    const view = render(TimeSlotGrid, {
      ...schedulingProps,
      timeSlots: slots,
      teams,
      bookings,
      assignments: new Map([
        ['current', 'slot-1'],
        ['optional', 'slot-1'],
        ['other-slot', 'slot-2'],
      ]),
      schedulingInputs: new Map<string, AssignmentInput>([
        [
          'other-slot',
          {
            phase: 'saving',
            sourceSlotId: 'slot-1',
            patch: { assigned_time_slot: 'slot-1', assigned_team: teams[2].documentId },
          },
        ],
      ]),
      loadingBookings: new Set<string>(),
      canEdit: true,
      onAssign: vi.fn(),
      onAssignTeam,
      onShowDetails: vi.fn(),
    });
    const select = page.getByRole('combobox', { name: 'Team: Current Family', exact: true });
    const current = select.getByRole('option', { name: /Current ·/ });
    const busy = select.getByRole('option', { name: /Busy ·/ });
    const free = select.getByRole('option', { name: /Free ·/ });

    // Assert
    await expect.element(current).toHaveTextContent('Current · Besuche: 1 · Aktuelles Team');
    await expect.element(current).not.toHaveTextContent(/Belegt|Frei/);
    await expect.element(busy).toHaveTextContent('Busy · Besuche: 1 · Belegt in diesem Zeitslot');
    await expect.element(free).toHaveTextContent('Free · Besuche: 1 · Frei in diesem Zeitslot');
    await expect.element(busy).toBeEnabled();
    await expect.element(free).toBeEnabled();

    // Act
    await select.selectOptions(teams[1].documentId);

    // Assert
    expect(onAssignTeam).toHaveBeenCalledExactlyOnceWith('current', 'slot-1', teams[1].documentId);
    await expect.element(select).toHaveValue(teams[0].documentId);

    // Act
    await view.rerender({
      bookings: bookings.map((booking) =>
        booking.documentId === 'optional'
          ? { ...booking, confirmation: { ...booking.confirmation, assigned_time_slot: slots[1] } }
          : booking,
      ),
      assignments: new Map([
        ['current', 'slot-1'],
        ['optional', 'slot-2'],
        ['other-slot', 'slot-2'],
      ]),
    });

    // Assert
    await expect.element(busy).toHaveTextContent('Busy · Besuche: 1 · Frei in diesem Zeitslot');
    await expect.element(current).toHaveTextContent('Current · Besuche: 1 · Aktuelles Team');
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
      const teamDayLabel = '07.12.2026';
      // Act
      render(TimeSlotGrid, {
        ...schedulingProps,
        timeSlots: [createMockTimeSlot('slot', '2026-12-06T00:30:00Z', '2026-12-06T01:00:00Z', 2)],
        bookings: [],
        assignments: new Map(),
        loadingBookings: new Set<string>(),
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
      await expect.element(page.getByTestId('day-label').nth(1)).toHaveTextContent(teamDayLabel);
      await expect
        .element(page.getByRole('button', { name: `Team erstellen: ${teamDayLabel}`, exact: true }))
        .toBeEnabled();
      expect(page.getByTestId('day-group').nth(1).getByTestId('time-slot-cell').all()).toHaveLength(
        0,
      );
    },
  );

  it('TimeSlotGrid_SavedConfirmationWork_Expect_UniquePendingCountConsistentCopiesAndOptionalSlotGuidance', async () => {
    // Arrange
    const timeSlots = ['slot-1', 'slot-2'].map((id) =>
      createMockTimeSlot(id, '2026-12-06T18:00:00Z', '2026-12-06T18:30:00Z', 3),
    );
    const pending = {
      ...createMockBooking('pending', 'Pending', 'Family', ['slot-1', 'slot-2']),
      confirmation: {
        id: 'confirmation-pending',
        assigned_time_slot: timeSlots[0],
        assigned_team: { documentId: 'team-a', name: 'Team A', date: '2026-12-06' },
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
    const onShowDetails = vi.fn();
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
      canEdit: true,
      onAssign: vi.fn(),
      onShowDetails,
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
        // Act
        const disclosure = row.getByRole('button', { name: `Aufklappen: ${name}`, exact: true });
        if (disclosure.all().length > 0) await disclosure.click();
        await row.getByRole('button', { name: `Details: ${name}`, exact: true }).click();

        // Assert
        expect(onShowDetails).toHaveBeenLastCalledWith(bookingId);
        expect(row.getByTestId('confirmation-status').all()).toHaveLength(0);
        expect(row.getByRole('link', { name: 'Bestätigung vorbereiten' }).all()).toHaveLength(0);
      }
    }
    const optional = page.getByRole('group', { name: 'Optional Family', exact: true });
    expect(optional.getByTestId('confirmation-status').all()).toHaveLength(0);
    expect(optional.getByRole('link', { name: 'Bestätigung vorbereiten' }).all()).toHaveLength(0);
    // Act
    await optional.getByRole('button', { name: 'Details: Optional Family', exact: true }).click();

    // Assert
    expect(onShowDetails).toHaveBeenCalledTimes(5);
    expect(onShowDetails).toHaveBeenLastCalledWith('optional');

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

  it('TimeSlotGrid_DirectVisitWithUnconfiguredPreferenceAndUnknownDuration_Expect_RouteAndIncompleteCheck', async () => {
    // Arrange
    const team = { documentId: 'team-a', name: 'Team A', date: '2026-12-06' };
    const booking: AdminBooking = {
      ...createMockBooking('direct', 'Direct', 'Family', ['removed-slot']),
      confirmation: {
        id: 'confirmation-direct',
        assigned_time_slot: null,
        assigned_time_slot_overwrite: '2026-12-06T12:00:00Z',
        assigned_team: team,
        assigned_visit_duration_ms: null,
        confirmation_sent: false,
      },
    };

    // Act
    render(TimeSlotGrid, {
      ...schedulingProps,
      bookings: [booking],
      teams: [team],
      timeSlots: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      canEdit: true,
      onAssign: vi.fn(),
      onShowDetails: vi.fn(),
    });
    await page.getByRole('button', { name: /Bestätigung ausstehend:/ }).click();

    // Assert
    const visit = page.getByTestId('team-route-visit');
    await expect.element(visit).toBeVisible();
    await expect
      .element(visit.getByTestId('route-appointment'))
      .toHaveTextContent(/^06\.12\.2026 12:00 Uhr$/);
    await expect.element(visit).toHaveTextContent('Konfliktprüfung unvollständig');
    await expect
      .element(visit.getByRole('button', { name: 'Details: Direct Family' }))
      .toHaveFocus();
  });

  it('TimeSlotGrid_SharedAssignmentsAndWork_Expect_UniqueCountsMembershipAndFocusedReveal', async () => {
    // Arrange
    const activeBackground = 'oklch(0.97 0.014 254.604)';
    const inactiveBackground = /(?:rgba\(0, 0, 0, 0\)|oklab\(0 0 0 \/ 0\))/;
    const activeInsetBorder = /oklch\(0\.623 0\.214 259\.815\) 0px 0px 0px 3px inset/;
    const focusRing = /(?:^|,\s*)oklch\(0\.769 0\.188 70\.08\) 0px 0px 0px 2px(?:,|$)/;
    const noShadow = 'none';
    function getRelativeBounds(
      element: Element,
      container: Element,
    ): { left: number; top: number; width: number; height: number } {
      const bounds = element.getBoundingClientRect();
      const containerBounds = container.getBoundingClientRect();
      return {
        left: bounds.left - containerBounds.left,
        top: bounds.top - containerBounds.top,
        width: bounds.width,
        height: bounds.height,
      };
    }

    const timeSlots = ['slot-1', 'slot-2', 'slot-3'].map((id, index) =>
      createMockTimeSlot(
        id,
        `2024-12-05T${18 + index}:00:00Z`,
        `2024-12-05T${18 + index}:30:00Z`,
        3,
      ),
    );
    const bookings = [
      {
        ...createMockBooking('flagged', 'Flagged', 'Family', ['slot-1', 'slot-2']),
        confirmation: {
          id: 'confirmation-flagged',
          assigned_time_slot: timeSlots[2],
          confirmation_sent: false,
        },
      },
      createMockBooking('remaining', 'Remaining', 'Family', ['slot-1', 'slot-2']),
      {
        ...createMockBooking('optional-assigned', 'Optional', 'Assigned', []),
        confirmation: {
          id: 'confirmation-optional',
          assigned_time_slot: timeSlots[1],
          assigned_team: { documentId: 'team-a', name: 'Team A', date: '2024-12-05' },
          confirmation_sent: false,
        },
      },
      createMockBooking('optional-open', 'Optional', 'Open', []),
    ];
    const onAssign = vi.fn();
    const onShowDetails = vi.fn();
    const view = render(TimeSlotGrid, {
      ...schedulingProps,
      timeSlots,
      bookings,
      assignments: new Map([
        ['flagged', 'slot-3'],
        ['optional-assigned', 'slot-2'],
      ]),
      loadingBookings: new Set<string>(),
      canEdit: true,
      onAssign,
      onShowDetails,
    });

    // Assert
    const remaining = page.getByRole('button', { name: /Noch mit Wunschzeit zuzuweisen:/ });
    const flagged = page.getByRole('button', { name: /Auffällige Zuweisungen:/ });
    const optional = page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ });
    await expect.element(remaining).toHaveTextContent(': 1');
    await expect.element(flagged).toHaveTextContent(': 1');
    await expect.element(optional).toHaveTextContent('2 · davon unzugewiesen: 1');
    const teamless = page.getByRole('button', { name: /Mit Wunschzeit ohne Team:/ });
    await expect.element(teamless).toHaveTextContent(': 1');
    const remainingGroup = page.getByTestId('remaining-bookings');
    const teamlessGroup = page.getByTestId('teamless-bookings');
    const remainingItem = remainingGroup.getByTestId('planning-work-item');
    await expect.element(remainingGroup).toHaveTextContent('Ohne zugewiesenen Zeitslot (1)');
    await expect.element(teamlessGroup).toHaveTextContent('Mit Termin, ohne Team (1)');
    expect(remainingGroup.getByTestId('planning-work-item').all()).toHaveLength(1);
    expect(teamlessGroup.getByTestId('planning-work-item').all()).toHaveLength(1);
    for (const group of [remainingGroup, teamlessGroup]) {
      expect(group.element().querySelector('input,select')).toBeNull();
    }
    expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(6);
    expect(page.getByTestId('time-slot-cell').all()).toHaveLength(timeSlots.length);
    const cells = await Promise.all(timeSlots.map((slot) => getSlotCell(slot.documentId)));
    for (const cell of cells) {
      expect(
        cell.getByRole('combobox', { name: 'Zeitslot: Flagged Family', exact: true }).all(),
      ).toHaveLength(0);
      // Act
      const disclosure = cell.getByRole('button', {
        name: 'Aufklappen: Flagged Family',
        exact: true,
      });
      if (disclosure.all().length > 0) await disclosure.click();

      // Assert
      await expect
        .element(cell.getByRole('checkbox', { name: 'Flagged Family', exact: true }))
        .toBeEnabled();
    }
    await expect
      .element(cells[2].getByRole('checkbox', { name: 'Flagged Family', exact: true }))
      .toBeChecked();
    for (const cell of cells.slice(0, 2)) {
      await expect
        .element(cell.getByRole('checkbox', { name: 'Flagged Family', exact: true }))
        .not.toBeChecked();
    }
    const remainingOccurrences = cells.slice(0, 2).map((cell) => {
      const item = cell.getByRole('group', { name: 'Remaining Family', exact: true });
      return {
        item,
        container: cell.element(),
        bounds: getRelativeBounds(item.element(), cell.element()),
      };
    });

    // Act
    const remainingBounds = getRelativeBounds(remainingItem.element(), remainingGroup.element());
    remaining.element().focus();
    await userEvent.keyboard('{Enter}');

    // Assert
    expect(document.activeElement?.getAttribute('data-booking-id')).toBe('remaining');
    expect(remainingGroup.element().contains(document.activeElement)).toBe(true);
    const remainingStyle = getComputedStyle(remainingItem.element());
    expect(remainingStyle.backgroundColor).toBe(activeBackground);
    expect(remainingStyle.boxShadow).toMatch(activeInsetBorder);
    expect(remainingStyle.boxShadow).toMatch(focusRing);
    expect(getRelativeBounds(remainingItem.element(), remainingGroup.element())).toEqual(
      remainingBounds,
    );
    for (const { item: occurrence, container, bounds } of remainingOccurrences) {
      await expect
        .poll(() => getComputedStyle(occurrence.element()).backgroundColor)
        .toBe(activeBackground);
      const style = getComputedStyle(occurrence.element());
      expect(style.boxShadow).toMatch(activeInsetBorder);
      expect(getRelativeBounds(occurrence.element(), container)).toEqual(bounds);
    }

    // Act
    await teamless.click();

    // Assert
    expect(document.activeElement?.getAttribute('data-booking-id')).toBe('flagged');
    expect(teamlessGroup.element().contains(document.activeElement)).toBe(true);
    const inactiveStyle = getComputedStyle(remainingItem.element());
    expect(inactiveStyle.backgroundColor).toMatch(inactiveBackground);
    expect(inactiveStyle.boxShadow).toBe(noShadow);
    for (const { item: occurrence } of remainingOccurrences) {
      await expect
        .poll(() => getComputedStyle(occurrence.element()).backgroundColor)
        .toMatch(inactiveBackground);
      expect(getComputedStyle(occurrence.element()).boxShadow).toBe(noShadow);
    }
    const focusedWorkItem = teamlessGroup.getByTestId('planning-work-item');
    const focusedWorkStyle = getComputedStyle(focusedWorkItem.element());
    expect(focusedWorkStyle.backgroundColor).toBe(activeBackground);
    expect(focusedWorkStyle.boxShadow).toMatch(activeInsetBorder);

    // Act
    await teamlessGroup
      .getByRole('button', { name: 'Details: Flagged Family', exact: true })
      .click();
    await remainingGroup.getByTestId('planning-work-item').getByText('Remaining Family').click();

    // Assert
    expect(onShowDetails).toHaveBeenCalledExactlyOnceWith('flagged');
    await expect
      .poll(
        () =>
          getComputedStyle(
            cells[0].getByRole('group', { name: 'Remaining Family', exact: true }).element(),
          ).backgroundColor,
      )
      .toBe(activeBackground);
    onShowDetails.mockClear();

    // Act
    await flagged.click();

    // Assert
    expect(document.activeElement?.getAttribute('data-booking-id')).toBe('flagged');

    // Act
    await cells[1].getByRole('button', { name: 'Einklappen: Flagged Family', exact: true }).click();
    const collapsedDisclosure = cells[1].getByRole('button', {
      name: 'Aufklappen: Flagged Family',
      exact: true,
    });
    const collapsedOccurrence = collapsedDisclosure
      .element()
      .closest<HTMLElement>('[role="group"]')!;
    await userEvent.click(collapsedOccurrence);

    // Assert
    expect(getComputedStyle(collapsedOccurrence).boxShadow).toMatch(activeInsetBorder);
    const supplementary = page.getByTestId('optional-bookings');
    await supplementary
      .getByText('Ohne Wunschzeit – optionale Buchungen (2)', { exact: true })
      .click();
    await expect.element(supplementary).toHaveAttribute('open');
    await expect
      .poll(() => getComputedStyle(collapsedOccurrence).backgroundColor)
      .toBe(activeBackground);
    const collapsedStyle = getComputedStyle(collapsedOccurrence);
    expect(collapsedStyle.boxShadow).toMatch(activeInsetBorder);

    // Act
    await cells[1]
      .getByRole('group', { name: 'Optional Assigned', exact: true })
      .getByTestId('booking-address')
      .click();

    // Assert
    expect(getComputedStyle(collapsedOccurrence).boxShadow).toBe(noShadow);
    await expect.element(supplementary).toHaveAttribute('open');
    const optionalCopy = supplementary.getByTestId('optional-booking-item').all()[0];
    await expect
      .poll(() => getComputedStyle(optionalCopy.element()).backgroundColor)
      .toBe(activeBackground);
    const optionalCopyStyle = getComputedStyle(optionalCopy.element());
    expect(optionalCopyStyle.boxShadow).toMatch(activeInsetBorder);
    await expect
      .element(cells[1].getByRole('checkbox', { name: 'Optional Assigned', exact: true }))
      .toBeChecked();
    expect(onAssign).not.toHaveBeenCalled();

    // Act
    await flagged.click();

    // Assert
    await expect
      .poll(() => getComputedStyle(optionalCopy.element()).backgroundColor)
      .toMatch(inactiveBackground);
    expect(getComputedStyle(optionalCopy.element()).boxShadow).toBe(noShadow);
    expect(
      getComputedStyle(
        cells[1].getByRole('group', { name: 'Flagged Family', exact: true }).element(),
      ).boxShadow,
    ).toMatch(activeInsetBorder);

    // Act
    await optionalCopy
      .getByRole('button', { name: 'Details: Optional Assigned', exact: true })
      .click();

    // Assert
    expect(onShowDetails).toHaveBeenCalledExactlyOnceWith('optional-assigned');

    // Act
    await view.rerender({
      assignments: new Map([['flagged', 'slot-2']]),
      bookings: bookings.map((booking) => ({
        ...booking,
        confirmation:
          booking.documentId === 'flagged'
            ? { ...booking.confirmation!, assigned_time_slot: timeSlots[1] }
            : undefined,
      })),
    });

    // Assert
    await expect.element(flagged).toHaveTextContent(': 0');
    await expect.element(flagged).toBeDisabled();
    await expect.element(optional).toHaveTextContent('2 · davon unzugewiesen: 2');
    expect(
      cells[1].getByRole('checkbox', { name: 'Flagged Family', exact: true }).all(),
    ).toHaveLength(1);
    expect(cells[2].getByTestId('booking-checkbox-item').all()).toHaveLength(0);
  });

  it.each(['remaining', 'teamless'] as const)(
    'TimeSlotGrid_Locations%s_Expect_VillageStreetNaturalNumberAndStableIdentityOrder',
    async (group) => {
      // Arrange
      const timeSlots = [
        createMockTimeSlot('slot-1', '2024-12-05T18:00:00Z', '2024-12-05T18:30:00Z', 3),
      ];
      const bookings: AdminBooking[] = [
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
      if (group === 'teamless') {
        for (const booking of bookings) {
          booking.confirmation = {
            id: `confirmation-${booking.documentId}`,
            assigned_time_slot: timeSlots[0],
            confirmation_sent: false,
          };
        }
      }
      const originalOrder = bookings.map((booking) => booking.documentId);

      // Act
      render(TimeSlotGrid, {
        ...schedulingProps,
        canEdit: false,
        onShowDetails: vi.fn(),
        timeSlots,
        bookings,
        assignments: new Map(
          group === 'teamless' ? bookings.map((booking) => [booking.documentId, 'slot-1']) : [],
        ),
        loadingBookings: new Set<string>(),
        onAssign: vi.fn(),
      });

      // Assert
      expect(
        page
          .getByTestId('booking-checkbox-item')
          .all()
          .map((row) => row.element().getAttribute('data-booking-id')),
      ).toEqual(['street', 'name', 'a', 'b', 'c', 'd', 'z']);
      const workGroup = page.getByTestId(`${group}-bookings`);
      expect(
        workGroup
          .getByTestId('planning-work-item')
          .all()
          .map((row) => row.element().getAttribute('data-booking-id')),
      ).toEqual(['street', 'name', 'a', 'b', 'c', 'd', 'z']);
      await expect.element(workGroup).toHaveTextContent('Amselweg 99, 12345 Aachen');
      await expect
        .element(workGroup.getByRole('button', { name: 'Details: Zoe Family', exact: true }).nth(0))
        .toBeEnabled();
      expect(bookings.map((booking) => booking.documentId)).toEqual(originalOrder);
    },
  );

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
      createMockTimeSlot('late', '2024-12-05T23:30:00Z', '2024-12-06T00:00:00Z', 3),
      createMockTimeSlot('early', '2024-12-05T14:30:00Z', '2024-12-05T15:00:00Z', 3),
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
      onAssign: vi.fn(),
    });

    // Assert
    const groups = page.getByTestId('day-group').all();
    expect(groups).toHaveLength(2);
    await expect.element(groups[0]).toHaveAttribute('data-date', '2024-12-05');
    await expect.element(groups[1]).toHaveAttribute('data-date', '2024-12-06');
    await expect.element(groups[0].getByTestId('day-label')).toHaveTextContent(/^05\.12\.2024$/);
    await expect.element(groups[1].getByTestId('day-label')).toHaveTextContent(/^06\.12\.2024$/);
    await expect
      .element(groups[0].getByTestId('time-slot-label'))
      .toHaveTextContent(/^05\.12\.2024 23:30 - 06\.12\.2024 00:00 Uhr$/);
    await expect
      .element(groups[1].getByTestId('time-slot-label'))
      .toHaveTextContent(/^06\.12\.2024 08:30 - 09:00 Uhr$/);
  });

  it('TimeSlotGrid_MixedRawIdentities_Expect_DocumentSelectionAndCallbacks', async () => {
    // Arrange
    const timeSlots = [
      {
        ...createMockTimeSlot('slot-a', '2024-12-05T18:00:00Z', '2024-12-05T18:30:00Z', 1),
        id: '17',
      },
      {
        ...createMockTimeSlot('slot-b', '2024-12-05T19:00:00Z', '2024-12-05T19:30:00Z', 1),
        id: '18',
      },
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
      onAssign,
    });

    // Assert
    const cells = await Promise.all(timeSlots.map((slot) => getSlotCell(slot.documentId)));
    const aliceItems = cells.map((cell) => cell.getByTestId('booking-checkbox-item').nth(0));
    await expect
      .element(page.getByTestId('time-slot-cell').nth(0))
      .toHaveAttribute('data-slot-id', 'slot-a');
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
    // Act
    await cells[1].getByRole('button', { name: 'Aufklappen: Alice Smith', exact: true }).click();

    // Assert
    await expect.element(cells[1].getByTestId('booking-checkbox')).not.toBeDisabled();
    await cells[1].getByTestId('booking-address').click();
    for (const item of aliceItems) {
      await expect.element(item).toHaveClass('bg-blue-50');
    }
    await cells[1].getByTestId('booking-checkbox').click();
    expect(onAssign).toHaveBeenLastCalledWith('booking-a', 'slot-b');
    await view.rerender({ assignments: new Map([['booking-a', 'slot-b']]) });
    await cells[0].getByRole('button', { name: 'Aufklappen: Alice Smith', exact: true }).click();
    await expect.element(cells[0].getByRole('checkbox', { name: 'Alice Smith' })).not.toBeChecked();
    await expect.element(cells[0].getByRole('checkbox', { name: 'Bob Jones' })).not.toBeDisabled();
    await expect.element(cells[0].getByTestId('capacity-warning')).not.toBeInTheDocument();
    await expect.element(cells[1].getByTestId('capacity-warning')).toHaveTextContent('(1/1)');
    await expect.element(cells[1].getByTestId('booking-checkbox')).toBeChecked();
    await cells[1].getByTestId('booking-checkbox').click();
    expect(onAssign).toHaveBeenLastCalledWith('booking-a', null);
    await view.rerender({ loadingBookings: new Set(['booking-a']) });
    for (const cell of cells) {
      await expect.element(cell.getByRole('checkbox', { name: 'Alice Smith' })).not.toBeDisabled();
      expect(
        cell
          .getByRole('checkbox', { name: 'Alice Smith' })
          .element()
          .closest('[data-booking-id]')
          ?.querySelector('svg.animate-spin'),
      ).toBeInTheDocument();
    }
  });
  it.each([1, 2])(
    'TimeSlotGrid_PerSlotCapacityWith%sAssigned_Expect_CurrentRemovalAndDestinationSpecificControls',
    async (assignedCount) => {
      // Arrange
      const timeSlots = [
        {
          ...createMockTimeSlot('slot-a', '2024-12-05T18:00:00Z', '2024-12-05T18:30:00Z', 1),
          id: '17',
        },
        {
          ...createMockTimeSlot('slot-b', '2024-12-05T19:00:00Z', '2024-12-05T19:30:00Z', 3),
          id: '18',
        },
      ];
      const team = { documentId: 'team-a', name: 'North', date: '2024-12-05' };
      const alice = createMockBooking('booking-a', 'Alice', 'Smith', ['slot-a', 'slot-b']);
      alice.confirmation = {
        id: 'confirmation-a',
        assigned_time_slot: timeSlots[0],
        assigned_team: team,
        confirmation_sent: false,
      };
      const bookings = [
        alice,
        createMockBooking('booking-b', 'Bob', 'Jones', ['slot-a', 'slot-b']),
        createMockBooking('booking-c', 'Carol', 'White', []),
        createMockBooking('booking-d', 'Dave', 'Brown', []),
        ...(assignedCount === 2 ? [createMockBooking('overflow', 'Overflow', 'Family', [])] : []),
      ];
      const assignments = new Map([
        ['booking-a', 'slot-a'],
        ['booking-c', 'slot-b'],
        ['booking-d', 'slot-b'],
      ]);
      if (assignedCount === 2) assignments.set('overflow', 'slot-a');
      const onAssign = vi.fn();
      const onAssignTeam = vi.fn();

      // Act
      render(TimeSlotGrid, {
        ...schedulingProps,
        timeSlots,
        bookings,
        teams: [team],
        assignments,
        loadingBookings: new Set<string>(),
        canEdit: true,
        onAssign,
        onAssignTeam,
        onShowDetails: vi.fn(),
      });
      const cells = page.getByTestId('time-slot-cell').all();
      const current = cells[0].getByRole('checkbox', { name: 'Alice Smith', exact: true });
      const blocked = cells[0].getByRole('checkbox', { name: 'Bob Jones', exact: true });
      const available = cells[1].getByRole('checkbox', { name: 'Bob Jones', exact: true });
      const blockedTeam = cells[0].getByRole('combobox', { name: 'Team: Bob Jones', exact: true });
      const availableTeam = cells[1].getByRole('combobox', {
        name: 'Team: Bob Jones',
        exact: true,
      });

      // Assert
      await expect
        .element(cells[0].getByTestId('capacity-warning'))
        .toHaveTextContent(`(${assignedCount}/1)`);
      expect(cells[1].getByTestId('capacity-warning').all()).toHaveLength(0);
      await expect.element(current).toBeChecked();
      await expect.element(current).toBeEnabled();
      await expect
        .element(cells[0].getByRole('combobox', { name: 'Team: Alice Smith', exact: true }))
        .toBeEnabled();
      await expect.element(blocked).toBeDisabled();
      await expect.element(blockedTeam).toBeDisabled();
      await expect.element(blockedTeam.getByRole('option', { name: /North ·/ })).toBeDisabled();
      await expect.element(available).toBeEnabled();
      await expect.element(availableTeam).toBeEnabled();
      await expect.element(availableTeam.getByRole('option', { name: /North ·/ })).toBeEnabled();

      // Act
      await current.click();

      // Assert
      expect(onAssign).toHaveBeenCalledExactlyOnceWith('booking-a', null);

      // Act
      const currentTeam = cells[0]
        .getByRole('combobox', { name: 'Team: Alice Smith', exact: true })
        .element() as HTMLSelectElement;
      currentTeam.selectedIndex = currentTeam.querySelector<HTMLOptionElement>(
        'option[data-remove-team]',
      )!.index;
      currentTeam.dispatchEvent(new Event('change', { bubbles: true }));

      // Assert
      expect(onAssignTeam).toHaveBeenCalledExactlyOnceWith('booking-a', 'slot-a', null);

      // Act
      await available.click();
      await availableTeam.selectOptions(team.documentId);

      // Assert
      expect(onAssign).toHaveBeenLastCalledWith('booking-b', 'slot-b');
      expect(onAssignTeam).toHaveBeenLastCalledWith('booking-b', 'slot-b', team.documentId);
    },
  );

  it('shows empty state when no time slots', async () => {
    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots: [],
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
    });

    await expect.element(page.getByText('Keine Zeitslots verfügbar')).toBeInTheDocument();
    const dayGroups = await page.getByTestId('day-group').all();
    expect(dayGroups.length).toBe(0);
  });

  it('groups time slots by day', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
      createMockTimeSlot('2', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00', 3),
      createMockTimeSlot('3', '2024-12-06T19:00:00+01:00', '2024-12-06T19:30:00+01:00', 3),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
    });

    const dayGroups = await page.getByTestId('day-group').all();
    expect(dayGroups).toHaveLength(2);
    await expect.element(dayGroups[0]).toHaveAttribute('data-date', '2024-12-05');
    await expect.element(dayGroups[1]).toHaveAttribute('data-date', '2024-12-06');
  });

  it('displays day labels in German format', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
    });

    await expect.element(page.getByTestId('day-label')).toHaveTextContent(/^05\.12\.2024$/);
  });

  it('sorts time slots within each day by start time', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00', 3),
      createMockTimeSlot('2', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
      createMockTimeSlot('3', '2024-12-05T21:00:00+01:00', '2024-12-05T21:30:00+01:00', 3),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
    });

    const cells = await page.getByTestId('time-slot-cell').all();
    await expect.element(cells[0]).toHaveAttribute('data-slot-id', '2');
    await expect.element(cells[1]).toHaveAttribute('data-slot-id', '1');
    await expect.element(cells[2]).toHaveAttribute('data-slot-id', '3');
  });

  it('sorts day groups chronologically', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-07T19:00:00+01:00', '2024-12-07T19:30:00+01:00', 3),
      createMockTimeSlot('2', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
      createMockTimeSlot('3', '2024-12-06T19:00:00+01:00', '2024-12-06T19:30:00+01:00', 3),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
    });

    const dayGroups = await page.getByTestId('day-group').all();
    await expect.element(dayGroups[0]).toHaveAttribute('data-date', '2024-12-05');
    await expect.element(dayGroups[1]).toHaveAttribute('data-date', '2024-12-06');
    await expect.element(dayGroups[2]).toHaveAttribute('data-date', '2024-12-07');
  });

  it('renders TimeSlotCell for each time slot', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
      createMockTimeSlot('2', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00', 3),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
    });

    const cells = await page.getByTestId('time-slot-cell').all();
    expect(cells).toHaveLength(2);
  });

  it('filters bookings for each time slot correctly', async () => {
    const timeSlots = [
      createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
      createMockTimeSlot('slot-2', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00', 3),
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
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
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
      onAssign: vi.fn(),
    });

    const checkbox = page.getByTestId('booking-checkbox');
    await expect.element(checkbox).toBeChecked();
    await expect.element(checkbox).not.toBeDisabled();
    expect(
      checkbox.element().closest('[data-booking-id]')?.querySelector('svg.animate-spin'),
    ).toBeInTheDocument();
  });

  it.each([1280, 1279, 390, 375])(
    'TimeSlotGrid_Viewport%ipx_Expect_DayColumnsOrDayMajorStack',
    async (width_px) => {
      // Arrange
      await page.viewport(width_px, 900);
      const timeSlots = [
        createMockTimeSlot('3', '2024-12-06T16:00:00Z', '2024-12-06T16:30:00Z', 3),
        createMockTimeSlot('1', '2024-12-05T18:00:00Z', '2024-12-05T18:30:00Z', 3),
        createMockTimeSlot('5', '2024-12-06T21:00:00Z', '2024-12-06T21:30:00Z', 3),
        createMockTimeSlot('2', '2024-12-05T19:00:00Z', '2024-12-05T19:30:00Z', 3),
        createMockTimeSlot('4', '2024-12-06T18:45:00Z', '2024-12-06T19:15:00Z', 3),
      ];
      // Act
      render(TimeSlotGrid, {
        ...schedulingProps,
        canEdit: true,
        onShowDetails: vi.fn(),
        timeSlots,
        teams: [
          { documentId: 'team-north', name: 'North', date: '2024-12-05' },
          { documentId: 'team-tomorrow', name: 'Tomorrow', date: '2024-12-06' },
        ],
        bookings: [
          ...Array.from({ length: 6 }, (_, index) =>
            createMockBooking(`booking-${index}`, 'Alice', 'Smith', ['1']),
          ),
          {
            ...createMockBooking('teamless', 'Teamless', 'Family', ['1']),
            location: {
              street: 'A long street name for wrapping',
              house_number: '12a',
              zip_code: '12345',
              place: 'A long village name for wrapping',
            },
            confirmation: {
              id: 'confirmation-teamless',
              assigned_time_slot: timeSlots[1],
              confirmation_sent: false,
            },
          },
          createMockBooking('optional', 'Optional', 'Family', []),
        ],
        assignments: new Map([['teamless', '1']]),
        loadingBookings: new Set<string>(),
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
      const workBounds = ['remaining-bookings', 'teamless-bookings', 'optional-bookings'].map(
        (id) => page.getByTestId(id).element().getBoundingClientRect(),
      );
      expect(workBounds[0].top).toBeGreaterThanOrEqual(
        Math.max(...bounds.map((bound) => bound.bottom)),
      );
      expect(workBounds[1].top).toBeGreaterThanOrEqual(workBounds[0].bottom);
      expect(workBounds[2].top).toBeGreaterThanOrEqual(workBounds[1].bottom);
      expect(
        document.documentElement.scrollWidth,
        JSON.stringify(
          bounds.map(({ width, right }, index) => ({
            slotId: cells[index].element().getAttribute('data-slot-id'),
            width_px: width,
            right_px: right,
          })),
        ),
      ).toBeLessThanOrEqual(window.innerWidth);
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
    const timeSlots: PlanningTimeSlot[] = [
      {
        documentId: 'doc-slot-1',
        max_bookings: 3,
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
      onAssign: vi.fn(),
    });

    const items = await page.getByTestId('booking-checkbox-item').all();
    expect(items).toHaveLength(1);
  });

  it('handles bookings matching by documentId', async () => {
    const timeSlots = [
      {
        ...createMockTimeSlot(
          'slot-1',
          '2024-12-05T19:00:00+01:00',
          '2024-12-05T19:30:00+01:00',
          3,
        ),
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
              3,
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
      onAssign: vi.fn(),
    });

    const items = await page.getByTestId('booking-checkbox-item').all();
    expect(items).toHaveLength(1);
  });

  it('handles bookings with id match', async () => {
    const timeSlots = [
      createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
    ];

    const bookings = [
      {
        ...createMockBooking('1', 'Alice', 'Smith', []),
        time_slots: [
          createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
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
      onAssign: vi.fn(),
    });

    const items = await page.getByTestId('booking-checkbox-item').all();
    expect(items).toHaveLength(1);
  });

  it('TimeSlotGrid_ActivateSharedBooking_Expect_PersistentHighlightWithoutHoverActivation', async () => {
    // Arrange
    const timeSlots = [
      createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
      createMockTimeSlot('slot-2', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00', 3),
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
      onAssign: vi.fn(),
    });

    const items = page.getByTestId('booking-checkbox-item').all();
    await items[0].hover();

    // Assert
    for (const item of items) {
      await expect.element(item).not.toHaveClass('bg-blue-50');
    }

    // Act
    await items[0].getByTestId('booking-address').click();

    // Assert
    for (const item of items) {
      await expect.element(item).toHaveClass('bg-blue-50');
    }

    // Act
    await page.getByTestId('day-label').hover();

    // Assert
    for (const item of items) {
      await expect.element(item).toHaveClass('bg-blue-50');
    }
  });

  it('handles multiple days with multiple slots each', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
      createMockTimeSlot('2', '2024-12-05T20:00:00+01:00', '2024-12-05T20:30:00+01:00', 3),
      createMockTimeSlot('3', '2024-12-05T21:00:00+01:00', '2024-12-05T21:30:00+01:00', 3),
      createMockTimeSlot('4', '2024-12-06T19:00:00+01:00', '2024-12-06T19:30:00+01:00', 3),
      createMockTimeSlot('5', '2024-12-06T20:00:00+01:00', '2024-12-06T20:30:00+01:00', 3),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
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
      createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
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
      onAssign,
    });

    await page.getByRole('checkbox').click();

    // Assert
    expect(onAssign).toHaveBeenCalledWith('1', 'slot-1');
  });

  it('groups slots correctly when they span across months', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-11-30T19:00:00+01:00', '2024-11-30T19:30:00+01:00', 3),
      createMockTimeSlot('2', '2024-12-01T19:00:00+01:00', '2024-12-01T19:30:00+01:00', 3),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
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
        max_bookings: 3,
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
      onAssign: vi.fn(),
    });

    // Assert
    const items = await page.getByTestId('booking-checkbox-item').all();
    expect(items).toHaveLength(0);
  });

  it('filters bookings that do not match any time slot', async () => {
    const timeSlots = [
      createMockTimeSlot('slot-1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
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
      onAssign: vi.fn(),
    });

    const checkboxItems = page.getByTestId('booking-checkbox-item').all();
    expect(checkboxItems).toHaveLength(1);
  });

  it('renders with correct grid spacing classes', async () => {
    const timeSlots = [
      createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00', 3),
    ];

    render(TimeSlotGrid, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlots,
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
    });

    const grid = page.getByTestId('time-slot-grid');
    expect(getComputedStyle(grid.element()).gap).toBe('16px');
  });
});
