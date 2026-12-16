import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import AdminPage from './+page.svelte';

const slot = {
  documentId: 'slot-a',
  start: '2026-12-05T18:00:00Z',
  end: '2026-12-05T18:30:00Z',
};
const data = {
  publicConfig: { externalApiBaseUrl: 'https://api.example.test', externalApiToken: '' },
  user: {
    id: 1,
    username: 'Admin',
    email: 'admin@example.test',
    role: { id: 1, type: 'admin', name: 'Admin' },
  },
  logoutUnconfirmed: false,
  bookings: [
    {
      id: 'booking-a',
      documentId: 'booking-a',
      contact_person: { first_name: 'Alex', last_name: 'Family', email: 'alex@example.test' },
      location: undefined,
      present_location: '',
      children: [],
      time_slots: [],
      confirmation: {
        id: 'confirmation-a',
        assigned_time_slot: null,
        assigned_time_slot_overwrite: slot.start,
        assigned_team: { documentId: 'team-a', name: 'Team A', date: '2026-12-05' },
        confirmation_sent: false,
      },
    },
  ],
  bookingsError: null,
  configError: null,
  config: {
    time_zone: 'Europe/Berlin',
    max_time_slots: 1,
    route_planning_deadline: '2000-01-01T00:00:00Z',
    final_deadline: '2099-01-01T00:00:00Z',
    external_frontend_url: null,
    usesDefaultTemplates: false,
  },
  timeSlots: [],
  inventoryError: null,
};

afterEach(() => vi.useRealTimers());

describe('overview work focus', () => {
  it.each([true, false])(
    'AdminPage_OptionalBookingAssigned%sBeforeFinal_Expect_IndependentWorkHintsAndUnchangedLinks',
    async (assigned) => {
      // Arrange
      const requestData = {
        ...data,
        bookings: [
          {
            ...data.bookings[0],
            confirmation: assigned ? data.bookings[0].confirmation : undefined,
          },
        ],
      };
      // Act
      render(AdminPage, { data: requestData });
      // Assert
      await expect
        .element(page.getByTestId('booking-work-focus'))
        .toHaveTextContent('Adresse oder Zeitfenster fehlen nach der Routenplanungsfrist');
      await expect
        .element(page.getByTestId('booking-work-focus'))
        .not.toHaveTextContent('nach der endgültigen Änderungsfrist');
      await expect
        .element(page.getByTestId('assignment-work-focus'))
        .toHaveTextContent('Alle Buchungen mit Wunschzeiten zugewiesen.');
      await expect.element(page.getByTestId('assignment-work-focus')).toHaveClass('bg-green-50');
      await expect
        .element(page.getByTestId('assignment-work-focus'))
        .toHaveTextContent(
          `Ohne Wunschzeit (optional): 1 Buchung; davon unzugewiesen: ${assigned ? 0 : 1}.`,
        );
      await expect
        .element(page.getByTestId('email-work-focus'))
        .toHaveTextContent(
          assigned
            ? 'mit Termin und Team: Bestätigungen versenden'
            : 'Bestätigungen nach der Termin- und Teamzuweisung versenden.',
        );
      await expect
        .element(page.getByRole('link', { name: 'E-Mails versenden', exact: true }))
        .toHaveAttribute('href', '/admin/send-emails');
    },
  );

  it.each([
    { ...data, bookings: [] },
    { ...data, bookings: [], bookingsError: 'Unavailable' },
    { ...data, config: null, configError: 'Unavailable' },
  ])(
    'AdminPage_EmptyOrFailedResource_Expect_NeutralWorkHintsWithoutFalseCompletion',
    async (requestData) => {
      // Arrange
      // Act
      render(AdminPage, { data: requestData });
      // Assert
      for (const testId of ['booking-work-focus', 'assignment-work-focus', 'email-work-focus']) {
        await expect.element(page.getByTestId(testId)).not.toHaveClass('bg-green-50');
        await expect
          .element(page.getByTestId(testId))
          .not.toHaveTextContent(
            /Angaben vollständig|Alle Buchungen mit Wunschzeiten zugewiesen|Alle Bestätigungen versendet/,
          );
      }
    },
  );

  it('AdminPage_OpenOverviewCrossesCutoffs_Expect_LiveFollowUpAndStrictAssignmentRecommendation', async () => {
    // Arrange
    const clockTick_ms = 1000;
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-16T00:00:00Z'));
    const requestData = {
      ...data,
      bookings: [{ ...data.bookings[0], time_slots: [slot], confirmation: undefined }],
      config: {
        ...data.config,
        route_planning_deadline: '2026-11-16T00:00:01Z',
        final_deadline: '2026-11-16T00:00:03Z',
      },
    };
    render(AdminPage, { data: requestData });
    const bookingHint = page.getByTestId('booking-work-focus');
    const assignmentHint = page.getByTestId('assignment-work-focus');
    await expect.element(bookingHint).toHaveTextContent('Adresse oder Zeitfenster noch ausstehend');
    await expect.element(assignmentHint).not.toHaveClass('bg-blue-50');
    // Act
    await vi.advanceTimersByTimeAsync(clockTick_ms);
    // Assert
    await expect
      .element(bookingHint)
      .toHaveTextContent('Adresse oder Zeitfenster fehlen nach der Routenplanungsfrist');
    await expect.element(assignmentHint).not.toHaveClass('bg-blue-50');
    // Act
    await vi.advanceTimersByTimeAsync(clockTick_ms);
    // Assert
    await expect.element(assignmentHint).toHaveTextContent('Zeitslots zuweisen');
    await expect.element(assignmentHint).toHaveClass('bg-blue-50');
    await expect.element(bookingHint).not.toHaveTextContent('nach der endgültigen Änderungsfrist');
    // Act
    await vi.advanceTimersByTimeAsync(clockTick_ms);
    // Assert
    await expect.element(bookingHint).toHaveTextContent('nach der endgültigen Änderungsfrist');
    await expect.element(assignmentHint).toHaveClass('bg-blue-50');
  });
});
