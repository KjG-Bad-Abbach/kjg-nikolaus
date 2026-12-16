import type { Cookies } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { load as overviewLoad } from './+page.server';
import { load } from './+layout.server';
import { load as assignmentLoad } from './assign-slots/+page.server';
import { load as emailLoad } from './send-emails/+page.server';

vi.mock('$env/dynamic/private', () => ({ env: process.env }));

const origin = 'http://overview-api.test';
const user = {
  id: 7,
  username: 'admin',
  email: 'admin@example.com',
  role: { id: 2, type: 'admin', name: 'Admin' },
};
const configuration = {
  time_zone: 'Europe/Berlin',
  max_time_slots: 2,
  route_planning_deadline: '2026-12-01T12:00:00Z',
};
const businessConfig = {
  ...configuration,
  registration_start: null,
  final_deadline: null,
  external_frontend_url: null,
  usesDefaultTemplates: true,
};
const slot = {
  id: 95,
  documentId: 'slot-document',
  start: '2026-12-05T18:00:00Z',
  end: '2026-12-05T18:30:00Z',
};

function booking(documentId: string): Record<string, unknown> {
  return {
    id: 42,
    documentId,
    contact_person: {
      first_name: 'Alex',
      last_name: 'Example',
      email: 'alex@example.com',
      phone_number: '',
    },
    location: null,
    children: [],
    time_slots: [slot],
    confirmation: null,
  };
}

function page(data: unknown[], currentPage = 1, pageCount = 1): unknown {
  return {
    data,
    meta: { pagination: { page: currentPage, pageSize: 1, pageCount, total: pageCount } },
  };
}

function request(
  token: string | undefined,
  responses: (Response | Error)[],
): Parameters<typeof load>[0] {
  const jar = new Map(token ? [['auth_token', token]] : []);
  return {
    cookies: {
      get: (name: string) => jar.get(name),
      set: (name: string, value: string) => jar.set(name, value),
      delete: (name: string) => jar.delete(name),
    } as unknown as Cookies,
    locals: {},
    url: new URL('http://frontend.test/admin'),
    fetch: vi.fn(async (url) => {
      if (['/api/time-slots', '/api/teams'].includes(new URL(String(url)).pathname)) {
        return json(page([], 1, 0));
      }
      const response = responses.shift();
      if (response instanceof Error) throw response;
      if (!response) throw new Error('Unexpected protected request');
      return response;
    }),
  } as unknown as Parameters<typeof load>[0];
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status });
}

beforeEach(() => {
  vi.stubEnv('INTERNAL_API_BASE_URL', origin);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('admin layout server load', () => {
  it('Load_EmptyCollection_Expect_SuccessfulEmptyStateWithRequiredConfiguration', async () => {
    // Arrange
    const event = request('private-jwt', [
      json(user),
      json(page([], 1, 0)),
      json({ data: configuration }),
    ]);
    // Act
    const result = await load(event);
    // Assert
    expect(result).toEqual({
      bookings: [],
      config: businessConfig,
      bookingsError: null,
      configError: null,
      user,
      logoutUnconfirmed: false,
      visitInventory: { teams: [], slots: [] },
    });
    expect(vi.mocked(event.fetch).mock.calls[2][0]).toBe(
      `${origin}/api/config?fields[0]=max_time_slots&fields[1]=route_planning_deadline&fields[2]=final_deadline&fields[3]=confirmation_email_subject_template&fields[4]=confirmation_email_body_template&fields[5]=time_zone&fields[6]=registration_start`,
    );
  });

  it.each(['teams', 'time-slots'] as const)(
    'Load_SendEmailsWithFailed%sInventory_Expect_HealthyResourceAndBookingsRetained',
    async (failedResource) => {
      // Arrange
      const event = request('private-jwt', [
        json(user),
        json(page([booking('first')])),
        json({ data: configuration }),
      ]);
      event.url.pathname = '/admin/send-emails';
      const team = { documentId: 'team-a', name: 'Team A', date: '2026-12-05' };
      const planningSlot = { ...slot, max_bookings: 2 };
      const fetch = vi.mocked(event.fetch);
      const fetchCommon = fetch.getMockImplementation()!;
      fetch.mockImplementation(async (url, options) => {
        switch (new URL(String(url)).pathname) {
          case '/api/teams':
            return failedResource === 'teams' ? json({}, 503) : json(page([team]));
          case '/api/time-slots':
            return failedResource === 'time-slots' ? json({}, 503) : json(page([planningSlot]));
          default:
            return fetchCommon(url, options);
        }
      });

      // Act
      const result = await load(event);

      // Assert
      expect(result).toMatchObject({
        bookings: [{ documentId: 'first' }],
        bookingsError: null,
        config: businessConfig,
        configError: null,
        visitInventory: {
          teams: failedResource === 'teams' ? null : [team],
          slots:
            failedResource === 'time-slots'
              ? []
              : [{ ...planningSlot, id: planningSlot.documentId }],
        },
      });
    },
  );

  it.each([undefined, ''])(
    'Load_UnconfiguredOrigin%s_Expect_RedirectWithoutRequest',
    async (internalApiBaseUrl) => {
      // Arrange
      vi.stubEnv('INTERNAL_API_BASE_URL', internalApiBaseUrl);
      const event = request('private-jwt', []);
      // Act
      const result = load(event);
      // Assert
      await expect(result).rejects.toMatchObject({ status: 303, location: '/admin/login' });
      expect(event.fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['missing', 'invalid', 'nonadmin'])(
    'Load_%sAuthentication_Expect_RedirectWithoutBookingOrConfigReads',
    async (state) => {
      // Arrange
      const responses =
        state === 'missing'
          ? []
          : [
              state === 'invalid'
                ? json({}, 401)
                : json({ ...user, role: { ...user.role, type: 'authenticated' } }),
            ];
      const event = request(state === 'missing' ? undefined : 'untrusted', responses);
      // Act
      const result = load(event);
      // Assert
      await expect(result).rejects.toMatchObject({ status: 303, location: '/admin/login' });
      expect(vi.mocked(event.fetch).mock.calls.map(([url]) => String(url))).toEqual(
        state === 'missing' ? [] : [`${origin}/api/users/me?populate=role`],
      );
    },
  );

  it('Load_PaginatedBookings_Expect_AllNestedRelationsAndDocumentIdentityWithoutCredentials', async () => {
    // Arrange
    const laterBooking = {
      ...booking('later'),
      confirmation: {
        id: 88,
        documentId: 'confirmation-document',
        confirmation_sent: true,
        assigned_time_slot: slot,
        assigned_team: null,
      },
    };
    const event = request('private-jwt', [
      json(user),
      json(page([booking('first')], 1, 2)),
      json(page([laterBooking], 2, 2)),
      json({ data: { ...configuration, api_token: 'public-secret' } }),
    ]);
    // Act
    const result = await load(event);
    // Assert
    expect(result).toMatchObject({
      bookingsError: null,
      configError: null,
      config: businessConfig,
      bookings: [
        { id: 'first', documentId: 'first', location: null, time_slots: [{ id: slot.documentId }] },
        {
          id: 'later',
          confirmation: {
            id: 'confirmation-document',
            assigned_time_slot: { id: slot.documentId },
          },
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret|api_token/);
    const calls = vi
      .mocked(event.fetch)
      .mock.calls.filter(([url]) => new URL(String(url)).pathname !== '/api/time-slots');
    expect(calls).toHaveLength(5);
    for (const [url, options] of calls) {
      expect(String(url)).toContain(origin);
      expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
    }
    const first = new URL(String(calls[1][0]));
    expect(first.searchParams.get('populate[contact_person]')).toBe('true');
    expect(first.searchParams.get('populate[location]')).toBe('true');
    expect(first.searchParams.get('populate[children]')).toBe('true');
    expect(first.searchParams.get('populate[time_slots]')).toBe('true');
    expect(first.searchParams.get('populate[confirmation][populate][assigned_time_slot]')).toBe(
      'true',
    );
    const second = new URL(String(calls[2][0]));
    expect(second.searchParams.get('pagination[page]')).toBe('2');
    expect(second.searchParams.get('pagination[pageSize]')).toBe('1');
    expect(second.searchParams.get('populate[confirmation][populate][assigned_time_slot]')).toBe(
      'true',
    );
  });

  it.each([
    ['booking rejection', [json({}, 500)]],
    ['booking network', [new Error('private-jwt')]],
    ['booking malformed JSON', [new Response('{')]],
    ['booking missing data', [json({})]],
    ['booking missing metadata', [json({ data: [] })]],
    ['later page failure', [json(page([booking('first')], 1, 2)), json({}, 500)]],
    ['config rejection', [json(page([booking('first')])), json({}, 500)]],
    ['config network', [json(page([booking('first')])), new Error('private-jwt')]],
    ['config missing data', [json(page([booking('first')])), json({ data: null })]],
    [
      'config invalid capacity',
      [json(page([booking('first')])), json({ data: { ...configuration, max_time_slots: 0 } })],
    ],
  ] as const)('Load_%s_Expect_VisibleSafeFailureWithHealthyResource', async (name, responses) => {
    // Arrange
    const configFailed = name.startsWith('config');
    const event = request('private-jwt', [
      json(user),
      ...responses,
      ...(configFailed ? [] : [json({ data: configuration })]),
    ]);
    // Act
    const result = await load(event);
    // Assert
    expect(result).toMatchObject({
      bookings: configFailed ? [{ documentId: 'first' }] : [],
      config: configFailed ? null : businessConfig,
      bookingsError: configFailed ? null : expect.any(String),
      configError: configFailed ? expect.any(String) : null,
    });
    expect(configFailed ? result?.configError : result?.bookingsError).not.toBe('');
    expect(JSON.stringify(result)).not.toContain('private-jwt');
  });

  it.each([
    ['route', { route_planning_deadline: 'invalid' }, null, null],
    ['final', { final_deadline: 'invalid' }, configuration.route_planning_deadline, null],
    ['missing final', {}, configuration.route_planning_deadline, null],
  ])(
    'Load_Invalid%sDeadline_Expect_AvailableConfigurationWithIndependentNullableDates',
    async (_, patch, routePlanningDeadline, finalDeadline) => {
      // Arrange
      const event = request('private-jwt', [
        json(user),
        json(page([], 1, 0)),
        json({ data: { ...configuration, ...patch } }),
      ]);
      // Act
      const result = await load(event);
      // Assert
      expect(result).toMatchObject({
        bookingsError: null,
        configError: null,
        config: {
          max_time_slots: 2,
          route_planning_deadline: routePlanningDeadline,
          final_deadline: finalDeadline,
          usesDefaultTemplates: true,
        },
      });
    },
  );

  it.each([
    ['missing document identity', page([{ ...booking('first'), documentId: undefined }])],
    ['numeric document identity', page([{ ...booking('first'), documentId: 42 }])],
    ['invalid contact component', page([{ ...booking('first'), contact_person: [] }])],
    ['invalid contact field', page([{ ...booking('first'), contact_person: { email: 42 } }])],
    ['missing children relation', page([{ ...booking('first'), children: undefined }])],
    ['missing preferences relation', page([{ ...booking('first'), time_slots: undefined }])],
    ['missing confirmation relation', page([{ ...booking('first'), confirmation: undefined }])],
    [
      'missing assigned slot relation',
      page([
        {
          ...booking('first'),
          confirmation: { documentId: 'confirmation', confirmation_sent: false },
        },
      ]),
    ],
    [
      'invalid confirmation flag',
      page([
        {
          ...booking('first'),
          confirmation: {
            documentId: 'confirmation',
            confirmation_sent: 'true',
            assigned_time_slot: null,
            assigned_team: null,
          },
        },
      ]),
    ],
    [
      'invalid slot start',
      page([{ ...booking('first'), time_slots: [{ ...slot, start: 'invalid' }] }]),
    ],
    ['invalid slot end', page([{ ...booking('first'), time_slots: [{ ...slot, end: null }] }])],
    [
      'invalid pagination size',
      { data: [], meta: { pagination: { page: 1, pageSize: 0, pageCount: 0, total: 0 } } },
    ],
    [
      'inconsistent pagination count',
      { data: [], meta: { pagination: { page: 1, pageSize: 1, pageCount: 0, total: 1 } } },
    ],
    ['incomplete collection', page([])],
    [
      'duplicate documents',
      {
        data: [booking('first'), booking('first')],
        meta: { pagination: { page: 1, pageSize: 2, pageCount: 1, total: 2 } },
      },
    ],
  ])('Load_%s_Expect_MalformedDataNotPresentedAsSuccess', async (_, response) => {
    // Arrange
    const event = request('private-jwt', [
      json(user),
      json(response),
      json({ data: configuration }),
    ]);
    // Act
    const result = await load(event);
    // Assert
    expect(result).toMatchObject({
      bookings: [],
      config: businessConfig,
      bookingsError: expect.any(String),
      configError: null,
    });
    expect(event.fetch).toHaveBeenCalledTimes(3);
  });

  it('Load_MetadataChangesBetweenPages_Expect_VisibleFailureWithoutPartialCollection', async () => {
    // Arrange
    const event = request('private-jwt', [
      json(user),
      json(page([booking('first')], 1, 2)),
      json(page([booking('second')], 2, 3)),
      json({ data: configuration }),
    ]);
    // Act
    const result = await load(event);
    // Assert
    expect(result).toMatchObject({
      bookings: [],
      config: businessConfig,
      bookingsError: expect.any(String),
      configError: null,
    });
    expect(event.fetch).toHaveBeenCalledTimes(4);
  });

  it('Load_IncompleteBookingWithUnassignedConfirmation_Expect_FieldsPreservedForCompletionRules', async () => {
    // Arrange
    const incomplete = {
      ...booking('first'),
      location: { street: '', house_number: null, zip_code: '', place: '' },
      children: [{ id: 3, name: 'Alex', identification_trait: null, speech: '' }],
      confirmation: {
        id: 71,
        documentId: 'confirmation',
        assigned_time_slot: null,
        assigned_team: null,
        confirmation_sent: false,
      },
    };
    const event = request('private-jwt', [
      json(user),
      json(page([incomplete])),
      json({ data: configuration }),
    ]);
    // Act
    const result = await load(event);
    // Assert
    expect(result).toMatchObject({
      bookingsError: null,
      bookings: [
        {
          ...incomplete,
          id: 'first',
          time_slots: [{ ...slot, id: slot.documentId }],
          confirmation: { ...incomplete.confirmation, id: 'confirmation' },
        },
      ],
    });
  });

  it('Load_IndependentRequests_Expect_SeparateRequestOwnedBookingData', async () => {
    // Arrange
    const first = request('first-jwt', [
      json(user),
      json(page([booking('first')])),
      json({ data: configuration }),
    ]);
    const second = request('second-jwt', [
      json(user),
      json(page([booking('second')])),
      json({ data: configuration }),
    ]);
    // Act
    const [one, two] = await Promise.all([load(first), load(second)]);
    // Assert
    expect(one?.bookings[0].documentId).toBe('first');
    expect(two?.bookings[0].documentId).toBe('second');
    expect(one?.bookings).not.toBe(two?.bookings);
    const secondSnapshot = structuredClone(two);

    // Act
    one!.bookings[0].contact_person.first_name = 'Changed';
    one!.bookings[0].time_slots![0].start = '2026-12-07T18:00:00Z';
    one!.config!.max_time_slots = 3;

    // Assert
    expect(two).toEqual(secondSnapshot);
  });

  it('Load_RefreshedSession_Expect_AllProtectedDataUsesRenewedVerifiedJwt', async () => {
    // Arrange
    const now_ms = Date.UTC(2026, 10, 15);
    vi.spyOn(Date, 'now').mockReturnValue(now_ms);
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const renewedJwt = `native.${Buffer.from(JSON.stringify({ exp: now_ms / 1000 + 600 })).toString('base64url')}.access`;
    const renewedRefresh = `native.${Buffer.from(JSON.stringify({ exp: now_ms / 1000 + 86400 })).toString('base64url')}.refresh`;
    const event = request('expired-access', [
      json({}, 401),
      json({ jwt: renewedJwt, refreshToken: renewedRefresh }),
      json(user),
      json({
        data: [
          { current: true, deviceId: 'current-login', loginAt: new Date(now_ms).toISOString() },
        ],
      }),
      json(page([booking('first')], 1, 2)),
      json(page([booking('second')], 2, 2)),
      json({ data: configuration }),
    ]);
    event.cookies.set('auth_refresh', 'incoming-refresh', { path: '/' });
    // Act
    const result = await load(event);
    // Assert
    expect(result?.bookingsError).toBeNull();
    expect(result?.bookings).toHaveLength(2);
    const dataCalls = vi.mocked(event.fetch).mock.calls.slice(4);
    expect(dataCalls).toHaveLength(4);
    for (const [, options] of dataCalls) {
      expect(new Headers(options?.headers).get('Authorization')).toBe(`Bearer ${renewedJwt}`);
    }
    for (const credential of ['expired-access', 'incoming-refresh', renewedJwt, renewedRefresh]) {
      expect(JSON.stringify(result)).not.toContain(credential);
    }
  });
});

describe('shared admin layout data', () => {
  it('Load_AuthenticatedChildren_Expect_OneSharedCollectionAndConfigWithIndependentAuthorization', async () => {
    // Arrange
    const publicBookingBaseUrl = 'https://booking.example.org/visits/';
    const event = request('private-jwt', [
      json(user),
      json(page([booking('shared')])),
      json({
        data: {
          ...configuration,
          final_deadline: 'invalid',
          api_token: 'private-config',
          external_frontend_url: publicBookingBaseUrl,
        },
      }),
    ]);
    const shared = await load(event);
    const parentData = vi.fn().mockResolvedValue(shared);
    // Act
    const [overview, assignment, email] = await Promise.all([
      overviewLoad({ ...event, parent: parentData } as Parameters<typeof overviewLoad>[0]),
      assignmentLoad({ ...event, parent: parentData } as Parameters<typeof assignmentLoad>[0]),
      emailLoad({ ...event, parent: parentData } as Parameters<typeof emailLoad>[0]),
    ]);
    // Assert
    expect(shared).toMatchObject({
      user,
      bookings: [{ documentId: 'shared' }],
      bookingsError: null,
      config: { ...businessConfig, external_frontend_url: publicBookingBaseUrl },
      configError: null,
    });
    expect(overview).toEqual({ timeSlots: [], inventoryError: null });
    expect(assignment).toEqual({ timeSlots: [], error: null, teams: [], teamsError: null });
    expect(email).toEqual({
      userId: user.id,
      config: shared?.config,
      focusBookingId: null,
      bookingFocusError: null,
    });
    expect(parentData).toHaveBeenCalledTimes(3);
    const paths = vi.mocked(event.fetch).mock.calls.map(([url]) => new URL(String(url)).pathname);
    expect(paths.filter((path) => path === '/api/users/me')).toHaveLength(1);
    expect(paths.filter((path) => path === '/api/bookings')).toHaveLength(1);
    expect(paths.filter((path) => path === '/api/config')).toHaveLength(1);
    expect(paths.filter((path) => path === '/api/teams')).toHaveLength(2);
    expect(JSON.stringify([shared, overview, assignment, email])).not.toMatch(
      /private-jwt|private-config|api_token|internalApiBaseUrl/,
    );
  });

  it.each(['bookings', 'config'] as const)(
    'Load_%sFailure_Expect_DistinctSafeErrorAndHealthyResourceRetained',
    async (resource) => {
      // Arrange
      const event = request('private-jwt', [
        json(user),
        resource === 'bookings' ? new Error('private-jwt') : json(page([booking('healthy')])),
        resource === 'config' ? new Error('private-jwt') : json({ data: configuration }),
      ]);
      // Act
      const result = await load(event);
      // Assert
      expect(result).toMatchObject({
        bookings: resource === 'bookings' ? [] : [{ documentId: 'healthy' }],
        bookingsError:
          resource === 'bookings'
            ? 'Buchungen konnten nicht geladen werden. Bitte versuche es erneut.'
            : null,
        config: resource === 'config' ? null : businessConfig,
        configError:
          resource === 'config'
            ? 'Konfiguration konnte nicht geladen werden. Bitte versuche es erneut.'
            : null,
      });
      expect(JSON.stringify(result)).not.toContain('private-jwt');
      expect(event.fetch).toHaveBeenCalledTimes(3);
    },
  );

  it.each(['overview', 'assignment', 'email'])(
    'Load_Unauthorized%sChild_Expect_NoParentOrProtectedReads',
    async (page) => {
      // Arrange
      const event = request(undefined, []);
      const parent = vi.fn();
      // Act
      const childEvent = { ...event, parent };
      const result =
        page === 'overview'
          ? overviewLoad(childEvent as Parameters<typeof overviewLoad>[0])
          : page === 'assignment'
            ? assignmentLoad(childEvent as Parameters<typeof assignmentLoad>[0])
            : emailLoad(childEvent as Parameters<typeof emailLoad>[0]);
      // Assert
      await expect(result).rejects.toMatchObject({ status: 303, location: '/admin/login' });
      expect(parent).not.toHaveBeenCalled();
      expect(event.fetch).not.toHaveBeenCalled();
    },
  );
});
