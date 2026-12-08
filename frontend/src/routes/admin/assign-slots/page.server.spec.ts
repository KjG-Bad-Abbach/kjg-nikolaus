import type { Cookies } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as serverConfig from '$lib/server/config';
import * as assignmentPage from './+page.server';
import { load as layoutLoad } from '../+layout.server';

const { load } = assignmentPage;

const origin = 'http://assignment-api.test';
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
  start: '2026-12-05T23:45:00Z',
  end: '2026-12-06T00:15:00Z',
  max_bookings: 3,
  available_reservations: -1,
};

function booking(documentId: string): Record<string, unknown> {
  return {
    id: 42,
    documentId,
    contact_person: { first_name: 'Alex', last_name: 'Example', email: 'alex@example.com' },
    location: null,
    children: [],
    time_slots: [slot],
    confirmation: {
      id: 88,
      documentId: `confirmation-${documentId}`,
      confirmation_sent: true,
      assigned_time_slot: slot,
      assigned_team: null,
    },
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
  const event = {
    cookies: {
      get: (name: string) => jar.get(name),
      set: (name: string, value: string) => jar.set(name, value),
      delete: (name: string) => jar.delete(name),
    } as unknown as Cookies,
    locals: {},
    url: new URL('http://frontend.test/admin/assign-slots'),
    fetch: vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      if (new URL(String(input)).pathname === '/api/teams' && !options?.method) {
        return Response.json(page([], 1, 0));
      }
      const response = responses.shift();
      if (response instanceof Error) throw response;
      if (!response) throw new Error('Unexpected protected request');
      return response;
    }),
  } as unknown as Parameters<typeof load>[0];
  let parentData: ReturnType<typeof layoutLoad>;
  event.parent = vi.fn(
    () => (parentData ??= layoutLoad(event as unknown as Parameters<typeof layoutLoad>[0])),
  ) as unknown as typeof event.parent;
  return event;
}

async function loadPage(
  event: Parameters<typeof load>[0],
): Promise<
  Awaited<ReturnType<typeof event.parent>> & NonNullable<Awaited<ReturnType<typeof load>>>
> {
  const data = await load(event);
  return { ...(await event.parent()), ...data };
}

beforeEach(() => {
  vi.spyOn(serverConfig, 'getServerApiConfig').mockReturnValue({
    internalApiBaseUrl: origin,
    externalApiToken: 'public-secret',
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('assignment server load', () => {
  it.each(['inventory', 'preferences', 'assigned'] as const)(
    'Load_NonpositiveDurationIn%s_Expect_CorrectionAndReloadGuidanceWithoutPartialResourceOrUpstreamDetails',
    async (source) => {
      // Arrange
      const invalidSlot = { ...slot, end: slot.start, private: 'private-jwt public-secret' };
      const loadedBooking = booking('first');
      if (source === 'preferences') loadedBooking.time_slots = [invalidSlot];
      if (source === 'assigned') {
        loadedBooking.confirmation = {
          ...(loadedBooking.confirmation as Record<string, unknown>),
          assigned_time_slot: invalidSlot,
        };
      }
      const event = request('private-jwt', [
        Response.json(user),
        Response.json(page([loadedBooking])),
        Response.json({ data: configuration }),
        Response.json(page([source === 'inventory' ? invalidSlot : slot])),
      ]);

      // Act
      const result = await loadPage(event);

      // Assert
      const message =
        source === 'inventory' ? ('error' in result ? result.error : null) : result.bookingsError;
      expect(message).toMatch(/Ende.*Beginn/);
      expect(message).toMatch(/korrigier/i);
      expect(message).toMatch(/neu/);
      expect(result).toMatchObject({ [source === 'inventory' ? 'timeSlots' : 'bookings']: [] });
      expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret/);
    },
  );

  it.each(['teams', 'slots'] as const)(
    'Load_%sReadFailure_Expect_HealthyResourceRetainedAndDistinctSafeError',
    async (resource) => {
      // Arrange
      const team = { documentId: 'team-a', name: 'North', date: '2026-12-07' };
      const event = request('private-jwt', [
        Response.json(user),
        Response.json(page([booking('first')])),
        Response.json({ data: configuration }),
        resource === 'slots' ? Response.json({}, { status: 503 }) : Response.json(page([slot])),
      ]);
      const original = event.fetch;
      event.fetch = vi.fn(async (input, options) => {
        if (new URL(String(input)).pathname === '/api/teams') {
          return resource === 'teams'
            ? Response.json({ error: 'private-jwt' }, { status: 503 })
            : Response.json(page([team]));
        }
        return original(input, options);
      });
      // Act
      const result = await loadPage(event);
      // Assert
      expect(result).toMatchObject({
        teams: resource === 'teams' ? null : [team],
        teamsError: resource === 'teams' ? expect.any(String) : null,
        timeSlots: resource === 'slots' ? [] : [{ ...slot, id: slot.documentId }],
        error: resource === 'slots' ? expect.any(String) : null,
      });
      expect(result.bookings[0].documentId).toBe('first');
      expect(result.bookingsError).toBeNull();
      expect(JSON.stringify(result)).not.toContain('private-jwt');
    },
  );

  it.each(['missing', 'invalid', 'nonadmin'])(
    'Load_%sAuthentication_Expect_RedirectWithoutProtectedReads',
    async (state) => {
      // Arrange
      const responses =
        state === 'missing'
          ? []
          : [
              Response.json(
                state === 'invalid'
                  ? {}
                  : { ...user, role: { ...user.role, type: 'authenticated' } },
                { status: state === 'invalid' ? 401 : 200 },
              ),
            ];
      const event = request(state === 'missing' ? undefined : 'untrusted', responses);
      // Act
      const result = load(event);
      // Assert
      await expect(result).rejects.toMatchObject({ status: 303, location: '/admin/login' });
      expect(vi.mocked(event.fetch).mock.calls.map(([url]) => String(url))).toEqual(
        state === 'missing' ? [] : [`${origin}/api/users/me?populate=role`],
      );
      expect(event.parent).not.toHaveBeenCalled();
    },
  );

  it('Load_LaterPages_Expect_NormalizedRelationsCompleteSortedRawInventoryAndSanitizedConfig', async () => {
    // Arrange
    const earlier = { ...slot, documentId: 'earlier', start: '2026-12-06T00:30:00+02:00' };
    const tied = { ...slot, documentId: 'a-tied' };
    const publicBase = `https://booking.example.test/${'familyvisits'.repeat(6)}`;
    const savedBooking = (documentId: string): Record<string, unknown> => {
      const entry = booking(documentId);
      return {
        ...entry,
        confirmation: {
          ...(entry.confirmation as Record<string, unknown>),
          assigned_time_slot_overwrite: null,
        },
      };
    };
    const event = request('private-jwt', [
      Response.json(user),
      Response.json(page([savedBooking('first')], 1, 2)),
      Response.json(page([savedBooking('later')], 2, 2)),
      Response.json({
        data: {
          ...configuration,
          external_frontend_url: publicBase,
          api_token: 'public-secret',
          email_template: 'private-template',
        },
      }),
      Response.json(page([slot], 1, 3)),
      Response.json(page([earlier], 2, 3)),
      Response.json(page([tied], 3, 3)),
    ]);
    // Act
    const result = await loadPage(event);
    // Assert
    expect(result).toMatchObject({
      error: null,
      config: { ...configuration, external_frontend_url: publicBase },
      bookings: ['first', 'later'].map((documentId) => ({
        id: documentId,
        documentId,
        time_slots: [{ id: slot.documentId }],
        confirmation: {
          id: `confirmation-${documentId}`,
          assigned_time_slot: {
            id: slot.documentId,
            documentId: slot.documentId,
            start: slot.start,
          },
          assigned_time_slot_overwrite: null,
          confirmation_sent: true,
        },
      })),
    });
    expect(result?.timeSlots).toEqual(
      [earlier, slot, tied].map((value) => ({ ...value, id: value.documentId })),
    );
    expect(JSON.stringify(result)).not.toMatch(
      /private-jwt|public-secret|api_token|private-template|label/,
    );
    const calls = vi.mocked(event.fetch).mock.calls;
    expect(calls).toHaveLength(8);
    for (const [url, options] of calls) {
      expect(new URL(String(url)).origin).toBe(origin);
      expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
      expect(options).toMatchObject({ credentials: 'omit', cache: 'no-store', redirect: 'error' });
    }
    const bookingsQuery = new URL(String(calls[2][0])).searchParams;
    expect(bookingsQuery.get('pagination[page]')).toBe('2');
    expect(bookingsQuery.get('pagination[pageSize]')).toBe('1');
    expect(bookingsQuery.get('populate[contact_person]')).toBe('true');
    expect(bookingsQuery.get('populate[location]')).toBe('true');
    expect(bookingsQuery.get('populate[children]')).toBe('true');
    expect(bookingsQuery.get('populate[time_slots]')).toBe('true');
    expect(bookingsQuery.get('populate[confirmation][populate][assigned_time_slot]')).toBe('true');
    const inventoryQuery = new URL(String(calls[6][0])).searchParams;
    expect(inventoryQuery.get('pagination[page]')).toBe('3');
    expect(inventoryQuery.get('pagination[pageSize]')).toBe('1');
    expect(inventoryQuery.get('sort')).toBe('documentId:asc');
    expect(String(calls[3][0])).toBe(
      `${origin}/api/config?fields[0]=max_time_slots&fields[1]=route_planning_deadline&fields[2]=final_deadline&fields[3]=confirmation_email_subject_template&fields[4]=confirmation_email_body_template&fields[5]=time_zone&fields[6]=registration_start`,
    );
  });

  it('Load_EmptyCollections_Expect_SuccessfulEmptyState', async () => {
    // Arrange
    const event = request('private-jwt', [
      Response.json(user),
      Response.json(page([], 1, 0)),
      Response.json({ data: configuration }),
      Response.json(page([], 1, 0)),
    ]);
    // Act
    const result = await loadPage(event);
    // Assert
    expect(result).toEqual({
      user,
      logoutUnconfirmed: false,
      bookings: [],
      bookingsError: null,
      config: businessConfig,
      configError: null,
      timeSlots: [],
      error: null,
      teams: [],
      teamsError: null,
    });
  });

  it.each([
    ['rejection', [Response.json({ error: 'private-jwt' }, { status: 500 })]],
    ['network', [new Error('private-jwt')]],
    ['malformed JSON', [new Response('{private-jwt')]],
    ['missing metadata', [Response.json({ data: [slot] })]],
    ['missing identity', [Response.json(page([{ ...slot, documentId: undefined }]))]],
    ['invalid start', [Response.json(page([{ ...slot, start: 'invalid' }]))]],
    ['invalid end', [Response.json(page([{ ...slot, end: null }]))]],
    ['incomplete collection', [Response.json(page([]))]],
    ['duplicate pages', [Response.json(page([slot], 1, 2)), Response.json(page([slot], 2, 2))]],
    ['changing pages', [Response.json(page([slot], 1, 2)), Response.json(page([slot], 2, 3))]],
    ['wrong page', [Response.json(page([slot], 2))]],
    ['later page failure', [Response.json(page([slot], 1, 2)), Response.json({}, { status: 500 })]],
  ] as const)('Load_Inventory%s_Expect_SafeFailureWithoutPartialData', async (_, responses) => {
    // Arrange
    const event = request('private-jwt', [
      Response.json(user),
      Response.json(page([booking('first')])),
      Response.json({ data: configuration }),
      ...responses,
    ]);
    // Act
    const result = await loadPage(event);
    // Assert
    expect(result).toMatchObject({
      bookings: [{ documentId: 'first' }],
      bookingsError: null,
      timeSlots: [],
      config: businessConfig,
      configError: null,
      error: 'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.',
    });
  });

  it.each(['503', 'disconnect'] as const)(
    'Load_InventoryLaterPage%s_Expect_SafeFailureWithoutPartialDataAndFreshReload',
    async (outcome) => {
      // Arrange
      const laterSlot = {
        ...slot,
        documentId: 'later-slot',
        start: '2026-12-06T01:00:00Z',
        end: '2026-12-06T01:30:00Z',
      };
      const parentResponses = () => [
        Response.json(user),
        Response.json(page([booking('first')])),
        Response.json({ data: configuration }),
        Response.json(page([slot], 1, 2)),
      ];
      const failedEvent = request('private-jwt', [
        ...parentResponses(),
        outcome === '503'
          ? Response.json({ error: 'private-jwt upstream details' }, { status: 503 })
          : new Error('private-jwt upstream details'),
      ]);
      const freshEvent = request('private-jwt', [
        ...parentResponses(),
        Response.json(page([laterSlot], 2, 2)),
      ]);

      // Act
      const failure = await loadPage(failedEvent);

      // Assert
      const healthyResources = {
        bookings: [{ documentId: 'first' }],
        bookingsError: null,
        config: businessConfig,
        configError: null,
      };
      expect(failure).toMatchObject({
        ...healthyResources,
        timeSlots: [],
        error: 'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.',
      });
      expect(JSON.stringify(failure)).not.toMatch(/private-jwt|upstream details/);

      // Act
      const recovered = await loadPage(freshEvent);

      // Assert
      expect(recovered).toMatchObject({ ...healthyResources, error: null });
      expect('timeSlots' in recovered && recovered.timeSlots).toEqual(
        [slot, laterSlot].map((value) => ({ ...value, id: value.documentId })),
      );
      for (const event of [failedEvent, freshEvent]) {
        const reads = vi
          .mocked(event.fetch)
          .mock.calls.map(([url]) => new URL(String(url)))
          .filter(({ pathname }) => pathname === '/api/time-slots');
        expect(reads.map(({ searchParams }) => searchParams.get('pagination[page]'))).toEqual([
          '1',
          '2',
        ]);
      }
    },
  );

  it.each(['bookings', 'config'])(
    'Load_%sFailure_Expect_IndependentInventoryWithInheritedResourceError',
    async (resource) => {
      // Arrange
      const event = request('private-jwt', [
        Response.json(user),
        ...(resource === 'config' ? [Response.json(page([booking('first')]))] : []),
        Response.json({}, { status: 500 }),
        ...(resource === 'bookings' ? [Response.json({ data: configuration })] : []),
        Response.json(page([slot])),
      ]);
      // Act
      const result = await loadPage(event);
      // Assert
      expect(result).toMatchObject({
        bookings: resource === 'bookings' ? [] : [{ documentId: 'first' }],
        bookingsError: resource === 'bookings' ? expect.any(String) : null,
        timeSlots: [{ ...slot, id: slot.documentId }],
        config: resource === 'config' ? null : businessConfig,
        configError: resource === 'config' ? expect.any(String) : null,
        error: null,
      });
    },
  );

  it('Load_IndependentRequests_Expect_RequestOwnedBookingsAssignmentsAndInventory', async () => {
    // Arrange
    const events = ['first', 'second'].map((id) =>
      request(`${id}-jwt`, [
        Response.json(user),
        Response.json(page([booking(id)])),
        Response.json({ data: configuration }),
        Response.json(page([slot])),
      ]),
    );
    // Act
    const [first, second] = await Promise.all(events.map((event) => loadPage(event)));
    // Assert
    expect(first?.bookings[0].id).toBe('first');
    expect(second?.bookings[0].id).toBe('second');
    expect(first?.bookings).not.toBe(second?.bookings);
    expect(first?.timeSlots).not.toBe(second?.timeSlots);
    const secondSnapshot = structuredClone(second);

    // Act
    first!.bookings[0].contact_person.first_name = 'Changed';
    first!.bookings[0].confirmation!.assigned_time_slot = null;
    first!.timeSlots[0].start = '2026-12-07T18:00:00Z';
    first!.config!.max_time_slots = 3;

    // Assert
    expect(second).toEqual(secondSnapshot);
  });
});

const team = { documentId: 'team-a', name: 'North', date: '2026-12-06' };
const teamActions: {
  action: 'createTeam' | 'renameTeam' | 'deleteTeam';
  method: string;
  fields: Record<string, string>;
  path: string;
  data: unknown;
}[] = [
  {
    action: 'createTeam',
    method: 'POST',
    fields: { name: ' North ', date: team.date },
    path: '/api/teams',
    data: { name: 'North', date: team.date },
  },
  {
    action: 'renameTeam',
    method: 'PUT',
    fields: { teamId: team.documentId, name: ' North ' },
    path: '/api/teams/team-a',
    data: { name: 'North' },
  },
  {
    action: 'deleteTeam',
    method: 'DELETE',
    fields: { teamId: team.documentId },
    path: '/api/teams/team-a',
    data: null,
  },
];

describe('team server actions', () => {
  it.each(teamActions)(
    '$action ValidIntent_Expect_AuthenticatedFixedBackendURLAndSanitizedAcknowledgment',
    async ({ action, method, fields, path, data }) => {
      // Arrange
      const event = actionRequest(
        'private-jwt',
        [
          Response.json(user),
          action === 'deleteTeam'
            ? new Response(null, { status: 204 })
            : Response.json(
                {
                  data: { ...team, id: 42, secret: 'public-secret' },
                  meta: { secret: 'private-jwt' },
                },
                { status: action === 'createTeam' ? 201 : 200 },
              ),
        ],
        fields,
      );
      // Act
      const result = await assignmentPage.actions[action](event);
      // Assert
      expect(result).toEqual(
        action === 'deleteTeam' ? { deletedTeamId: team.documentId } : { team },
      );
      expect(event.fetch).toHaveBeenCalledTimes(2);
      const [input, options] = vi.mocked(event.fetch).mock.calls[1];
      expect(input).toBe(`${origin}${path}`);
      expect(options).toMatchObject({
        method,
        cache: 'no-store',
        redirect: 'error',
        credentials: 'omit',
      });
      expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
      expect(options?.body).toBe(data === null ? undefined : JSON.stringify({ data }));
      expect(JSON.stringify(result)).not.toMatch(/secret|private-jwt/);
    },
  );

  it.each(
    teamActions.flatMap(({ action, fields }) =>
      ['missing', 'invalid', 'nonadmin'].map((state) => ({ action, fields, state })),
    ),
  )('$action $state Identity_Expect_FailureBeforeParsing', async ({ action, fields, state }) => {
    // Arrange
    const event = actionRequest(
      state === 'missing' ? undefined : 'untrusted',
      state === 'missing'
        ? []
        : [
            Response.json(
              state === 'invalid' ? {} : { ...user, role: { ...user.role, type: 'authenticated' } },
              { status: state === 'invalid' ? 401 : 200 },
            ),
          ],
      fields,
    );
    vi.mocked(event.request.formData).mockRejectedValue(new Error('Do not parse'));
    // Act
    const result = await assignmentPage.actions[action](event);
    // Assert
    expect(result).toMatchObject({
      status: state === 'nonadmin' ? 403 : 401,
      data: { error: expect.any(String) },
    });
    expect(event.request.formData).not.toHaveBeenCalled();
    expect(event.fetch).toHaveBeenCalledTimes(state === 'missing' ? 0 : 1);
  });

  it.each([
    ['createTeam', { name: ' ', date: team.date }],
    ['createTeam', { name: 'North', date: '2026-02-30' }],
    ['createTeam', { name: 'North', date: '2026-12-06T00:00:00Z' }],
    ['createTeam', { name: new Blob(['North']), date: team.date }],
    ['renameTeam', { teamId: team.documentId, name: 'North', date: team.date }],
    ['renameTeam', { teamId: '', name: 'North' }],
    ['deleteTeam', { teamId: team.documentId, name: 'North' }],
    ['deleteTeam', { teamId: new Blob(['team-a']) }],
  ] satisfies [
    keyof Pick<typeof assignmentPage.actions, 'createTeam' | 'renameTeam' | 'deleteTeam'>,
    Record<string, string | Blob>,
  ][])('%s_InvalidIntent%j_Expect_NoBackendWrite', async (action, fields) => {
    // Arrange
    const event = actionRequest('private-jwt', [Response.json(user)], fields);
    // Act
    const result = await assignmentPage.actions[action](event);
    // Assert
    expect(result).toMatchObject({ status: 400, data: { error: expect.any(String) } });
    expect(event.fetch).toHaveBeenCalledTimes(1);
  });

  it.each(
    teamActions.flatMap(({ action, fields }) =>
      [400, 401, 403, 404, 500].map((status) => ({ action, fields, status })),
    ),
  )('$action Upstream$status Expect_SafeActionableFailure', async ({ action, fields, status }) => {
    // Arrange
    const event = actionRequest(
      'private-jwt',
      [Response.json(user), Response.json({ error: 'private-jwt public-secret' }, { status })],
      fields,
    );
    // Act
    const result = await assignmentPage.actions[action](event);
    // Assert
    expect(result).toMatchObject({
      status: [401, 403, 404].includes(status) ? status : 502,
      data: { error: expect.any(String) },
    });
    expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret/);
    expect(event.fetch).toHaveBeenCalledTimes(2);
  });

  it('RenameTeam_Upstream503Then200_Expect_TranslatedFailureIdenticalWriteAndCanonicalAcknowledgment', async () => {
    // Arrange
    const fields = { teamId: team.documentId, name: ' New name ' };
    const first = actionRequest(
      'private-jwt',
      [Response.json(user), Response.json({ error: 'private-jwt' }, { status: 503 })],
      fields,
    );
    const canonical = { ...team, name: 'Canonical name' };
    const retry = actionRequest(
      'private-jwt',
      [Response.json(user), Response.json({ data: { ...canonical, id: 42, private: 'secret' } })],
      fields,
    );

    // Act
    const rejected = await assignmentPage.actions.renameTeam(first);
    const accepted = await assignmentPage.actions.renameTeam(retry);

    // Assert
    expect(rejected).toEqual({
      status: 502,
      data: {
        error:
          'Die Teamänderung konnte nicht gespeichert werden. Versuche es erneut oder verwirf die Änderung.',
      },
    });
    expect(accepted).toEqual({ team: canonical });
    for (const event of [first, retry]) {
      expect(event.fetch).toHaveBeenCalledTimes(2);
      expect(event.fetch).toHaveBeenNthCalledWith(
        2,
        `${origin}/api/teams/${team.documentId}`,
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify({ data: { name: 'New name' } }),
        }),
      );
    }
  });

  it.each([
    ['createTeam', { name: team.name, date: team.date }, { ...team, date: '2026-12-07' }],
    [
      'renameTeam',
      { teamId: team.documentId, name: team.name },
      { ...team, documentId: 'wrong-team' },
    ],
    ['renameTeam', { teamId: team.documentId, name: team.name }, { ...team, name: '' }],
    ['renameTeam', { teamId: team.documentId, name: team.name }, { ...team, date: '2026-02-30' }],
    ['deleteTeam', { teamId: team.documentId }, team],
  ] satisfies [
    keyof Pick<typeof assignmentPage.actions, 'createTeam' | 'renameTeam' | 'deleteTeam'>,
    Record<string, string>,
    unknown,
  ][])('%s_InvalidAcknowledgment_Expect_UnsavedFailure', async (action, fields, saved) => {
    // Arrange
    const event = actionRequest(
      'private-jwt',
      [Response.json(user), Response.json({ data: saved })],
      fields,
    );
    // Act
    const result = await assignmentPage.actions[action](event);
    // Assert
    expect(result).toMatchObject({ status: 502, data: { error: expect.any(String) } });
  });
});

const assignmentFields = { bookingId: 'booking-document', timeSlotId: slot.documentId };
const assignedSlot = { documentId: slot.documentId, start: slot.start, end: slot.end };
const appointmentTimestamp = '2026-12-06T18:30:00.000Z';
const saveError =
  'Die Zuweisung konnte nicht gespeichert werden. Versuche es erneut oder wähle einen anderen Zeitslot.';

function assignmentResponse(
  timeSlotId: string | null,
  confirmationSent: boolean,
): { data: Record<string, unknown>; meta: { private: string } } {
  return {
    data: {
      id: 88,
      documentId: 'persisted-confirmation',
      assigned_time_slot:
        timeSlotId === null ? null : { ...slot, documentId: timeSlotId, jwt: 'private-jwt' },
      assigned_team: null,
      assigned_time_slot_overwrite: timeSlotId === null ? null : appointmentTimestamp,
      confirmation_sent: confirmationSent,
      additional_hint_text: 'Retained hint',
      jwt: 'private-jwt',
    },
    meta: { private: 'public-secret' },
  };
}

function actionRequest(
  token: string | undefined,
  responses: (Response | Error)[],
  fields: Record<string, string | Blob>,
): ReturnType<typeof request> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return {
    ...request(token, responses),
    request: { formData: vi.fn().mockResolvedValue(form) },
  } as unknown as ReturnType<typeof request>;
}

describe('assignment server action', () => {
  it.each([
    [slot.start, false],
    ['2026-12-05T23:44:59.999Z', false],
    ['2026-12-06T00:45:00+01:00', false],
    ['2026-12-05T23:15:00-01:00', true],
  ] as const)(
    'SaveAssignment_SavedSlotEnd%s_Expect_RejectNonpositiveDurationWithoutFalseAcknowledgmentOrTimestampRewrite',
    async (end, valid) => {
      // Arrange
      const response = assignmentResponse(slot.documentId, false);
      response.data.assigned_time_slot = { ...slot, end, jwt: 'private-jwt public-secret' };
      const event = actionRequest(
        'private-jwt',
        [Response.json(user), Response.json(response)],
        assignmentFields,
      );

      // Act
      const result = await assignmentPage.actions.saveAssignment(event);

      // Assert
      if (valid) {
        expect(result).toMatchObject({
          assignment: {
            assigned_time_slot: { documentId: slot.documentId, start: slot.start, end },
          },
        });
      } else {
        expect(result).toMatchObject({
          status: 502,
          data: { error: expect.stringMatching(/Ende.*Beginn/) },
        });
        expect(result).not.toHaveProperty('assignment');
        expect(JSON.stringify(result)).toMatch(/korrigier/i);
        expect(JSON.stringify(result)).toMatch(/neu/);
      }
      expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret/);
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([undefined, false, true])(
    'SaveAssignment_CapacityOverride%j_Expect_ExplicitRequestOnlyBooleanAndSanitizedAcknowledgment',
    async (allowCapacityOverride) => {
      // Arrange
      const response = assignmentResponse(slot.documentId, false);
      response.data.allow_capacity_override = true;
      const event = actionRequest(
        'private-jwt',
        [Response.json(user), Response.json(response, { status: 201 })],
        {
          ...assignmentFields,
          ...(allowCapacityOverride === undefined
            ? {}
            : { allow_capacity_override: JSON.stringify(allowCapacityOverride) }),
        },
      );

      // Act
      const result = await assignmentPage.actions.saveAssignment(event);

      // Assert
      expect(result).toEqual({
        assignment: {
          documentId: 'persisted-confirmation',
          bookingId: assignmentFields.bookingId,
          assigned_time_slot: assignedSlot,
          assigned_team: null,
          assigned_time_slot_overwrite: appointmentTimestamp,
          assigned_visit_duration_ms: null,
          additional_hint_text: 'Retained hint',
          confirmationSent: false,
        },
      });
      expect(vi.mocked(event.fetch).mock.calls[1][1]?.body).toBe(
        JSON.stringify({
          data: {
            booking: assignmentFields.bookingId,
            assigned_time_slot: slot.documentId,
            ...(allowCapacityOverride === undefined
              ? {}
              : { allow_capacity_override: allowCapacityOverride }),
          },
        }),
      );
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([true, false])(
    'SaveAssignment_RowTeamAndAppointmentMatching%s_Expect_AtomicPatchAndVerifiedMembership',
    async (matching) => {
      // Arrange
      const team = { documentId: 'team-a', name: 'North', date: '2026-12-07' };
      const offsetTimestamp = '2026-12-06T19:30:00+01:00';
      const response = assignmentResponse(slot.documentId, false);
      response.data.assigned_team = { ...team, private: 'private-jwt' };
      response.data.assigned_time_slot_overwrite = offsetTimestamp;
      const event = actionRequest(
        'private-jwt',
        [Response.json(user), Response.json(response, { status: 201 })],
        {
          bookingId: 'booking-document',
          timeSlotId: slot.documentId,
          teamId: matching ? `  ${team.documentId}  ` : 'different-team',
          assigned_time_slot_overwrite: JSON.stringify(offsetTimestamp),
        },
      );
      // Act
      const result = await assignmentPage.actions.saveAssignment(event);
      // Assert
      if (matching) {
        expect(result).toEqual({
          assignment: {
            bookingId: 'booking-document',
            documentId: 'persisted-confirmation',
            assigned_time_slot: assignedSlot,
            assigned_team: team,
            assigned_time_slot_overwrite: appointmentTimestamp,
            assigned_visit_duration_ms: null,
            additional_hint_text: 'Retained hint',
            confirmationSent: false,
          },
        });
      } else expect(result).toEqual({ status: 502, data: { error: saveError } });
      expect(vi.mocked(event.fetch).mock.calls[1][1]?.body).toBe(
        JSON.stringify({
          data: {
            booking: 'booking-document',
            assigned_time_slot: slot.documentId,
            assigned_team: matching ? team.documentId : 'different-team',
            assigned_time_slot_overwrite: appointmentTimestamp,
          },
        }),
      );
      expect(event.fetch).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(result)).not.toContain('private-jwt');
    },
  );

  it.each(
    (['saveAssignment', 'refreshAssignment'] as const).flatMap((action) =>
      ['missing', 'invalid', 'nonadmin', 'network'].map((state) => ({ action, state })),
    ),
  )(
    '$action_$state Authentication_Expect_DirectFailureBeforeParsingOrWriting',
    async ({ action, state }) => {
      // Arrange
      const responses =
        state === 'missing'
          ? []
          : [
              state === 'network'
                ? new Error('private-jwt')
                : Response.json(
                    state === 'invalid'
                      ? {}
                      : { ...user, role: { ...user.role, type: 'authenticated' } },
                    { status: state === 'invalid' ? 401 : 200 },
                  ),
            ];
      const event = actionRequest(state === 'missing' ? undefined : 'untrusted', responses, {
        allow_capacity_override: 'true',
      });
      event.locals.user = user;
      event.locals.jwt = 'forged-local-jwt';
      vi.mocked(event.request.formData).mockRejectedValue(new Error('Do not parse'));
      // Act
      const result = await assignmentPage.actions[action](event);
      // Assert
      expect(result).toEqual({
        status: state === 'nonadmin' ? 403 : 401,
        data: { error: 'Melde dich als Admin an und versuche die Zuweisung erneut.' },
      });
      expect(event.request.formData).not.toHaveBeenCalled();
      expect(vi.mocked(event.fetch).mock.calls.map(([url]) => String(url))).toEqual(
        state === 'missing' ? [] : [`${origin}/api/users/me?populate=role`],
      );
    },
  );

  const conditionalAssignmentCases: {
    name: string;
    fields: Record<string, string>;
    patch: Record<string, string | null>;
    confirmationSent: boolean;
    assignedTeam: typeof team | null;
    savedOverride: string | null;
    direct?: true;
  }[] = [
    {
      name: 'sent removal preserves override',
      fields: { teamId: '' },
      patch: { assigned_team: null },
      confirmationSent: true,
      assignedTeam: null,
      savedOverride: appointmentTimestamp,
    },
    {
      name: 'unsent removal accepts automatic override clearing',
      fields: { teamId: '' },
      patch: { assigned_team: null },
      confirmationSent: false,
      assignedTeam: null,
      savedOverride: null,
    },
    {
      name: 'omitted team retains membership',
      fields: { assigned_time_slot_overwrite: JSON.stringify(appointmentTimestamp) },
      patch: { assigned_time_slot_overwrite: appointmentTimestamp },
      confirmationSent: false,
      assignedTeam: team,
      savedOverride: appointmentTimestamp,
    },
    {
      name: 'team only preserves assigned slot without injecting an override',
      fields: { teamId: team.documentId },
      patch: { assigned_team: team.documentId },
      confirmationSent: false,
      assignedTeam: team,
      savedOverride: null,
    },
    {
      name: 'sent team switch preserves the saved sub-minute override',
      fields: { teamId: team.documentId },
      patch: { assigned_team: team.documentId },
      confirmationSent: true,
      assignedTeam: team,
      savedOverride: '2026-12-06T18:30:00.987Z',
    },
    {
      name: 'first slot and team assignment omits override',
      fields: { timeSlotId: slot.documentId, teamId: team.documentId },
      patch: { assigned_time_slot: slot.documentId, assigned_team: team.documentId },
      confirmationSent: false,
      assignedTeam: team,
      savedOverride: null,
    },
    {
      name: 'omitted override preserves saved sub-minute timestamp on slot and team change',
      fields: { timeSlotId: slot.documentId, teamId: team.documentId },
      patch: { assigned_time_slot: slot.documentId, assigned_team: team.documentId },
      confirmationSent: false,
      assignedTeam: team,
      savedOverride: '2026-12-06T18:30:00.987Z',
    },
    {
      name: 'unchanged override is explicitly submitted on unsent team change',
      fields: {
        teamId: team.documentId,
        assigned_time_slot_overwrite: JSON.stringify(appointmentTimestamp),
      },
      patch: { assigned_team: team.documentId, assigned_time_slot_overwrite: appointmentTimestamp },
      confirmationSent: false,
      assignedTeam: team,
      savedOverride: appointmentTimestamp,
    },
    {
      name: 'cross-row clock and slot change omit unchanged team',
      fields: {
        timeSlotId: slot.documentId,
        assigned_time_slot_overwrite: JSON.stringify(appointmentTimestamp),
      },
      patch: {
        assigned_time_slot: slot.documentId,
        assigned_time_slot_overwrite: appointmentTimestamp,
      },
      confirmationSent: false,
      assignedTeam: team,
      savedOverride: appointmentTimestamp,
    },
    {
      name: 'explicit full cleanup',
      fields: { timeSlotId: '', teamId: '', assigned_time_slot_overwrite: 'null' },
      patch: {
        assigned_time_slot: null,
        assigned_team: null,
        assigned_time_slot_overwrite: null,
      },
      confirmationSent: false,
      assignedTeam: null,
      savedOverride: null,
    },
    ...[null, appointmentTimestamp].flatMap((override) =>
      [undefined, slot.documentId].map((slotId) => ({
        name: `team removal and explicit override ${override} with slot ${slotId}`,
        fields: {
          teamId: '',
          ...(slotId === undefined ? {} : { timeSlotId: slotId }),
          assigned_time_slot_overwrite: JSON.stringify(override),
        },
        patch: {
          ...(slotId === undefined ? {} : { assigned_time_slot: slotId }),
          assigned_team: null,
          assigned_time_slot_overwrite: override,
        },
        confirmationSent: false,
        assignedTeam: null,
        savedOverride: override,
        ...(slotId === undefined ? { direct: true as const } : {}),
      })),
    ),
    {
      name: 'explicit slot removal with a retained direct appointment',
      fields: {
        timeSlotId: '',
        assigned_time_slot_overwrite: JSON.stringify(appointmentTimestamp),
      },
      patch: { assigned_time_slot: null, assigned_time_slot_overwrite: appointmentTimestamp },
      confirmationSent: false,
      assignedTeam: null,
      savedOverride: appointmentTimestamp,
      direct: true,
    },
  ];

  it.each([
    ['persisted', 1_800_000, 1_800_000, true],
    ['null', null, null, false],
    ['absent', undefined, null, true],
    ['zero', 0, undefined, false],
    ['fractional', 0.5, undefined, true],
    ['unsafe', Number.MAX_SAFE_INTEGER + 1, undefined, false],
    ['string', '1800000', undefined, true],
  ] as const)(
    'SaveAssignment_Duration%s_Expect_ValidatedDurationAndAuthoritativeSentFlag',
    async (_, duration_ms, expected_ms, sent) => {
      // Arrange
      const response = assignmentResponse(null, sent);
      response.data.assigned_time_slot_overwrite = appointmentTimestamp;
      const event = actionRequest(
        'private-jwt',
        [
          Response.json(user),
          Response.json({
            data: { ...response.data, assigned_visit_duration_ms: duration_ms },
          }),
        ],
        {
          bookingId: assignmentFields.bookingId,
          assigned_time_slot_overwrite: JSON.stringify(appointmentTimestamp),
          expectedOwnerId: String(user.id),
        },
      );

      // Act
      const result = await assignmentPage.actions.saveAssignment(event);

      // Assert
      if (expected_ms === undefined) expect(result).toMatchObject({ status: 502 });
      else
        expect(result).toMatchObject({
          assignment: { assigned_visit_duration_ms: expected_ms, confirmationSent: sent },
        });
    },
  );

  it.each(['saveAssignment', 'refreshAssignment'] as const)(
    'Assignment_%sWithChangedAccount_Expect_NoBackendBookingAccess',
    async (action) => {
      // Arrange
      const event = actionRequest('private-jwt', [Response.json(user)], {
        ...assignmentFields,
        expectedOwnerId: String(user.id + 1),
      });

      // Act
      const result = await assignmentPage.actions[action](event);

      // Assert
      expect(result).toMatchObject({
        status: 409,
        data: { error: expect.stringContaining('Konto') },
      });
      expect(event.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each(conditionalAssignmentCases)(
    'SaveAssignment_($name)_Expect_OnlyExplicitIntentAndCompleteConditionalAcknowledgment',
    async ({ fields, patch, confirmationSent, assignedTeam, savedOverride, direct }) => {
      // Arrange
      const clearedSlot = direct || patch.assigned_time_slot === null;
      const response = assignmentResponse(clearedSlot ? null : slot.documentId, confirmationSent);
      response.data.assigned_team = assignedTeam;
      response.data.assigned_time_slot_overwrite = savedOverride;
      const event = actionRequest('private-jwt', [Response.json(user), Response.json(response)], {
        bookingId: assignmentFields.bookingId,
        ...fields,
      });
      // Act
      const result = await assignmentPage.actions.saveAssignment(event);
      // Assert
      expect(result).toEqual({
        assignment: {
          documentId: 'persisted-confirmation',
          bookingId: assignmentFields.bookingId,
          assigned_time_slot: clearedSlot ? null : assignedSlot,
          assigned_team: assignedTeam,
          assigned_time_slot_overwrite: savedOverride,
          assigned_visit_duration_ms: null,
          additional_hint_text: 'Retained hint',
          confirmationSent,
        },
      });
      expect(event.fetch).toHaveBeenCalledTimes(2);
      expect(vi.mocked(event.fetch).mock.calls[1][1]?.body).toBe(
        JSON.stringify({ data: { booking: assignmentFields.bookingId, ...patch } }),
      );
    },
  );

  it.each([
    ['new assignment', slot.documentId, false],
    ['unchanged sent assignment', slot.documentId, true],
    ['unassignment', '', false],
  ] as const)(
    'SaveAssignment_%s_Expect_PrivateTransactionalUpsertAndSanitizedPersistedAcknowledgment',
    async (_, timeSlotId, confirmationSent) => {
      // Arrange
      const event = actionRequest(
        'private-jwt',
        [
          Response.json(user),
          Response.json(assignmentResponse(timeSlotId || null, confirmationSent), {
            status: timeSlotId ? 200 : 201,
          }),
        ],
        { bookingId: '  booking-document  ', timeSlotId, confirmationId: 'untrusted-confirmation' },
      );
      // Act
      const result = await assignmentPage.actions.saveAssignment(event);
      // Assert
      expect(result).toEqual({
        assignment: {
          documentId: 'persisted-confirmation',
          bookingId: 'booking-document',
          assigned_time_slot: timeSlotId ? assignedSlot : null,
          assigned_team: null,
          assigned_time_slot_overwrite: timeSlotId ? appointmentTimestamp : null,
          assigned_visit_duration_ms: null,
          additional_hint_text: 'Retained hint',
          confirmationSent,
        },
      });
      const calls = vi.mocked(event.fetch).mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[1][0]).toBe(`${origin}/api/booking-confirmations`);
      expect(calls[1][1]).toMatchObject({
        method: 'POST',
        body: JSON.stringify({
          data: {
            booking: 'booking-document',
            assigned_time_slot: timeSlotId || null,
          },
        }),
      });
      for (const [url, options] of calls) {
        expect(new URL(String(url)).origin).toBe(origin);
        expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
        expect(options).toMatchObject({
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
        });
      }
      expect(new Headers(calls[1][1]?.headers).get('Content-Type')).toBe('application/json');
      expect(JSON.stringify(result)).not.toMatch(
        /private-jwt|public-secret|untrusted-confirmation|available_reservations/,
      );
    },
  );

  const partialAssignmentCases: {
    name: string;
    fields: Record<string, string>;
    patch: Record<string, string | null>;
    savedSlot: string | null;
    savedOverride: string | null;
  }[] = [
    {
      name: 'override only',
      fields: {
        assigned_time_slot_overwrite: JSON.stringify('2026-12-06T19:30:00+01:00'),
      },
      patch: { assigned_time_slot_overwrite: appointmentTimestamp },
      savedSlot: slot.documentId,
      savedOverride: appointmentTimestamp,
    },
    {
      name: 'clear override only',
      fields: { assigned_time_slot_overwrite: 'null' },
      patch: { assigned_time_slot_overwrite: null },
      savedSlot: slot.documentId,
      savedOverride: null,
    },
    {
      name: 'override without assigned slot',
      fields: { assigned_time_slot_overwrite: JSON.stringify(appointmentTimestamp) },
      patch: { assigned_time_slot_overwrite: appointmentTimestamp },
      savedSlot: null,
      savedOverride: appointmentTimestamp,
    },
    {
      name: 'slot and override',
      fields: {
        timeSlotId: slot.documentId,
        assigned_time_slot_overwrite: JSON.stringify(appointmentTimestamp),
      },
      patch: {
        assigned_time_slot: slot.documentId,
        assigned_time_slot_overwrite: appointmentTimestamp,
      },
      savedSlot: slot.documentId,
      savedOverride: appointmentTimestamp,
    },
    {
      name: 'clear slot and override',
      fields: { timeSlotId: '', assigned_time_slot_overwrite: 'null' },
      patch: { assigned_time_slot: null, assigned_time_slot_overwrite: null },
      savedSlot: null,
      savedOverride: null,
    },
    {
      name: 'unsent reassignment explicitly clears override',
      fields: { timeSlotId: slot.documentId, assigned_time_slot_overwrite: 'null' },
      patch: { assigned_time_slot: slot.documentId, assigned_time_slot_overwrite: null },
      savedSlot: slot.documentId,
      savedOverride: null,
    },
  ];

  it.each(partialAssignmentCases)(
    'SaveAssignment_($name)_Expect_PartialCanonicalIntentAndCompleteResolvedAcknowledgment',
    async ({ fields, patch, savedSlot, savedOverride }) => {
      // Arrange
      const response = assignmentResponse(savedSlot, false);
      response.data.assigned_time_slot_overwrite =
        savedOverride === null ? null : '2026-12-06T19:30:00+01:00';
      response.data.additional_hint_text = null;
      const event = actionRequest('private-jwt', [Response.json(user), Response.json(response)], {
        bookingId: assignmentFields.bookingId,
        ...fields,
      });
      // Act
      const result = await assignmentPage.actions.saveAssignment(event);
      // Assert
      expect(result).toEqual({
        assignment: {
          bookingId: assignmentFields.bookingId,
          documentId: 'persisted-confirmation',
          assigned_time_slot: savedSlot === null ? null : assignedSlot,
          assigned_team: null,
          assigned_time_slot_overwrite: savedOverride,
          assigned_visit_duration_ms: null,
          additional_hint_text: null,
          confirmationSent: false,
        },
      });
      expect(event.fetch).toHaveBeenCalledTimes(2);
      expect(vi.mocked(event.fetch).mock.calls[1][1]?.body).toBe(
        JSON.stringify({ data: { booking: assignmentFields.bookingId, ...patch } }),
      );
    },
  );

  it('SaveAssignment_ExpiredAccess_Expect_NativeRefreshBeforeParsingAndWriteWithRotatedJwt', async () => {
    // Arrange
    const now_ms = Date.UTC(2026, 10, 16);
    vi.useFakeTimers();
    vi.setSystemTime(now_ms);
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const token = (lifetime_s: number): string =>
      `header.${Buffer.from(JSON.stringify({ exp: now_ms / 1000 + lifetime_s })).toString('base64url')}.signature`;
    const jwt = token(600);
    const refreshToken = token(86400);
    const event = actionRequest(
      'expired',
      [
        Response.json({}, { status: 401 }),
        Response.json({ jwt, refreshToken }),
        Response.json(user),
        Response.json({
          data: [{ current: true, deviceId: 'login', loginAt: new Date(now_ms).toISOString() }],
        }),
        Response.json(assignmentResponse(slot.documentId, false)),
      ],
      assignmentFields,
    );
    event.cookies.set('auth_refresh', 'native-refresh', { path: '/' });
    vi.mocked(event.request.formData).mockImplementation(async () => {
      expect(event.fetch).toHaveBeenCalledTimes(4);
      return new Request('http://frontend.test', {
        method: 'POST',
        body: new URLSearchParams(assignmentFields),
      }).formData();
    });
    // Act
    const result = await assignmentPage.actions.saveAssignment(event);
    // Assert
    expect(result).toEqual({
      assignment: {
        documentId: 'persisted-confirmation',
        bookingId: assignmentFields.bookingId,
        assigned_time_slot: assignedSlot,
        assigned_team: null,
        assigned_time_slot_overwrite: appointmentTimestamp,
        assigned_visit_duration_ms: null,
        additional_hint_text: 'Retained hint',
        confirmationSent: false,
      },
    });
    const calls = vi.mocked(event.fetch).mock.calls;
    expect(calls.map(([url]) => String(url))).toEqual([
      `${origin}/api/users/me?populate=role`,
      `${origin}/api/auth/refresh`,
      `${origin}/api/users/me?populate=role`,
      `${origin}/api/auth/sessions`,
      `${origin}/api/booking-confirmations`,
    ]);
    expect(new Headers(calls[1][1]?.headers).has('Authorization')).toBe(false);
    expect(calls[1][1]?.body).toBe(JSON.stringify({ refreshToken: 'native-refresh' }));
    expect(new Headers(calls[4][1]?.headers).get('Authorization')).toBe(`Bearer ${jwt}`);
    expect(event.cookies.get('auth_token')).toBe(jwt);
    expect(event.cookies.get('auth_refresh')).toBe(refreshToken);
    expect(JSON.stringify(result)).not.toMatch(/signature|native-refresh|public-secret/);
  });

  it('SaveAssignment_ExpiredRefresh_Expect_UnauthorizedBeforeParsingOrWriting', async () => {
    // Arrange
    const event = actionRequest(
      undefined,
      [Response.json({ error: 'private-jwt' }, { status: 401 })],
      assignmentFields,
    );
    event.cookies.set('auth_refresh', 'expired-refresh', { path: '/' });
    // Act
    const result = await assignmentPage.actions.saveAssignment(event);
    // Assert
    expect(result).toEqual({
      status: 401,
      data: { error: 'Melde dich als Admin an und versuche die Zuweisung erneut.' },
    });
    expect(event.request.formData).not.toHaveBeenCalled();
    expect(vi.mocked(event.fetch).mock.calls.map(([url]) => String(url))).toEqual([
      `${origin}/api/auth/refresh`,
    ]);
  });

  it.each([
    ['missing booking', { timeSlotId: slot.documentId }],
    ['empty booking', { ...assignmentFields, bookingId: '  ' }],
    ['file booking', { ...assignmentFields, bookingId: new Blob(['private-jwt']) }],
    ['missing intent', { bookingId: assignmentFields.bookingId }],
    ['file slot', { ...assignmentFields, timeSlotId: new Blob(['private-jwt']) }],
    ['file team', { bookingId: assignmentFields.bookingId, teamId: new Blob(['private-jwt']) }],
    ['blank team', { bookingId: assignmentFields.bookingId, teamId: '  ' }],
    ...[
      ['file capacity override', new Blob(['private-jwt'])],
      ['empty capacity override', ''],
      ['malformed capacity override', '{'],
      ['null capacity override', 'null'],
      ['string capacity override', '"true"'],
      ['numeric capacity override', '1'],
      ['object capacity override', '{}'],
      ['array capacity override', '[]'],
    ].map(([label, value]): [string, Record<string, string | Blob>] => [
      String(label),
      { ...assignmentFields, allow_capacity_override: value },
    ]),
    ...[
      ['file override', new Blob(['private-jwt'])],
      ['malformed override JSON', '{'],
      ['unencoded override', appointmentTimestamp],
      ['invalid timestamp', JSON.stringify('After sunset')],
      ['local timestamp', JSON.stringify('2026-12-06T18:30:00')],
      ['impossible timestamp', JSON.stringify('2026-02-30T18:30:00Z')],
      ['numeric override', '42'],
      ['object override', '{}'],
      ['array override', '[]'],
    ].map(([label, value]): [string, Record<string, string | Blob>] => [
      String(label),
      { ...assignmentFields, assigned_time_slot_overwrite: value },
    ]),
  ] satisfies [string, Record<string, string | Blob>][])(
    'SaveAssignment_%s_Expect_ValidationFailureWithoutWrite',
    async (_, fields) => {
      // Arrange
      const event = actionRequest('private-jwt', [Response.json(user)], fields);
      // Act
      const result = await assignmentPage.actions.saveAssignment(event);
      // Assert
      expect(result).toEqual({
        status: 400,
        data: {
          error:
            'Wähle eine Buchung und einen gültigen Zeitslot aus oder hebe die Zuweisung auf. Versuche es danach erneut.',
        },
      });
      expect(event.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('SaveAssignment_MalformedForm_Expect_SafeValidationFailureWithoutWrite', async () => {
    // Arrange
    const event = actionRequest('private-jwt', [Response.json(user)], assignmentFields);
    vi.mocked(event.request.formData).mockRejectedValue(new Error('private-jwt'));
    // Act
    const result = await assignmentPage.actions.saveAssignment(event);
    // Assert
    expect(result).toEqual({
      status: 400,
      data: {
        error:
          'Wähle eine Buchung und einen gültigen Zeitslot aus oder hebe die Zuweisung auf. Versuche es danach erneut.',
      },
    });
    expect(event.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, 502, saveError],
    [401, 401, 'Melde dich als Admin an und versuche die Zuweisung erneut.'],
    [
      403,
      403,
      'Prüfe deine Admin-Berechtigungen und die Routenplanungsfrist. Lade die Buchungen neu und versuche es erneut.',
    ],
    [404, 502, saveError],
    [409, 502, saveError],
    [500, 502, saveError],
    [503, 502, saveError],
  ] as const)(
    'SaveAssignment_UpstreamStatus%s_Expect_FixedActionableFailure',
    async (status, expectedStatus, error) => {
      // Arrange
      const event = actionRequest(
        'private-jwt',
        [
          Response.json(user),
          Response.json({ error: { message: 'private-jwt public-secret' } }, { status }),
        ],
        assignmentFields,
      );
      // Act
      const result = await assignmentPage.actions.saveAssignment(event);
      // Assert
      expect(result).toEqual({ status: expectedStatus, data: { error } });
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['network', new Error('private-jwt public-secret')],
    ['malformed JSON', new Response('{private-jwt')],
    ['missing data', Response.json({})],
    ['null envelope', Response.json(null)],
    ['null data', Response.json({ data: null })],
    ...(
      [
        ['missing confirmation identity', { documentId: undefined }],
        ['numeric confirmation identity', { documentId: 88 }],
        ['blank confirmation identity', { documentId: '  ' }],
        ['missing sent status', { confirmation_sent: undefined }],
        ['invalid sent status', { confirmation_sent: 'false' }],
        ['missing slot relation', { assigned_time_slot: undefined }],
        ['missing team relation', { assigned_team: undefined }],
        ['missing team identity', { assigned_team: { name: 'North', date: '2026-12-07' } }],
        [
          'invalid team date',
          { assigned_team: { documentId: 'team-a', name: 'North', date: '2026-02-30' } },
        ],
        [
          'missing slot identity',
          { assigned_time_slot: { ...assignedSlot, documentId: undefined } },
        ],
        ['blank slot identity', { assigned_time_slot: { ...assignedSlot, documentId: '  ' } }],
        ['missing slot start', { assigned_time_slot: { ...assignedSlot, start: undefined } }],
        ['invalid slot start', { assigned_time_slot: { ...assignedSlot, start: 'invalid' } }],
        [
          'timezone-less slot start',
          { assigned_time_slot: { ...assignedSlot, start: '2026-12-06T17:00:00' } },
        ],
        ['missing slot end', { assigned_time_slot: { ...assignedSlot, end: undefined } }],
        ['invalid slot end', { assigned_time_slot: { ...assignedSlot, end: null } }],
        [
          'timezone-less slot end',
          { assigned_time_slot: { ...assignedSlot, end: '2026-12-06T17:30:00' } },
        ],
        ['missing override', { assigned_time_slot_overwrite: undefined }],
        ['invalid override', { assigned_time_slot_overwrite: 'Evening' }],
        ['missing hint', { additional_hint_text: undefined }],
        ['invalid hint', { additional_hint_text: 42 }],
      ] satisfies [string, Record<string, unknown>][]
    ).map(([label, fields]): [string, Response] => [
      label,
      Response.json({
        ...assignmentResponse(slot.documentId, false),
        data: { ...assignmentResponse(slot.documentId, false).data, ...fields },
      }),
    ]),
    ['wrong slot', Response.json(assignmentResponse('different-slot', false))],
    ['unexpected unassignment', Response.json(assignmentResponse(null, false))],
  ])('SaveAssignment_%s_Expect_NoAcknowledgmentAndSafeFailure', async (_, response) => {
    // Arrange
    const event = actionRequest('private-jwt', [Response.json(user), response], assignmentFields);
    // Act
    const result = await assignmentPage.actions.saveAssignment(event);
    // Assert
    expect(result).toEqual({ status: 502, data: { error: saveError } });
    expect(event.fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'contradictory slot',
      {
        data: {
          ...assignmentResponse(slot.documentId, false).data,
          assigned_time_slot_overwrite: null,
        },
      },
    ],
    [
      'missing slot',
      { data: { ...assignmentResponse(null, false).data, assigned_time_slot: undefined } },
    ],
    [
      'retained override',
      {
        data: {
          ...assignmentResponse(null, false).data,
          assigned_time_slot_overwrite: appointmentTimestamp,
        },
      },
    ],
    [
      'retained team',
      {
        data: {
          ...assignmentResponse(null, false).data,
          assigned_team: { documentId: 'team-a', name: 'North', date: '2026-12-07' },
        },
      },
    ],
  ])('SaveAssignment_ClearSlotAndOverrideWith%s_Expect_NoAcknowledgment', async (_, response) => {
    // Arrange
    const event = actionRequest('private-jwt', [Response.json(user), Response.json(response)], {
      ...assignmentFields,
      timeSlotId: '',
      assigned_time_slot_overwrite: 'null',
    });
    // Act
    const result = await assignmentPage.actions.saveAssignment(event);
    // Assert
    expect(result).toEqual({ status: 502, data: { error: saveError } });
  });

  it('SaveAssignment_OverrideNotPersisted_Expect_NoAcknowledgmentWithoutFollowupRead', async () => {
    // Arrange
    const event = actionRequest(
      'private-jwt',
      [Response.json(user), Response.json(assignmentResponse(slot.documentId, false))],
      {
        bookingId: assignmentFields.bookingId,
        assigned_time_slot_overwrite: 'null',
      },
    );
    // Act
    const result = await assignmentPage.actions.saveAssignment(event);
    // Assert
    expect(result).toEqual({ status: 502, data: { error: saveError } });
    expect(event.fetch).toHaveBeenCalledTimes(2);
  });
});

describe('assignment refresh action', () => {
  it('RefreshAssignment_NonpositiveSlotDuration_Expect_CorrectionAndReloadGuidanceWithoutAcknowledgmentOrWrite', async () => {
    // Arrange
    const loadedBooking = booking(assignmentFields.bookingId);
    loadedBooking.time_slots = [{ ...slot, end: slot.start, private: 'private-jwt public-secret' }];
    const event = actionRequest(
      'private-jwt',
      [Response.json(user), Response.json(page([loadedBooking]))],
      { bookingId: assignmentFields.bookingId },
    );

    // Act
    const result = await assignmentPage.actions.refreshAssignment(event);

    // Assert
    expect(result).toMatchObject({
      status: 502,
      data: { error: expect.stringMatching(/Ende.*Beginn/) },
    });
    expect(result).not.toHaveProperty('assignment');
    expect(JSON.stringify(result)).toMatch(/korrigier/i);
    expect(JSON.stringify(result)).toMatch(/neu/);
    expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret/);
    expect(event.fetch).toHaveBeenCalledTimes(2);
    expect(
      vi
        .mocked(event.fetch)
        .mock.calls.every(([, options]) => !options?.method || options.method === 'GET'),
    ).toBe(true);
  });

  it.each(['team', 'team with changed hint', 'teamless', 'no confirmation'] as const)(
    'RefreshAssignment_%s_Expect_FilteredProtectedReadAndSanitizedCompleteStateWithoutWrites',
    async (state) => {
      // Arrange
      const changedHint = state === 'team with changed hint';
      const assignedTeam = state === 'team' || changedHint ? team : null;
      const hint = changedHint ? 'Independently saved hint' : null;
      const response = assignmentResponse(slot.documentId, !changedHint);
      response.data.assigned_team = assignedTeam && { ...assignedTeam, private: 'private-jwt' };
      response.data.assigned_time_slot_overwrite = '2026-12-06T19:30:00+01:00';
      response.data.additional_hint_text = hint;
      const event = actionRequest(
        'private-jwt',
        [
          Response.json(user),
          Response.json(
            page([
              {
                ...booking(assignmentFields.bookingId),
                confirmation: state === 'no confirmation' ? null : response.data,
                private: 'public-secret',
              },
            ]),
          ),
        ],
        { bookingId: `  ${assignmentFields.bookingId}  ` },
      );
      // Act
      const result = await assignmentPage.actions.refreshAssignment(event);
      // Assert
      expect(result).toEqual({
        assignment:
          state === 'no confirmation'
            ? null
            : {
                bookingId: assignmentFields.bookingId,
                documentId: 'persisted-confirmation',
                assigned_time_slot: assignedSlot,
                assigned_team: assignedTeam,
                assigned_time_slot_overwrite: appointmentTimestamp,
                assigned_visit_duration_ms: null,
                additional_hint_text: hint,
                confirmationSent: !changedHint,
              },
      });
      expect(event.parent).not.toHaveBeenCalled();
      const calls = vi.mocked(event.fetch).mock.calls;
      expect(calls).toHaveLength(2);
      expect(String(calls[0][0])).toBe(`${origin}/api/users/me?populate=role`);
      const url = new URL(String(calls[1][0]));
      expect(url.origin).toBe(origin);
      expect(url.pathname).toBe('/api/bookings');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        'populate[contact_person]': 'true',
        'populate[location]': 'true',
        'populate[children]': 'true',
        'populate[time_slots]': 'true',
        'populate[confirmation][populate][assigned_time_slot]': 'true',
        'populate[confirmation][populate][assigned_team]': 'true',
        sort: 'documentId:asc',
        'filters[documentId][$eq]': assignmentFields.bookingId,
        'pagination[page]': '1',
        'pagination[pageSize]': '100',
      });
      for (const [, options] of calls) {
        expect(options?.method ?? 'GET').toBe('GET');
        expect(options?.body).toBeUndefined();
        expect(options).toMatchObject({
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
        });
        expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
      }
      expect(JSON.stringify(result)).not.toMatch(
        /private-jwt|public-secret|available_reservations|contact_person/,
      );
    },
  );

  it.each([
    ['missing booking', {}],
    ['blank booking', { bookingId: '  ' }],
    ['file booking', { bookingId: new Blob(['private-jwt']) }],
  ] satisfies [string, Record<string, string | Blob>][])(
    'RefreshAssignment_%s_Expect_InvalidIntentWithoutCollectionRead',
    async (_, fields) => {
      // Arrange
      const event = actionRequest('private-jwt', [Response.json(user)], fields);
      // Act
      const result = await assignmentPage.actions.refreshAssignment(event);
      // Assert
      expect(result).toMatchObject({ status: 400, data: { error: expect.any(String) } });
      expect(event.fetch).toHaveBeenCalledTimes(1);
      expect(event.parent).not.toHaveBeenCalled();
    },
  );

  it('RefreshAssignment_MalformedForm_Expect_SafeFailureWithoutCollectionRead', async () => {
    // Arrange
    const event = actionRequest('private-jwt', [Response.json(user)], {});
    vi.mocked(event.request.formData).mockRejectedValue(new Error('private-jwt'));
    // Act
    const result = await assignmentPage.actions.refreshAssignment(event);
    // Assert
    expect(result).toMatchObject({ status: 400, data: { error: expect.any(String) } });
    expect(JSON.stringify(result)).not.toContain('private-jwt');
    expect(event.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['missing booking', Response.json(page([], 1, 0)), 404],
    ['wrong booking', Response.json(page([booking('different-booking')])), 502],
    [
      'unexpected additional booking',
      Response.json({
        data: [booking(assignmentFields.bookingId), booking('different-booking')],
        meta: { pagination: { page: 1, pageSize: 100, pageCount: 1, total: 2 } },
      }),
      502,
    ],
    ...[401, 403, 503].map((status): [string, Response, number] => [
      `upstream ${status}`,
      Response.json({ error: 'private-jwt public-secret' }, { status }),
      502,
    ]),
    ['network', new Error('private-jwt public-secret'), 502],
    ['malformed JSON', new Response('{private-jwt'), 502],
    ['malformed pagination', Response.json({ data: [] }), 502],
    ...(
      [
        ['missing confirmation identity', { documentId: undefined }],
        ['missing team relation', { assigned_team: undefined }],
        ['missing override', { assigned_time_slot_overwrite: undefined }],
        ['invalid override', { assigned_time_slot_overwrite: 'private-jwt' }],
        ['missing hint', { additional_hint_text: undefined }],
      ] satisfies [string, Record<string, unknown>][]
    ).map(([label, patch]): [string, Response, number] => [
      label,
      Response.json(
        page([
          {
            ...booking(assignmentFields.bookingId),
            confirmation: {
              ...assignmentResponse(slot.documentId, false).data,
              ...patch,
            },
          },
        ]),
      ),
      502,
    ]),
  ] satisfies [string, Response | Error, number][])(
    'RefreshAssignment_%s_Expect_SafeFailureWithoutFallbackOrWrites',
    async (_, response, status) => {
      // Arrange
      const event = actionRequest('private-jwt', [Response.json(user), response], {
        bookingId: assignmentFields.bookingId,
      });
      // Act
      const result = await assignmentPage.actions.refreshAssignment(event);
      // Assert
      expect(result).toMatchObject({ status, data: { error: expect.any(String) } });
      expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret/);
      expect(event.fetch).toHaveBeenCalledTimes(2);
      expect(event.parent).not.toHaveBeenCalled();
      for (const [, options] of vi.mocked(event.fetch).mock.calls) {
        expect(options?.method ?? 'GET').toBe('GET');
        expect(options?.body).toBeUndefined();
      }
    },
  );
});
