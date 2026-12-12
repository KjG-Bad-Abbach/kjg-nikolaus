import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import BookingCheckboxGroup from './BookingCheckboxGroup.svelte';
import type { AdminBooking, AssignmentInput, PlanningTimeSlot } from '$lib/types/admin';

const schedulingProps = {
  schedulingInputs: new Map<string, AssignmentInput>(),
  onTimeEdit: vi.fn(),
  allowCapacityOverride: false,
  onCapacityOverride: vi.fn(),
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

const timeSlot: PlanningTimeSlot = {
  documentId: 'slot-1',
  max_bookings: 3,
  start: '2026-12-06T17:00:00Z',
  end: '2026-12-06T17:30:00Z',
};

describe('BookingCheckboxGroup', () => {
  let viewport: { width_px: number; height_px: number };

  beforeEach(() => {
    viewport = { width_px: window.innerWidth, height_px: window.innerHeight };
  });

  afterEach(async () => {
    await page.viewport(viewport.width_px, viewport.height_px);
  });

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
        assigned_time_slot: timeSlot,
        assigned_team: team,
        assigned_time_slot_overwrite: '2026-12-07T18:45:00.000Z',
        confirmation_sent: true,
      };
      const overlap = {
        ...structuredClone(booking),
        id: 'raw-overlap',
        documentId: 'overlap',
      };
      const onAssignTeam = vi.fn();
      const onShowDetails = vi.fn();
      render(BookingCheckboxGroup, {
        ...schedulingProps,
        bookings: [booking],
        allBookings: [booking, overlap],
        timeSlot:
          sourceSlotId === null ? null : { ...timeSlot, documentId: sourceSlotId, max_bookings: 1 },
        teams: catalogAvailable ? [team] : null,
        teamCounts: new Map([['team-a', 2]]),
        assignments: new Map([
          ['1', 'slot-1'],
          ['2', 'slot-2'],
        ]),
        loadingBookings: new Set<string>(),
        canEdit,
        onAssign: vi.fn(),
        onAssignTeam,
        onShowDetails,
        onActivateBooking: vi.fn(),
      });
      // Act
      if (sourceSlotId !== null) {
        await page.getByRole('button', { name: 'Aufklappen: Alice Smith', exact: true }).click();
      }
      const select = page.getByRole('combobox', { name: 'Team: Alice Smith', exact: true });
      const element = select.element() as HTMLSelectElement;
      const remove = element.querySelector<HTMLOptionElement>('option[data-remove-team]')!;

      // Assert
      expect(remove.textContent).toContain('Termin und Zeitslot bleiben erhalten');
      if (canEdit) await expect.element(select).toBeEnabled();
      else await expect.element(select).toBeDisabled();
      if (sourceSlotId === null) {
        expect(element.options).toHaveLength(2);
        await expect.element(select).toHaveValue(team.documentId);
      } else {
        await expect.element(page.getByTestId('booking-checkbox')).toBeDisabled();
      }
      if (sourceSlotId === null || !catalogAvailable) {
        expect(element.querySelectorAll('optgroup')).toHaveLength(0);
      }
      expect(
        element.querySelector<HTMLOptionElement>(`option[value="${team.documentId}"]`)!.disabled,
      ).toBe(true);
      expect(
        element.querySelector<HTMLOptionElement>(`option[value="${team.documentId}"]`)!.textContent,
      ).toContain('Zeitkonflikte: 1');
      await expect.element(select).toHaveValue(sourceSlotId === null ? team.documentId : '');

      // Act
      element.selectedIndex = remove.index;
      element.dispatchEvent(new Event('change', { bubbles: true }));
      await page.getByRole('button', { name: 'Details: Alice Smith', exact: true }).click();

      // Assert
      if (canEdit) expect(onAssignTeam).toHaveBeenCalledExactlyOnceWith('1', sourceSlotId, null);
      else expect(onAssignTeam).not.toHaveBeenCalled();
      expect(onShowDetails).toHaveBeenCalledExactlyOnceWith('1');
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
    'BookingCheckboxGroup_%sFrom%sWithSavedOverride%s_Expect_BookingScopedLocksAndRetainedInput',
    async (phase, sourceSlotId, savedOverride, timeEditable) => {
      // Arrange
      const bookings: AdminBooking[] = [
        createMockBooking('1', 'Alice', 'Smith'),
        createMockBooking('2', 'Bob', 'Jones'),
      ].map((booking) => ({
        ...booking,
        confirmation: {
          id: `confirmation-${booking.documentId}`,
          confirmation_sent: false,
          assigned_time_slot: timeSlot,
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
        bookings,
        allBookings: bookings,
        timeSlot,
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
        canEdit: true,
        allowCapacityOverride: false,
        onCapacityOverride: vi.fn(),
        onAssign,
        onTimeEdit,
        onAssignTeam,
        teams: [{ documentId: 'team-a', name: 'North', date: '2026-12-06' }],
        teamCounts: new Map<string, number>(),
        onShowDetails: vi.fn(),
        onActivateBooking: vi.fn(),
      });
      await page.getByRole('button', { name: 'Aufklappen: Alice Smith', exact: true }).click();

      // Assert
      const alice = page.getByRole('group', { name: 'Alice Smith', exact: true });
      const checkbox = alice.getByRole('checkbox');
      const time = alice.getByLabelText('Geplante Uhrzeit: Alice Smith', { exact: true });
      await expect.element(checkbox).toBeDisabled();
      expect(
        alice.getByRole('combobox', { name: 'Zeitslot: Alice Smith', exact: true }).all(),
      ).toHaveLength(0);
      expect(alice.getByTestId('effective-appointment').all()).toHaveLength(0);
      expect(alice.getByTestId('original-slot-reference').all()).toHaveLength(0);
      await expect
        .element(alice.getByRole('combobox', { name: 'Team: Alice Smith', exact: true }))
        .toBeDisabled();
      await expect.element(time).toHaveValue('19:15');
      if (timeEditable) {
        await expect.element(time).not.toBeDisabled();
      } else {
        await expect.element(time).toBeDisabled();
      }
      expect(alice.getByText('Nicht gespeichert', { exact: true }).all()).toHaveLength(
        phase === 'approval' ? 0 : 1,
      );
      const bob = page.getByRole('group', { name: 'Bob Jones', exact: true });
      await expect.element(bob.getByRole('checkbox')).not.toBeDisabled();
      await expect
        .element(bob.getByRole('combobox', { name: 'Team: Bob Jones', exact: true }))
        .not.toBeDisabled();
      await expect
        .element(bob.getByLabelText('Geplante Uhrzeit: Bob Jones', { exact: true }))
        .not.toBeDisabled();

      // Act
      const checkboxElement = checkbox.element() as HTMLInputElement;
      checkboxElement.checked = true;
      checkboxElement.dispatchEvent(new Event('change', { bubbles: true }));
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
          ['1', '19:20', 'slot-1', false, null],
          ['1', '19:20', 'slot-1', true, null],
        ]);
      } else {
        expect(onTimeEdit).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    [undefined, undefined, 'Adresse fehlt', false],
    [null, null, 'Adresse fehlt', false],
    [
      { street: ' ', house_number: '', zip_code: ' ', place: '' },
      undefined,
      'Adresse fehlt',
      false,
    ],
    [
      { street: ' Bachweg ', house_number: null, zip_code: ' ', place: ' Dorf ' },
      '   ',
      'Bachweg Hausnummer fehlt, PLZ fehlt Dorf',
      false,
    ],
    [
      { street: '', house_number: ' 2 ', zip_code: ' 12345 ', place: ' ' },
      undefined,
      'Straße fehlt 2, 12345 Ort fehlt',
      false,
    ],
    [
      { street: 'Bachweg', house_number: '2', zip_code: '12345', place: 'Dorf' },
      'Ring quietly',
      'Bachweg 2, 12345 Dorf',
      true,
    ],
  ])(
    'BookingCheckboxGroup_Address%jAndNotes%j_Expect_AddressFallbacksAndFilledNotesCue',
    async (location, notes, expectedAddress, notesPresent) => {
      // Arrange
      const notesGap_px = 8;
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
        bookings: [booking],
        allBookings: [booking],
        timeSlot: { ...timeSlot, max_bookings: 1 },
        assignments: new Map(),
        loadingBookings: new Set<string>(),
        canEdit: false,
        onAssign,
        onShowDetails,
        onActivateBooking: vi.fn(),
      });
      await page.getByRole('button', { name: 'Details: Unbenannt', exact: true }).click();

      // Assert
      const details = page.getByRole('button', { name: 'Details: Unbenannt', exact: true });
      const footer = details.element().parentElement!;
      const footerBounds = footer.getBoundingClientRect();
      const detailsBounds = details.element().getBoundingClientRect();
      expect(detailsBounds.left).toBeCloseTo(footerBounds.left, 0);
      expect(page.getByTestId('booking-address').element().textContent).toBe(expectedAddress);
      await expect
        .element(page.getByRole('checkbox', { name: 'Unbenannt', exact: true }))
        .toBeDisabled();
      expect(page.getByTestId('booking-notes-cue').all()).toHaveLength(notesPresent ? 1 : 0);
      if (notesPresent) {
        const notesCue = page.getByTestId('booking-notes-cue').element().getBoundingClientRect();
        expect(notesCue.left).toBeGreaterThan(detailsBounds.right);
        expect(notesCue.left - detailsBounds.right).toBeCloseTo(notesGap_px, 0);
        expect(notesCue.bottom).toBeGreaterThan(detailsBounds.top);
        expect(notesCue.top).toBeLessThan(detailsBounds.bottom);
      }
      expect(onShowDetails).toHaveBeenCalledExactlyOnceWith('doc-1');
      expect(onAssign).not.toHaveBeenCalled();
    },
  );

  it('shows "No bookings" message when bookings array is empty', async () => {
    render(BookingCheckboxGroup, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings: [],
      allBookings: [],
      timeSlot,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    await expect.element(page.getByTestId('no-bookings')).toBeInTheDocument();
    await expect.element(page.getByText('Keine Buchungen')).toBeInTheDocument();
  });

  it('renders checkbox items for each booking', async () => {
    // Arrange
    const bookings = [
      createMockBooking('1', 'Alice', 'Smith'),
      createMockBooking('2', 'Bob', 'Jones'),
    ];

    // Act
    render(BookingCheckboxGroup, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      allBookings: bookings,
      timeSlot,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    // Assert
    const items = page.getByTestId('booking-checkbox-item').all();
    expect(items).toHaveLength(2);
    await expect.element(page.getByText('Alice Smith')).toBeInTheDocument();
    await expect.element(page.getByText('Bob Jones')).toBeInTheDocument();
    const name = page.getByText('Alice Smith', { exact: true }).element().getBoundingClientRect();
    const address = items[0].getByTestId('booking-address').element().getBoundingClientRect();
    expect(address.left).toBeGreaterThanOrEqual(name.right);
    expect(address.top).toBeLessThan(name.bottom);
    expect(address.bottom).toBeGreaterThan(name.top);
    const separators = page.getByRole('separator').all();
    expect(separators).toHaveLength(1);
    const separator = separators[0].element().getBoundingClientRect();
    const group = page.getByTestId('booking-checkbox-group').element().getBoundingClientRect();
    expect(separator.width).toBeCloseTo(group.width * 0.75, 0);
    expect(separator.left + separator.width / 2).toBeCloseTo(group.left + group.width / 2, 0);
  });

  it('checks checkbox when booking is assigned to this slot', async () => {
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const assignments = new Map([['1', 'slot-1']]);

    render(BookingCheckboxGroup, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      allBookings: bookings,
      timeSlot,
      assignments,
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    const checkbox = page.getByTestId('booking-checkbox');
    await expect.element(checkbox).toBeInTheDocument();
    expect(checkbox).toBeChecked();
  });

  it.each([1440, 375])(
    'BookingCheckboxGroup_ElsewhereAssignedAt%ipx_Expect_KeyboardDisclosureAndUncheckedReassignment',
    async (width_px) => {
      // Arrange
      const height_px = 900;
      await page.viewport(width_px, height_px);
      expect(window.innerWidth).toBe(width_px);
      const savedSlot = { ...timeSlot, documentId: 'slot-2' };
      const bookings = [
        {
          ...createMockBooking('1', 'Alice', 'Smith'),
          confirmation: {
            id: 'confirmation-1',
            assigned_time_slot: savedSlot,
            confirmation_sent: false,
          },
        },
      ];
      const assignments = new Map([['1', savedSlot.documentId]]);
      const onAssign = vi.fn();

      // Act
      render(BookingCheckboxGroup, {
        ...schedulingProps,
        canEdit: true,
        onShowDetails: vi.fn(),
        bookings,
        allBookings: bookings,
        timeSlot,
        assignments,
        loadingBookings: new Set<string>(),
        onAssign,
        onActivateBooking: vi.fn(),
      });

      // Assert
      const row = page.getByRole('group', { name: 'Alice Smith', exact: true });
      const disclosure = row.getByRole('button', { name: 'Aufklappen: Alice Smith', exact: true });
      await expect.element(disclosure).toHaveAttribute('aria-expanded', 'false');
      await expect.element(row.getByTestId('booking-address')).toBeVisible();
      expect(row.element().querySelectorAll('input, select')).toHaveLength(0);
      expect(
        row.getByRole('button', { name: 'Details: Alice Smith', exact: true }).all(),
      ).toHaveLength(0);
      const bounds = row.element().getBoundingClientRect();
      expect(bounds.left).toBeGreaterThanOrEqual(0);
      expect(bounds.right).toBeLessThanOrEqual(width_px);
      expect(row.element().scrollWidth).toBeLessThanOrEqual(row.element().clientWidth);
      expect(onAssign).not.toHaveBeenCalled();

      // Act
      (disclosure.element() as HTMLButtonElement).focus();
      await userEvent.keyboard('{Enter}');

      // Assert
      const collapse = row.getByRole('button', { name: 'Einklappen: Alice Smith', exact: true });
      await expect.element(collapse).toHaveAttribute('aria-expanded', 'true');
      await expect.element(collapse).toHaveFocus();
      const time = row.getByLabelText('Geplante Uhrzeit: Alice Smith', { exact: true });
      await expect.element(time).toBeEnabled();
      expect((time.element() as HTMLInputElement).readOnly).toBe(false);
      const checkbox = row.getByTestId('booking-checkbox');
      await expect.element(checkbox).toBeInTheDocument();
      expect(checkbox).not.toBeChecked();
      await expect.element(checkbox).toBeEnabled();
      await expect
        .element(row.getByRole('button', { name: 'Details: Alice Smith', exact: true }))
        .toBeVisible();

      // Act
      await userEvent.keyboard('{Shift>}{Tab}{/Shift}');

      // Assert
      await expect.element(checkbox).toHaveFocus();

      // Act
      await userEvent.keyboard(' ');

      // Assert
      expect(onAssign).toHaveBeenCalledExactlyOnceWith('1', 'slot-1');
      await expect.element(checkbox).not.toBeChecked();

      // Act
      await userEvent.keyboard('{Tab}');
      await userEvent.keyboard(' ');

      // Assert
      await expect.element(disclosure).toHaveAttribute('aria-expanded', 'false');
      expect(row.getByRole('checkbox').all()).toHaveLength(0);
    },
  );

  it('grays out bookings assigned to different slots', async () => {
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const assignments = new Map([['1', 'slot-2']]);

    render(BookingCheckboxGroup, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      allBookings: bookings,
      timeSlot,
      assignments,
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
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
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      allBookings: bookings,
      timeSlot,
      assignments,
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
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
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      allBookings: bookings,
      timeSlot,
      assignments,
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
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
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      allBookings: bookings,
      timeSlot: { ...timeSlot, max_bookings: 1 },
      assignments,
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    const warning = page.getByTestId('capacity-warning');
    await expect.element(warning).toBeInTheDocument();
    expect(warning).toHaveTextContent('Maximale Kapazität erreicht (1/1)');
  });

  it.each(['checkbox', 'name'] as const)(
    'BookingCheckboxGroup_%sClick_Expect_ExactlyOneSlotAssignment',
    async (target) => {
      // Arrange
      const onAssign = vi.fn();
      const bookings = [createMockBooking('1', 'G', 'B')];

      render(BookingCheckboxGroup, {
        ...schedulingProps,
        canEdit: true,
        onShowDetails: vi.fn(),
        bookings,
        allBookings: bookings,
        timeSlot,
        assignments: new Map(),
        loadingBookings: new Set<string>(),
        onAssign,
        onActivateBooking: vi.fn(),
      });

      // Act
      const control =
        target === 'checkbox'
          ? page.getByTestId('booking-checkbox')
          : page.getByText('G B', { exact: true });
      await control.click();

      // Assert
      expect(onAssign).toHaveBeenCalledExactlyOnceWith('1', 'slot-1');
    },
  );

  it('calls onAssign with null when checkbox is unchecked', async () => {
    // Arrange
    const onAssign = vi.fn();
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const assignments = new Map([['1', 'slot-1']]);

    render(BookingCheckboxGroup, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      allBookings: bookings,
      timeSlot,
      assignments,
      loadingBookings: new Set<string>(),
      onAssign,
      onActivateBooking: vi.fn(),
    });

    // Act
    const checkbox = page.getByTestId('booking-checkbox');
    await userEvent.click(checkbox.element());

    // Assert
    expect(onAssign).toHaveBeenCalledExactlyOnceWith('1', null);
  });

  it.each(['AddressClick', 'ChildFocus'] as const)(
    'BookingCheckboxGroup_%s_Expect_ActivationWithoutAssignment',
    async (activation) => {
      // Arrange
      const onActivateBooking = vi.fn();
      const onAssign = vi.fn();
      const bookings = [createMockBooking('1', 'G', 'B')];

      render(BookingCheckboxGroup, {
        ...schedulingProps,
        canEdit: true,
        onShowDetails: vi.fn(),
        bookings,
        allBookings: bookings,
        timeSlot,
        assignments: new Map(),
        loadingBookings: new Set<string>(),
        onAssign,
        onActivateBooking,
      });

      // Act
      const checkbox = page.getByTestId('booking-checkbox');
      if (activation === 'AddressClick') await page.getByTestId('booking-address').click();
      else (checkbox.element() as HTMLInputElement).focus();

      // Assert
      expect(onActivateBooking).toHaveBeenCalledWith('1');
      expect(onAssign).not.toHaveBeenCalled();
      await expect.element(checkbox).not.toBeChecked();
    },
  );

  it('BookingCheckboxGroup_ActiveBooking_Expect_HighlightedRow', async () => {
    // Arrange
    const activeBackground = 'oklch(0.97 0.014 254.604)';
    const activeInsetBorder = /oklch\(0\.623 0\.214 259\.815\) 0px 0px 0px 3px inset/;
    const focusRing = /(?:^|,\s*)oklch\(0\.769 0\.188 70\.08\) 0px 0px 0px 2px(?:,|$)/;
    const inactiveBackground = 'rgba(0, 0, 0, 0)';
    const noShadow = 'none';
    const bookings = [
      createMockBooking('1', 'Alice', 'Smith'),
      createMockBooking('2', 'Bob', 'Jones'),
    ];

    // Act
    render(BookingCheckboxGroup, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      allBookings: bookings,
      timeSlot,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      activeBookingId: '1',
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    // Assert
    const label = page.getByTestId('booking-checkbox-item');
    const active = label.nth(0).element();
    const activeStyle = getComputedStyle(active);
    expect(activeStyle.backgroundColor).toBe(activeBackground);
    expect(activeStyle.boxShadow).toMatch(activeInsetBorder);
    // Act
    active.focus();

    // Assert
    expect(getComputedStyle(active).boxShadow).toMatch(focusRing);
    expect(getComputedStyle(active).boxShadow).toMatch(activeInsetBorder);
    const inactiveStyle = getComputedStyle(label.nth(1).element());
    expect(inactiveStyle.backgroundColor).toBe(inactiveBackground);
    expect(inactiveStyle.boxShadow).toBe(noShadow);
  });

  it('shows loading spinner when booking is being saved', async () => {
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const loadingBookings = new Set(['1']);

    render(BookingCheckboxGroup, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      allBookings: bookings,
      timeSlot,
      assignments: new Map(),
      loadingBookings,
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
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
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings,
      allBookings: bookings,
      timeSlot,
      assignments: new Map(),
      loadingBookings,
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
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
      canEdit: true,
      onShowDetails: vi.fn(),
      bookings: [booking],
      allBookings: [booking],
      timeSlot,
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    await expect.element(page.getByText('Unbenannt')).toBeInTheDocument();
  });
});
