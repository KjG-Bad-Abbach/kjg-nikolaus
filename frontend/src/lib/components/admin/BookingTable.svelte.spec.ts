import { page, userEvent } from 'vitest/browser';
import { describe, it, expect, vi } from 'vitest';
import { render as renderComponent } from 'vitest-browser-svelte';
import type { ComponentProps } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import BookingTable from './BookingTable.svelte';
import type { AdminBooking, ContactPerson } from '$lib/types/admin';
import {
  createBookingFilters,
  createBookingSortOrder,
  normalizeBookingSearch,
  type BookingFilters,
} from '$lib/utils/adminOverview';

type TableProps = ComponentProps<typeof BookingTable>;

function render(
  component: typeof BookingTable,
  props: Omit<
    TableProps,
    'filters' | 'searches' | 'sortOrder' | 'resetFilters' | 'onOpenDetails'
  > & {
    filters?: BookingFilters;
    searches?: TableProps['searches'];
    onOpenDetails?: TableProps['onOpenDetails'];
  },
): ReturnType<typeof renderComponent<typeof BookingTable>> {
  return renderComponent(component, {
    filters: createBookingFilters(),
    searches: { name: '', email: '', hint: '' },
    sortOrder: createBookingSortOrder(),
    resetFilters: vi.fn(),
    onOpenDetails: vi.fn(),
    ...props,
  });
}

/**
 * Unit tests for BookingTable component
 * Tests sorting, filtering, and display of bookings in a table
 */

describe('BookingTable', () => {
  const deadlineProps = {
    routePlanningDeadline: '2026-12-01T18:00:00Z',
    finalDeadline: '2026-12-03T18:00:00Z',
  };

  it('BookingTable_EntryFocusWithoutSelection_Expect_TargetRowFocused', async () => {
    // Arrange
    const targetBooking = mockBooking2;

    // Act
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, targetBooking],
      focusBookingId: targetBooking.documentId,
    });

    // Assert
    const target = page
      .getByRole('row')
      .filter({ has: page.getByText(targetBooking.contact_person.email, { exact: true }) });
    await expect.element(target).toHaveFocus();
    expect(target.getByRole('checkbox').elements()).toHaveLength(0);
  });

  it('BookingTable_EmailSelection_Expect_VisibleEligibleRowsOnlyAndClearIncludesHiddenRows', async () => {
    // Arrange
    const ready = {
      ...mockBooking2,
      confirmation: {
        ...mockBooking2.confirmation!,
        assigned_time_slot: {
          ...mockBooking1.confirmation!.assigned_time_slot!,
          start: '2024-12-05T19:30:00+01:00',
        },
        assigned_team: { documentId: 'team-a', name: 'North', date: '2024-12-05' },
      },
    };
    const sent = mockBooking1;
    const unassigned = {
      ...mockBooking1,
      documentId: 'unassigned',
      contact_person: { first_name: 'Sam', last_name: 'Pending', email: 'pending@elsewhere.test' },
      time_slots: [],
      confirmation: undefined,
    };
    const ids = new SvelteSet<string>();
    const onOpenDetails = vi.fn();
    const view = render(BookingTable, {
      ...deadlineProps,
      bookings: [ready, sent, unassigned],
      emailDelivery: [],
      onOpenDetails,
      selection: {
        ids,
        onToggle(id) {
          if (!ids.delete(id)) ids.add(id);
        },
        onSelectVisible(idsToSelect) {
          idsToSelect.forEach((id) => ids.add(id));
        },
        onClear: () => ids.clear(),
      },
    });
    const summary = page.getByText(/^In der Tabelle:/);
    const checkbox = (booking: AdminBooking) =>
      page.getByRole('checkbox', {
        name: `Auswählen: ${booking.contact_person.first_name} ${booking.contact_person.last_name}`,
        exact: true,
      });
    const selectVisible = page.getByRole('button', { name: 'Alle sichtbaren auswählen' });
    const clear = page.getByRole('button', { name: 'Auswahl aufheben' });
    const readyLabel = page.getByText(/^➤\s*Termin und Team zugewiesen$/);
    const sentLabel = page.getByTestId('confirmed-sent');

    // Assert
    await expect.element(readyLabel).toBeVisible();
    await expect.element(readyLabel).toHaveClass('text-blue-600');
    expect(readyLabel.element().querySelector('[aria-hidden="true"]')?.textContent).toBe('➤');
    await expect.element(sentLabel).toHaveTextContent(/^✓ Versendet$/);
    await expect.element(sentLabel).toHaveClass('text-green-600');
    await expect.element(checkbox(sent)).toBeDisabled();
    await expect.element(clear).toBeDisabled();

    // Act
    await checkbox(unassigned).click();

    // Assert
    await expect.element(checkbox(unassigned)).toBeChecked();

    // Act
    await checkbox(unassigned).click();

    // Assert
    await expect.element(checkbox(unassigned)).not.toBeChecked();

    // Act
    await checkbox(unassigned).click();
    await view.rerender({ searches: { name: '', email: 'example.com', hint: '' } });
    await selectVisible.click();

    // Assert
    await expect.element(checkbox(unassigned)).not.toBeInTheDocument();
    await expect.element(checkbox(ready)).toBeChecked();
    await expect.element(checkbox(sent)).not.toBeChecked();
    await expect.element(summary).toHaveTextContent(/1 ausgewählt/);
    await expect.element(selectVisible).toBeDisabled();
    expect([...ids]).toEqual([unassigned.documentId, ready.documentId]);
    expect(onOpenDetails).not.toHaveBeenCalled();

    // Act
    await view.rerender({ searches: { name: '', email: 'no.example', hint: '' } });

    // Assert
    await expect
      .element(summary)
      .toHaveTextContent(/0 ausgewählt \(0 zugewiesen \/ 0 mit Wunschzeiten \/ 0 gesamt\)/);
    await expect.element(selectVisible).toBeDisabled();
    await expect.element(clear).toBeEnabled();

    // Act
    await clear.click();
    await view.rerender({ searches: { name: '', email: '', hint: '' } });

    // Assert
    await expect.element(checkbox(unassigned)).not.toBeChecked();
    await expect.element(checkbox(ready)).not.toBeChecked();
    await expect.element(clear).toBeDisabled();
  });

  it('BookingTable_RowSelectionAndInteractiveDescendants_Expect_OnlyPlainClickOrDetailsActivation', async () => {
    // Arrange
    const onOpenDetails = vi.fn();
    render(BookingTable, { ...deadlineProps, bookings: [mockBooking1], onOpenDetails });
    const row = page.getByTestId('booking-row');
    const name = row.getByTestId('booking-name');
    const email = row.getByTestId('booking-email');
    const assignedSlot = row.getByTestId('assigned-slot');
    const ordinaryCell = row.getByRole('cell').first();
    const details = row.getByRole('button', { name: 'Details: John Doe' });
    const textInset_px = 8;
    const paddingInset_px = 8;
    const otherAction = document.createElement('button');
    otherAction.type = 'button';
    const actionLabel = document.createElement('span');
    otherAction.append(actionLabel);
    ordinaryCell.element().append(otherAction);
    const selection = window.getSelection()!;
    selection.selectAllChildren(name.element());

    // Act
    try {
      ordinaryCell.element().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    } finally {
      selection.removeAllRanges();
    }
    actionLabel.click();

    // Assert
    expect(onOpenDetails).not.toHaveBeenCalled();
    await expect.element(row.getByRole('cell').nth(2)).toContainElement(details.element());
    expect(row.element().querySelectorAll('[tabindex]')).toHaveLength(0);

    // Act
    for (const value of [name, email, assignedSlot]) {
      await value.click({ position: { x: textInset_px, y: textInset_px } });
      expect(onOpenDetails).not.toHaveBeenCalled();
      try {
        await value.dblClick({ position: { x: textInset_px, y: textInset_px } });
        const selectedText = selection.toString().trim();
        expect(selectedText).not.toBe('');
        expect(value.element().textContent).toContain(selectedText);
        expect(onOpenDetails).not.toHaveBeenCalled();
      } finally {
        selection.removeAllRanges();
      }
    }

    for (const testId of ['booking-name', 'assigned-slot']) {
      await row
        .getByRole('cell')
        .filter({ has: page.getByTestId(testId) })
        .click({ position: { x: paddingInset_px, y: paddingInset_px } });
    }
    expect(onOpenDetails).toHaveBeenCalledTimes(2);
    await details.click();
    expect(onOpenDetails).toHaveBeenCalledTimes(3);
    (details.element() as HTMLButtonElement).focus();
    await userEvent.keyboard('{Enter}');

    // Assert
    expect(onOpenDetails.mock.calls).toEqual([
      [mockBooking1.documentId, details.element()],
      [mockBooking1.documentId, details.element()],
      [mockBooking1.documentId, details.element()],
      [mockBooking1.documentId, details.element()],
    ]);
  });
  const mockBooking1: AdminBooking = {
    id: '1',
    documentId: 'doc-1',
    present_location: 'Hallway',
    contact_person: {
      first_name: 'John',
      last_name: 'Doe',
      email: 'john@example.com',
      phone_number: '123456789',
    },
    location: {
      street: 'Main St',
      house_number: '123',
      zip_code: '12345',
      place: 'City',
    },
    time_slots: [
      {
        id: '1',
        documentId: 'ts-1',
        start: '2024-12-05T19:30+01:00',
        end: '2024-12-05T20:00+01:00',
      },
      {
        id: '2',
        documentId: 'ts-2',
        start: '2024-12-06T19:30+01:00',
        end: '2024-12-06T20:00+01:00',
      },
      {
        id: '3',
        documentId: 'ts-3',
        start: '2024-12-07T19:30+01:00',
        end: '2024-12-07T20:00+01:00',
      },
    ],
    children: [{ id: '1', name: 'Child 1', identification_trait: 'trait', speech: 'speech' }],
    confirmation: {
      id: 'conf-1',
      confirmation_sent: true,
      assigned_time_slot: {
        id: '1',
        documentId: 'ts-1',
        start: '2024-12-05T19:30+01:00',
        end: '2024-12-05T20:00+01:00',
      },
    },
  };

  const mockBooking2: AdminBooking = {
    id: '2',
    documentId: 'doc-2',
    contact_person: {
      first_name: 'Jane',
      last_name: 'Smith',
      email: 'jane@example.com',
      phone_number: '987654321',
    },
    location: {
      street: 'Oak Ave',
      house_number: '456',
      zip_code: '54321',
      place: 'Town',
    },
    time_slots: [
      {
        id: '1',
        documentId: 'ts-1',
        start: '2024-12-05T19:30+01:00',
        end: '2024-12-05T20:00+01:00',
      },
    ],
    children: undefined,
    confirmation: {
      id: 'conf-2',
      confirmation_sent: false,
    },
  };

  const emptyData = {
    contact_person: { first_name: '', last_name: '', email: '' },
    location: undefined,
    present_location: undefined,
    time_slots: [],
    children: [],
    additional_notes: undefined,
  };
  const dataStepColumns = [
    { name: 'Kontakt', cellIndex: 4 },
    { name: 'Adresse', cellIndex: 0 },
    { name: 'Geschenkablage', cellIndex: 5 },
    { name: 'Kinder', cellIndex: 6 },
  ];

  it.each([
    { name: 'BeforePlanning', now: '2026-12-01T17:59:59Z', planning: 'active', final: 'normal' },
    { name: 'PlanningBoundary', now: '2026-12-01T18:00:00Z', planning: 'closed', final: 'active' },
    { name: 'Between', now: '2026-12-02T18:00:00Z', planning: 'closed', final: 'active' },
    { name: 'FinalBoundary', now: '2026-12-03T18:00:00Z', planning: 'closed', final: 'closed' },
    { name: 'AfterFinal', now: '2026-12-04T18:00:00Z', planning: 'closed', final: 'closed' },
    {
      name: 'MissingPlanning',
      now: '2026-12-02T18:00:00Z',
      dates: { ...deadlineProps, routePlanningDeadline: null },
      planning: 'unavailable',
      final: 'unavailable',
    },
    {
      name: 'FinalElapsedWithoutPlanning',
      now: '2026-12-04T18:00:00Z',
      dates: { ...deadlineProps, routePlanningDeadline: null },
      planning: 'closed',
      final: 'closed',
    },
    {
      name: 'MissingFinalBeforePlanning',
      now: '2026-12-01T17:59:59Z',
      dates: { ...deadlineProps, finalDeadline: null },
      planning: 'active',
      final: 'unavailable',
    },
    {
      name: 'InvalidFinalAfterPlanning',
      now: '2026-12-02T18:00:00Z',
      dates: { ...deadlineProps, finalDeadline: 'invalid' },
      planning: 'closed',
      final: 'unavailable',
    },
    {
      name: 'InvalidClock',
      now: 'invalid',
      planning: 'unavailable',
      final: 'unavailable',
    },
  ])(
    'BookingTable_FamilyPhases_Expect_OrderedFieldsAndUnrestrictedWorkflow ($name)',
    async ({ now, dates, planning, final }) => {
      // Arrange
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
      const colors: Record<string, string> = {
        active: 'bg-blue-50',
        closed: 'bg-gray-700',
        normal: 'text-gray-700',
        unavailable: 'text-gray-700',
      };
      const labels = [
        'Adresse',
        'Gewählte Zeitfenster',
        'Name',
        'E-Mail',
        'Kontakt',
        'Geschenkablage',
        'Kinder',
        'Gesamtstatus',
        'Zugewiesener Zeitslot',
        'Versandstatus',
        'Bestätigungshinweis',
      ];
      let screen: ReturnType<typeof render> | undefined;
      try {
        // Act
        screen = render(BookingTable, {
          ...(dates ?? deadlineProps),
          bookings: [mockBooking1],
        });

        // Assert
        const headers = page.getByRole('columnheader');
        const cells = page.getByTestId('booking-row').getByRole('cell');
        expect(headers.all()).toHaveLength(labels.length);
        for (const [index, label] of labels.entries()) {
          const header = headers.nth(index);
          await expect.element(header).toHaveTextContent(label);
          const phase = index < 2 ? planning : index < 7 ? final : 'normal';
          await expect.element(header).toHaveAttribute('data-phase', phase);
          await expect.element(cells.nth(index)).toHaveAttribute('data-phase', phase);
          await expect.element(header).toHaveClass(colors[phase]);
          await expect.element(cells.nth(index)).toHaveClass(colors[phase]);
          if (phase === 'closed') {
            await expect.element(header).toHaveTextContent('Familienbearbeitung geschlossen');
            await expect.element(header).toHaveClass('text-white');
          } else if (phase === 'unavailable') {
            await expect.element(header).toHaveTextContent('Familienbearbeitungsphase unbekannt');
            await expect.element(header).not.toHaveTextContent('geschlossen');
          }
        }
        await expect.element(page.getByTestId('status-badge')).toHaveTextContent('Vollständig');
        await expect.element(page.getByTestId('confirmed-sent')).toBeVisible();
        await expect
          .element(page.getByTestId('time-slot-selection-badge'))
          .toHaveClass('bg-green-100');
        await page.getByTestId('sort-name').click();
        await expect.element(headers.nth(2)).toHaveAttribute('aria-sort', 'descending');
        await expect.element(page.getByTestId('sort-name')).toHaveFocus();
        await expect.element(page.getByTestId('sort-name')).toHaveClass('focus-visible:outline-2');
      } finally {
        await screen?.unmount();
        clock.mockRestore();
      }
    },
  );

  it('BookingTable_MountedClock_Expect_PhasesChangeAtBothFamilyBoundaries', async () => {
    // Arrange
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T17:59:59Z'));
    const screen = render(BookingTable, {
      bookings: [mockBooking1],
      routePlanningDeadline: '2026-12-01T18:00:00Z',
      finalDeadline: '2026-12-01T18:00:01Z',
    });
    const planningHeader = page.getByRole('columnheader').nth(0);
    const finalHeader = page.getByRole('columnheader').nth(2);
    const tick_ms = 1000;
    try {
      await expect.element(planningHeader).toHaveAttribute('data-phase', 'active');

      // Act
      await vi.advanceTimersByTimeAsync(tick_ms);

      // Assert
      await expect.element(planningHeader).toHaveAttribute('data-phase', 'closed');
      await expect.element(finalHeader).toHaveAttribute('data-phase', 'active');
      await vi.advanceTimersByTimeAsync(tick_ms);
      await expect.element(finalHeader).toHaveAttribute('data-phase', 'closed');
    } finally {
      await screen.unmount();
      vi.useRealTimers();
    }
  });

  it.each([
    { name: 'Complete', updates: {}, states: ['complete', 'complete', 'complete', 'complete'] },
    {
      name: 'CompleteUnassigned',
      updates: { confirmation: undefined },
      states: ['complete', 'complete', 'complete', 'complete'],
    },
    {
      name: 'PartialContact',
      updates: { contact_person: { ...mockBooking1.contact_person, phone_number: ' \t' } },
      states: ['partial', 'complete', 'complete', 'complete'],
    },
    {
      name: 'PartialAddress',
      updates: { location: { ...mockBooking1.location!, house_number: ' \t' } },
      states: ['complete', 'partial', 'complete', 'complete'],
    },
    {
      name: 'MissingGiftLocation',
      updates: { present_location: undefined },
      states: ['complete', 'complete', 'empty', 'complete'],
    },
    {
      name: 'WhitespaceGiftLocation',
      updates: { present_location: ' \t' },
      states: ['complete', 'complete', 'empty', 'complete'],
    },
    {
      name: 'GiftLocationOnly',
      updates: { location: undefined },
      states: ['complete', 'empty', 'complete', 'complete'],
    },
    {
      name: 'IncompleteChild',
      updates: { children: [{ ...mockBooking1.children![0], identification_trait: undefined }] },
      states: ['complete', 'complete', 'complete', 'partial'],
    },
    {
      name: 'MixedChildren',
      updates: {
        children: [
          mockBooking1.children![0],
          { ...mockBooking1.children![0], id: '2', speech: ' \t' },
        ],
      },
      states: ['complete', 'complete', 'complete', 'partial'],
    },
    {
      name: 'BlankChildRecord',
      updates: { children: [{ name: ' \t', identification_trait: '', speech: '' }] },
      states: ['complete', 'complete', 'complete', 'partial'],
    },
    {
      name: 'NotesOnly',
      updates: { children: undefined, additional_notes: 'Please ring the bell' },
      states: ['complete', 'complete', 'complete', 'partial'],
    },
    {
      name: 'NoChildrenOrNotes',
      updates: { children: undefined, additional_notes: undefined },
      states: ['complete', 'complete', 'complete', 'empty'],
    },
    { name: 'Empty', updates: emptyData, states: ['empty', 'empty', 'empty', 'empty'] },
    {
      name: 'Whitespace',
      updates: {
        ...emptyData,
        contact_person: {
          first_name: ' \t',
          last_name: '\n',
          email: ' ',
          phone_number: ' \u00AD ',
        },
        location: { street: ' \t', house_number: '\n', zip_code: ' ', place: ' \u00AD ' },
        present_location: ' \t',
        additional_notes: ' \t',
      },
      states: ['empty', 'empty', 'empty', 'empty'],
    },
    {
      name: 'ContactOnly',
      updates: { ...emptyData, contact_person: mockBooking1.contact_person },
      states: ['complete', 'empty', 'empty', 'empty'],
    },
    {
      name: 'AddressOnly',
      updates: {
        ...emptyData,
        location: mockBooking1.location,
        present_location: mockBooking1.present_location,
      },
      states: ['empty', 'complete', 'complete', 'empty'],
    },
    {
      name: 'ChildrenOnly',
      updates: { ...emptyData, children: mockBooking1.children },
      states: ['empty', 'empty', 'empty', 'complete'],
    },
  ])(
    'BookingTable_DataSteps_Expect_IndependentWizardCompletionBadges ($name)',
    async ({ updates, states }) => {
      // Arrange
      const booking = { ...mockBooking1, ...updates };

      // Act
      render(BookingTable, { ...deadlineProps, bookings: [booking] });

      // Assert
      for (const [index, { name, cellIndex }] of dataStepColumns.entries()) {
        await expect.element(page.getByRole('columnheader', { name })).toBeInTheDocument();
        const cell = page.getByTestId('booking-row').getByRole('cell').nth(cellIndex);
        const state = states[index];
        if (state === 'empty') {
          expect(cell.element().textContent).toBe('');
        } else {
          const badge = cell.getByText(state === 'complete' ? 'Vollständig' : 'Teilweise');
          await expect
            .element(badge)
            .toHaveClass(state === 'complete' ? 'bg-green-100' : 'bg-orange-100');
          await expect
            .element(badge)
            .toHaveClass(state === 'complete' ? 'text-green-800' : 'text-orange-800');
        }
      }
      const selectionCount = booking.time_slots?.length ?? 0;
      const selectionCell = page.getByTestId('booking-row').getByRole('cell').nth(1);
      if (selectionCount === 0) {
        expect(selectionCell.element().textContent).toBe('');
      } else {
        const badge = selectionCell.getByTestId('time-slot-selection-badge');
        await expect.element(badge).toHaveTextContent(`${selectionCount} / 3 gewählt`);
        await expect.element(badge).toHaveClass('bg-green-100');
        await expect.element(badge).toHaveClass('text-green-800');
      }
      await expect
        .element(page.getByRole('columnheader', { name: 'Kontrolle' }))
        .not.toBeInTheDocument();
    },
  );

  it.each(['jOhN dOe', '  jOhN dOe \t', ' ohN ', ' dOe ', ' JOHN@EXAMPLE ', ' \t '])(
    'BookingTable_AppliedSearch_Expect_SelectedFieldMatches (%s)',
    async (searchQuery) => {
      // Arrange
      const bookings = [mockBooking1, mockBooking2];

      // Act
      const field = searchQuery.includes('@') ? 'email' : 'name';
      render(BookingTable, {
        ...deadlineProps,
        bookings,
        searches: { name: '', email: '', hint: '', [field]: normalizeBookingSearch(searchQuery) },
      });

      // Assert
      await expect.element(page.getByText('John Doe')).toBeInTheDocument();
      await expect
        .element(page.getByTestId('booking-count'))
        .toHaveTextContent(`${searchQuery.trim() ? 1 : 2} von 2 Buchungen`);
    },
  );

  it.each([
    { phase: 'BeforePlanning', now: '2026-12-01T17:59:59Z' },
    { phase: 'BetweenDeadlines', now: '2026-12-02T18:00:00Z' },
    { phase: 'AfterFinal', now: '2026-12-04T18:00:00Z' },
  ])(
    'BookingTable_KeyboardSorting$phase_Expect_TabReachableButtonsAndActiveHeaderDirection',
    async ({ now }) => {
      // Arrange
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
      const screen = render(BookingTable, {
        ...deadlineProps,
        bookings: [mockBooking2, mockBooking1],
      });
      const headers = ['Name', 'E-Mail', 'Gesamtstatus'].map((name) =>
        page.getByRole('columnheader', { name }),
      );

      try {
        // Act
        for (const [index, [predecessor, button]] of [
          [
            page
              .getByRole('group', { name: 'Gewählte Zeitfenster' })
              .getByRole('checkbox', { name: 'Vollständig' }),
            page.getByTestId('sort-name'),
          ],
          [
            page.getByRole('searchbox', { name: 'Nach Name suchen' }),
            page.getByTestId('sort-email'),
          ],
          [
            page
              .getByRole('group', { name: 'Kinder' })
              .getByRole('checkbox', { name: 'Vollständig' }),
            page.getByTestId('sort-status'),
          ],
        ].entries()) {
          (predecessor.element() as HTMLElement).focus();
          await userEvent.tab();

          // Assert
          await expect.element(button).toHaveFocus();
          await userEvent.keyboard('{Enter}');
          await expect
            .element(headers[index])
            .toHaveAttribute('aria-sort', index === 0 ? 'descending' : 'ascending');
          await expect
            .element(page.getByTestId('booking-row').first())
            .toHaveTextContent('Jane Smith');
          for (const [otherIndex, header] of headers.entries()) {
            if (otherIndex !== index) await expect.element(header).not.toHaveAttribute('aria-sort');
          }
          await userEvent.keyboard(' ');
          await expect
            .element(headers[index])
            .toHaveAttribute('aria-sort', index === 0 ? 'ascending' : 'descending');
          await expect
            .element(page.getByTestId('booking-row').first())
            .toHaveTextContent('John Doe');
        }
      } finally {
        await screen.unmount();
        clock.mockRestore();
      }
    },
  );

  it('BookingTable_DefaultNameSort_Expect_LastNameFirstAndAscendingHeader', async () => {
    // Arrange
    const alpha = {
      ...mockBooking1,
      id: 'alpha',
      documentId: 'doc-alpha',
      contact_person: { ...mockBooking1.contact_person, first_name: 'Zoe', last_name: 'Alpha' },
    };

    // Act
    render(BookingTable, { ...deadlineProps, bookings: [mockBooking1, alpha] });

    // Assert
    await expect.element(page.getByTestId('booking-row').first()).toHaveTextContent('Zoe Alpha');
    await expect
      .element(page.getByRole('columnheader', { name: 'Name' }))
      .toHaveAttribute('aria-sort', 'ascending');
  });

  it.each([
    { column: 'address', ascending: ['C', 'B', 'A'], descending: ['A', 'B', 'C'] },
    { column: 'timeSlots', ascending: ['C', 'B', 'A'], descending: ['A', 'B', 'C'] },
    { column: 'contact', ascending: ['B', 'C', 'A'], descending: ['A', 'C', 'B'] },
    { column: 'gift', ascending: ['B', 'C', 'A'], descending: ['A', 'B', 'C'] },
    { column: 'children', ascending: ['C', 'B', 'A'], descending: ['A', 'B', 'C'] },
    { column: 'assignment', ascending: ['C', 'B', 'A'], descending: ['A', 'B', 'C'] },
    { column: 'delivery', ascending: ['B', 'C', 'A'], descending: ['A', 'B', 'C'] },
    {
      column: 'delivery',
      emailMode: true,
      ascending: ['B', 'C', 'A'],
      descending: ['A', 'C', 'B'],
    },
    { column: 'hint', ascending: ['C', 'B', 'A'], descending: ['A', 'B', 'C'] },
  ])(
    'BookingTable_SortColumn_Expect_ColumnValuesInBothDirections ($column, email mode: $emailMode)',
    async ({ column, ascending, descending, emailMode }) => {
      // Arrange
      const savedSlot = mockBooking1.confirmation!.assigned_time_slot!;
      const emptyContact = { first_name: '', last_name: '', email: '' };
      const hintPrefix = 'Use the side entrance. '.repeat(30);
      const bookings: AdminBooking[] = [
        {
          ...mockBooking1,
          confirmation: {
            ...mockBooking1.confirmation!,
            additional_hint_text: `${hintPrefix}Zulu`,
          },
          time_slots: [
            ...mockBooking1.time_slots!,
            { ...savedSlot, id: 'fourth', documentId: 'fourth' },
          ],
        },
        {
          ...mockBooking2,
          time_slots: mockBooking1.time_slots,
          contact_person: emptyContact,
          location: { ...mockBooking1.location!, street: '' },
          children: [{}],
          confirmation: {
            id: 'early',
            confirmation_sent: false,
            assigned_time_slot: { ...savedSlot, start: '2024-12-05T19:45:00+02:00' },
            assigned_team: { documentId: 'team-a', name: 'North', date: '2024-12-05' },
            additional_hint_text: `${hintPrefix}aLPHa`,
          },
        },
        {
          id: '3',
          documentId: 'doc-3',
          contact_person: { ...emptyContact, email: 'partial@test.example' },
          confirmation: {
            id: 'other-hint',
            confirmation_sent: false,
            additional_hint_text: ` ${hintPrefix}Zulu`,
          },
        },
      ];
      const fixtureOrder = ['A', 'B', 'C'];
      function currentOrder(): string[] {
        return page
          .getByTestId('booking-row')
          .elements()
          .map((row) => {
            const email = row.querySelector('[data-testid="booking-email"]')?.textContent?.trim();
            return fixtureOrder[
              bookings.findIndex((booking) => booking.contact_person.email === email)
            ];
          });
      }

      render(BookingTable, {
        ...deadlineProps,
        bookings,
        emailDelivery: emailMode ? [] : undefined,
      });
      const header = page.getByTestId(`sort-${column}`);

      // Act
      await header.click();

      // Assert
      expect(currentOrder()).toEqual(ascending);

      // Act
      await header.click();

      // Assert
      expect(currentOrder()).toEqual(descending);
    },
  );

  it('BookingTable_FreshHeaderFilters_Expect_AllNamedChoicesInitiallyChecked', async () => {
    // Arrange
    const completion = ['Leer', 'Teilweise', 'Vollständig'];
    const expectedGroups = [
      { label: 'Adresse', choices: completion },
      { label: 'Gewählte Zeitfenster', choices: completion },
      { label: 'Kontakt', choices: completion },
      { label: 'Geschenkablage', choices: ['Leer', 'Ausgefüllt'] },
      { label: 'Kinder', choices: completion },
      { header: 'Gesamtstatus', label: 'Planung', choices: completion },
      { header: 'Gesamtstatus', label: 'Details', choices: completion },
      { label: 'Zugewiesener Zeitslot', choices: ['Nicht zugewiesen', 'Zugewiesen'] },
      { label: 'Versandstatus', choices: ['Nicht versendet', 'Versendet'] },
      { label: 'Bestätigungshinweis', choices: ['Ohne Hinweis', 'Mit Hinweis'] },
    ];

    // Act
    render(BookingTable, { ...deadlineProps, bookings: [mockBooking1] });

    // Assert
    expect(page.getByRole('group').elements()).toHaveLength(expectedGroups.length);
    for (const { header, label, choices } of expectedGroups) {
      const group = page
        .getByRole('columnheader', { name: header ?? label, exact: true })
        .getByRole('group', { name: label, exact: true });
      expect(group.getByRole('checkbox').elements()).toHaveLength(choices.length);
      for (const name of choices) {
        await expect.element(group.getByRole('checkbox', { name, exact: true })).toBeChecked();
      }
    }
  });

  it('BookingTable_HeaderControls_Expect_TopTitlesAndBottomControlsInNarrowTable', async () => {
    // Arrange
    const { container } = render(BookingTable, { ...deadlineProps, bookings: [mockBooking1] });
    const narrowWidth_px = 320;
    container.style.width = `${narrowWidth_px}px`;
    const address = page.getByRole('group', { name: 'Adresse', exact: true });
    const search = page.getByRole('searchbox', { name: 'Nach Name suchen' });
    const planning = page.getByRole('group', { name: 'Planung', exact: true });
    await expect.element(search).toBeVisible();
    const addressSort = page.getByTestId('sort-address').element().getBoundingClientRect();
    const nameSort = page.getByTestId('sort-name').element().getBoundingClientRect();
    const overallSort = page.getByTestId('sort-status').element().getBoundingClientRect();
    const hintSearch = page.getByRole('searchbox', { name: 'Nach Bestätigungshinweis suchen' });
    const hintSort = page.getByTestId('sort-hint');
    const hintGroup = page.getByRole('group', { name: 'Bestätigungshinweis', exact: true });
    const smallGroup = page.getByRole('group', { name: 'Versandstatus', exact: true });
    const notSent = smallGroup.getByRole('checkbox', { name: 'Nicht versendet', exact: true });

    // Act
    const table = page.getByRole('table').element() as HTMLTableElement;
    const scrollRegion = table.parentElement!;
    const headerBox = table.tHead!.getBoundingClientRect();
    const searchBox = search.element().getBoundingClientRect();
    const addressBox = address.element().getBoundingClientRect();
    const planningBox = planning.element().getBoundingClientRect();
    const deliveryBox = smallGroup.element().getBoundingClientRect();
    const hintSearchBox = hintSearch.element().getBoundingClientRect();
    const hintGroupBox = hintGroup.element().getBoundingClientRect();

    // Assert
    expect(scrollRegion.scrollWidth).toBeGreaterThan(scrollRegion.clientWidth);
    expect(document.documentElement.scrollWidth).toBe(document.documentElement.clientWidth);
    for (const box of [searchBox, addressBox, planningBox, deliveryBox, hintGroupBox]) {
      expect(box.bottom).toBeLessThanOrEqual(headerBox.bottom);
    }
    expect(addressSort.top).toBe(nameSort.top);
    expect(nameSort.top).toBe(overallSort.top);
    expect(hintSort.element().getBoundingClientRect().top).toBe(nameSort.top);
    expect(hintSearchBox.bottom).toBeLessThan(hintGroupBox.top);
    expect(hintGroupBox.bottom).toBeCloseTo(deliveryBox.bottom);
    expect(searchBox.bottom).toBeGreaterThan(planningBox.bottom);
    expect(addressBox.bottom).toBeCloseTo(planningBox.bottom);
    expect(deliveryBox.bottom).toBeCloseTo(planningBox.bottom);
    expect(deliveryBox.height).toBeLessThan(planningBox.height);
    expect(getComputedStyle(search.element()).backgroundColor).toBe('rgb(255, 255, 255)');
    expect(searchBox.left).toBeGreaterThan(nameSort.left);
    // Act
    await notSent.click();

    // Assert
    await expect.element(notSent).not.toBeChecked();
  });

  it('BookingTable_ClosedPhaseSearchFocus_Expect_OutlineInsideWhiteInput', async () => {
    // Arrange
    render(BookingTable, {
      bookings: [mockBooking1],
      routePlanningDeadline: '2000-12-01T18:00:00Z',
      finalDeadline: '2000-12-03T18:00:00Z',
    });
    const header = page.getByRole('columnheader', { name: 'Name', exact: true });
    const search = header.getByRole('searchbox', { name: 'Nach Name suchen' });
    await expect.element(header).toHaveAttribute('data-phase', 'closed');

    // Act
    (header.getByRole('button').element() as HTMLButtonElement).focus();
    await userEvent.tab();

    // Assert
    await expect.element(search).toHaveFocus();
    const input = search.element() as HTMLInputElement;
    const style = getComputedStyle(input);
    expect(style.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(style.outlineStyle).toBe('solid');
    const outlineWidth_px = parseFloat(style.outlineWidth);
    const outlineOffset_px = parseFloat(style.outlineOffset);
    expect(outlineWidth_px).toBeGreaterThan(0);
    expect(outlineOffset_px).toBeLessThanOrEqual(-outlineWidth_px);
    input.style.color = 'var(--color-blue-700)';
    expect(style.outlineColor).toBe(style.color);
    input.style.removeProperty('color');
  });

  it('BookingTable_PreviousSortPromotion_Expect_MostRecentTiesAndRetainedDirections', async () => {
    // Arrange
    const bookings = [
      {
        ...mockBooking1,
        confirmation: undefined,
        contact_person: { first_name: 'Ada', last_name: 'Alpha', email: 'z@test.example' },
      },
      {
        ...mockBooking2,
        confirmation: undefined,
        contact_person: { first_name: 'Bea', last_name: 'Bravo', email: 'a@test.example' },
      },
      {
        ...mockBooking2,
        id: '3',
        documentId: 'doc-3',
        confirmation: undefined,
        contact_person: { first_name: 'Cam', last_name: 'Charlie', email: 'a@test.example' },
      },
    ];
    render(BookingTable, { ...deadlineProps, bookings });
    const name = page.getByTestId('sort-name');
    const email = page.getByTestId('sort-email');
    const delivery = page.getByTestId('sort-delivery');
    const names = page.getByTestId('booking-name');
    const nameHeader = page.getByRole('columnheader', { name: 'Name' });
    const emailHeader = page.getByRole('columnheader', { name: 'E-Mail' });

    // Act
    await name.click();
    await email.click();
    await email.click();
    await delivery.click();

    // Assert
    expect(names.elements().map((element) => element.textContent?.trim())).toEqual([
      'Ada Alpha',
      'Cam Charlie',
      'Bea Bravo',
    ]);
    await expect.element(emailHeader).not.toHaveAttribute('aria-sort');
    await expect.element(email).toHaveTextContent('↕');
    await expect.element(name).toHaveTextContent('↕');

    // Act
    await name.click();

    // Assert
    await expect.element(nameHeader).toHaveAttribute('aria-sort', 'descending');
    expect(names.elements().map((element) => element.textContent?.trim())).toEqual([
      'Cam Charlie',
      'Bea Bravo',
      'Ada Alpha',
    ]);

    // Act
    await email.click();

    // Assert
    await expect.element(emailHeader).toHaveAttribute('aria-sort', 'descending');
    expect(names.elements().map((element) => element.textContent?.trim())).toEqual([
      'Ada Alpha',
      'Cam Charlie',
      'Bea Bravo',
    ]);
  });

  it('BookingTable_MountedTokyoZone_Expect_GermanAssignedSlotOnBrowserDay', async () => {
    // Arrange
    const start = '2026-12-05T23:30:00Z';
    const end = '2026-12-06T00:00:00Z';
    const booking = {
      ...mockBooking1,
      confirmation: {
        ...mockBooking1.confirmation!,
        assigned_time_slot: { ...mockBooking1.confirmation!.assigned_time_slot!, start, end },
      },
    };
    const resolvedOptions = new Intl.DateTimeFormat().resolvedOptions();
    const zone = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      ...resolvedOptions,
      timeZone: 'Asia/Tokyo',
    });
    try {
      // Act
      render(BookingTable, { ...deadlineProps, bookings: [booking] });

      // Assert
      await expect
        .element(page.getByTestId('assigned-slot'))
        .toHaveTextContent(/^06\.12\.2026 08:30 - 09:00 Uhr$/);
    } finally {
      zone.mockRestore();
    }
  });

  it.each([
    {
      field: 'Contact',
      updates: { contact_person: { ...mockBooking1.contact_person, phone_number: ' \t' } },
      label: 'Planungsangaben vollständig',
      incomplete: false,
    },
    {
      field: 'GiftLocation',
      updates: { present_location: ' \t' },
      label: 'Planungsangaben vollständig',
      incomplete: false,
    },
    {
      field: 'ChildDetail',
      updates: { children: [{ ...mockBooking1.children![0], speech: ' \t' }] },
      label: 'Planungsangaben vollständig',
      incomplete: false,
    },
    {
      field: 'Preferences',
      updates: { time_slots: mockBooking1.time_slots!.slice(0, 2) },
      label: 'Unvollständig',
      incomplete: true,
    },
    {
      field: 'Address',
      updates: { location: { ...mockBooking1.location!, street: ' \t' } },
      label: 'Unvollständig',
      incomplete: true,
    },
  ])(
    'BookingTable_MissingField_Expect_FilterMatchesBadge ($field)',
    async ({ updates, label, incomplete }) => {
      // Arrange
      const bookings = [{ ...mockBooking1, ...updates }];
      const screen = render(BookingTable, { ...deadlineProps, bookings, maxTimeSlots: 3 });

      // Act
      const badge = page.getByTestId('status-badge');

      // Assert
      await expect.element(badge).toHaveTextContent(label);
      await screen.rerender({
        filters: { ...createBookingFilters(), planning: ['complete'], details: ['complete'] },
      });
      await expect
        .element(page.getByTestId('booking-count'))
        .toHaveTextContent('0 von 1 Buchungen');
      await screen.rerender({
        filters: { ...createBookingFilters(), planning: ['empty', 'partial'] },
      });
      await expect
        .element(page.getByTestId('booking-count'))
        .toHaveTextContent(`${Number(incomplete)} von 1 Buchungen`);
      await screen.rerender({
        filters: {
          ...createBookingFilters(),
          planning: ['complete'],
          details: ['empty', 'partial'],
        },
      });
      await expect
        .element(page.getByTestId('booking-count'))
        .toHaveTextContent(`${Number(!incomplete)} von 1 Buchungen`);
    },
  );

  it('BookingTable_ConfiguredCount_Expect_StatusOrderMatchesBadgesInBothDirections', async () => {
    // Arrange
    const complete = { ...mockBooking1, time_slots: mockBooking1.time_slots!.slice(0, 2) };
    const route = { ...complete, id: 'route', documentId: 'doc-route', present_location: '' };
    const incomplete = {
      ...complete,
      id: 'incomplete',
      documentId: 'doc-incomplete',
      location: { ...mockBooking1.location!, place: ' ' },
    };
    const bookings = [complete, route, incomplete];
    const screen = render(BookingTable, { ...deadlineProps, bookings, maxTimeSlots: 2 });

    const badges = page.getByTestId('status-badge');
    for (const labels of [
      ['Unvollständig', 'Planungsangaben vollständig', 'Vollständig'],
      ['Vollständig', 'Planungsangaben vollständig', 'Unvollständig'],
    ]) {
      // Act
      await page.getByTestId('sort-status').click();

      // Assert
      for (const [index, label] of labels.entries()) {
        await expect.element(badges.nth(index)).toHaveTextContent(label);
      }
    }
    const restrictions: [Partial<BookingFilters>, string][] = [
      [{ planning: ['complete'], details: ['complete'] }, 'Vollständig'],
      [{ planning: ['complete'], details: ['empty', 'partial'] }, 'Planungsangaben vollständig'],
      [{ planning: ['empty', 'partial'] }, 'Unvollständig'],
    ];
    for (const [restriction, label] of restrictions) {
      await screen.rerender({ filters: { ...createBookingFilters(), ...restriction } });
      await expect
        .element(page.getByTestId('booking-count'))
        .toHaveTextContent('1 von 3 Buchungen');
      await expect.element(page.getByTestId('status-badge')).toHaveTextContent(label);
    }
    expect(bookings.map((booking) => booking.id)).toEqual(['1', 'route', 'incomplete']);
  });

  it.each([
    { selectionCount: 0, maxTimeSlots: 3, expectedText: undefined, expectedColor: undefined },
    {
      selectionCount: undefined,
      maxTimeSlots: 3,
      expectedText: undefined,
      expectedColor: undefined,
    },
    { selectionCount: 1, maxTimeSlots: 3, expectedText: '1 / 3 gewählt', expectedColor: 'orange' },
    { selectionCount: 3, maxTimeSlots: 3, expectedText: '3 / 3 gewählt', expectedColor: 'green' },
    { selectionCount: 2, maxTimeSlots: 2, expectedText: '2 / 2 gewählt', expectedColor: 'green' },
    { selectionCount: 1, maxTimeSlots: 2, expectedText: '1 / 2 gewählt', expectedColor: 'orange' },
  ])(
    'BookingTable_TimeSlotSelections_Expect_CountBadgeAndCompletionColor ($selectionCount of $maxTimeSlots)',
    async ({ selectionCount, maxTimeSlots, expectedText, expectedColor }) => {
      // Arrange
      const booking = {
        ...mockBooking1,
        time_slots:
          selectionCount === undefined
            ? undefined
            : mockBooking1.time_slots!.slice(0, selectionCount),
      };

      // Act
      render(BookingTable, { ...deadlineProps, bookings: [booking], maxTimeSlots });

      // Assert
      await expect
        .element(page.getByRole('columnheader', { name: 'Gewählte Zeitfenster' }))
        .toBeInTheDocument();
      const selectionCell = page.getByTestId('booking-row').getByRole('cell').nth(1);
      const badge = selectionCell.getByTestId('time-slot-selection-badge');
      if (expectedText === undefined) {
        await expect.element(badge).not.toBeInTheDocument();
        expect(selectionCell.element().textContent).toBe('');
      } else {
        await expect.element(badge).toHaveTextContent(expectedText);
        await expect
          .element(badge)
          .toHaveClass(expectedColor === 'green' ? 'bg-green-100' : 'bg-orange-100');
        await expect
          .element(badge)
          .toHaveClass(expectedColor === 'green' ? 'text-green-800' : 'text-orange-800');
      }
    },
  );

  it('BookingTable_CompleteTimeSlotsOnIncompleteBooking_Expect_GreenSelectionBadge', async () => {
    // Arrange
    const booking = { ...mockBooking1, children: undefined };

    // Act
    render(BookingTable, { ...deadlineProps, bookings: [booking], maxTimeSlots: 3 });

    // Assert
    await expect
      .element(page.getByTestId('status-badge'))
      .toHaveTextContent('Planungsangaben vollständig');
    await expect
      .element(
        page
          .getByTestId('booking-row')
          .getByRole('cell')
          .nth(1)
          .getByTestId('time-slot-selection-badge'),
      )
      .toHaveClass('bg-green-100');
  });

  it('BookingTable_IndependentInstances_Expect_IsolatedSortingAndFilters', async () => {
    // Arrange
    const first = render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
    });
    const second = render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      filters: { ...createBookingFilters(), planning: ['complete'], details: ['complete'] },
    });
    const firstTable = page.getByTestId('booking-table').nth(0);
    const secondTable = page.getByTestId('booking-table').nth(1);

    // Act
    await firstTable.getByTestId('sort-name').click();

    // Assert
    await expect
      .element(firstTable.getByTestId('booking-row').first())
      .toHaveTextContent('Jane Smith');
    await expect
      .element(secondTable.getByTestId('booking-count'))
      .toHaveTextContent('1 von 2 Buchungen');
    await expect.element(secondTable.getByTestId('sort-name')).toHaveTextContent('↑');
    await first.rerender({ searches: { name: 'jane', email: '', hint: '' } });
    await expect
      .element(firstTable.getByTestId('booking-count'))
      .toHaveTextContent('1 von 2 Buchungen');
    await expect.element(secondTable.getByTestId('booking-row')).toHaveTextContent('John Doe');
    await second.rerender({ maxTimeSlots: 4 });
    await expect
      .element(secondTable.getByTestId('booking-count'))
      .toHaveTextContent('0 von 2 Buchungen');
    await expect.element(firstTable.getByTestId('booking-row')).toHaveTextContent('Jane Smith');
  });

  it('should render booking table with headers', async () => {
    // Arrange
    // Act
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1],
      maxTimeSlots: 3,
    });

    // Assert
    await expect.element(page.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument();
    await expect.element(page.getByText('E-Mail', { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText('Gesamtstatus', { exact: true })).toBeInTheDocument();
    await expect
      .element(page.getByRole('columnheader', { name: 'Zugewiesener Zeitslot' }))
      .toBeInTheDocument();
    await expect
      .element(page.getByRole('columnheader', { name: 'Versandstatus' }))
      .toBeInTheDocument();
  });

  it('should render all bookings in table rows', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('John Doe')).toBeInTheDocument();
    await expect.element(page.getByText('Jane Smith')).toBeInTheDocument();
  });

  it('should filter bookings by search query (name)', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      searches: { name: 'john', email: '', hint: '' },
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('John Doe')).toBeInTheDocument();
    await expect.element(page.getByTestId('booking-table')).not.toHaveTextContent('Jane Smith');
  });

  it('should filter bookings by search query (email)', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      searches: { name: '', email: 'jane@example.com', hint: '' },
      maxTimeSlots: 3,
    });

    await expect.element(page.getByTestId('booking-table')).not.toHaveTextContent('John Doe');
    await expect.element(page.getByText('Jane Smith')).toBeInTheDocument();
  });

  it('should filter bookings by complete status', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      filters: { ...createBookingFilters(), planning: ['complete'], details: ['complete'] },
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('John Doe')).toBeInTheDocument();
    await expect.element(page.getByTestId('booking-table')).not.toHaveTextContent('Jane Smith');
  });

  it('should filter bookings by incomplete status', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      filters: { ...createBookingFilters(), planning: ['empty', 'partial'] },
      maxTimeSlots: 3,
    });

    await expect.element(page.getByTestId('booking-table')).not.toHaveTextContent('John Doe');
    await expect.element(page.getByText('Jane Smith')).toBeInTheDocument();
  });

  it('should filter bookings by confirmed status', async () => {
    // Arrange
    const withoutConfirmation = { ...mockBooking1, id: 'unconfirmed', confirmation: undefined };

    // Act
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2, withoutConfirmation],
      filters: { ...createBookingFilters(), delivery: ['sent'] },
      maxTimeSlots: 3,
    });

    // Assert
    await expect.element(page.getByText('John Doe')).toBeInTheDocument();
    await expect.element(page.getByTestId('booking-table')).not.toHaveTextContent('Jane Smith');
    await expect.element(page.getByTestId('booking-count')).toHaveTextContent('1 von 3 Buchungen');
  });

  it('BookingTable_NoFilterMatches_Expect_GermanEmptyMessage', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      searches: { name: 'nonexistent', email: '', hint: '' },
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('Keine Buchungen gefunden')).toBeInTheDocument();
  });

  it('should display confirmation sent status', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1],
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('✓ Versendet')).toBeInTheDocument();
  });

  it('should display not sent status', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking2],
      maxTimeSlots: 3,
    });

    await expect.element(page.getByTestId('not-confirmed')).toHaveTextContent('Nicht versendet');
  });

  it('should display assigned time slot formatted in German locale', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1],
      maxTimeSlots: 3,
    });

    // Should contain the formatted date (exact format depends on locale)
    await expect.element(page.getByTestId('assigned-slot')).toBeInTheDocument();
  });

  it('should display booking count', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText(/2 von 2 Buchungen/)).toBeInTheDocument();
  });

  it('should sort bookings by name when name column is clicked', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking2, mockBooking1],
      maxTimeSlots: 3,
    });

    const sortButton = page.getByTestId('sort-name');
    await sortButton.click();

    // After sort, Jane should come before John
    const row_0 = page.getByTestId('booking-row').first();
    await expect.element(row_0).toHaveTextContent('Jane');
    await expect.element(row_0).toHaveTextContent('Smith');
  });

  it('should support ascending and descending sort', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking2, mockBooking1],
      maxTimeSlots: 3,
    });

    const sortButton = page.getByTestId('sort-name');

    // First click - sort ascending
    await sortButton.click();
    let row_0 = page.getByTestId('booking-row').first();
    await expect.element(row_0).toHaveTextContent('Jane');
    await expect.element(row_0).toHaveTextContent('Smith');

    // Second click - sort descending
    await sortButton.click();
    row_0 = page.getByTestId('booking-row').first();
    await expect.element(row_0).toHaveTextContent('John');
    await expect.element(row_0).toHaveTextContent('Doe');
  });

  it('should render emails correctly', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('john@example.com')).toBeInTheDocument();
    await expect.element(page.getByText('jane@example.com')).toBeInTheDocument();
  });

  it('should handle empty bookings array', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [],
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('0 von 0 Buchungen')).toBeInTheDocument();
  });

  it('should be case-insensitive for search', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1],
      searches: { name: normalizeBookingSearch('JOHN'), email: '', hint: '' },
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('John Doe')).toBeInTheDocument();
  });

  it('should sort by email when email column is clicked', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      maxTimeSlots: 3,
    });

    const sortButton = page.getByTestId('sort-email');
    await sortButton.click();

    const rows = page.getByTestId('booking-row').all();
    await expect.element(rows[0]).toHaveTextContent('jane@example.com');
  });

  it('should sort by email in descending order when clicked twice', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      maxTimeSlots: 3,
    });

    const sortButton = page.getByTestId('sort-email');
    await sortButton.click();
    await sortButton.click();

    const rows = page.getByTestId('booking-row').all();
    await expect.element(rows[0]).toHaveTextContent('john@example.com');
  });

  it('should sort by status when status column is clicked', async () => {
    const incompleteBooking: AdminBooking = {
      id: '3',
      documentId: 'doc-3',
      contact_person: {
        first_name: 'Alice',
        last_name: 'Wonder',
        email: 'alice@example.com',
      },
      time_slots: [],
      children: undefined,
      confirmation: undefined,
    };

    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, incompleteBooking],
      maxTimeSlots: 3,
    });

    const sortButton = page.getByTestId('sort-status');
    await sortButton.click();

    const row_0 = page.getByTestId('booking-row').first();
    expect(row_0).toHaveTextContent(/Alice\s+Wonder/);
  });

  it('should display no assigned slot message when no slot assigned', async () => {
    // Arrange
    // Act
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking2],
      maxTimeSlots: 3,
    });

    // Assert
    await expect
      .element(page.getByTestId('no-assigned-slot'))
      .toHaveTextContent('Nicht zugewiesen');
  });

  it.each([
    { name: 'AbsentContactFirst', contact: undefined, missingFirst: true },
    { name: 'AbsentContactLast', contact: undefined, missingFirst: false },
    { name: 'SparseContactFirst', contact: {}, missingFirst: true },
    { name: 'SparseContactLast', contact: {}, missingFirst: false },
  ])(
    'BookingTable_$name_Expect_EmptyIdentitySortsInBothDirections',
    async ({ contact, missingFirst }) => {
      // Arrange
      const bookingNoContact: AdminBooking = {
        id: '4',
        documentId: 'doc-4',
        contact_person: contact as ContactPerson,
        time_slots: [],
        children: undefined,
        confirmation: undefined,
      };

      render(BookingTable, {
        ...deadlineProps,
        bookings: missingFirst
          ? [bookingNoContact, mockBooking1]
          : [mockBooking1, bookingNoContact],
        maxTimeSlots: 3,
      });

      // Act
      const rows = page.getByTestId('booking-row');

      // Assert
      await expect.element(rows.first().getByTestId('booking-name')).toHaveTextContent('');

      // Act
      await page.getByTestId('sort-name').click();

      // Assert
      expect(rows.all()).toHaveLength(2);
      await expect.element(rows.last().getByTestId('booking-name')).toHaveTextContent('');
      await page.getByTestId('sort-email').click();
      await expect.element(rows.first().getByTestId('booking-email')).toHaveTextContent('');
      await page.getByTestId('sort-email').click();
      await expect.element(rows.first()).toHaveTextContent('john@example.com');
    },
  );

  it('should filter by first name in search', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      searches: { name: 'jane', email: '', hint: '' },
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('Jane Smith')).toBeInTheDocument();
  });

  it('should filter by last name in search', async () => {
    const { container } = render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      searches: { name: 'smith', email: '', hint: '' },
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('Jane Smith')).toBeInTheDocument();
    expect(container.textContent).not.toContain('John Doe');
  });

  it('should show all bookings with empty search query', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('John Doe')).toBeInTheDocument();
    await expect.element(page.getByText('Jane Smith')).toBeInTheDocument();
  });

  it('should handle bookings with partial contact information', async () => {
    const partialContact: AdminBooking = {
      id: '5',
      documentId: 'doc-5',
      contact_person: {
        first_name: 'Bob',
        last_name: undefined as unknown as string,
        email: 'bob@example.com',
        phone_number: undefined,
      },
      location: undefined,
      time_slots: [],
      children: undefined,
      confirmation: undefined,
    };

    render(BookingTable, {
      ...deadlineProps,
      bookings: [partialContact],
      maxTimeSlots: 3,
    });

    // Use data-testid to avoid ambiguity since 'Bob' appears in both name and email
    await expect.element(page.getByTestId('booking-name')).toBeInTheDocument();
    await expect.element(page.getByTestId('booking-email')).toBeInTheDocument();
  });

  it('should handle bookings with partial location information', async () => {
    const partialLocation: AdminBooking = {
      id: '6',
      documentId: 'doc-6',
      contact_person: {
        first_name: 'Charlie',
        last_name: 'Brown',
        email: 'charlie@example.com',
        phone_number: '111222333',
      },
      location: {
        street: 'Test St',
        house_number: undefined as unknown as string,
        zip_code: '12345',
        place: 'City',
      },
      time_slots: [
        {
          id: '1',
          documentId: 'ts-1',
          start: '2024-12-05T19:30+01:00',
          end: '2024-12-05T20:00+01:00',
        },
        {
          id: '2',
          documentId: 'ts-2',
          start: '2024-12-06T19:30+01:00',
          end: '2024-12-06T20:00+01:00',
        },
        {
          id: '3',
          documentId: 'ts-3',
          start: '2024-12-07T19:30+01:00',
          end: '2024-12-07T20:00+01:00',
        },
      ],
      children: undefined,
      confirmation: undefined,
    };

    render(BookingTable, {
      ...deadlineProps,
      bookings: [partialLocation],
      filters: { ...createBookingFilters(), address: ['partial'] },
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText('Charlie Brown')).toBeInTheDocument();
  });

  it('should handle bookings with incomplete children', async () => {
    // Arrange
    const incompleteChildren: AdminBooking = {
      ...mockBooking1,
      id: '7',
      documentId: 'doc-7',
      contact_person: {
        ...mockBooking1.contact_person,
        first_name: 'Diana',
        last_name: 'Prince',
        email: 'diana@example.com',
      },
      children: [
        {
          ...mockBooking1.children![0],
          identification_trait: undefined,
        },
      ],
    };

    // Act
    const { container } = render(BookingTable, {
      ...deadlineProps,
      bookings: [incompleteChildren],
      filters: { ...createBookingFilters(), children: ['complete'] },
      maxTimeSlots: 3,
    });

    // Assert
    expect(container.textContent).not.toContain('Diana Prince');
  });

  it('should handle bookings with empty children array', async () => {
    // Arrange
    const emptyChildren: AdminBooking = {
      ...mockBooking1,
      id: '8',
      documentId: 'doc-8',
      contact_person: {
        ...mockBooking1.contact_person,
        first_name: 'Eve',
        last_name: 'Eden',
        email: 'eve@example.com',
      },
      children: [],
    };

    // Act
    const { container } = render(BookingTable, {
      ...deadlineProps,
      bookings: [emptyChildren],
      filters: { ...createBookingFilters(), children: ['complete'] },
      maxTimeSlots: 3,
    });

    // Assert
    expect(container.textContent).not.toContain('Eve Eden');
  });

  it('should handle bookings with insufficient time slots', async () => {
    // Arrange
    const insufficientSlots: AdminBooking = {
      ...mockBooking1,
      id: '9',
      documentId: 'doc-9',
      contact_person: {
        ...mockBooking1.contact_person,
        first_name: 'Frank',
        last_name: 'Castle',
        email: 'frank@example.com',
      },
      time_slots: mockBooking1.time_slots!.slice(0, 1),
    };

    // Act
    const { container } = render(BookingTable, {
      ...deadlineProps,
      bookings: [insufficientSlots],
      filters: { ...createBookingFilters(), timeSlots: ['complete'] },
      maxTimeSlots: 3,
    });

    // Assert
    expect(container.textContent).not.toContain('Frank Castle');
  });

  it('should show sort indicators for active column', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      maxTimeSlots: 3,
    });

    // Initial state: sortColumn='name', sortDirection='asc' → shows "Name ↑" (with space)
    const nameHeader = page.getByTestId('sort-name');
    await expect.element(nameHeader).toContainHTML('↑');

    // After clicking, it toggles to descending → shows "Name ↓"
    const sortButton = page.getByTestId('sort-name');
    await sortButton.click();
    await expect.element(nameHeader).toContainHTML('↓');
  });

  it('should show descending sort indicator', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      maxTimeSlots: 3,
    });

    const sortButton = page.getByTestId('sort-name');
    const nameHeader = page.getByTestId('sort-name');

    // Initial state shows ↑ (ascending)
    await expect.element(nameHeader).toContainHTML('↑');

    // First click toggles to descending (shows ↓)
    await sortButton.click();
    await expect.element(nameHeader).toContainHTML('↓');

    // Second click toggles back to ascending (shows ↑)
    await sortButton.click();
    await expect.element(nameHeader).toContainHTML('↑');
  });

  it('should change sort column when clicking different header', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      maxTimeSlots: 3,
    });

    const nameSort = page.getByTestId('sort-name');
    await nameSort.click();

    const emailSort = page.getByTestId('sort-email');
    await emailSort.click();

    // Should now be sorted by email in ascending order
    const rows = page.getByTestId('booking-row').all();
    await expect.element(rows[0]).toHaveTextContent('jane@example.com');
  });

  it('should format time slot with German locale', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1],
      maxTimeSlots: 3,
    });

    const assignedSlot = page.getByTestId('assigned-slot');
    await expect.element(assignedSlot).toBeInTheDocument();
    // Should contain some formatted date string
    const slotText = assignedSlot.element().textContent;
    expect(slotText).toBeTruthy();
  });

  it('should handle missing assigned time slot start date', async () => {
    const noStartDate: AdminBooking = {
      ...mockBooking1,
      confirmation: {
        id: 'conf-1',
        confirmation_sent: true,
        assigned_time_slot: {
          id: '1',
          documentId: 'ts-1',
          start: undefined as unknown as string,
          end: '2024-12-05T20:00+01:00',
        },
      },
    };

    render(BookingTable, {
      ...deadlineProps,
      bookings: [noStartDate],
      maxTimeSlots: 3,
    });

    await expect.element(page.getByTestId('no-assigned-slot')).toBeInTheDocument();
  });

  it('should render correct booking count after filtering', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      searches: { name: 'john', email: '', hint: '' },
      maxTimeSlots: 3,
    });

    await expect.element(page.getByText(/1 von 2 Buchungen/)).toBeInTheDocument();
  });

  it('BookingTable_NoStatusOptions_Expect_UnrestrictedRows', async () => {
    // Arrange
    // Act
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, mockBooking2],
      filters: { ...createBookingFilters(), planning: [], details: [] },
      maxTimeSlots: 3,
    });

    // Assert
    await expect.element(page.getByText('John Doe')).toBeInTheDocument();
    await expect.element(page.getByText('Jane Smith')).toBeInTheDocument();
  });

  it('should handle sorting with equal values', async () => {
    const booking3: AdminBooking = {
      ...mockBooking1,
      id: '3',
      documentId: 'doc-3',
      contact_person: {
        first_name: 'John',
        last_name: 'Doe',
        email: 'john2@example.com',
        phone_number: '123456789',
      },
    };

    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1, booking3],
      maxTimeSlots: 3,
    });

    const sortButton = page.getByTestId('sort-name');
    await sortButton.click();

    const rows = page.getByTestId('booking-row').all();
    expect(rows.length).toBe(2);
  });

  it('should handle route planning filled but children not filled', async () => {
    // Arrange
    const routePlanningOnly: AdminBooking = {
      ...mockBooking1,
      id: '10',
      documentId: 'doc-10',
      contact_person: {
        ...mockBooking1.contact_person,
        first_name: 'Grace',
        last_name: 'Hopper',
        email: 'grace@example.com',
      },
      children: undefined,
    };

    // Act
    const { container } = render(BookingTable, {
      ...deadlineProps,
      bookings: [routePlanningOnly],
      filters: { ...createBookingFilters(), planning: ['complete'], details: ['complete'] },
      maxTimeSlots: 3,
    });

    // Assert
    expect(container.textContent).not.toContain('Grace Hopper');
  });

  it('should display confirmed badge for confirmed bookings', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking1],
      maxTimeSlots: 3,
    });

    await expect.element(page.getByTestId('confirmed-sent')).toBeInTheDocument();
  });

  it('should display not confirmed badge for unconfirmed bookings', async () => {
    render(BookingTable, {
      ...deadlineProps,
      bookings: [mockBooking2],
      maxTimeSlots: 3,
    });

    await expect.element(page.getByTestId('not-confirmed')).toBeInTheDocument();
  });

  it('should sort status by numeric value', async () => {
    // Arrange
    const completeBooking: AdminBooking = {
      ...mockBooking1,
      id: '11',
      documentId: 'doc-11',
    };

    const routePlanningBooking: AdminBooking = {
      ...mockBooking1,
      id: '12',
      documentId: 'doc-12',
      contact_person: {
        ...mockBooking1.contact_person,
        first_name: 'Henry',
        last_name: 'Ford',
        email: 'henry@example.com',
      },
      children: undefined,
    };

    const incompleteBooking: AdminBooking = {
      id: '13',
      documentId: 'doc-13',
      contact_person: {
        first_name: 'Iris',
        last_name: 'West',
        email: 'iris@example.com',
      },
      time_slots: [],
      children: undefined,
      confirmation: undefined,
    };

    render(BookingTable, {
      ...deadlineProps,
      bookings: [incompleteBooking, routePlanningBooking, completeBooking],
      maxTimeSlots: 3,
    });

    const sortButton = page.getByTestId('sort-status');
    // Act
    await sortButton.click();

    // Assert
    const row_0 = page.getByTestId('booking-row').first();
    expect(row_0).toHaveTextContent('Iris West');
  });
});
