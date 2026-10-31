import { describe, expect, it } from 'vitest';
import { getBookingCompletionCounts, getDeadlineState } from './adminOverview';
import type { AdminBooking } from '$lib/types/admin';

const emptyBooking: AdminBooking = {
  id: 'booking',
  documentId: 'booking',
  contact_person: { first_name: '', last_name: '', email: '' },
};
const completeBooking: AdminBooking = {
  ...emptyBooking,
  contact_person: {
    first_name: 'John',
    last_name: 'Doe',
    email: 'john@example.com',
    phone_number: '123',
  },
  location: { street: 'Street', house_number: '1', zip_code: '12345', place: 'City' },
  time_slots: [1, 2].map((index) => ({
    documentId: `slot-${index}`,
    start: '2026-12-05T18:00:00Z',
    end: '2026-12-05T18:30:00Z',
  })),
  present_location: 'Hallway',
  children: [{ name: 'Child', identification_trait: 'Red shirt', speech: 'Hello' }],
};

describe('getBookingCompletionCounts', () => {
  it.each([
    { name: 'Complete', booking: completeBooking, planning: 'complete', final: 'complete' },
    { name: 'Empty', booking: emptyBooking, planning: 'empty', final: 'empty' },
    {
      name: 'WorkflowOnly',
      booking: {
        ...emptyBooking,
        confirmation: {
          id: 'confirmation',
          assigned_time_slot: completeBooking.time_slots![0],
          confirmation_sent: true,
        },
      },
      planning: 'empty',
      final: 'empty',
    },
    {
      name: 'Whitespace',
      booking: {
        ...emptyBooking,
        location: { street: ' \t', house_number: '\n', zip_code: ' ', place: ' \u00AD ' },
        present_location: ' \t',
        additional_notes: ' \u00AD ',
      },
      planning: 'empty',
      final: 'empty',
    },
    {
      name: 'StreetOnly',
      booking: { ...emptyBooking, location: { ...completeBooking.location!, house_number: '' } },
      planning: 'partial',
      final: 'partial',
    },
    {
      name: 'PreferenceOnly',
      booking: { ...emptyBooking, time_slots: completeBooking.time_slots!.slice(0, 1) },
      planning: 'partial',
      final: 'partial',
    },
    {
      name: 'ContactOnly',
      booking: { ...emptyBooking, contact_person: completeBooking.contact_person },
      planning: 'empty',
      final: 'partial',
    },
    {
      name: 'GiftOnly',
      booking: { ...emptyBooking, present_location: 'Hallway' },
      planning: 'empty',
      final: 'partial',
    },
    {
      name: 'BlankChildRecord',
      booking: { ...emptyBooking, children: [{}] },
      planning: 'empty',
      final: 'partial',
    },
    {
      name: 'NotesOnly',
      booking: { ...emptyBooking, additional_notes: 'Ring the bell' },
      planning: 'empty',
      final: 'partial',
    },
    {
      name: 'MissingGift',
      booking: { ...completeBooking, present_location: undefined },
      planning: 'complete',
      final: 'partial',
    },
    {
      name: 'MissingStreetWithFinalDetails',
      booking: { ...completeBooking, location: undefined },
      planning: 'partial',
      final: 'partial',
    },
    {
      name: 'MissingPreferencesWithFinalDetails',
      booking: { ...completeBooking, time_slots: [] },
      planning: 'partial',
      final: 'partial',
    },
  ])(
    'GetBookingCompletionCounts_Case_Expect_ExclusivePlanningAndFinalGroups ($name)',
    ({ booking, planning, final }) => {
      // Arrange
      const expectedPlanning = { complete: 0, partial: 0, empty: 0, [planning]: 1 };
      const expectedFinal = { complete: 0, partial: 0, empty: 0, [final]: 1 };

      // Act
      const counts = getBookingCompletionCounts([booking], 2);

      // Assert
      expect(counts).toEqual({ planning: expectedPlanning, final: expectedFinal });
    },
  );

  it('GetBookingCompletionCounts_MixedCollection_Expect_SummedCountsWithConfiguredSlotRequirement', () => {
    // Arrange
    const bookings = [completeBooking, emptyBooking, { ...completeBooking, children: [] }];

    // Act
    const counts = getBookingCompletionCounts(bookings, 2);
    const insufficient = getBookingCompletionCounts(bookings, 3);
    const empty = getBookingCompletionCounts([], 2);

    // Assert
    expect(counts).toEqual({
      planning: { complete: 2, partial: 0, empty: 1 },
      final: { complete: 1, partial: 1, empty: 1 },
    });
    expect(insufficient).toEqual({
      planning: { complete: 0, partial: 2, empty: 1 },
      final: { complete: 0, partial: 2, empty: 1 },
    });
    expect(empty).toEqual({
      planning: { complete: 0, partial: 0, empty: 0 },
      final: { complete: 0, partial: 0, empty: 0 },
    });
  });
});

describe('getDeadlineState', () => {
  const deadline = '2026-12-01T18:00:00Z';
  const boundary_ms = Date.parse(deadline);

  it.each([
    { deadline, timestamp_ms: boundary_ms - 1, expected: 'upcoming' },
    { deadline, timestamp_ms: boundary_ms, expected: 'elapsed' },
    { deadline, timestamp_ms: boundary_ms + 1, expected: 'elapsed' },
    { deadline, timestamp_ms: undefined, expected: 'unavailable' },
    { deadline, timestamp_ms: NaN, expected: 'unavailable' },
    { deadline, timestamp_ms: Infinity, expected: 'unavailable' },
    ...[null, undefined, '', 'invalid'].map((deadline) => ({
      deadline,
      timestamp_ms: boundary_ms,
      expected: 'unavailable',
    })),
  ])(
    'GetDeadlineState_Input_Expect_ExpectedPhase ($deadline, $timestamp_ms, $expected)',
    ({ deadline, timestamp_ms, expected }) => {
      // Arrange
      // Act
      const state = getDeadlineState(deadline, timestamp_ms);

      // Assert
      expect(state).toBe(expected);
    },
  );
});
