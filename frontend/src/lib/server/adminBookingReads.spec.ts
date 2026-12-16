import type { RequestEvent } from '@sveltejs/kit';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import * as serverConfig from '$lib/server/config';
import * as adminAuth from '$lib/server/adminAuth';
import { JsonReadLimit } from '$lib/utils/readBoundedJson';
import {
  createAdminReadContext,
  readAdminConfig,
  readAdminBookings,
  readAdminTimeSlots,
  readAdminTimeSlotInventory,
  readAdminTeams,
  readBookingHistory,
} from './adminBookingReads';

const origin = 'https://admin-api.test';
const slot = {
  id: 12,
  documentId: 'slot-a',
  start: '2026-12-06T17:00:00Z',
  end: '2026-12-06T17:30:00Z',
  max_bookings: 2,
};
const booking = {
  id: 34,
  documentId: 'booking-a',
  contact_person: { first_name: 'Alex', email: 'alex@example.com', phone_number: null },
  location: { street: 'Main Street', house_number: '1', zip_code: '93077', place: 'Bad Abbach' },
  present_location: 'Hallway',
  children: [{ name: 'Child', identification_trait: null, speech: 'Very helpful' }],
  time_slots: [slot],
  confirmation: {
    id: 56,
    documentId: 'confirmation-a',
    confirmation_sent: false,
    assigned_time_slot: slot,
    assigned_team: null,
  },
};
const config = {
  time_zone: 'Europe/Berlin',
  max_time_slots: 2,
  route_planning_deadline: '2026-11-20T00:00:00Z',
};

function page(
  data: unknown[],
  currentPage: number,
  pageSize: number,
  total: number,
): {
  data: unknown[];
  meta: { pagination: { page: number; pageSize: number; pageCount: number; total: number } };
} {
  return {
    data,
    meta: {
      pagination: { page: currentPage, pageSize, pageCount: Math.ceil(total / pageSize), total },
    },
  };
}

function context(
  responses: Response[],
): Awaited<ReturnType<typeof createAdminReadContext>> & { fetch: Mock<RequestEvent['fetch']> } {
  return {
    internalApiBaseUrl: origin,
    options: {
      headers: { Authorization: 'Bearer private-admin-jwt' },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    } satisfies RequestInit,
    fetch: vi.fn<RequestEvent['fetch']>(async () => {
      const response = responses.shift();
      if (!response) throw new Error('Unexpected admin request');
      return response;
    }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('readAdminBookings', () => {
  it.each(
    (
      [
        ['zero', slot.start, slot.start, false],
        ['negative', slot.start, '2026-12-06T16:59:59.999Z', false],
        ['same instant offsets', '2026-12-06T18:00:00+01:00', slot.start, false],
        ['positive offset', '2026-12-06T18:00:00+01:00', '2026-12-06T17:30:00Z', true],
        ['positive millisecond', '2026-12-06T17:00:00.000Z', '2026-12-06T17:00:00.001Z', true],
        ['existing date-only grammar', '2026-12-06', '2026-12-07', true],
        ['existing local grammar', '2026-12-06T17:00:00', '2026-12-06T17:30:00', true],
      ] as const
    ).flatMap(([name, start, end, valid]) =>
      (['inventory', 'preferences', 'assigned'] as const).map((source) => ({
        name,
        start,
        end,
        valid,
        source,
      })),
    ),
  )(
    'ReadAdminSlots_Duration($source,$name)_Expect_PositiveInstantsWithoutTimestampGrammarOrProjectionChanges',
    async ({ start, end, valid, source }) => {
      // Arrange
      const interval = { ...slot, start, end, available_reservations: 2 };
      const value =
        source === 'inventory'
          ? interval
          : {
              ...booking,
              ...(source === 'preferences'
                ? { time_slots: [interval] }
                : {
                    confirmation: { ...booking.confirmation, assigned_time_slot: interval },
                  }),
            };
      const readContext = context([Response.json(page([value], 1, 100, 1))]);

      // Act
      const result =
        source === 'inventory'
          ? readAdminTimeSlotInventory(readContext)
          : readAdminBookings(readContext, null);

      // Assert
      if (valid) {
        const projected = { ...interval, id: interval.documentId };
        await expect(result).resolves.toMatchObject([
          source === 'inventory'
            ? projected
            : source === 'preferences'
              ? { time_slots: [projected] }
              : { confirmation: { assigned_time_slot: projected } },
        ]);
      } else {
        await expect(result).rejects.toThrow(/Ende.*Beginn/);
      }
      expect(readContext.fetch).toHaveBeenCalledOnce();
    },
  );

  it.each([null, booking.documentId])(
    'ReadAdminBookings_BookingFilter%s_Expect_NormalizedFixedCalendarMembership',
    async (bookingId) => {
      // Arrange
      const team = { documentId: 'team-current', name: 'North', date: '2026-12-07' };
      const readContext = context([
        Response.json(
          page(
            [
              {
                ...booking,
                confirmation: {
                  ...booking.confirmation,
                  assigned_team: { ...team, id: 7, private: 'secret' },
                },
              },
            ],
            1,
            100,
            1,
          ),
        ),
      ]);
      // Act
      const result = await readAdminBookings(readContext, bookingId);
      // Assert
      expect(result[0].confirmation?.assigned_team).toEqual(team);
      expect(
        new URL(String(readContext.fetch.mock.calls[0][0])).searchParams.get(
          'populate[confirmation][populate][assigned_team]',
        ),
      ).toBe('true');
      expect(
        new URL(String(readContext.fetch.mock.calls[0][0])).searchParams.get(
          'filters[documentId][$eq]',
        ),
      ).toBe(bookingId);
      expect(readContext.fetch).toHaveBeenCalledExactlyOnceWith(
        expect.any(String),
        readContext.options,
      );
    },
  );

  it('ReadAdminBookings_PopulatedPages_Expect_NormalizedReadOnlyCollectionWithoutConfiguration', async () => {
    // Arrange
    const sparseBooking = {
      documentId: 'booking-b',
      contact_person: {},
      location: null,
      children: [],
      time_slots: [],
      confirmation: null,
    };
    const directVisit = {
      ...booking,
      documentId: 'booking-c',
      confirmation: {
        ...booking.confirmation,
        assigned_time_slot: null,
        assigned_time_slot_overwrite: '2026-12-06T18:15:00Z',
        assigned_visit_duration_ms: 1_800_000,
        confirmation_sent: true,
      },
    };
    const readContext = context([
      Response.json(page([booking, sparseBooking], 1, 2, 3)),
      Response.json(page([directVisit], 2, 2, 3)),
    ]);
    // Act
    const result = await readAdminBookings(readContext, null);
    // Assert
    expect(result).toEqual([
      {
        ...booking,
        id: booking.documentId,
        time_slots: [{ ...slot, id: slot.documentId }],
        confirmation: {
          ...booking.confirmation,
          id: booking.confirmation.documentId,
          assigned_time_slot: { ...slot, id: slot.documentId },
          assigned_visit_duration_ms: null,
        },
      },
      { ...sparseBooking, id: sparseBooking.documentId },
      {
        ...directVisit,
        id: directVisit.documentId,
        time_slots: [{ ...slot, id: slot.documentId }],
        confirmation: { ...directVisit.confirmation, id: booking.confirmation.documentId },
      },
    ]);
    expect(readContext.fetch).toHaveBeenCalledTimes(2);
    readContext.fetch.mock.calls.forEach(([input, options], index) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(origin);
      expect(url.pathname).toBe('/api/bookings');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        'populate[contact_person]': 'true',
        'populate[confirmation][populate][assigned_team]': 'true',
        'populate[location]': 'true',
        'populate[children]': 'true',
        'populate[time_slots]': 'true',
        'populate[confirmation][populate][assigned_time_slot]': 'true',
        sort: 'documentId:asc',
        'pagination[page]': String(index + 1),
        'pagination[pageSize]': index === 0 ? '100' : '2',
      });
      expect(options).toEqual({
        headers: { Authorization: 'Bearer private-admin-jwt' },
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      });
    });
  });

  it('ReadAdminBookings_EmptyCollection_Expect_EmptyResultWithoutConfiguration', async () => {
    // Arrange
    const readContext = context([Response.json(page([], 1, 100, 0))]);
    // Act
    const result = await readAdminBookings(readContext, null);
    // Assert
    expect(result).toEqual([]);
    expect(readContext.fetch).toHaveBeenCalledTimes(1);
  });

  it.each<[string, unknown, string]>([
    ['null entity', null, 'Invalid admin response'],
    ['array entity', [], 'Invalid admin response'],
    ['primitive entity', 'booking', 'Invalid admin response'],
    [
      'missing document identity',
      { ...booking, documentId: undefined },
      'Missing document identity',
    ],
    ['empty document identity', { ...booking, documentId: '' }, 'Missing document identity'],
    ['blank document identity', { ...booking, documentId: '  ' }, 'Missing document identity'],
    ['numeric document identity', { ...booking, documentId: 34 }, 'Missing document identity'],
    ['missing contact', { ...booking, contact_person: undefined }, 'Invalid admin response'],
    [
      'invalid contact text',
      { ...booking, contact_person: { email: 4 } },
      'Invalid booking fields',
    ],
    ['missing location', { ...booking, location: undefined }, 'Invalid admin response'],
    ['invalid location text', { ...booking, location: { street: 4 } }, 'Invalid booking fields'],
    ['invalid present location', { ...booking, present_location: false }, 'Invalid booking fields'],
    ['missing children', { ...booking, children: null }, 'Missing booking relations'],
    ['missing time slots', { ...booking, time_slots: {} }, 'Missing booking relations'],
    ['invalid child', { ...booking, children: [null] }, 'Invalid admin response'],
    ['invalid child text', { ...booking, children: [{ speech: 4 }] }, 'Invalid booking fields'],
    ['missing confirmation', { ...booking, confirmation: undefined }, 'Invalid admin response'],
    ...[undefined, null, '', '  ', 42].map<[string, unknown, string]>((documentId) => [
      `invalid confirmation identity ${JSON.stringify(documentId)}`,
      { ...booking, confirmation: { ...booking.confirmation, documentId } },
      'Missing document identity',
    ]),
    [
      'invalid sent status',
      { ...booking, confirmation: { ...booking.confirmation, confirmation_sent: 'false' } },
      'Invalid confirmation',
    ],
    [
      'missing assigned slot',
      { ...booking, confirmation: { ...booking.confirmation, assigned_time_slot: undefined } },
      'Invalid admin response',
    ],
    ...[
      ['missing team', undefined, 'Invalid admin response'],
      ['missing team identity', { name: 'North', date: '2026-12-07' }, 'Missing document identity'],
      [
        'blank team name',
        { documentId: 'team-a', name: ' ', date: '2026-12-07' },
        'Invalid daily team',
      ],
      [
        'invalid team date',
        { documentId: 'team-a', name: 'North', date: '2026-02-30' },
        'Invalid daily team',
      ],
    ].map<[string, unknown, string]>(([name, assigned_team, message]) => [
      String(name),
      { ...booking, confirmation: { ...booking.confirmation, assigned_team } },
      String(message),
    ]),
    [
      'slot without identity',
      { ...booking, time_slots: [{ ...slot, documentId: '' }] },
      'Missing document identity',
    ],
    [
      'invalid slot start',
      { ...booking, time_slots: [{ ...slot, start: 'invalid' }] },
      'Invalid time slot',
    ],
    ['invalid slot end', { ...booking, time_slots: [{ ...slot, end: 42 }] }, 'Invalid time slot'],
  ])('ReadAdminBookings_%s_Expect_RejectMalformedBooking', async (_name, value, message) => {
    // Arrange
    const readContext = context([Response.json(page([value], 1, 100, 1))]);
    // Act
    const result = readAdminBookings(readContext, null);
    // Assert
    await expect(result).rejects.toThrow(message);
    expect(readContext.fetch).toHaveBeenCalledTimes(1);
  });

  it.each<[string, unknown]>([
    ['null response', null],
    ['missing metadata', { data: [] }],
    ['missing pagination', { data: [], meta: {} }],
    ['non-array data', { ...page([], 1, 100, 0), data: {} }],
    ...[
      { page: 2 },
      { pageSize: '100' },
      { pageSize: 1.5 },
      { pageSize: 0 },
      { pageCount: '0' },
      { pageCount: 0.5 },
      { pageCount: -1 },
      { total: '0' },
      { total: 0.5 },
      { total: -1 },
      { pageCount: 1 },
    ].map<[string, unknown]>((pagination) => [
      JSON.stringify(pagination),
      { data: [], meta: { pagination: { ...page([], 1, 100, 0).meta.pagination, ...pagination } } },
    ]),
  ])('ReadAdminBookings_Pagination%s_Expect_RejectMalformedCollection', async (_name, payload) => {
    // Arrange
    const readContext = context([Response.json(payload)]);
    // Act
    const result = readAdminBookings(readContext, null);
    // Assert
    await expect(result).rejects.toThrow(/Invalid admin (response|pagination)/);
    expect(readContext.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['page size', page([booking], 1, 1, 3), page([booking], 2, 2, 3)],
    ['page count', page([booking], 1, 1, 3), page([booking], 2, 1, 4)],
    ['total', page([booking], 1, 2, 3), page([booking], 2, 2, 4)],
  ])(
    'ReadAdminBookings_Changed%s_Expect_RejectUnstablePagination',
    async (_name, firstPage, secondPage) => {
      // Arrange
      const readContext = context([Response.json(firstPage), Response.json(secondPage)]);
      // Act
      const result = readAdminBookings(readContext, null);
      // Assert
      await expect(result).rejects.toThrow('Admin pagination changed');
      expect(readContext.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['missing booking', []],
    ['duplicate booking', [booking, booking]],
  ])('ReadAdminBookings_%s_Expect_RejectIncompleteCollection', async (_name, secondPage) => {
    // Arrange
    const readContext = context([
      Response.json(page([booking], 1, 2, 3)),
      Response.json(page(secondPage, 2, 2, 3)),
    ]);
    // Act
    const result = readAdminBookings(readContext, null);
    // Assert
    await expect(result).rejects.toThrow('Incomplete admin collection');
    expect(readContext.fetch).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403, 500])(
    'ReadAdminBookings_Http%s_Expect_RejectWithoutFurtherReads',
    async (status) => {
      // Arrange
      const readContext = context([Response.json({}, { status })]);
      // Act
      const result = readAdminBookings(readContext, null);
      // Assert
      await expect(result).rejects.toThrow('Failed to load admin collection');
      expect(readContext.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('ReadAdminBookings_NetworkFailure_Expect_PropagatedFailureWithoutRetry', async () => {
    // Arrange
    const readContext = context([]);
    const failure = new Error('Network unavailable');
    readContext.fetch.mockRejectedValueOnce(failure);
    // Act
    const result = readAdminBookings(readContext, null);
    // Assert
    await expect(result).rejects.toBe(failure);
    expect(readContext.fetch).toHaveBeenCalledTimes(1);
  });

  it('ReadAdminBookings_InvalidJson_Expect_RejectWithoutFurtherReads', async () => {
    // Arrange
    const readContext = context([new Response('invalid-json')]);
    // Act
    const result = readAdminBookings(readContext, null);
    // Assert
    await expect(result).rejects.toBeInstanceOf(SyntaxError);
    expect(readContext.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('readBookingHistory', () => {
  const historyEntry = {
    documentId: 'snapshot-a',
    state: booking,
    timestamp: '2026-12-06T18:00:00+01:00',
    change: { after: { assigned_time_slot: null } },
  };

  it('ReadBookingHistory_NativeAndEncodedSnapshots_Expect_ChronologicalNormalizedVersions', async () => {
    // Arrange
    const later = {
      ...historyEntry,
      documentId: 'snapshot-b',
      timestamp: '2026-12-06T17:01:00Z',
      state: JSON.stringify(booking),
      change: JSON.stringify({ after: { assigned_time_slot: slot.documentId } }),
    };
    const readContext = context([
      Response.json(page([historyEntry], 1, 1, 2)),
      Response.json(page([later], 2, 1, 2)),
    ]);

    // Act
    const result = await readBookingHistory(readContext, null);

    // Assert
    expect(result).toEqual([
      {
        documentId: 'snapshot-a',
        at: '2026-12-06T17:00:00.000Z',
        state: booking,
        assignment: null,
      },
      {
        documentId: 'snapshot-b',
        at: '2026-12-06T17:01:00.000Z',
        state: booking,
        assignment: slot.documentId,
      },
    ]);
  });

  it.each([false, true])(
    'ReadBookingHistory_TeamOperationsWithBookingScope%s_Expect_OnlyRenameVersionsOmitted',
    async (scoped) => {
      // Arrange
      const rename = {
        before: { assigned_team_name: 'Original team' },
        after: { assigned_team_name: 'Renamed team' },
      };
      const entries = [
        ['legacy-rest-rename', { ...rename, actor: { id: 8 } }],
        [
          'portal-rename',
          { ...rename, kind: 'team-rename', actor: { id: 8, authority: 'users-permissions' } },
        ],
        [
          'native-rename',
          { ...rename, kind: 'team-rename', actor: { id: 8, authority: 'strapi-admin' } },
        ],
        ['direct-rename', { ...rename, kind: 'team-rename', actor: null, operationId: 'batch-1' }],
        ['mixed-edit', { source: 'api::team.team', linkedOperation: 'update' }],
        ['team-delete', { source: 'api::team.team', linkedOperation: 'delete' }],
      ].map(([documentId, change]) => ({
        ...historyEntry,
        documentId,
        change: JSON.stringify(change),
      }));
      const readContext = context([
        Response.json(page(entries, 1, entries.length, entries.length)),
      ]);
      const scope = scoped
        ? { bookingId: booking.documentId, signal: new AbortController().signal }
        : null;

      // Act
      const result = await readBookingHistory(readContext, scope);

      // Assert
      expect(result.map(({ documentId, deleted }) => [documentId, deleted])).toEqual([
        ['mixed-edit', undefined],
        ['team-delete', undefined],
      ]);
    },
  );

  it.each([
    ['invalid timestamp', { timestamp: 'not a date' }],
    ['malformed snapshot', { state: '[' }],
    ['missing booking identity', { state: {} }],
  ])('ReadBookingHistory_%s_Expect_Rejection', async (_name, patch) => {
    // Arrange
    const readContext = context([Response.json(page([{ ...historyEntry, ...patch }], 1, 1, 1))]);

    // Act
    const result = readBookingHistory(readContext, null);

    // Assert
    await expect(result).rejects.toThrow();
    expect(readContext.fetch).toHaveBeenCalledOnce();
  });

  it('ReadBookingHistory_CumulativeByteLimitAcrossPages_Expect_RejectionBeforeThirdRead', async () => {
    // Arrange
    const padding_bytes = 16 * 1024 * 1024;
    const [first, second] = ['snapshot-a', 'snapshot-b'].map((documentId, index) => {
      const metadata = JSON.stringify(page([{ ...historyEntry, documentId }], index + 1, 1, 3));
      const encoder = new TextEncoder();
      const chunks = [encoder.encode(metadata), encoder.encode(' '.repeat(padding_bytes))];
      return new Response(
        new ReadableStream({
          pull(controller) {
            const chunk = chunks.shift();
            if (chunk) controller.enqueue(chunk);
            else controller.close();
          },
        }),
      );
    });
    const scope = { bookingId: booking.documentId, signal: new AbortController().signal };
    const readContext = context([first, second]);

    // Act
    const result = readBookingHistory(readContext, scope);

    // Assert
    await expect(result).rejects.toBeInstanceOf(JsonReadLimit);
    expect(readContext.fetch).toHaveBeenCalledTimes(2);
  });
});

describe('admin read companions', () => {
  it('ReadAdminTeams_NativePages_Expect_CompleteDocumentIdentitiesAndSanitizedCalendarLabels', async () => {
    // Arrange
    const teams = [
      { id: 42, documentId: 'team-a', name: ' North ', date: '2026-12-06', private: 'secret' },
      { id: 43, documentId: 'team-b', name: 'North', date: '2026-12-07' },
    ];
    const readContext = context(
      teams.map((team, index) => Response.json(page([team], index + 1, 1, 2))),
    );
    // Act
    const result = await readAdminTeams(readContext);
    // Assert
    expect(result).toEqual(
      teams.map(({ documentId, name, date }) => ({ documentId, name: name.trim(), date })),
    );
    expect(readContext.fetch).toHaveBeenCalledTimes(2);
    for (const [input, options] of readContext.fetch.mock.calls) {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/api/teams');
      expect(url.searchParams.get('sort')).toBe('documentId:asc');
      expect(options).toEqual(readContext.options);
    }
  });

  it.each([
    { documentId: '', name: 'Team', date: '2026-12-06' },
    { documentId: 'team', name: ' ', date: '2026-12-06' },
    { documentId: 'team', name: 2, date: '2026-12-06' },
    ...['2026-02-30', '2026-12-06T00:00:00Z', '2026-13-01', '06.12.2026', null].map((date) => ({
      documentId: 'team',
      name: 'Team',
      date,
    })),
  ])(
    'ReadAdminTeams_InvalidTeam%j_Expect_RejectedCollectionRatherThanEmptySuccess',
    async (team) => {
      // Arrange
      const readContext = context([Response.json(page([team], 1, 100, 1))]);
      // Act
      const result = readAdminTeams(readContext);
      // Assert
      await expect(result).rejects.toThrow();
    },
  );

  it.each(['duplicate', 'missing', 'later failure'])(
    'ReadAdminTeams_%s_Expect_NoPartialAcknowledgment',
    async (failure) => {
      // Arrange
      const team = { documentId: 'team-a', name: 'North', date: '2026-12-06' };
      const readContext = context([
        Response.json(page([team], 1, 1, 2)),
        failure === 'later failure'
          ? Response.json({}, { status: 503 })
          : Response.json(page(failure === 'duplicate' ? [team] : [], 2, 1, 2)),
      ]);
      // Act
      const result = readAdminTeams(readContext);
      // Assert
      await expect(result).rejects.toThrow();
    },
  );

  it.each([
    [' /uploads/custom.png ', false],
    [' \t\n ', true],
  ])('ReadAdminConfig_ImageUrl%s_Expect_DefaultIndicator%s', async (url, usesDefaultTemplates) => {
    // Arrange
    const readContext = context([
      Response.json({
        data: {
          ...config,
          confirmation_email_subject_template: ' Custom subject ',
          confirmation_email_body_template: [
            { type: 'image', image: { url }, children: [{ text: '' }] },
          ],
        },
      }),
    ]);

    // Act
    const result = await readAdminConfig(readContext);

    // Assert
    expect(result.usesDefaultTemplates).toBe(usesDefaultTemplates);
    expect(readContext.fetch).toHaveBeenCalledTimes(1);
  });

  it('ReadAdminConfig_PrivateConfiguration_Expect_OnlyWhitelistedBusinessMetadataWithoutBookingRead', async () => {
    // Arrange
    const emailConfig = {
      ...config,
      registration_start: '2026-11-01T10:00:00Z',
      final_deadline: '2026-12-01T00:00:00Z',
      confirmation_email_subject_template: 'Hello',
      confirmation_email_body_template: [
        { type: 'paragraph', children: [{ type: 'text', text: 'Visit' }] },
      ],
      private_setting: 'not returned',
      api_token: 'not returned',
      internal_api_base_url: origin,
      external_api_base_url: 'https://public-api.example.org',
      external_frontend_url: ' https://booking.example.org/visits/// ',
    };
    const readContext = context([Response.json({ data: emailConfig })]);
    // Act
    const result = await readAdminConfig(readContext);
    // Assert
    expect(result).toEqual({
      ...config,
      registration_start: emailConfig.registration_start,
      final_deadline: emailConfig.final_deadline,
      external_frontend_url: 'https://booking.example.org/visits///',
      usesDefaultTemplates: false,
    });
    const [input, options] = readContext.fetch.mock.calls[0];
    const url = new URL(String(input));
    expect(url.pathname).toBe('/api/config');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      'fields[0]': 'max_time_slots',
      'fields[1]': 'route_planning_deadline',
      'fields[2]': 'final_deadline',
      'fields[3]': 'confirmation_email_subject_template',
      'fields[4]': 'confirmation_email_body_template',
      'fields[5]': 'time_zone',
      'fields[6]': 'registration_start',
    });
    expect(options).toEqual(readContext.options);
    expect(readContext.fetch).toHaveBeenCalledTimes(1);
  });

  it('ReadAdminConfig_MissingEmailMetadata_Expect_UnavailableDeadlineAndDefaultTemplateFlag', async () => {
    // Arrange
    const readContext = context([Response.json({ data: config })]);
    // Act
    const result = await readAdminConfig(readContext);
    // Assert
    expect(result).toEqual({
      ...config,
      registration_start: null,
      final_deadline: null,
      external_frontend_url: null,
      usesDefaultTemplates: true,
    });
  });

  it.each([null, '   ', 42, '/relative', 'ftp://example.org', 'https://user:pass@example.org'])(
    'ReadAdminConfig_UnusablePublicBase%j_Expect_UnavailableLinkWithHealthyBusinessConfig',
    async (external_frontend_url) => {
      // Arrange
      const readContext = context([Response.json({ data: { ...config, external_frontend_url } })]);

      // Act
      const result = await readAdminConfig(readContext);

      // Assert
      expect(result).toEqual({
        ...config,
        registration_start: null,
        final_deadline: null,
        external_frontend_url: null,
        usesDefaultTemplates: true,
      });
    },
  );

  it.each([
    ['invalid final', { final_deadline: 'invalid' }, config.route_planning_deadline, null],
    ['missing route', { route_planning_deadline: undefined }, null, '2026-12-01T00:00:00Z'],
    ['invalid route', { route_planning_deadline: 42 }, null, '2026-12-01T00:00:00Z'],
    ['both invalid', { route_planning_deadline: '', final_deadline: {} }, null, null],
    [
      'invalid start',
      { registration_start: 'invalid' },
      config.route_planning_deadline,
      '2026-12-01T00:00:00Z',
    ],
    [
      'null start',
      { registration_start: null },
      config.route_planning_deadline,
      '2026-12-01T00:00:00Z',
    ],
    [
      'final before route',
      { final_deadline: '2026-11-01T00:00:00Z' },
      config.route_planning_deadline,
      '2026-11-01T00:00:00Z',
    ],
  ])(
    'ReadAdminConfig_%sDeadline_Expect_IndependentAvailabilityWithoutOrderingValidation',
    async (_, patch, routePlanningDeadline, finalDeadline) => {
      // Arrange
      const readContext = context([
        Response.json({ data: { ...config, final_deadline: '2026-12-01T00:00:00Z', ...patch } }),
      ]);
      // Act
      const result = await readAdminConfig(readContext);
      // Assert
      expect(result).toEqual({
        time_zone: config.time_zone,
        max_time_slots: 2,
        registration_start: null,
        route_planning_deadline: routePlanningDeadline,
        final_deadline: finalDeadline,
        external_frontend_url: null,
        usesDefaultTemplates: true,
      });
    },
  );

  it.each([
    null,
    { ...config, max_time_slots: '2' },
    { ...config, max_time_slots: 1.5 },
    { ...config, max_time_slots: 0 },
    { ...config, max_time_slots: -1 },
  ])('ReadAdminConfig_InvalidConfig%j_Expect_Reject', async (data) => {
    // Arrange
    const readContext = context([Response.json({ data })]);
    // Act
    const result = readAdminConfig(readContext);
    // Assert
    await expect(result).rejects.toThrow(/Invalid admin (response|configuration)/);
    expect(readContext.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, null, '', ' ', 42])(
    'ReadAdminConfig_MissingMailZone%j_Expect_ActionableErrorWithoutFallback',
    async (time_zone) => {
      // Arrange
      const readContext = context([Response.json({ data: { ...config, time_zone } })]);

      // Act
      const result = readAdminConfig(readContext);

      // Assert
      await expect(result).rejects.toThrow('Die konfigurierte E-Mail-Zeitzone fehlt');
      expect(readContext.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('ReadAdminConfig_ConfigHttpFailure_Expect_Reject', async () => {
    // Arrange
    const readContext = context([Response.json({}, { status: 503 })]);
    // Act
    const result = readAdminConfig(readContext);
    // Assert
    await expect(result).rejects.toThrow('Failed to load configuration');
    expect(readContext.fetch).toHaveBeenCalledTimes(1);
  });

  it('ReadAdminTimeSlots_UnsortedPages_Expect_ChronologicalNormalizedCollection', async () => {
    // Arrange
    const earlierSlot = {
      ...slot,
      documentId: 'slot-z',
      start: '2026-12-06T16:00:00Z',
      end: '2026-12-06T16:30:00Z',
      max_bookings: 5,
    };
    const readContext = context([
      Response.json(page([slot], 1, 1, 2)),
      Response.json(page([earlierSlot], 2, 1, 2)),
    ]);
    // Act
    const result = await readAdminTimeSlots(readContext);
    // Assert
    expect(result).toEqual([
      { ...earlierSlot, id: earlierSlot.documentId },
      { ...slot, id: slot.documentId },
    ]);
    expect(readContext.fetch).toHaveBeenCalledTimes(2);
    for (const [input, options] of readContext.fetch.mock.calls) {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/api/time-slots');
      expect(url.searchParams.get('sort')).toBe('documentId:asc');
      expect(options).toEqual(readContext.options);
    }
  });

  it.each([undefined, null, '2', 0, -1, 1.5])(
    'ReadAdminTimeSlots_InvalidCapacity%j_Expect_RejectInventoryWithoutGlobalFallback',
    async (maxBookings) => {
      // Arrange
      const readContext = context([
        Response.json(page([{ ...slot, max_bookings: maxBookings }], 1, 100, 1)),
      ]);
      // Act
      const result = readAdminTimeSlots(readContext);
      // Assert
      await expect(result).rejects.toThrow('Invalid time slot capacity');
      expect(readContext.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('ReadAdminBookings_ProjectedAssignedSlotWithoutCapacity_Expect_ViewableRelation', async () => {
    // Arrange
    const projectedSlot = { ...slot, max_bookings: undefined };
    const readContext = context([
      Response.json(
        page(
          [
            {
              ...booking,
              confirmation: { ...booking.confirmation, assigned_time_slot: projectedSlot },
            },
          ],
          1,
          100,
          1,
        ),
      ),
    ]);
    // Act
    const result = await readAdminBookings(readContext, null);
    // Assert
    expect(result[0].confirmation?.assigned_time_slot).toEqual({
      documentId: slot.documentId,
      id: slot.documentId,
      start: slot.start,
      end: slot.end,
    });
  });

  it.each([undefined, null, '6', -1, 1.5, 6])(
    'ReadAdminTimeSlotInventory_MaximumMetadata%j_Expect_UnchangedAvailabilityWithoutMaximumDependency',
    async (maximum) => {
      // Arrange
      const inventorySlot = {
        ...slot,
        available_reservations: 7,
        ...(maximum === undefined ? {} : { max_reservations: maximum }),
      };
      const readContext = context([Response.json(page([inventorySlot], 1, 1, 1))]);
      // Act
      const result = await readAdminTimeSlotInventory(readContext);
      // Assert
      expect(result).toEqual([{ ...inventorySlot, id: slot.documentId }]);
      expect(readContext.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each([undefined, null, '1', 0.5])(
    'ReadAdminTimeSlotInventory_InvalidAvailability%j_Expect_RejectInventory',
    async (availableReservations) => {
      // Arrange
      const readContext = context([
        Response.json(page([{ ...slot, available_reservations: availableReservations }], 1, 1, 1)),
      ]);
      // Act
      const result = readAdminTimeSlotInventory(readContext);
      // Assert
      await expect(result).rejects.toThrow('Invalid time slot availability');
    },
  );

  it.each([-1, 0, 2, 6])(
    'ReadAdminTimeSlotInventory_NativeAvailability%i_Expect_UncreditedReservationCounts',
    async (availableReservations) => {
      // Arrange
      const inventorySlot = {
        ...slot,
        available_reservations: availableReservations,
      };
      const readContext = context([Response.json(page([inventorySlot], 1, 1, 1))]);
      // Act
      const result = await readAdminTimeSlotInventory(readContext);
      // Assert
      expect(result).toEqual([{ ...inventorySlot, id: slot.documentId }]);
      expect(readContext.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each([origin, 'https://another-admin-api.test'])(
    'CreateAdminReadContext_Origin%s_Expect_VerifiedPrivateTransport',
    async (internalApiBaseUrl) => {
      // Arrange
      const event = { cookies: {}, fetch: vi.fn(), locals: {} } as unknown as RequestEvent;
      const user = {
        id: 7,
        username: 'admin',
        email: 'admin@example.com',
        role: { id: 2, name: 'Admin', type: 'admin' },
      };
      vi.spyOn(adminAuth, 'requireAdmin').mockResolvedValue({
        status: 'authenticated',
        user,
        jwt: 'verified-jwt',
      });
      vi.spyOn(serverConfig, 'getServerApiConfig').mockReturnValue({
        internalApiBaseUrl,
        externalApiToken: 'public-token',
      });
      // Act
      const result = await createAdminReadContext(event);
      // Assert
      expect(adminAuth.requireAdmin).toHaveBeenCalledExactlyOnceWith(event);
      expect(result).toEqual({
        fetch: event.fetch,
        internalApiBaseUrl,
        options: {
          headers: { Authorization: 'Bearer verified-jwt' },
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
        },
      });
      expect(event.fetch).not.toHaveBeenCalled();
    },
  );
});
