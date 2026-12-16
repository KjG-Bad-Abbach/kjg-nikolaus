import { page } from 'vitest/browser';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ComponentProps } from 'svelte';
import type { AdminBusinessConfig } from '$lib/server/adminBookingReads';
import type { AdminBooking } from '$lib/types/admin';
import DeadlineSummary from './DeadlineSummary.svelte';

/**
 * Unit tests for DeadlineSummary component
 * Tests deadline countdown functionality and status display
 */
const config: AdminBusinessConfig = {
  time_zone: 'Europe/Berlin',
  max_time_slots: 1,
  route_planning_deadline: '2024-12-07T13:30:00Z',
  final_deadline: '2024-12-08T13:30:00Z',
  external_frontend_url: null,
  usesDefaultTemplates: false,
};
const emptyBooking: AdminBooking = {
  id: 'empty',
  documentId: 'empty',
  contact_person: { first_name: '', last_name: '', email: '' },
  time_slots: [],
  children: [],
};
const completeBooking: AdminBooking = {
  ...emptyBooking,
  id: 'complete',
  documentId: 'complete',
  contact_person: {
    first_name: 'Alex',
    last_name: 'Example',
    email: 'alex@example.test',
    phone_number: '123',
  },
  location: { street: 'Main Street', house_number: '1', zip_code: '12345', place: 'Town' },
  present_location: 'Hallway',
  time_slots: [{ documentId: 'slot', start: '2024-12-10T10:00:00Z', end: '2024-12-10T11:00:00Z' }],
  children: [{ name: 'Child', identification_trait: 'Trait', speech: 'Speech' }],
};
const props = { config, bookings: [] as AdminBooking[], bookingsError: null };
const cardIds = ['planning-deadline-card', 'final-deadline-card'];

function propsForDeadline(deadline: string): ComponentProps<typeof DeadlineSummary> {
  return {
    ...props,
    config: { ...config, route_planning_deadline: deadline, final_deadline: deadline },
  };
}

describe('DeadlineSummary', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-12-05T10:00:00Z'));
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('DeadlineSummary_FutureDeadlines_Expect_TwoNamedGroupsWithLocalizedTimeUnits', async () => {
    // Arrange
    // Deadline 2 days, 3 hours, 30 minutes in the future
    // Act
    render(DeadlineSummary, props);

    // Assert
    const summary = page.getByTestId('deadline-summary');
    await expect.element(summary.getByTestId('start-deadline-card')).not.toBeInTheDocument();
    await expect
      .element(summary.getByTestId('planning-deadline-card'))
      .toHaveTextContent('Routenplanungsfrist');
    await expect
      .element(summary.getByTestId('planning-deadline-card'))
      .toHaveTextContent('Adresse und gewählte Zeitfenster');
    await expect
      .element(summary.getByTestId('final-deadline-card'))
      .toHaveTextContent('Endgültige Änderungsfrist');
    await expect
      .element(summary.getByTestId('final-deadline-card'))
      .toHaveTextContent('Alle erforderlichen Buchungsangaben');
    await expect
      .element(summary.getByTestId('planning-deadline-card').getByTestId('countdown-timer'))
      .toHaveTextContent('2 T 3 Std 30 Min');
    await expect
      .element(summary.getByTestId('final-deadline-card').getByTestId('countdown-timer'))
      .toHaveTextContent('3 T 3 Std 30 Min');
    await expect.element(summary).not.toHaveTextContent('Time slot assignment enabled');
    await expect.element(summary).not.toHaveTextContent('View-only mode');
  });

  it('DeadlineSummary_RegistrationStart_Expect_CardRemainsAtStartWithoutCompletionCounts', async () => {
    // Arrange
    const registrationStart = '2024-12-05T10:00:01Z';
    const utc = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC' }).resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue(utc);
    render(DeadlineSummary, {
      ...props,
      bookings: [completeBooking],
      config: { ...config, registration_start: registrationStart },
    });
    const start = page.getByTestId('start-deadline-card');
    const countdown = start.getByTestId('countdown-timer');
    await expect.element(start.getByRole('heading', { name: 'Anmeldestart' })).toBeVisible();
    await expect.element(start).toHaveTextContent('05.12.2024 10:00 Uhr');
    await expect.element(countdown).toHaveTextContent('0 T 0 Std 0 Min');
    await expect.element(start.getByTestId('completion-counts')).not.toBeInTheDocument();

    // Act
    const untilStart_ms = 1000;
    await vi.advanceTimersByTimeAsync(untilStart_ms);

    // Assert
    await expect.element(start).toBeVisible();
    await expect.element(countdown).toHaveTextContent('Anmeldephase begonnen');
    await expect.element(start.getByTestId('completion-counts')).not.toBeInTheDocument();
  });

  it.each([
    {
      name: 'OneDayFiveHoursThirtyMinutes',
      now: '2024-12-05T10:00:00Z',
      deadline: '2024-12-06T15:30:00Z',
      countdown: '1 T 5 Std 30 Min',
    },
    {
      name: 'FiveMinutes',
      now: '2024-12-05T10:00:00Z',
      deadline: '2024-12-05T10:05:00Z',
      countdown: '0 T 0 Std 5 Min',
    },
    // Large day counts remain visible without truncation.
    {
      name: 'NinetyNineDays',
      now: '2024-12-01T10:00:00Z',
      deadline: '2025-03-10T10:00:00Z',
      countdown: '99 T 0 Std 0 Min',
    },
    {
      name: 'TwoHours',
      now: '2024-12-05T10:00:00Z',
      deadline: '2024-12-05T12:00:00Z',
      countdown: '0 T 2 Std 0 Min',
    },
    {
      name: 'ThreeDays',
      now: '2024-12-05T10:00:00Z',
      deadline: '2024-12-08T10:00:00Z',
      countdown: '3 T 0 Std 0 Min',
    },
  ])(
    'DeadlineSummary_$nameRemaining_Expect_ExactCountdown',
    async ({ now, deadline, countdown }) => {
      // Arrange
      vi.setSystemTime(new Date(now));

      // Act
      render(DeadlineSummary, propsForDeadline(deadline));

      // Assert
      for (const cardId of cardIds) {
        await expect
          .element(page.getByTestId(cardId).getByTestId('countdown-timer'))
          .toHaveTextContent(countdown);
      }
    },
  );

  it.each([
    {
      name: 'Future',
      deadline: '2024-12-07T10:00:00Z',
      background: 'bg-blue-50',
      border: 'border-blue-200',
      text: 'text-blue-600',
      countdown: '2 T 0 Std 0 Min',
    },
    {
      name: 'Past',
      deadline: '2024-12-01T10:00:00Z',
      background: 'bg-gray-50',
      border: 'border-gray-200',
      text: 'text-gray-600',
      countdown: 'abgelaufen',
    },
    {
      name: 'Equality',
      deadline: '2024-12-05T10:00:00Z',
      background: 'bg-gray-50',
      border: 'border-gray-200',
      text: 'text-gray-600',
      countdown: 'abgelaufen',
    },
  ])(
    'DeadlineSummary_$nameDeadline_Expect_FamilyCutoffStatusAndNeverGreenExpiry',
    async ({ deadline, background, border, text, countdown }) => {
      // Arrange
      // Act
      render(DeadlineSummary, propsForDeadline(deadline));

      // Assert
      for (const cardId of cardIds) {
        const card = page.getByTestId(cardId);
        await expect.element(card).toHaveClass(background);
        await expect.element(card).toHaveClass(border);
        await expect.element(card).not.toHaveClass('bg-green-50');
        await expect.element(card.getByTestId('countdown-timer')).toHaveClass(text);
        await expect.element(card.getByTestId('countdown-timer')).not.toHaveClass('text-green-600');
        await expect.element(card.getByTestId('countdown-timer')).toHaveTextContent(countdown);
        await expect.element(card).not.toHaveTextContent('Time slot assignment enabled');
        await expect.element(card).not.toHaveTextContent('View-only mode');
      }
    },
  );

  it('DeadlineSummary_BetweenCutoffs_Expect_IndependentCardStates', async () => {
    // Arrange
    vi.setSystemTime(new Date(config.route_planning_deadline!));

    // Act
    render(DeadlineSummary, props);

    // Assert
    const planning = page.getByTestId('planning-deadline-card');
    const final = page.getByTestId('final-deadline-card');
    await expect.element(planning).toHaveClass('bg-gray-50');
    await expect.element(planning.getByTestId('countdown-timer')).toHaveTextContent('abgelaufen');
    await expect.element(final).toHaveClass('bg-blue-50');
    await expect.element(final.getByTestId('countdown-timer')).toHaveTextContent('1 T 0 Std 0 Min');
  });

  it('DeadlineSummary_MissingBrowserZone_Expect_NeutralDateWithUnchangedInstantCountdownAndStatus', async () => {
    // Arrange
    vi.setSystemTime(new Date(config.route_planning_deadline!));
    const dateTimeFormatter = Intl.DateTimeFormat;
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
      const formatter = new dateTimeFormatter(locales, options);
      const resolved = formatter.resolvedOptions();
      formatter.resolvedOptions = () => ({ ...resolved, timeZone: '' });
      return formatter;
    });

    // Act
    render(DeadlineSummary, props);

    // Assert
    for (const cardId of cardIds) {
      await expect
        .element(page.getByTestId(cardId))
        .toHaveTextContent('Browser-Zeitzone nicht verfügbar. Bitte lade die Seite neu.');
      await expect.element(page.getByTestId(cardId)).not.toHaveTextContent(/Invalid Date|1970/);
    }
    const planning = page.getByTestId('planning-deadline-card');
    const final = page.getByTestId('final-deadline-card');
    await expect.element(planning).toHaveClass('bg-gray-50');
    await expect.element(planning.getByTestId('countdown-timer')).toHaveTextContent('abgelaufen');
    await expect.element(final).toHaveClass('bg-blue-50');
    await expect.element(final.getByTestId('countdown-timer')).toHaveTextContent('1 T 0 Std 0 Min');
  });

  it('DeadlineSummary_DeadlineProvided_Expect_GermanLocaleDate', async () => {
    // Arrange
    const deadline = '2024-12-07T14:30:00Z';
    const utc = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC' }).resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue(utc);

    // Act
    render(DeadlineSummary, propsForDeadline(deadline));

    // Assert
    // Both cards display the same German date and time in the browser's zone.
    for (const cardId of cardIds) {
      await expect
        .element(page.getByTestId(cardId).getByText('07.12.2024 14:30 Uhr', { exact: true }))
        .toBeVisible();
    }
  });

  it('DeadlineSummary_BrowserIanaZone_Expect_GermanDatesInThatZone', async () => {
    // Arrange
    const timeZone = 'Pacific/Honolulu';
    const dateTimeFormatter = Intl.DateTimeFormat;
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
      return new dateTimeFormatter(locales, { timeZone, ...options });
    });

    // Act
    render(DeadlineSummary, props);

    // Assert
    for (const [index, expectedDeadline] of [
      '07.12.2024 03:30 Uhr',
      '08.12.2024 03:30 Uhr',
    ].entries()) {
      await expect
        .element(page.getByTestId(cardIds[index]).getByText(expectedDeadline, { exact: true }))
        .toBeVisible();
    }
  });

  it('DeadlineSummary_OneMinuteElapsed_Expect_BothCountdownsUpdated', async () => {
    // Arrange
    // 1 hour and 5 minutes in the future
    const { unmount } = render(DeadlineSummary, propsForDeadline('2024-12-05T11:05:00Z'));
    for (const cardId of cardIds) {
      await expect
        .element(page.getByTestId(cardId).getByTestId('countdown-timer'))
        .toHaveTextContent('0 T 1 Std 5 Min');
    }

    // Act
    const elapsed_ms = 60_000;
    await vi.advanceTimersByTimeAsync(elapsed_ms);

    // Assert
    for (const cardId of cardIds) {
      await expect
        .element(page.getByTestId(cardId).getByTestId('countdown-timer'))
        .toHaveTextContent('0 T 1 Std 4 Min');
    }
    await unmount();
  });

  it('DeadlineSummary_Unmounted_Expect_OneSharedIntervalClearedForBothCards', async () => {
    // Arrange
    const { unmount } = render(DeadlineSummary, props);
    expect(vi.getTimerCount()).toBe(1);

    // Act
    await unmount();

    // Assert
    expect(vi.getTimerCount()).toBe(0);
  });

  it('DeadlineSummary_FamilyBoundary_Expect_LiveExpiredStatusAtEquality', async () => {
    // Arrange
    vi.setSystemTime(new Date('2026-11-15T23:59:59Z'));
    render(DeadlineSummary, propsForDeadline('2026-11-16T00:00:00Z'));
    for (const cardId of cardIds) {
      await expect
        .element(page.getByTestId(cardId).getByTestId('countdown-timer'))
        .toHaveTextContent('0 T 0 Std 0 Min');
    }

    // Act
    await vi.advanceTimersByTimeAsync(1000);

    // Assert
    for (const cardId of cardIds) {
      await expect.element(page.getByTestId(cardId)).toHaveClass('bg-gray-50');
      await expect
        .element(page.getByTestId(cardId).getByTestId('countdown-timer'))
        .toHaveTextContent('abgelaufen');
    }
  });

  it('DeadlineSummary_IndependentOwners_Expect_RemainingInstanceKeepsTickingAfterSiblingUnmount', async () => {
    // Arrange
    vi.setSystemTime(new Date('2026-11-16T00:00:00Z'));
    const first = render(DeadlineSummary, propsForDeadline('2026-11-16T00:00:01Z'));
    const second = render(DeadlineSummary, propsForDeadline('2026-11-16T00:00:02Z'));
    const cards = page.getByTestId('planning-deadline-card');
    await expect
      .element(cards.nth(1).getByTestId('countdown-timer'))
      .toHaveTextContent('0 T 0 Std 0 Min');
    expect(vi.getTimerCount()).toBe(2);

    // Act
    await vi.advanceTimersByTimeAsync(1000);

    // Assert
    await expect
      .element(cards.nth(0).getByTestId('countdown-timer'))
      .toHaveTextContent('abgelaufen');
    await expect
      .element(cards.nth(1).getByTestId('countdown-timer'))
      .toHaveTextContent('0 T 0 Std 0 Min');

    // Act
    await first.unmount();
    await vi.advanceTimersByTimeAsync(2000);

    // Assert
    expect(vi.getTimerCount()).toBe(1);
    await expect
      .element(page.getByTestId('planning-deadline-card').getByTestId('countdown-timer'))
      .toHaveTextContent('abgelaufen');
    await expect
      .element(page.getByTestId('final-deadline-card').getByTestId('countdown-timer'))
      .toHaveTextContent('abgelaufen');

    // Act
    await second.unmount();

    // Assert
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['invalid', null])(
    'DeadlineSummary_Deadline%s_Expect_ExplicitUnavailableStatus',
    async (deadline) => {
      // Arrange
      // Act
      render(DeadlineSummary, {
        ...props,
        config: { ...config, route_planning_deadline: deadline, final_deadline: deadline },
      });

      // Assert
      for (const cardId of cardIds) {
        const card = page.getByTestId(cardId);
        await expect
          .element(card.getByTestId('countdown-timer'))
          .toHaveTextContent('Frist nicht verfügbar');
        await expect.element(card).not.toHaveTextContent('Invalid Date');
        await expect.element(card).not.toHaveTextContent('abgelaufen');
        await expect.element(card).not.toHaveClass('bg-blue-50');
        await expect.element(card).not.toHaveClass('bg-green-50');
      }
    },
  );

  it('DeadlineSummary_LoadedBookings_Expect_DistinctGroupCountsFromConfiguredRequirements', async () => {
    // Arrange
    const bookings = [
      completeBooking,
      { ...completeBooking, id: 'planning', documentId: 'planning', children: [] },
      {
        ...emptyBooking,
        id: 'partial',
        documentId: 'partial',
        location: { ...completeBooking.location!, house_number: '' },
      },
      emptyBooking,
    ];

    // Act
    const view = render(DeadlineSummary, { ...props, bookings });

    // Assert
    const planning = page.getByTestId('planning-deadline-card').getByTestId('completion-counts');
    const final = page.getByTestId('final-deadline-card').getByTestId('completion-counts');
    await expect.element(planning).toHaveTextContent('Vollständig: 2');
    await expect.element(planning).toHaveTextContent('Teilweise: 1');
    await expect.element(planning).toHaveTextContent('Leer: 1');
    await expect.element(final).toHaveTextContent('Vollständig: 1');
    await expect.element(final).toHaveTextContent('Teilweise: 2');
    await expect.element(final).toHaveTextContent('Leer: 1');

    // Act
    await view.rerender({ config: { ...config, max_time_slots: 2 } });

    // Assert
    await expect.element(planning).toHaveTextContent('Vollständig: 0');
    await expect.element(planning).toHaveTextContent('Teilweise: 3');
    await expect.element(planning).toHaveTextContent('Leer: 1');
    await expect.element(final).toHaveTextContent('Vollständig: 0');
    await expect.element(final).toHaveTextContent('Teilweise: 3');
    await expect.element(final).toHaveTextContent('Leer: 1');
  });

  it.each([
    { name: 'FailedBookingRead', config, bookingsError: 'Bookings could not be loaded' },
    { name: 'UnavailableConfiguration', config: null, bookingsError: null },
  ])(
    'DeadlineSummary_$name_Expect_UnknownCountsRatherThanEmptyOrComplete',
    async ({ config, bookingsError }) => {
      // Arrange
      // Act
      render(DeadlineSummary, { config, bookings: [completeBooking], bookingsError });

      // Assert
      for (const cardId of cardIds) {
        const card = page.getByTestId(cardId);
        await expect
          .element(card.getByTestId('completion-counts'))
          .toHaveTextContent('Buchungsstand unbekannt');
        await expect
          .element(card.getByTestId('completion-counts'))
          .not.toHaveTextContent('Vollständig:');
        await expect.element(card).not.toHaveTextContent('Keine Buchungen vorhanden');
        await expect.element(card).not.toHaveClass('bg-green-50');
        if (config === null) {
          await expect
            .element(card.getByTestId('countdown-timer'))
            .toHaveTextContent('Frist nicht verfügbar');
        }
      }
    },
  );

  it('DeadlineSummary_EmptySuccessfulCollection_Expect_NeutralZeroCounts', async () => {
    // Arrange
    // Act
    render(DeadlineSummary, props);

    // Assert
    for (const cardId of cardIds) {
      const card = page.getByTestId(cardId);
      await expect
        .element(card.getByTestId('completion-counts'))
        .toHaveTextContent('Vollständig: 0');
      await expect.element(card.getByTestId('completion-counts')).toHaveTextContent('Teilweise: 0');
      await expect.element(card.getByTestId('completion-counts')).toHaveTextContent('Leer: 0');
      await expect.element(card).toHaveTextContent('Keine Buchungen vorhanden');
      await expect.element(card).not.toHaveClass('bg-green-50');
    }
  });
});
