import { describe, expect, it } from 'vitest';
import {
  createBookingFilters,
  EMAIL_DELIVERY_CHOICES,
  getBookingColumns,
  getBookingCompletionCounts,
  getDeadlineState,
  getEmailDelivery,
  getOverviewBookingName,
  matchesBookingFilters,
  normalizeBookingSearch,
  normalizeHintSearch,
  parseStoredBookingFilters,
  parseStoredBookingSortOrder,
  type BookingFilters,
  type BookingSortOrder,
  type EmailDelivery,
} from './adminOverview';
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
const team = { documentId: 'team-a', name: 'Team A', date: '2026-12-05' };

describe('email delivery filters', () => {
  const ready = {
    id: 'confirmation',
    assigned_time_slot: completeBooking.time_slots![0],
    assigned_team: team,
    confirmation_sent: false,
  };
  const unassigned = { id: 'confirmation', confirmation_sent: false };
  const direct = {
    ...ready,
    assigned_time_slot: null,
    assigned_time_slot_overwrite: completeBooking.time_slots![0].start,
  };
  const cases: [string, AdminBooking['confirmation'], EmailDelivery][] = [
    ['NoConfirmation', undefined, 'unassigned'],
    ['NoSlot', unassigned, 'unassigned'],
    ['AssignedUnsent', ready, 'ready'],
    ['DirectVisit', direct, 'ready'],
    ['TeamlessSlot', { ...ready, assigned_team: null }, 'teamless'],
    ['TeamlessDirectVisit', { ...direct, assigned_team: null }, 'teamless'],
    ['InvalidOverride', { ...ready, assigned_time_slot_overwrite: 'after sunset' }, 'unassigned'],
    ['AssignedSent', { ...ready, confirmation_sent: true }, 'sent'],
    ['UnassignedSent', { ...unassigned, confirmation_sent: true }, 'sent'],
  ];

  it.each(cases)('GetEmailDelivery_%s_Expect_Status%s', (_, confirmation, expected) => {
    // Arrange
    const booking = { ...emptyBooking, confirmation };

    // Act
    const delivery = getEmailDelivery(booking);

    // Assert
    expect(delivery).toBe(expected);
  });

  it.each(cases)(
    'MatchesBookingFilters_%s_Expect_EmailChoicesWithoutChangingOverviewUnsentSemantics',
    (_, confirmation, status) => {
      // Arrange
      const booking = { ...completeBooking, confirmation };
      const columns = getBookingColumns(booking, 2);
      const filters: BookingFilters = { ...createBookingFilters(), delivery: ['notSent'] };
      const searches = { name: 'john', email: 'example.com', hint: '' };
      const emailChoices = [
        [],
        ...EMAIL_DELIVERY_CHOICES.map((choice) => [choice]),
        EMAIL_DELIVERY_CHOICES,
      ];

      // Act
      const matchingEmailChoices = emailChoices.filter((choices) =>
        matchesBookingFilters(booking, columns, filters, searches, choices),
      );
      const matchesOverview = matchesBookingFilters(booking, columns, filters, searches);
      const matchesWrongSearch = matchesBookingFilters(
        booking,
        columns,
        filters,
        { ...searches, email: 'wrong.example' },
        [status],
      );

      // Assert
      expect(matchingEmailChoices).toEqual([[], [status], EMAIL_DELIVERY_CHOICES]);
      expect(matchesBookingFilters(booking, columns, filters, searches, ['ready'])).toBe(
        status === 'ready',
      );
      expect(matchesOverview).toBe(status !== 'sent');
      expect(matchesWrongSearch).toBe(false);
    },
  );
});

describe('parseStoredBookingFilters', () => {
  it('ParseStoredBookingFilters_RawTextAndExactChoices_Expect_UnchangedFilters', () => {
    // Arrange
    const filters = {
      ...createBookingFilters(),
      name: '  RoBiN  ',
      email: '  @EXAMPLE.COM  ',
      address: ['complete', 'empty'],
      delivery: [],
    };

    // Act
    const restored = parseStoredBookingFilters(JSON.stringify(filters));

    // Assert
    expect(restored).toEqual(filters);
  });

  it('ParseStoredBookingFilters_LegacyRecord_Expect_SavedFiltersAndUnrestrictedHint', () => {
    // Arrange
    const legacy = {
      name: '  RoBiN  ',
      email: '',
      address: ['complete'],
      timeSlots: ['empty', 'partial', 'complete'],
      contact: [],
      gift: ['empty', 'filled'],
      children: ['empty', 'partial', 'complete'],
      planning: ['empty', 'partial', 'complete'],
      details: ['empty', 'partial', 'complete'],
      assignment: ['unassigned', 'assigned'],
      delivery: ['sent'],
    };

    // Act
    const restored = parseStoredBookingFilters(JSON.stringify(legacy));

    // Assert
    expect(restored).toEqual({ ...legacy, hint: '', hintPresence: ['withoutHint', 'withHint'] });
  });

  it.each([
    ['missing', null],
    ['broken JSON', '{'],
    ['null record', 'null'],
    ['array', '[]'],
    ['scalar', 'true'],
    ['omitted field', JSON.stringify({ ...createBookingFilters(), email: undefined })],
    [
      'partially missing hint filters',
      JSON.stringify({ ...createBookingFilters(), hint: undefined }),
    ],
    ['extra field', JSON.stringify({ ...createBookingFilters(), sort: 'name' })],
    ['non-string query', JSON.stringify({ ...createBookingFilters(), name: 7 })],
    ['invalid hint choice', JSON.stringify({ ...createBookingFilters(), hintPresence: ['empty'] })],
    ['non-array group', JSON.stringify({ ...createBookingFilters(), gift: 'filled' })],
    ['unknown choice', JSON.stringify({ ...createBookingFilters(), delivery: ['complete'] })],
    ['non-string choice', JSON.stringify({ ...createBookingFilters(), assignment: [null] })],
    [
      'duplicate choice',
      JSON.stringify({ ...createBookingFilters(), address: ['empty', 'empty'] }),
    ],
  ])('ParseStoredBookingFilters_%s_Expect_NoRestoredFilters', (_, raw) => {
    // Arrange
    // Act
    const restored = parseStoredBookingFilters(raw);

    // Assert
    expect(restored).toBeNull();
  });
});

describe('parseStoredBookingSortOrder', () => {
  it('ParseStoredBookingSortOrder_OrderedRules_Expect_UnchangedColumnsAndDirections', () => {
    // Arrange
    const order: BookingSortOrder = [
      { column: 'delivery', direction: 'desc' },
      { column: 'status', direction: 'asc' },
      { column: 'name', direction: 'desc' },
    ];

    // Act
    const restored = parseStoredBookingSortOrder(JSON.stringify(order));

    // Assert
    expect(restored).toEqual(order);
  });

  it.each([
    ['missing', null],
    ['broken JSON', '{'],
    ['not an array', '{"column":"email","direction":"asc"}'],
    ['empty array', '[]'],
    ['not a rule', '[null]'],
    ['non-sortable group', '[{"column":"planning","direction":"asc"}]'],
    ['unknown column', '[{"column":"constructor","direction":"asc"}]'],
    ['invalid direction', '[{"column":"email","direction":"ascending"}]'],
    ['extra field', '[{"column":"name","direction":"desc","extra":true}]'],
    [
      'duplicate column',
      '[{"column":"name","direction":"desc"},{"column":"name","direction":"asc"}]',
    ],
  ])('ParseStoredBookingSortOrder_%s_Expect_NoRestoredSort', (_, raw) => {
    // Arrange
    // Act
    const restored = parseStoredBookingSortOrder(raw);

    // Assert
    expect(restored).toBeNull();
  });
});

describe('getBookingCompletionCounts', () => {
  it('GetBookingCompletionCounts_ZeroRequiredPreferences_Expect_LegacyCompletePlanning', () => {
    // Arrange
    const booking = { ...completeBooking, time_slots: [] };

    // Act
    const counts = getBookingCompletionCounts([booking], 0);
    const columns = getBookingColumns(booking, 0);

    // Assert
    expect(counts.planning).toEqual({ complete: 1, partial: 0, empty: 0 });
    expect(counts.final).toEqual({ complete: 1, partial: 0, empty: 0 });
    expect(columns.planning).toBe('partial');
  });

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

describe('matchesBookingFilters', () => {
  it.each([
    { state: 'Present', confirmation: { additional_hint_text: ' Ring twice. ' }, present: true },
    { state: 'SoftHyphenOnly', confirmation: { additional_hint_text: ' \u00ad ' }, present: false },
    { state: 'WhitespaceOnly', confirmation: { additional_hint_text: ' \n\t ' }, present: false },
    { state: 'Empty', confirmation: { additional_hint_text: '' }, present: false },
    { state: 'Null', confirmation: { additional_hint_text: null }, present: false },
    { state: 'MissingConfirmation', confirmation: undefined, present: false },
  ])(
    'MatchesBookingFilters_HintPresence_Expect_OnlyMatchingChoice ($state)',
    ({ confirmation, present }) => {
      // Arrange
      const booking = {
        ...completeBooking,
        confirmation: confirmation && {
          id: 'confirmation',
          confirmation_sent: false,
          ...confirmation,
        },
      };
      const columns = getBookingColumns(booking, 2);
      const defaults = createBookingFilters();
      const searches = { name: '', email: '', hint: '' };

      // Act
      const withHint = matchesBookingFilters(
        booking,
        columns,
        { ...defaults, hintPresence: ['withHint'] },
        searches,
      );
      const withoutHint = matchesBookingFilters(
        booking,
        columns,
        { ...defaults, hintPresence: ['withoutHint'] },
        searches,
      );

      // Assert
      expect(withHint).toBe(present);
      expect(withoutHint).toBe(!present);
    },
  );

  it.each([
    { state: 'LineBreaks', hint: 'Bitte\n\nklingeln', query: 'bitte klingeln' },
    { state: 'SoftHyphenInHint', hint: 'Neben\u00adeingang', query: 'Nebeneingang' },
    { state: 'SoftHyphenInQuery', hint: 'Nebeneingang', query: 'Neben\u00adeingang' },
  ])('MatchesBookingFilters_HintText_Expect_NormalizedMatch ($state)', ({ hint, query }) => {
    // Arrange
    const booking = {
      ...completeBooking,
      confirmation: { id: 'confirmation', confirmation_sent: false, additional_hint_text: hint },
    };
    const filters = createBookingFilters();
    const columns = getBookingColumns(booking, 2);

    // Act
    const matches = matchesBookingFilters(booking, columns, filters, {
      name: '',
      email: '',
      hint: normalizeHintSearch(query),
    });

    // Assert
    expect(matches).toBe(true);
  });

  it('MatchesBookingFilters_CompoundNameWithHtmlWhitespace_Expect_DisplayedNameMatches', () => {
    // Arrange
    const booking = {
      ...completeBooking,
      contact_person: { ...completeBooking.contact_person, first_name: ' Anna  \tMaria ' },
    };
    const columns = getBookingColumns(booking, 2);
    const filters = createBookingFilters();

    // Act
    const displayName = getOverviewBookingName(booking);
    const matches = matchesBookingFilters(booking, columns, filters, {
      name: normalizeBookingSearch('Anna Maria Doe'),
      email: '',
      hint: '',
    });

    // Assert
    expect(displayName).toBe('Anna Maria Doe');
    expect(matches).toBe(true);
  });

  const planningOnly = {
    ...emptyBooking,
    documentId: 'planning-only',
    location: completeBooking.location,
    time_slots: completeBooking.time_slots,
  };
  const missingGift = {
    ...completeBooking,
    documentId: 'missing-gift',
    present_location: ' \t',
    confirmation: {
      id: 'confirmation',
      assigned_time_slot: completeBooking.time_slots![0],
      assigned_team: team,
      confirmation_sent: false,
    },
  };
  const complete = {
    ...completeBooking,
    documentId: 'complete',
    confirmation: { id: 'sent-without-slot', confirmation_sent: true },
  };
  const cases: { name: string; filters: Partial<BookingFilters>; expected: string[] }[] = [
    {
      name: 'Defaults',
      filters: {},
      expected: ['booking', 'planning-only', 'missing-gift', 'complete'],
    },
    {
      name: 'NoChoices',
      filters: { address: [], assignment: [], delivery: [] },
      expected: ['booking', 'planning-only', 'missing-gift', 'complete'],
    },
    { name: 'SingleCompletion', filters: { details: ['partial'] }, expected: ['missing-gift'] },
    {
      name: 'MultipleChoices',
      filters: { planning: ['complete'], details: ['empty', 'partial'] },
      expected: ['planning-only', 'missing-gift'],
    },
    {
      name: 'UnassignedAndUnsent',
      filters: { assignment: ['unassigned'], delivery: ['notSent'] },
      expected: ['booking', 'planning-only'],
    },
    {
      name: 'SentWithoutSlot',
      filters: { assignment: ['unassigned'], delivery: ['sent'] },
      expected: ['complete'],
    },
    {
      name: 'AssignedAndUnsent',
      filters: { assignment: ['assigned'], delivery: ['notSent'] },
      expected: ['missing-gift'],
    },
    {
      name: 'CombinedSearchAndColumns',
      filters: {
        name: '  jOHN Do  ',
        email: ' EXAMPLE ',
        address: ['complete'],
        contact: ['complete'],
        gift: ['empty'],
        children: ['complete'],
        timeSlots: ['complete'],
      },
      expected: ['missing-gift'],
    },
    { name: 'NameDoesNotSearchEmail', filters: { name: ' @example ' }, expected: [] },
    { name: 'EmailDoesNotSearchName', filters: { email: 'John Doe' }, expected: [] },
    { name: 'SearchesUseAnd', filters: { name: 'John', email: 'wrong' }, expected: [] },
  ];

  it.each(cases)(
    'MatchesBookingFilters_$name_Expect_MatchingDocuments',
    ({ filters: selection, expected }) => {
      // Arrange
      const filters = { ...createBookingFilters(), ...selection };
      const searches = {
        name: normalizeBookingSearch(filters.name),
        email: normalizeBookingSearch(filters.email),
        hint: normalizeHintSearch(filters.hint),
      };
      const bookings = [emptyBooking, planningOnly, missingGift, complete];

      // Act
      const matches = bookings.filter((booking) =>
        matchesBookingFilters(booking, getBookingColumns(booking, 2), filters, searches),
      );

      // Assert
      expect(matches.map((booking) => booking.documentId)).toEqual(expected);
    },
  );

  it.each([
    {
      name: 'DetailsCompleteWithoutPlanning',
      booking: { ...completeBooking, location: undefined, time_slots: [] },
      selection: { details: ['complete'] },
      expected: true,
    },
    {
      name: 'MorePreferencesThanRequired',
      booking: {
        ...completeBooking,
        time_slots: [
          ...completeBooking.time_slots!,
          { ...completeBooking.time_slots![0], documentId: 'extra' },
        ],
      },
      selection: { timeSlots: ['complete'] },
      expected: true,
    },
    {
      name: 'PartialContactWithMatchingName',
      booking: {
        ...completeBooking,
        contact_person: { ...completeBooking.contact_person, phone_number: '' },
      },
      selection: { contact: ['complete'] },
      expected: false,
    },
    {
      name: 'PartialAddressWithMatchingName',
      booking: {
        ...completeBooking,
        location: { ...completeBooking.location!, house_number: '' },
      },
      selection: { address: ['complete'] },
      expected: false,
    },
  ] satisfies {
    name: string;
    booking: AdminBooking;
    selection: Partial<BookingFilters>;
    expected: boolean;
  }[])(
    'MatchesBookingFilters_OneRestrictedGroup_Expect_MatchingClassification ($name)',
    ({ booking, selection, expected }) => {
      // Arrange
      const filters = { ...createBookingFilters(), ...selection };
      const searches = { name: 'john', email: '', hint: '' };
      const columns = getBookingColumns(booking, 2);

      // Act
      const matches = matchesBookingFilters(booking, columns, filters, searches);

      // Assert
      expect(matches).toBe(expected);
    },
  );
});
