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
  external_frontend_url: null,
  usesDefaultTemplates: false,
};
const slot = {
  documentId: 'slot-a',
  start: '2026-12-05T18:00:00Z',
  end: '2026-12-05T18:30:00Z',
};
const team = { documentId: 'team-a', name: 'Team A', date: '2026-12-05' };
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

function planningBooking(id: string, preferred: boolean, assigned: boolean): AdminBooking {
  return {
    ...complete,
    id,
    documentId: id,
    time_slots: preferred ? [slot] : [],
    confirmation: assigned
      ? {
          id: `confirmation-${id}`,
          assigned_time_slot: slot,
          assigned_team: team,
          confirmation_sent: false,
        }
      : undefined,
  };
}

describe('admin work focus', () => {
  it.each([
    [1, 0, 0, 0],
    [0, 0, 2, 0],
    [0, 0, 0, 1],
    [1, 1, 1, 1],
    [0, 1, 1, 0],
  ] as const)(
    'GetAdminWorkFocus_PreferredOpen%iAssigned%iOptionalOpen%iAssigned%i_Expect_SeparateRequiredAndOptionalWork',
    (
      preferredUnassignedCount,
      preferredAssignedCount,
      optionalUnassignedCount,
      optionalAssignedCount,
    ) => {
      // Arrange
      const bookings = [
        ...Array.from({ length: preferredUnassignedCount }, (_, index) =>
          planningBooking(`preferred-open-${index}`, true, false),
        ),
        ...Array.from({ length: preferredAssignedCount }, (_, index) =>
          planningBooking(`preferred-assigned-${index}`, true, true),
        ),
        ...Array.from({ length: optionalUnassignedCount }, (_, index) =>
          planningBooking(`optional-open-${index}`, false, false),
        ),
        ...Array.from({ length: optionalAssignedCount }, (_, index) =>
          planningBooking(`optional-assigned-${index}`, false, true),
        ),
      ];
      const snapshot = structuredClone(bookings);
      const optionalCount = optionalUnassignedCount + optionalAssignedCount;
      const messages = [
        preferredUnassignedCount > 0
          ? 'Zeitslots zuweisen: 1 Buchung mit Wunschzeiten ohne Zuweisung.'
          : 'Alle Buchungen mit Wunschzeiten zugewiesen.',
      ];
      if (optionalCount > 0)
        messages.push(
          `Ohne Wunschzeit (optional): ${optionalCount} ${optionalCount === 1 ? 'Buchung' : 'Buchungen'}; davon unzugewiesen: ${optionalUnassignedCount}.`,
        );

      // Act
      const focus = getAdminWorkFocus(
        { bookings, bookingsError: null, config },
        Date.parse(planningDeadline) + 1,
      );

      // Assert
      expect(focus.assignment).toEqual({
        tone: preferredUnassignedCount > 0 ? 'recommended' : 'complete',
        messages,
      });
      expect(focus.email.tone).toBe(
        preferredAssignedCount + optionalAssignedCount > 0 ? 'recommended' : 'neutral',
      );
      expect(bookings).toEqual(snapshot);
    },
  );

  it.each([
    [
      planningDeadline,
      Date.parse(planningDeadline) - 1,
      'Zuweisung ist erst nach der Routenplanungsfrist freigegeben.',
    ],
    [
      planningDeadline,
      Date.parse(planningDeadline),
      'Zuweisung ist erst nach der Routenplanungsfrist freigegeben.',
    ],
    [
      null,
      Date.parse(planningDeadline) + 1,
      'Freigabe der Zuweisung nicht verfügbar. Frist prüfen.',
    ],
    [
      'invalid',
      Date.parse(planningDeadline) + 1,
      'Freigabe der Zuweisung nicht verfügbar. Frist prüfen.',
    ],
  ] as const)(
    'GetAdminWorkFocus_OptionalBookingWithDeadline%sAt%s_Expect_ExistingGate%s',
    (deadline, timestamp_ms, message) => {
      // Arrange
      const bookings = [planningBooking('optional-open', false, false)];

      // Act
      const focus = getAdminWorkFocus(
        { bookings, bookingsError: null, config: { ...config, route_planning_deadline: deadline } },
        timestamp_ms,
      );

      // Assert
      expect(focus.assignment).toEqual({ tone: 'neutral', messages: [message] });
    },
  );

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
            assigned_time_slot: null,
            assigned_time_slot_overwrite: slot.start,
            assigned_team: team,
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
      expect(focus.assignment.messages).toEqual(['Alle Buchungen mit Wunschzeiten zugewiesen.']);
      expect(focus.bookings.tone).not.toBe('complete');
    },
  );

  it('GetAdminWorkFocus_ConfirmedAndComplete_Expect_PreciseProvenCompletionLabels', () => {
    // Arrange
    const bookings = [
      {
        ...complete,
        confirmation: {
          id: 'confirmation-a',
          assigned_time_slot: slot,
          assigned_team: team,
          confirmation_sent: true,
        },
      },
    ];
    // Act
    const focus = getAdminWorkFocus(
      { bookings, bookingsError: null, config },
      Date.parse(finalDeadline) + 1,
    );
    // Assert
    expect(focus.bookings.messages).toEqual(['Angaben vollständig']);
    expect(focus.assignment.messages).toEqual(['Alle Buchungen mit Wunschzeiten zugewiesen.']);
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
        confirmation: {
          id: 'confirmation-a',
          assigned_time_slot: slot,
          assigned_team: team,
          confirmation_sent: false,
        },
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

  it('GetAdminWorkFocus_TeamlessDirectVisit_Expect_AssignmentWorkButNotDefaultEmailWork', () => {
    // Arrange
    const bookings = [
      {
        ...complete,
        confirmation: {
          id: 'confirmation-a',
          assigned_time_slot_overwrite: slot.start,
          confirmation_sent: false,
        },
      },
    ];
    // Act
    const focus = getAdminWorkFocus(
      { bookings, bookingsError: null, config },
      Date.parse(planningDeadline) + 1,
    );
    // Assert
    expect(focus.assignment).toEqual({
      tone: 'recommended',
      messages: ['Teams zuweisen: 1 Buchung mit Termin ohne Team.'],
    });
    expect(focus.email.tone).toBe('neutral');
  });
});
