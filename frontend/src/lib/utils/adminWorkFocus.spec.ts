import { describe, expect, it } from 'vitest';
import type { AdminBooking } from '$lib/types/admin';
import { getAdminWorkFocus } from './adminWorkFocus';

const planningDeadline = '2026-12-01T12:00:00Z';
const finalDeadline = '2026-12-04T12:00:00Z';
const config = {
  time_zone: 'Europe/Berlin',
  max_time_slots: 1,
  route_planning_deadline: planningDeadline,
  final_deadline: finalDeadline,
  usesDefaultTemplates: false,
};
const slot = {
  documentId: 'slot-a',
  start: '2026-12-05T18:00:00Z',
  end: '2026-12-05T18:30:00Z',
};
const complete: AdminBooking = {
  id: 'booking-a',
  documentId: 'booking-a',
  contact_person: {
    first_name: 'Alex',
    last_name: 'Family',
    email: 'alex@example.test',
    phone_number: '123',
  },
  location: { street: 'Main', house_number: '1', zip_code: '93077', place: 'Bad Abbach' },
  present_location: 'Hallway',
  time_slots: [slot],
  children: [{ name: 'Child', identification_trait: 'Scarf', speech: 'Helpful' }],
  confirmation: undefined,
};

describe('admin work focus', () => {
  it.each([
    ['before planning', Date.parse(planningDeadline) - 1, 'neutral'],
    ['at planning', Date.parse(planningDeadline), 'warning'],
    ['between', Date.parse(planningDeadline) + 1, 'warning'],
    ['at final', Date.parse(finalDeadline), 'warning'],
  ] as const)('GetAdminWorkFocus_PlanningGaps%sAt%s_Expect_%sTone', (_, timestamp_ms, tone) => {
    // Arrange
    const bookings = [{ ...complete, location: undefined, time_slots: [] }];
    // Act
    const focus = getAdminWorkFocus({ bookings, bookingsError: null, config }, timestamp_ms);
    // Assert
    expect(focus.bookings.tone).toBe(tone);
    expect(focus.bookings.messages.join(' ')).toMatch(/1 Buchung/);
    if (timestamp_ms < Date.parse(finalDeadline)) {
      expect(focus.bookings.messages.join(' ')).not.toMatch(/nach der endgültigen/);
    }
  });

  it.each([
    [Date.parse(finalDeadline) - 1, 'neutral'],
    [Date.parse(finalDeadline), 'warning'],
    [Date.parse(finalDeadline) + 1, 'warning'],
  ] as const)(
    'GetAdminWorkFocus_RemainingFamilyDetailsAt%s_Expect_%sWithoutPlanningWarning',
    (timestamp_ms, tone) => {
      // Arrange
      const bookings = [{ ...complete, present_location: '', children: [] }];
      // Act
      const focus = getAdminWorkFocus({ bookings, bookingsError: null, config }, timestamp_ms);
      // Assert
      expect(focus.bookings.tone).toBe(tone);
      expect(focus.bookings.messages.join(' ')).not.toMatch(/Adresse oder Zeitfenster fehlen/);
      expect(focus.assignment.tone).toBe('recommended');
    },
  );

  it.each([
    [Date.parse(planningDeadline) - 1, 'neutral'],
    [Date.parse(planningDeadline), 'neutral'],
    [Date.parse(planningDeadline) + 1, 'recommended'],
  ] as const)(
    'GetAdminWorkFocus_UnassignedAt%s_Expect_StrictExistingAssignmentGate%s',
    (timestamp_ms, tone) => {
      // Arrange
      // Act
      const focus = getAdminWorkFocus(
        { bookings: [complete], bookingsError: null, config },
        timestamp_ms,
      );
      // Assert
      expect(focus.assignment.tone).toBe(tone);
      expect(focus.email.tone).toBe('neutral');
      expect(focus.bookings.messages).toEqual(['Angaben vollständig']);
    },
  );

  it.each([null, '2099-01-01T00:00:00Z', '2000-01-01T00:00:00Z'])(
    'GetAdminWorkFocus_AssignedIncompleteWithFinal%s_Expect_EmailRecommendedWithoutDateOrCompletionGate',
    (final_deadline) => {
      // Arrange
      const bookings = [
        {
          ...complete,
          present_location: '',
          children: [],
          confirmation: {
            id: 'confirmation-a',
            assigned_time_slot: slot,
            confirmation_sent: false,
          },
        },
      ];
      // Act
      const focus = getAdminWorkFocus(
        { bookings, bookingsError: null, config: { ...config, final_deadline } },
        Date.parse(planningDeadline) + 1,
      );
      // Assert
      expect(focus.email.tone).toBe('recommended');
      expect(focus.email.messages.join(' ')).toMatch(/1.*Bestätigung/);
      expect(focus.assignment.messages).toEqual(['Alle Zeitslots zugewiesen']);
      expect(focus.bookings.tone).not.toBe('complete');
    },
  );

  it('GetAdminWorkFocus_ConfirmedAndComplete_Expect_PreciseProvenCompletionLabels', () => {
    // Arrange
    const bookings = [
      {
        ...complete,
        confirmation: { id: 'confirmation-a', assigned_time_slot: slot, confirmation_sent: true },
      },
    ];
    // Act
    const focus = getAdminWorkFocus(
      { bookings, bookingsError: null, config },
      Date.parse(finalDeadline) + 1,
    );
    // Assert
    expect(focus.bookings.messages).toEqual(['Angaben vollständig']);
    expect(focus.assignment.messages).toEqual(['Alle Zeitslots zugewiesen']);
    expect(focus.email.messages).toEqual(['Alle Bestätigungen versendet']);
    expect(Object.values(focus).map(({ tone }) => tone)).toEqual([
      'complete',
      'complete',
      'complete',
    ]);
  });

  it.each([
    { bookings: [], bookingsError: null, config },
    { bookings: [], bookingsError: 'Unavailable', config },
    { bookings: [complete], bookingsError: null, config: null },
  ])('GetAdminWorkFocus_EmptyOrUnknownData%j_Expect_NoFalseCompletion', (data) => {
    // Arrange
    // Act
    const focus = getAdminWorkFocus(data, Date.parse(finalDeadline) + 1);
    // Assert
    expect(Object.values(focus).map(({ tone }) => tone)).toEqual(['neutral', 'neutral', 'neutral']);
    expect(Object.values(focus).every(({ messages }) => messages.length > 0)).toBe(true);
  });

  it('GetAdminWorkFocus_MissingPlanningDate_Expect_UnknownAssignmentButKnownEmailReadiness', () => {
    // Arrange
    const bookings = [
      {
        ...complete,
        location: undefined,
        confirmation: { id: 'confirmation-a', assigned_time_slot: slot, confirmation_sent: false },
      },
    ];
    // Act
    const focus = getAdminWorkFocus(
      { bookings, bookingsError: null, config: { ...config, route_planning_deadline: null } },
      undefined,
    );
    // Assert
    expect(focus.assignment.tone).toBe('neutral');
    expect(focus.assignment.messages.join(' ')).toMatch(/nicht verfügbar/);
    expect(focus.bookings.messages.join(' ')).toMatch(/Routenplanungsfrist nicht verfügbar/);
    expect(focus.bookings.tone).toBe('neutral');
    expect(focus.email.tone).toBe('recommended');
  });
});
