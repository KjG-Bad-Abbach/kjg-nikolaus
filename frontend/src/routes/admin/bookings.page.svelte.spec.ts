import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flushSync, mount, unmount } from 'svelte';
import type { AdminBooking } from '$lib/types/admin';
import { formatPlanningAppointment, formatPlanningSlot } from '$lib/utils/bookingPlanning';
import { createBookingFilters } from '$lib/utils/adminOverview';
import type { PageData } from './$types';
import AdminPage from './+page.svelte';

const assignedSlot = {
  id: 'slot-1',
  documentId: 'slot-1',
  start: '2099-12-01T00:30:00Z',
  end: '2099-12-01T01:00:00Z',
};
const complete: AdminBooking = {
  id: 'complete',
  documentId: 'complete',
  contact_person: {
    first_name: 'Alex',
    last_name: 'Complete',
    email: 'alex@example.com',
    phone_number: '123456789',
  },
  location: { street: 'Main Street', house_number: '1', zip_code: '93077', place: 'Bad Abbach' },
  present_location: 'Hallway',
  time_slots: [assignedSlot, { ...assignedSlot, id: 'slot-2', documentId: 'slot-2' }],
  children: [{ name: 'Child', identification_trait: 'Blue scarf', speech: 'Very helpful' }],
  confirmation: { id: 'confirmation', assigned_time_slot: assignedSlot, confirmation_sent: true },
};
const routePlanning: AdminBooking = {
  ...complete,
  id: 'route',
  documentId: 'route',
  contact_person: { ...complete.contact_person, first_name: 'Robin', email: 'robin@example.com' },
  present_location: '',
};
const config = {
  time_zone: 'Europe/Berlin',
  max_time_slots: 2,
  route_planning_deadline: assignedSlot.start,
  final_deadline: assignedSlot.end,
  external_frontend_url: null,
  usesDefaultTemplates: false,
};
const requestData: PageData = {
  publicConfig: { externalApiBaseUrl: 'https://api.example.test', externalApiToken: '' },
  user: {
    id: 1,
    username: 'Admin',
    email: 'admin@example.com',
    role: { id: 1, name: 'Admin', type: 'admin' },
  },
  logoutUnconfirmed: false,
  bookings: [complete, routePlanning],
  config,
  bookingsError: null,
  configError: null,
  timeSlots: [],
  inventoryError: null,
};

const firstAccountStorageKey = 'kjg:admin-overview-filters:1';
const secondAccountStorageKey = 'kjg:admin-overview-filters:2';
const firstAccountSortKey = 'kjg:admin-overview-sort:1';
const secondAccountSortKey = 'kjg:admin-overview-sort:2';
const persistenceNotice = page
  .getByRole('status')
  .filter({ hasText: 'Filter und Sortierung konnten nicht vollständig gespeichert werden.' });

beforeEach(() => {
  sessionStorage.removeItem(firstAccountStorageKey);
  sessionStorage.removeItem(secondAccountStorageKey);
  sessionStorage.removeItem(firstAccountSortKey);
  sessionStorage.removeItem(secondAccountSortKey);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function uncheckCompletion(group: string, ...choices: string[]): Promise<void> {
  for (const name of choices) {
    await page
      .getByRole('group', { name: group, exact: true })
      .getByRole('checkbox', { name, exact: true })
      .click();
  }
}

describe('AdminPage bookings', () => {
  it('AdminPage_HistoryLink_Expect_AllBookingsHistoryDestination', async () => {
    // Arrange
    const link = page.getByRole('link', { name: 'Buchungsverlauf', exact: true });

    // Act
    render(AdminPage, { data: requestData });

    // Assert
    await expect.element(link).toHaveAttribute('href', '/admin/history');
  });

  it('AdminPage_FilteredRowWithUnavailableInventory_Expect_ReadOnlySavedDetailsAndHiddenConflict', async () => {
    // Arrange
    const fetchRequests = vi.spyOn(window, 'fetch');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const team = { documentId: 'team-a', name: 'Team A', date: '2099-12-01' };
    const notes = '  Please  ring quietly\n Baby asleep.  ';
    const selected: AdminBooking = {
      ...complete,
      id: '1',
      additional_notes: notes,
      confirmation: {
        ...complete.confirmation!,
        confirmation_sent: false,
        additional_hint_text: 'Use the side entrance',
        assigned_team: team,
        assigned_time_slot_overwrite: '2099-12-01T00:40:00Z',
      },
    };
    const hidden: AdminBooking = {
      ...routePlanning,
      id: '1',
      confirmation: { ...routePlanning.confirmation!, assigned_team: team },
    };
    render(AdminPage, {
      data: {
        ...requestData,
        bookings: [hidden, selected],
        config: { ...config, external_frontend_url: 'https://booking.example.test/visits' },
        timeSlots: [],
        inventoryError: 'Inventar fehlt',
      },
    });
    const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    const search = page.getByRole('searchbox', { name: 'Nach Name suchen' });
    const trigger = page.getByRole('button', { name: 'Details: Alex Complete' });
    await page.getByTestId('sort-email').click();
    await page.getByTestId('sort-email').click();
    await expect.element(page.getByTestId('booking-name').first()).toHaveTextContent('Robin');
    await search.fill('Alex');
    await expect.element(page.getByTestId('booking-count')).toHaveTextContent('1 von 2 Buchungen');

    // Act
    const paddingInset_px = 8;
    await page
      .getByTestId('booking-row')
      .getByRole('cell')
      .nth(3)
      .click({
        position: { x: paddingInset_px, y: paddingInset_px },
      });

    // Assert
    const dialog = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Complete' });
    await expect
      .element(dialog.getByTestId('effective-appointment'))
      .toHaveTextContent(formatPlanningAppointment(selected, timeZone));
    await expect
      .element(dialog.getByTestId('booking-conflicts'))
      .toHaveTextContent('Robin Complete:');
    const originalSlot = dialog.getByTestId('original-slot-reference');
    await expect.element(originalSlot).toBeVisible();
    expect(originalSlot.element().querySelector('s')).toHaveTextContent(
      formatPlanningSlot(assignedSlot, timeZone),
    );
    await expect
      .element(dialog.getByRole('link', { name: 'Bestätigung vorbereiten' }))
      .toHaveAttribute('href', '/admin/send-emails?bookingId=complete');
    await expect
      .element(dialog.getByRole('link', { name: 'Zur Zeitslot-Zuweisung' }))
      .toHaveAttribute('href', '/admin/assign-slots');
    const fields = Array.from(dialog.element().querySelectorAll('dt'), (label) => [
      label.textContent,
      label.nextElementSibling?.textContent,
    ]);
    const preferredWindow = formatPlanningSlot(assignedSlot, timeZone);
    expect(fields).toEqual([
      ['Termin', expect.stringContaining(formatPlanningAppointment(selected, timeZone))],
      ['Team', 'Team A (01.12.2099)'],
      ['Bestätigungshinweis', 'Use the side entrance'],
      ['Versandstatus', 'Bestätigung ausstehend'],
      ['Gewählte Zeitfenster', expect.stringContaining(preferredWindow)],
      ['Kontakt', 'Alex Complete'],
      ['E-Mail', 'alex@example.com'],
      ['Telefon', '123456789'],
      ['Adresse', 'Main Street 1, 93077 Bad Abbach'],
      ['Geschenkablage', 'Hallway'],
      ['Name', 'Child'],
      ['Erkennungsmerkmal', 'Blue scarf'],
      ['Ansprache', 'Very helpful'],
      ['Weitere Hinweise', notes],
    ]);
    const notesValue = dialog
      .getByText('Weitere Hinweise', { exact: true })
      .element().nextElementSibling!;
    const notesStyle = getComputedStyle(notesValue);
    expect(notesStyle.whiteSpace).toBe('pre-wrap');
    expect(notesStyle.overflowWrap).toBe('anywhere');
    expect(dialog.element().querySelectorAll('input, select, textarea, form')).toHaveLength(0);
    expect(dialog.getByRole('button').all()).toHaveLength(2);

    // Act
    const requestsBeforeCopy = [...fetchRequests.mock.calls];
    const openDialog = dialog.element();
    const copy = dialog.getByRole('button', { name: 'Buchungslink kopieren', exact: true });
    await copy.click();

    // Assert
    expect(writeText.mock.calls).toEqual([['https://booking.example.test/visits/?id=complete']]);
    expect(fetchRequests.mock.calls).toEqual(requestsBeforeCopy);
    expect(dialog.element()).toBe(openDialog);
    await expect.element(copy).toHaveFocus();

    // Act
    await dialog.getByRole('button', { name: 'Schließen' }).click();

    // Assert
    await expect.element(trigger).toHaveFocus();
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(search).toHaveValue('Alex');
    await expect
      .element(page.getByRole('columnheader', { name: 'E-Mail' }))
      .toHaveAttribute('aria-sort', 'descending');
  });

  it.each([
    {
      state: 'SentBeforeDeadline',
      sent: true,
      hint: 'Use the <em>side entrance</em>',
      expected: 'Use the <em>side entrance</em>',
    },
    {
      state: 'SentAfterDeadline',
      sent: true,
      hint: 'Use the side entrance',
      expected: 'Use the side entrance',
      deadlinesElapsed: true,
    },
    {
      state: 'UnsentAfterDeadline',
      sent: false,
      hint: 'Ring twice',
      expected: 'Ring twice',
      deadlinesElapsed: true,
    },
    { state: 'MissingConfirmation', noConfirmation: true },
    { state: 'MissingHint', hint: undefined },
    { state: 'NullHint', hint: null },
    { state: 'EmptyHint', hint: '' },
    { state: 'WhitespaceHint', hint: ' \n\t ' },
  ])(
    'AdminPage_SavedConfirmationHint_Expect_VisibleInOverviewAndDetails ($state)',
    async ({ sent = false, hint, expected, deadlinesElapsed, noConfirmation }) => {
      // Arrange
      vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T00:00:00Z'));
      const booking = {
        ...complete,
        confirmation: noConfirmation
          ? undefined
          : {
              ...complete.confirmation!,
              confirmation_sent: sent,
              additional_hint_text: hint,
            },
      };
      render(AdminPage, {
        data: {
          ...requestData,
          bookings: [booking],
          config: deadlinesElapsed
            ? {
                ...config,
                route_planning_deadline: '2020-12-01T00:30:00Z',
                final_deadline: '2020-12-01T01:00:00Z',
              }
            : config,
        },
      });

      // Act
      const headers = page.getByRole('columnheader').elements();
      const deliveryHeader = page.getByRole('columnheader', { name: 'Versandstatus' }).element();
      const hintColumnIndex = headers.indexOf(deliveryHeader) + 1;
      const cell = page.getByTestId('booking-row').getByRole('cell').nth(hintColumnIndex);

      // Assert
      await expect
        .element(page.getByRole('columnheader').nth(hintColumnIndex))
        .toHaveAccessibleName('Bestätigungshinweis');
      if (expected === undefined) {
        expect(cell.element().textContent?.trim()).toBe('');
      } else {
        await expect.element(cell.getByText(expected, { exact: true })).toBeVisible();
      }

      // Act
      await page.getByRole('button', { name: 'Details: Alex Complete' }).click();

      // Assert
      const dialog = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Complete' });
      const hintLabel = dialog.getByText('Bestätigungshinweis', { exact: true });
      await expect.element(hintLabel).toBeVisible();
      const hintValue = page.elementLocator(hintLabel.element().nextElementSibling!);
      await expect.element(hintValue).toBeVisible();
      expect(hintValue.element().textContent).toBe(expected ?? '—');
      if (sent) {
        const statusLabel = dialog.getByText('Versandstatus', { exact: true });
        expect(statusLabel.element().nextElementSibling).toHaveTextContent(
          /^Als gesendet markiert$/,
        );
      }
    },
  );

  it('AdminPage_LongMultilineHint_Expect_OneClippedLineWithLineBreaksFlattened', async () => {
    // Arrange
    const prefix = 'Use the side entrance. '.repeat(30).trimEnd();
    const hint = `${prefix}\r\nRing twice.\rLeave the gate open.\nWait outside.`;
    const booking = {
      ...complete,
      confirmation: { ...complete.confirmation!, additional_hint_text: hint },
    };

    // Act
    render(AdminPage, { data: { ...requestData, bookings: [booking] } });

    // Assert
    const preview = page
      .getByTestId('booking-row')
      .getByText(`${prefix} Ring twice. Leave the gate open. Wait outside.`, { exact: true });
    await expect.element(preview).toBeVisible();
    const element = preview.element();
    expect(element.textContent?.trim()).toBe(
      `${prefix} Ring twice. Leave the gate open. Wait outside.`,
    );
    const style = getComputedStyle(element);
    expect(style.textOverflow).toBe('ellipsis');
    expect(style.overflowX).toBe('hidden');
    expect(element.scrollWidth).toBeGreaterThan(element.clientWidth);
    expect(element.clientHeight).toBeCloseTo(parseFloat(style.lineHeight), 0);
  });

  it('AdminPage_HintControlsAndRemount_Expect_PersistedSearchPresenceAndSort', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const sharedPrefix = 'Use the side entrance. '.repeat(30);
    const bookings = [
      {
        ...routePlanning,
        confirmation: {
          ...routePlanning.confirmation!,
          additional_hint_text: `${sharedPrefix}aLPHa\n\nomEga`,
        },
      },
      {
        ...complete,
        confirmation: { ...complete.confirmation!, additional_hint_text: ' \t\n' },
      },
    ];
    const data = { ...requestData, bookings };
    const first = render(AdminPage, { data });
    const header = page.getByRole('columnheader', { name: 'Bestätigungshinweis', exact: true });
    const sort = header.getByRole('button', { name: 'Bestätigungshinweis', exact: true });
    const search = header.getByRole('searchbox', { name: 'Nach Bestätigungshinweis suchen' });
    const withHint = header.getByRole('checkbox', { name: 'Mit Hinweis', exact: true });
    const withoutHint = header.getByRole('checkbox', { name: 'Ohne Hinweis', exact: true });
    const names = page.getByTestId('booking-name');
    const rawQuery = '  aLpHa   oMeGa  ';
    const searchDebounce_ms = 300;

    // Act
    await withoutHint.click();
    await sort.click();
    await sort.click();
    await search.fill(rawQuery);
    await vi.advanceTimersByTimeAsync(searchDebounce_ms);

    // Assert
    await expect.element(names).toHaveTextContent('Robin Complete');

    // Act
    await first.unmount();
    render(AdminPage, { data });
    flushSync();

    // Assert
    await expect.element(names).toHaveTextContent('Robin Complete');
    await expect.element(header).toHaveAttribute('aria-sort', 'descending');
    await expect.element(search).toHaveValue(rawQuery);
    await expect.element(withHint).toBeChecked();
    await expect.element(withoutHint).not.toBeChecked();

    // Act
    await withHint.click();

    // Assert
    await expect.element(names).toHaveTextContent('Robin Complete');

    // Act
    await withoutHint.click();

    // Assert
    await expect.element(page.getByTestId('booking-count')).toHaveTextContent('0 von 2 Buchungen');
  });

  it('AdminPage_UnscheduledBookingWithEmptyDetails_Expect_ReadOnlyFallbacks', async () => {
    // Arrange
    const unscheduled: AdminBooking = {
      ...complete,
      contact_person: { ...complete.contact_person, phone_number: '' },
      location: undefined,
      present_location: ' ',
      time_slots: [],
      children: [],
      confirmation: {
        id: 'confirmation',
        assigned_time_slot: null,
        assigned_team: null,
        assigned_time_slot_overwrite: null,
        confirmation_sent: false,
      },
    };
    render(AdminPage, { data: { ...requestData, bookings: [unscheduled] } });

    // Act
    await page.getByRole('button', { name: 'Details: Alex Complete' }).click();

    // Assert
    const dialog = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Complete' });
    await expect
      .element(dialog.getByTestId('confirmation-status'))
      .toHaveTextContent('Vor einer Bestätigung ist ein gültiger Besuchstermin nötig');
    await expect
      .element(dialog.getByRole('link', { name: 'Bestätigung vorbereiten' }))
      .not.toBeInTheDocument();
    await expect.element(dialog.getByTestId('booking-conflicts')).not.toBeInTheDocument();
    await expect.element(dialog.getByTestId('original-slot-reference')).not.toBeInTheDocument();
    const children = dialog.getByRole('heading', { name: 'Kinder', exact: true });
    const preferredSlots = dialog.getByText('Gewählte Zeitfenster', { exact: true });
    for (const label of [children, preferredSlots]) {
      const emptyList = page.elementLocator(label.element().nextElementSibling!);
      await expect.element(emptyList).toBeVisible();
      await expect.element(emptyList).toHaveTextContent(/^—$/);
    }
    for (const label of [
      'Termin',
      'Team',
      'Adresse',
      'Telefon',
      'Geschenkablage',
      'Weitere Hinweise',
    ]) {
      expect(
        dialog.getByText(label, { exact: true }).element().nextElementSibling,
      ).toHaveTextContent(/^—$/);
    }
  });

  it.each([
    ['AllBlank', { street: ' ', house_number: '', zip_code: ' ', place: '' }, '—'],
    [
      'MissingHouseNumberAndPostalCode',
      { street: ' Bachweg ', house_number: '', zip_code: ' ', place: ' Dorf ' },
      'Bachweg Hausnummer fehlt, PLZ fehlt Dorf',
    ],
    [
      'MissingStreetAndPlace',
      { street: '', house_number: ' 2 ', zip_code: ' 12345 ', place: ' ' },
      'Straße fehlt 2, 12345 Ort fehlt',
    ],
  ] as const)(
    'AdminPage_Address%s_Expect_LabeledAddressFallback',
    async (_, location, expectedAddress) => {
      // Arrange
      const booking: AdminBooking = { ...complete, location };
      render(AdminPage, { data: { ...requestData, bookings: [booking] } });

      // Act
      await page.getByRole('button', { name: 'Details: Alex Complete' }).click();

      // Assert
      const dialog = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Complete' });
      const label = dialog.getByText('Adresse', { exact: true });
      expect(label.element().nextElementSibling?.textContent).toBe(expectedAddress);
    },
  );

  it('AdminPage_SelectedBookingRemoved_Expect_ClosedDialogAndVisibleHeadingFocus', async () => {
    // Arrange
    const view = render(AdminPage, { data: requestData });
    const trigger = page.getByRole('button', { name: 'Details: Robin Complete' });
    (trigger.element() as HTMLButtonElement).focus();
    await userEvent.keyboard('{Enter}');
    const dialog = page.getByRole('dialog', { name: 'Buchungsdetails: Robin Complete' });
    await expect.element(dialog).toBeVisible();

    // Act
    await view.rerender({ data: { ...requestData, bookings: [complete] } });

    // Assert
    await expect.element(dialog).not.toBeInTheDocument();
    const heading = page.getByRole('heading', { name: 'Buchungsübersicht' });
    await expect.element(heading).toHaveFocus();
    expect(getComputedStyle(heading.element()).outlineStyle).not.toBe('none');
  });

  it('AdminPage_RapidSearchEdits_Expect_ImmediateInputAndOnlyFinalQueryAfter300Milliseconds', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const view = render(AdminPage, { data: requestData });
    const search = page.getByRole('searchbox', { name: 'Nach Name suchen' });
    const count = page.getByTestId('booking-count');
    const beforeDebounce_ms = 299;
    const debounceBoundary_ms = 1;
    const unrelatedUpdateDelay_ms = 100;

    // Act
    await search.fill('Alex');
    flushSync();

    // Assert
    expect((search.element() as HTMLInputElement).value).toBe('Alex');
    expect(count.element().textContent).toContain('2 von 2 Buchungen');

    // Act
    await vi.advanceTimersByTimeAsync(beforeDebounce_ms);
    await search.fill('ROBIN');
    flushSync();
    await vi.advanceTimersByTimeAsync(debounceBoundary_ms);

    // Assert
    expect((search.element() as HTMLInputElement).value).toBe('ROBIN');
    expect(count.element().textContent).toContain('2 von 2 Buchungen');

    // Act
    await vi.advanceTimersByTimeAsync(beforeDebounce_ms - debounceBoundary_ms);
    flushSync();

    // Assert
    expect(count.element().textContent).toContain('2 von 2 Buchungen');

    // Act
    await vi.advanceTimersByTimeAsync(debounceBoundary_ms);
    flushSync();

    // Assert
    expect(count.element().textContent).toContain('1 von 2 Buchungen');
    expect(page.getByTestId('booking-name').element().textContent).toContain('Robin');

    // Act
    await search.fill('');
    flushSync();
    await vi.advanceTimersByTimeAsync(unrelatedUpdateDelay_ms);
    await uncheckCompletion('Details', 'Leer', 'Teilweise');
    flushSync();

    // Assert
    expect((search.element() as HTMLInputElement).value).toBe('');
    expect(count.element().textContent).toContain('0 von 2 Buchungen');

    // Act
    await vi.advanceTimersByTimeAsync(unrelatedUpdateDelay_ms);
    await view.rerender({
      data: {
        ...requestData,
        bookings: [
          complete,
          {
            ...complete,
            id: 'new',
            documentId: 'new',
            contact_person: {
              ...complete.contact_person,
              first_name: 'Robin',
              email: 'robin@example.com',
            },
          },
        ],
      },
    });
    flushSync();

    // Assert
    expect(count.element().textContent).toContain('1 von 2 Buchungen');

    // Act
    await vi.advanceTimersByTimeAsync(beforeDebounce_ms - 2 * unrelatedUpdateDelay_ms);
    flushSync();

    // Assert
    expect(count.element().textContent).toContain('1 von 2 Buchungen');

    // Act
    await vi.advanceTimersByTimeAsync(debounceBoundary_ms);
    flushSync();

    // Assert
    expect(count.element().textContent).toContain('2 von 2 Buchungen');

    // Act
    const email = page.getByRole('searchbox', { name: 'Nach E-Mail suchen' });
    await email.fill('  ExAmPlE.CoM  ');
    await email.fill('  ROBIN@EXAMPLE  ');
    flushSync();
    await vi.advanceTimersByTimeAsync(beforeDebounce_ms);

    // Assert
    expect((email.element() as HTMLInputElement).value).toBe('  ROBIN@EXAMPLE  ');
    expect(count.element().textContent).toContain('2 von 2 Buchungen');

    // Act
    await vi.advanceTimersByTimeAsync(debounceBoundary_ms);
    flushSync();

    // Assert
    expect(count.element().textContent).toContain('1 von 2 Buchungen');
    expect(page.getByTestId('booking-name').element().textContent).toContain('Robin');

    // Act
    await email.fill('nonexistent-search-term');
    await vi.advanceTimersByTimeAsync(beforeDebounce_ms + debounceBoundary_ms);
    flushSync();

    // Assert
    await expect.element(page.getByTestId('no-bookings-message')).toBeVisible();
    expect(page.getByTestId('booking-row').elements()).toHaveLength(0);

    // Act
    await email.fill('');
    await vi.advanceTimersByTimeAsync(beforeDebounce_ms + debounceBoundary_ms);
    flushSync();

    // Assert
    expect(page.getByTestId('booking-row').elements()).toHaveLength(2);
    await expect.element(count).toHaveTextContent('2 von 2 Buchungen');
  });

  it('AdminPage_PendingSearchAcrossInstancesAndUnmount_Expect_IsolatedQueriesAndSurvivingDebounce', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const first = render(AdminPage, { data: requestData });
    const second = render(AdminPage, { data: requestData });
    const searches = page.getByRole('searchbox', { name: 'Nach Name suchen' });
    const secondCount = page.getByTestId('booking-count').nth(1).element();
    const searchDebounce_ms = 300;
    const beforeDebounce_ms = 299;
    const debounceBoundary_ms = 1;
    flushSync();
    await vi.advanceTimersByTimeAsync(searchDebounce_ms);

    // Act
    await searches.nth(0).fill('Robin');
    await searches.nth(1).fill('Alex');
    await vi.advanceTimersByTimeAsync(searchDebounce_ms);
    flushSync();

    // Assert
    expect(page.getByTestId('booking-count').nth(0).element().textContent).toContain(
      '1 von 2 Buchungen',
    );
    expect(secondCount.textContent).toContain('1 von 2 Buchungen');
    expect(page.getByTestId('booking-name').nth(0).element().textContent).toContain('Robin');
    expect(page.getByTestId('booking-name').nth(1).element().textContent).toContain('Alex');

    // Act
    await searches.nth(0).fill('no matching booking');
    await searches.nth(1).fill('Robin');
    await first.unmount();
    await vi.advanceTimersByTimeAsync(beforeDebounce_ms);
    flushSync();

    // Assert
    expect(secondCount.textContent).toContain('1 von 2 Buchungen');
    expect(page.getByTestId('booking-name').element().textContent).toContain('Alex');

    // Act
    await vi.advanceTimersByTimeAsync(debounceBoundary_ms);
    flushSync();

    // Assert
    expect(secondCount.textContent).toContain('1 von 2 Buchungen');
    expect(page.getByTestId('booking-name').element().textContent).toContain('Robin');

    // Act
    await second.unmount();

    // Assert
    expect(page.getByTestId('booking-table').elements()).toHaveLength(0);
  });

  it('AdminPage_ConfigurationUpdates_Expect_CurrentCountControlsStatusAndFilter', async () => {
    // Arrange
    const { rerender } = render(AdminPage, {
      data: { ...requestData, bookings: [complete], config: { ...config, max_time_slots: 3 } },
    });
    await expect.element(page.getByTestId('booking-name')).toHaveTextContent('Alex Complete');
    await expect.element(page.getByTestId('status-badge')).toHaveTextContent('Unvollständig');

    // Act
    await uncheckCompletion('Planung', 'Leer', 'Teilweise');

    // Assert
    await expect.element(page.getByTestId('booking-count')).toHaveTextContent('0 von 1 Buchungen');

    // Act
    await rerender({ data: { ...requestData, bookings: [complete] } });

    // Assert
    const planning = page.getByRole('group', { name: 'Planung', exact: true });
    await expect.element(planning.getByRole('checkbox', { name: 'Vollständig' })).toBeChecked();
    await expect.element(planning.getByRole('checkbox', { name: 'Teilweise' })).not.toBeChecked();
    await expect.element(page.getByTestId('status-badge')).toHaveTextContent('Vollständig');
    await expect.element(page.getByTestId('booking-count')).toHaveTextContent('1 von 1 Buchungen');
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    await expect
      .element(page.getByTestId('assigned-slot'))
      .toHaveTextContent(formatPlanningSlot(assignedSlot, timeZone));
    await expect.element(page.getByTestId('deadline-summary')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('deadline-banner')).not.toBeInTheDocument();
  });

  it.each([
    { ...requestData, bookings: [], config },
    {
      ...requestData,
      bookings: [],
      bookingsError: 'Failed to load bookings. Please retry.',
    },
    {
      ...requestData,
      config: null,
      configError: 'Failed to load configuration. Please retry.',
    },
  ] satisfies PageData[])(
    'AdminPage_EmptyRequestWithBookingsError$bookingsErrorAndConfigError$configError_Expect_EmptyStateAndRecoveryFromRequestData',
    async (data) => {
      // Arrange
      const timeSlots = [
        assignedSlot,
        { ...assignedSlot, id: 'slot-2', documentId: 'slot-2' },
        { ...assignedSlot, id: 'slot-3', documentId: 'slot-3' },
      ].map((slot) => ({ ...slot, available_reservations: 1 }));

      // Act
      const { rerender } = render(AdminPage, { data: { ...data, timeSlots } });

      // Assert
      await expect.element(page.getByRole('heading', { name: 'Buchungsübersicht' })).toBeVisible();
      await expect.element(page.getByTestId('booking-row')).not.toBeInTheDocument();
      const inventory = page.getByRole('region', { name: 'Zeitslot-Übersicht' });
      await expect.element(inventory.getByRole('listitem').nth(2)).toBeVisible();
      expect(inventory.getByRole('listitem').elements()).toHaveLength(3);
      await expect.element(inventory.getByRole('alert')).not.toBeInTheDocument();
      const error = data.bookingsError ?? data.configError;
      if (error) {
        const errorMessage = page.getByTestId('error-message');
        await expect.element(errorMessage).toBeVisible();
        await expect
          .element(errorMessage)
          .toHaveTextContent('Buchungsübersicht nicht verfügbar. Bitte Daten neu laden.');
        await expect.element(page.getByTestId('booking-table')).not.toBeInTheDocument();
        await expect.element(page.getByTestId('booking-count')).not.toBeInTheDocument();
        await expect.element(page.getByTestId('no-bookings-message')).not.toBeInTheDocument();
      } else {
        await expect.element(page.getByTestId('error-message')).not.toBeInTheDocument();
        await expect
          .element(page.getByTestId('no-bookings-message'))
          .toHaveTextContent('Keine Buchungen gefunden');
        await expect
          .element(page.getByTestId('booking-count'))
          .toHaveTextContent('0 von 0 Buchungen');
      }
      await expect.element(page.getByTestId('deadline-summary')).not.toBeInTheDocument();

      // Act
      await rerender({ data: { ...requestData, timeSlots } });

      // Assert
      await expect.element(page.getByTestId('error-message')).not.toBeInTheDocument();
      await expect.element(page.getByTestId('deadline-summary')).not.toBeInTheDocument();
      await expect.element(page.getByTestId('no-bookings-message')).not.toBeInTheDocument();
      expect(page.getByTestId('booking-row').elements()).toHaveLength(requestData.bookings.length);
      await expect
        .element(page.getByTestId('booking-count'))
        .toHaveTextContent('2 von 2 Buchungen');
    },
  );

  it('AdminPage_IndependentInstances_Expect_RequestDataAndSearchFiltersRemainIsolated', async () => {
    // Arrange
    const firstData = structuredClone(requestData);
    const secondData = {
      ...requestData,
      bookings: [
        { ...complete, contact_person: { ...complete.contact_person, first_name: 'Jordan' } },
      ],
    };
    const first = render(AdminPage, { data: firstData });
    render(AdminPage, { data: secondData });
    const firstTable = page.getByTestId('booking-table').nth(0);
    const secondTable = page.getByTestId('booking-table').nth(1);
    const firstSearch = firstTable.getByRole('searchbox', { name: 'Nach E-Mail suchen' });
    const secondSearch = secondTable.getByRole('searchbox', { name: 'Nach Name suchen' });
    const firstDetails = firstTable.getByRole('group', { name: 'Details', exact: true });
    const secondDetails = secondTable.getByRole('group', { name: 'Details', exact: true });
    await expect
      .element(firstTable.getByTestId('booking-count'))
      .toHaveTextContent('2 von 2 Buchungen');
    await expect
      .element(secondTable.getByTestId('booking-row'))
      .toHaveTextContent('Jordan Complete');

    // Act
    await firstSearch.fill('robin@example.com');
    await firstDetails.getByRole('checkbox', { name: 'Vollständig' }).click();
    await secondSearch.fill('Jordan');
    await secondDetails.getByRole('checkbox', { name: 'Leer' }).click();
    await secondDetails.getByRole('checkbox', { name: 'Teilweise' }).click();

    // Assert
    await expect.element(firstTable.getByTestId('booking-row')).toHaveTextContent('Robin Complete');
    await expect
      .element(firstTable.getByTestId('status-badge'))
      .toHaveTextContent('Planungsangaben vollständig');
    await expect
      .element(firstTable.getByTestId('booking-count'))
      .toHaveTextContent('1 von 2 Buchungen');
    await expect
      .element(secondTable.getByTestId('booking-row'))
      .toHaveTextContent('Jordan Complete');
    await expect
      .element(secondTable.getByTestId('booking-count'))
      .toHaveTextContent('1 von 1 Buchungen');

    // Act
    await first.rerender({ data: { ...firstData, bookings: [complete] } });

    // Assert
    await expect.element(firstSearch).toHaveValue('robin@example.com');
    await expect
      .element(firstDetails.getByRole('checkbox', { name: 'Vollständig' }))
      .not.toBeChecked();
    await expect.element(firstTable.getByTestId('no-bookings-message')).toBeVisible();
    await expect
      .element(firstTable.getByTestId('booking-count'))
      .toHaveTextContent('0 von 1 Buchungen');
    await expect.element(secondSearch).toHaveValue('Jordan');
    await expect
      .element(secondDetails.getByRole('checkbox', { name: 'Vollständig' }))
      .toBeChecked();
    await expect
      .element(secondDetails.getByRole('checkbox', { name: 'Teilweise' }))
      .not.toBeChecked();
    await expect
      .element(secondTable.getByTestId('booking-row'))
      .toHaveTextContent('Jordan Complete');
    expect(firstData).toEqual(requestData);
  });

  it('AdminPage_ResetWithPendingSearches_Expect_ImmediateUnfilteredRowsAndSameSort', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const data = {
      ...requestData,
      bookings: [
        complete,
        {
          ...routePlanning,
          confirmation: {
            ...routePlanning.confirmation!,
            additional_hint_text: 'Use the side entrance',
          },
        },
      ],
    };
    const view = render(AdminPage, { data });
    const nameSearch = page.getByRole('searchbox', { name: 'Nach Name suchen' });
    const emailSearch = page.getByRole('searchbox', { name: 'Nach E-Mail suchen' });
    const hintSearch = page.getByRole('searchbox', { name: 'Nach Bestätigungshinweis suchen' });
    const planning = page.getByRole('group', { name: 'Planung', exact: true });
    const details = page.getByRole('group', { name: 'Details', exact: true });
    const partialDetails = details.getByRole('checkbox', { name: 'Teilweise' });
    const names = page.getByTestId('booking-name');
    const hintHeader = page.getByRole('columnheader', { name: 'Bestätigungshinweis' });
    const count = page.getByTestId('booking-count');
    const reset = page.getByRole('button', { name: 'Alle Filter zurücksetzen', exact: true });
    const emptyMessage = page.getByTestId('no-bookings-message');
    const searchDebounce_ms = 300;

    // Act
    await uncheckCompletion('Planung', 'Vollständig');
    await uncheckCompletion('Bestätigungshinweis', 'Ohne Hinweis');
    (details.getByRole('checkbox', { name: 'Leer' }).element() as HTMLElement).focus();
    await userEvent.tab();
    await expect.element(partialDetails).toHaveFocus();
    expect(getComputedStyle(partialDetails.element()).outlineStyle).toBe('solid');
    await userEvent.keyboard(' ');
    await page.getByTestId('sort-hint').click();
    await page.getByTestId('sort-hint').click();
    await nameSearch.fill('Alex');
    await hintSearch.fill('side entrance');
    await vi.advanceTimersByTimeAsync(searchDebounce_ms);
    await nameSearch.fill('  Robin ');
    await emailSearch.fill('missing');
    await hintSearch.fill('pending hint');
    flushSync();

    // Assert
    await expect.element(partialDetails).not.toBeChecked();
    await expect.element(planning.getByText('2 ausgewählt')).toBeVisible();
    await expect.element(details.getByText('2 ausgewählt')).toBeVisible();
    await expect.element(page.getByText('Suche aktiv').first()).toBeVisible();
    expect(count.element().textContent).toContain('0 von 2 Buchungen');
    await expect.element(emptyMessage).toHaveTextContent('Alle Filter zurücksetzen');
    expect(reset.elements()).toHaveLength(1);

    // Act
    (reset.element() as HTMLButtonElement).focus();
    await userEvent.keyboard('{Enter}');
    flushSync();

    // Assert
    expect(count.element().textContent).toContain('2 von 2 Buchungen');
    await expect.element(emptyMessage).not.toBeInTheDocument();
    await expect.element(reset).toHaveFocus();
    await expect.element(nameSearch).toHaveValue('');
    await expect.element(emailSearch).toHaveValue('');
    await expect.element(hintSearch).toHaveValue('');
    for (const checkbox of page.getByRole('checkbox').elements()) {
      expect((checkbox as HTMLInputElement).checked).toBe(true);
    }
    expect(page.getByText('Suche aktiv').elements()).toHaveLength(0);
    await expect.element(hintHeader).toHaveAttribute('aria-sort', 'descending');
    await expect.element(names.first()).toHaveTextContent('Robin Complete');

    // Act
    await vi.advanceTimersByTimeAsync(searchDebounce_ms);

    // Assert
    expect(count.element().textContent).toContain('2 von 2 Buchungen');
    await expect.element(names.first()).toHaveTextContent('Robin Complete');

    // Act
    await view.unmount();
    render(AdminPage, { data });
    flushSync();

    // Assert
    expect(count.element().textContent).toContain('2 von 2 Buchungen');

    await expect.element(nameSearch).toHaveValue('');
    await expect.element(emailSearch).toHaveValue('');
    await expect.element(hintSearch).toHaveValue('');
    for (const checkbox of page.getByRole('checkbox').elements()) {
      expect((checkbox as HTMLInputElement).checked).toBe(true);
    }
    await expect.element(hintHeader).toHaveAttribute('aria-sort', 'descending');
    await expect.element(names.first()).toHaveTextContent('Robin Complete');
  });

  it('AdminPage_RemountWithPendingSearches_Expect_ImmediateMatchingAndFullSortHistory', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const assigned = (booking: AdminBooking): AdminBooking => ({
      ...booking,
      confirmation: {
        ...booking.confirmation!,
        assigned_team: { documentId: 'team-a', name: 'North', date: '2099-12-01' },
      },
    });
    const wrongEmail = {
      ...assigned(routePlanning),
      id: 'wrong-email',
      documentId: 'wrong-email',
      contact_person: { ...routePlanning.contact_person, email: 'robin@example.net' },
    };
    const unassigned = {
      ...assigned(routePlanning),
      id: 'unassigned',
      documentId: 'unassigned',
      contact_person: { ...routePlanning.contact_person, last_name: 'Unassigned' },
      confirmation: undefined,
    };
    const tieBreakers = [
      { last_name: 'Bravo', email: 'robin@example.com' },
      { last_name: 'Able', email: 'a@example.com' },
      { last_name: 'Zulu', email: 'aa@example.com' },
    ].map(({ last_name, email }) => ({
      ...assigned(routePlanning),
      id: last_name,
      documentId: last_name,
      contact_person: { ...routePlanning.contact_person, last_name, email },
      confirmation: {
        ...assigned(routePlanning).confirmation!,
        confirmation_sent: last_name !== 'Zulu',
      },
    }));
    const data = {
      ...requestData,
      bookings: [
        assigned(complete),
        ...tieBreakers,
        assigned(routePlanning),
        wrongEmail,
        unassigned,
      ],
    };
    const first = render(AdminPage, { data });
    const nameSearch = page.getByRole('searchbox', { name: 'Nach Name suchen' });
    const emailSearch = page.getByRole('searchbox', { name: 'Nach E-Mail suchen' });
    const delivery = page.getByRole('group', { name: 'Versandstatus', exact: true });
    const assignment = page.getByRole('group', { name: 'Zugewiesener Zeitslot', exact: true });
    const count = page.getByTestId('booking-count');
    const rawName = '  RoBiN  ';
    const rawEmail = '  @EXAMPLE.COM  ';

    // Act
    await page.getByTestId('sort-name').click();
    await page.getByTestId('sort-email').click();
    await page.getByTestId('sort-delivery').click();
    await page.getByTestId('sort-delivery').click();
    await uncheckCompletion('Versandstatus', 'Versendet', 'Nicht versendet');
    await uncheckCompletion('Zugewiesener Zeitslot', 'Nicht zugewiesen');
    await page.getByRole('button', { name: 'Details: Alex Complete' }).click();
    await userEvent.keyboard('{Escape}');
    await nameSearch.fill(rawName);
    await emailSearch.fill(rawEmail);
    flushSync();

    // Assert
    expect(count.element().textContent).toContain('6 von 7 Buchungen');
    expect(JSON.parse(sessionStorage.getItem(firstAccountStorageKey) ?? 'null')).toEqual({
      ...createBookingFilters(),
      name: rawName,
      email: rawEmail,
      delivery: [],
      assignment: ['assigned'],
    });

    // Act
    await first.unmount();
    render(AdminPage, {
      data: { ...data, user: { ...data.user!, username: 'Renamed' } },
    });
    flushSync();

    // Assert
    expect(count.element().textContent).toContain('4 von 7 Buchungen');
    expect(
      page
        .getByTestId('booking-name')
        .elements()
        .map((name) => name.textContent?.trim()),
    ).toEqual(['Robin Able', 'Robin Complete', 'Robin Bravo', 'Robin Zulu']);
    await expect.element(nameSearch).toHaveValue(rawName);
    await expect.element(emailSearch).toHaveValue(rawEmail);
    await expect
      .element(delivery.getByRole('checkbox', { name: 'Versendet', exact: true }))
      .not.toBeChecked();
    await expect
      .element(delivery.getByRole('checkbox', { name: 'Nicht versendet', exact: true }))
      .not.toBeChecked();
    await expect
      .element(assignment.getByRole('checkbox', { name: 'Zugewiesen', exact: true }))
      .toBeChecked();
    await expect
      .element(assignment.getByRole('checkbox', { name: 'Nicht zugewiesen', exact: true }))
      .not.toBeChecked();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('columnheader', { name: 'Versandstatus' }))
      .toHaveAttribute('aria-sort', 'descending');
    await expect.element(page.getByTestId('sort-delivery')).toHaveTextContent('↓');
    for (const [label, column] of [
      ['E-Mail', 'email'],
      ['Name', 'name'],
    ]) {
      await expect
        .element(page.getByRole('columnheader', { name: label }))
        .not.toHaveAttribute('aria-sort');
      await expect.element(page.getByTestId(`sort-${column}`)).toHaveTextContent('↕');
    }
  });

  it('AdminPage_AccountChangeWithPendingSearch_Expect_SeparateFiltersAndSortingForTheSameDisplayName', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const first = render(AdminPage, { data: requestData });
    const otherAccount = { ...requestData, user: { ...requestData.user!, id: 2 } };
    const search = page.getByRole('searchbox', { name: 'Nach Name suchen' });
    const nameHeader = page.getByRole('columnheader', { name: 'Name' });
    const emailHeader = page.getByRole('columnheader', { name: 'E-Mail' });
    const searchDebounce_ms = 300;
    await page.getByTestId('sort-email').click();
    await search.fill('Robin');
    flushSync();

    // Act
    await first.rerender({ data: otherAccount });
    flushSync();
    await vi.advanceTimersByTimeAsync(searchDebounce_ms);
    flushSync();

    // Assert
    expect((search.element() as HTMLInputElement).value).toBe('');
    expect(page.getByTestId('booking-count').element().textContent).toContain('2 von 2 Buchungen');
    await expect.element(nameHeader).toHaveAttribute('aria-sort', 'ascending');

    // Act
    await page.getByTestId('sort-name').click();
    await search.fill('Alex');
    await first.rerender({ data: requestData });
    flushSync();
    await vi.advanceTimersByTimeAsync(searchDebounce_ms);
    flushSync();

    // Assert
    expect((search.element() as HTMLInputElement).value).toBe('Robin');
    await expect.element(page.getByTestId('booking-name')).toHaveTextContent('Robin Complete');
    await expect.element(emailHeader).toHaveAttribute('aria-sort', 'ascending');

    // Act
    await first.rerender({ data: otherAccount });
    flushSync();

    // Assert
    expect((search.element() as HTMLInputElement).value).toBe('Alex');
    await expect.element(page.getByTestId('booking-name')).toHaveTextContent('Alex Complete');
    await expect.element(nameHeader).toHaveAttribute('aria-sort', 'descending');
  });

  it('AdminPage_MalformedStoredFilters_Expect_DefaultsAndWorkingPersistence', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    sessionStorage.setItem(
      firstAccountStorageKey,
      JSON.stringify({ ...createBookingFilters(), name: 'Robin', delivery: ['complete'] }),
    );

    // Act
    const view = mount(AdminPage, { target: document.body, props: { data: requestData } });
    const search = page.getByRole('searchbox', { name: 'Nach Name suchen' });
    const count = page.getByTestId('booking-count');

    try {
      // Assert
      await expect.element(search).toHaveValue('');
      await expect.element(count).toHaveTextContent('2 von 2 Buchungen');

      // Act
      const input = search.element() as HTMLInputElement;
      input.value = 'Alex';
      input.dispatchEvent(new Event('input', { bubbles: true }));

      // Assert
      expect(count.element().textContent).toContain('2 von 2 Buchungen');
      expect(JSON.parse(sessionStorage.getItem(firstAccountStorageKey) ?? 'null')).toEqual({
        ...createBookingFilters(),
        name: 'Alex',
      });
    } finally {
      // Act: Tear down in the input event's turn without the render helper's flush.
      await unmount(view);
    }
    // Act
    render(AdminPage, { data: requestData });

    // Assert
    await expect.element(search).toHaveValue('Alex');
    await expect.element(page.getByTestId('booking-name')).toHaveTextContent('Alex Complete');
  });

  it.each([
    ['missing', null],
    ['malformed', '[{"column":"email","direction":"desc"},{"column":"email","direction":"asc"}]'],
  ])(
    'AdminPage_%sSavedSortWithLegacyFilters_Expect_DefaultSortAndRestoredFilters',
    async (_, savedSort) => {
      // Arrange
      sessionStorage.setItem(
        firstAccountStorageKey,
        JSON.stringify({
          name: 'Robin',
          email: '',
          address: ['empty', 'partial', 'complete'],
          timeSlots: ['empty', 'partial', 'complete'],
          contact: ['empty', 'partial', 'complete'],
          gift: ['empty', 'filled'],
          children: ['empty', 'partial', 'complete'],
          planning: ['empty', 'partial', 'complete'],
          details: ['empty', 'partial', 'complete'],
          assignment: ['unassigned', 'assigned'],
          delivery: ['notSent', 'sent'],
        }),
      );
      if (savedSort !== null) sessionStorage.setItem(firstAccountSortKey, savedSort);

      // Act
      render(AdminPage, { data: requestData });
      flushSync();

      // Assert
      expect(
        page.getByRole('columnheader', { name: 'Name' }).element().getAttribute('aria-sort'),
      ).toBe('ascending');
      expect(page.getByTestId('booking-name').element().textContent).toContain('Robin Complete');
      const hint = page.getByRole('group', { name: 'Bestätigungshinweis', exact: true });
      await expect.element(hint.getByRole('checkbox', { name: 'Mit Hinweis' })).toBeChecked();
      await expect.element(hint.getByRole('checkbox', { name: 'Ohne Hinweis' })).toBeChecked();
    },
  );

  it.each(['access', 'read', 'sort write'] as const)(
    'AdminPage_StorageFailureOn%s_Expect_StatusWithUsableFiltersSortingAndReset',
    async (operation) => {
      // Arrange
      function failStorage(): never {
        throw new DOMException('Storage denied', 'SecurityError');
      }
      const setItem = Storage.prototype.setItem;
      const writes = vi.spyOn(Storage.prototype, 'setItem');
      if (operation === 'access') {
        vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(failStorage);
      } else if (operation === 'read') {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(failStorage);
      } else {
        writes.mockImplementation(function (this: Storage, key, value) {
          if (key === firstAccountSortKey) failStorage();
          setItem.call(this, key, value);
        });
      }
      const count = page.getByTestId('booking-count');

      // Act
      render(AdminPage, { data: requestData });
      await page.getByTestId('sort-name').click();
      await page.getByRole('searchbox', { name: 'Nach Name suchen' }).fill('Robin');

      // Assert
      await expect.element(persistenceNotice).toBeVisible();
      await expect.element(count).toHaveTextContent('1 von 2 Buchungen');
      if (operation === 'sort write') {
        expect(JSON.parse(sessionStorage.getItem(firstAccountStorageKey) ?? 'null')).toMatchObject({
          name: 'Robin',
        });
      }

      // Act
      await page.getByRole('button', { name: 'Alle Filter zurücksetzen' }).click();

      // Assert
      await expect.element(count).toHaveTextContent('2 von 2 Buchungen');
      await expect
        .element(page.getByTestId('booking-name').first())
        .toHaveTextContent('Robin Complete');
      if (operation === 'read') expect(writes).not.toHaveBeenCalled();
    },
  );

  it('AdminPage_FilterQuotaRejection_Expect_SortRestoredAndNoticeClearedByReset', async () => {
    // Arrange
    const saved = JSON.stringify({ ...createBookingFilters(), name: 'Alex' });
    const oversizedSearch = 'Robin'.repeat(100);
    const rejected = JSON.stringify({ ...createBookingFilters(), name: oversizedSearch });
    sessionStorage.setItem(firstAccountStorageKey, saved);
    const view = render(AdminPage, { data: requestData });
    const search = page.getByRole('searchbox', { name: 'Nach Name suchen' });
    const count = page.getByTestId('booking-count');
    const nameHeader = page.getByRole('columnheader', { name: 'Name' });
    await expect.element(search).toHaveValue('Alex');
    await expect.element(count).toHaveTextContent('1 von 2 Buchungen');
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === firstAccountStorageKey && value === rejected) {
        throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      }
      setItem.call(this, key, value);
    });

    // Act
    await search.fill(oversizedSearch);
    await page.getByTestId('sort-name').click();

    // Assert
    await expect.element(persistenceNotice).toBeVisible();
    await expect.element(nameHeader).toHaveAttribute('aria-sort', 'descending');
    expect(sessionStorage.getItem(firstAccountStorageKey)).toBe(saved);

    // Act
    await view.unmount();
    const restored = render(AdminPage, { data: requestData });
    flushSync();

    // Assert
    expect(nameHeader.element().getAttribute('aria-sort')).toBe('descending');
    await expect.element(search).toHaveValue('Alex');

    // Act
    await search.fill(oversizedSearch);
    await expect.element(persistenceNotice).toBeVisible();
    await page.getByRole('button', { name: 'Alle Filter zurücksetzen' }).click();

    // Assert
    await expect.element(persistenceNotice).not.toBeInTheDocument();
    await expect.element(count).toHaveTextContent('2 von 2 Buchungen');

    // Act
    await restored.unmount();
    render(AdminPage, { data: requestData });

    // Assert
    await expect.element(search).toHaveValue('');
    await expect.element(count).toHaveTextContent('2 von 2 Buchungen');
  });

  it('AdminPage_AllAndNoBinaryChoices_Expect_UnrestrictedRowsAndRetainedChoices', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const unsent = { ...routePlanning, confirmation: undefined };
    render(AdminPage, { data: { ...requestData, bookings: [complete, unsent] } });
    const delivery = page.getByRole('group', { name: 'Versandstatus', exact: true });
    const sent = delivery.getByRole('checkbox', { name: 'Versendet', exact: true });
    const notSent = delivery.getByRole('checkbox', { name: 'Nicht versendet', exact: true });
    const indicator = delivery.getByText('1 ausgewählt');
    const count = page.getByTestId('booking-count');
    const nameSearch = page.getByRole('searchbox', { name: 'Nach Name suchen' });
    const searchDebounce_ms = 300;
    await expect.element(sent).toBeChecked();
    await expect.element(notSent).toBeChecked();
    await expect.element(indicator).not.toBeInTheDocument();

    // Act
    await notSent.click();

    // Assert
    await expect.element(indicator).toBeVisible();
    await expect.element(page.getByTestId('booking-name')).toHaveTextContent('Alex Complete');
    await expect.element(count).toHaveTextContent('1 von 2 Buchungen');

    // Act
    await sent.click();

    // Assert
    await expect.element(sent).not.toBeChecked();
    await expect.element(notSent).not.toBeChecked();
    await expect.element(indicator).not.toBeInTheDocument();
    await expect.element(count).toHaveTextContent('2 von 2 Buchungen');

    // Act
    await notSent.click();

    // Assert
    await expect.element(notSent).toBeChecked();
    await expect.element(sent).not.toBeChecked();
    await expect.element(indicator).toBeVisible();
    await expect.element(page.getByTestId('booking-name')).toHaveTextContent('Robin Complete');
    await expect.element(count).toHaveTextContent('1 von 2 Buchungen');

    // Act
    await sent.click();

    // Assert
    await expect.element(sent).toBeChecked();
    await expect.element(notSent).toBeChecked();
    await expect.element(delivery.getByText(/\d+ ausgewählt/)).not.toBeInTheDocument();
    await expect.element(count).toHaveTextContent('2 von 2 Buchungen');

    // Act
    await notSent.click();
    await nameSearch.fill('Robin');
    await vi.advanceTimersByTimeAsync(searchDebounce_ms);
    flushSync();

    // Assert
    await expect.element(page.getByTestId('no-bookings-message')).toBeVisible();

    // Act
    await page.getByRole('button', { name: 'Alle Filter zurücksetzen', exact: true }).click();

    // Assert
    await expect.element(count).toHaveTextContent('2 von 2 Buchungen');
    await expect.element(nameSearch).toHaveValue('');
    await expect.element(notSent).toBeChecked();
  });
});
