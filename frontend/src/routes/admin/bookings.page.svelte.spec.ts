import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flushSync } from 'svelte';
import type { AdminBooking } from '$lib/types/admin';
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

afterEach(() => {
  vi.useRealTimers();
});

describe('AdminPage bookings', () => {
  it('AdminPage_RapidSearchEdits_Expect_ImmediateInputAndOnlyFinalQueryAfter300Milliseconds', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const view = render(AdminPage, { data: requestData });
    const search = page.getByTestId('search-input');
    const count = page.getByTestId('booking-count');
    const beforeDebounce_ms = 299;
    const debounceBoundary_ms = 1;
    const unrelatedUpdateDelay_ms = 100;

    // Act
    await search.fill('alex@example.com');
    flushSync();

    // Assert
    expect((search.element() as HTMLInputElement).value).toBe('alex@example.com');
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
    await page.getByTestId('status-filter').selectOptions('complete');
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
            contact_person: { ...complete.contact_person, first_name: 'Robin' },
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
  });

  it('AdminPage_PendingSearchAcrossInstancesAndUnmount_Expect_IsolatedQueriesAndCancelledTimers', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const first = render(AdminPage, { data: requestData });
    const second = render(AdminPage, { data: requestData });
    const searches = page.getByTestId('search-input');
    const secondCount = page.getByTestId('booking-count').nth(1).element();
    const searchDebounce_ms = 300;
    const beforeDebounce_ms = 299;
    const debounceBoundary_ms = 1;
    flushSync();
    await vi.advanceTimersByTimeAsync(searchDebounce_ms);

    // Act
    await searches.nth(0).fill('Robin');
    await searches.nth(1).fill('Alex');
    flushSync();

    // Assert
    expect(vi.getTimerCount()).toBe(2);

    // Act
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
    flushSync();

    // Assert
    expect(vi.getTimerCount()).toBe(2);

    // Act
    await first.unmount();

    // Assert
    expect(vi.getTimerCount()).toBe(1);

    // Act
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
    expect(vi.getTimerCount()).toBe(0);

    // Act
    await page.getByTestId('search-input').fill('no matching booking');
    flushSync();

    // Assert
    expect(vi.getTimerCount()).toBe(1);

    // Act
    await second.unmount();
    await vi.advanceTimersByTimeAsync(searchDebounce_ms);

    // Assert
    expect(vi.getTimerCount()).toBe(0);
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
    await page.getByTestId('status-filter').selectOptions('complete');

    // Assert
    await expect.element(page.getByTestId('booking-count')).toHaveTextContent('0 von 1 Buchungen');

    // Act
    await rerender({ data: { ...requestData, bookings: [complete] } });

    // Assert
    await expect.element(page.getByTestId('status-filter')).toHaveValue('complete');
    await expect.element(page.getByTestId('status-badge')).toHaveTextContent('Vollständig');
    await expect.element(page.getByTestId('booking-count')).toHaveTextContent('1 von 1 Buchungen');
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const expectedDate = new Date(assignedSlot.start).toLocaleString('de-DE', { timeZone });
    await expect.element(page.getByTestId('assigned-slot')).toHaveTextContent(expectedDate);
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
      bookings: [],
      config: null,
      configError: 'Failed to load configuration. Please retry.',
    },
  ] satisfies PageData[])(
    'AdminPage_EmptyRequestWithBookingsError$bookingsErrorAndConfigError$configError_Expect_EmptyStateAndRecoveryFromRequestData',
    async (data) => {
      // Arrange
      // Act
      const { rerender } = render(AdminPage, { data });

      // Assert
      await expect.element(page.getByRole('heading', { name: 'Buchungsübersicht' })).toBeVisible();
      await expect.element(page.getByTestId('booking-row')).not.toBeInTheDocument();
      const error = data.bookingsError ?? data.configError;
      if (error) {
        await expect
          .element(page.getByTestId('error-message'))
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
      await rerender({ data: requestData });

      // Assert
      await expect.element(page.getByTestId('error-message')).not.toBeInTheDocument();
      await expect.element(page.getByTestId('deadline-summary')).not.toBeInTheDocument();
      await expect.element(page.getByTestId('no-bookings-message')).not.toBeInTheDocument();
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
    const searches = page.getByTestId('search-input');
    const filters = page.getByTestId('status-filter');
    const firstTable = page.getByTestId('booking-table').nth(0);
    const secondTable = page.getByTestId('booking-table').nth(1);
    await expect
      .element(firstTable.getByTestId('booking-count'))
      .toHaveTextContent('2 von 2 Buchungen');
    await expect
      .element(secondTable.getByTestId('booking-row'))
      .toHaveTextContent('Jordan Complete');

    // Act
    await searches.nth(0).fill('robin@example.com');
    await filters.nth(0).selectOptions('route-planning');
    await searches.nth(1).fill('Jordan');
    await filters.nth(1).selectOptions('complete');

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
    await expect.element(searches.nth(0)).toHaveValue('robin@example.com');
    await expect.element(filters.nth(0)).toHaveValue('route-planning');
    await expect.element(firstTable.getByTestId('no-bookings-message')).toBeVisible();
    await expect
      .element(firstTable.getByTestId('booking-count'))
      .toHaveTextContent('0 von 1 Buchungen');
    await expect.element(searches.nth(1)).toHaveValue('Jordan');
    await expect.element(filters.nth(1)).toHaveValue('complete');
    await expect
      .element(secondTable.getByTestId('booking-row'))
      .toHaveTextContent('Jordan Complete');
    expect(firstData).toEqual(requestData);
  });
});
