import type { Cookies } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as serverConfig from '$lib/server/config';
import { actions, load } from './+page.server';
import { load as layoutLoad } from '../+layout.server';

const origin = 'http://send-api.test';
const appointmentTimestamp = '2026-12-06T17:30:00.000Z';
const offsetAppointmentTimestamp = '2026-12-06T18:30:00+01:00';
const invalidAppointmentOverrides = [
  '',
  'Evening',
  '2026-12-06T18:30:00',
  '2026-02-30T18:30:00Z',
  '2026-12-06T18:30:00.1234Z',
  '2026-12-06T18:30:00+24:00',
];
const user = {
  id: 7,
  username: 'admin',
  email: 'admin@example.com',
  role: { id: 2, type: 'admin', name: 'Admin' },
};
const fields = {
  bookingIds: JSON.stringify(['booking-a', 'booking-b']),
  customizations: JSON.stringify({
    'booking-a': { additional_hint_text: '', assigned_time_slot_overwrite: appointmentTimestamp },
    'booking-b': {},
  }),
  timeZone: 'Asia/Tokyo',
};
const results = {
  'booking-a': { success: true },
  'booking-b': { success: false, error: 'No time slot assigned' },
};
const authenticationError = 'Melde dich als Admin an, bevor du Bestätigungs-E-Mails versendest.';
const inputError =
  'Gib Buchungs-IDs, gültige Anpassungen und die konfigurierte E-Mail-Zeitzone an. Lade die Seite neu und prüfe die aktuelle Vorschau vor dem Versand.';
const sendError =
  'Die E-Mail-Zustellung konnte nicht bestätigt werden. Prüfe vor einem erneuten Versand den Versandstatus.';
const nativeDeliveryError =
  'Email delivery could not be confirmed. Check sent status before retrying.';
const uncertain = { success: false, error: sendError, deliveryUncertain: true };
const slot = {
  documentId: 'slot-a',
  start: '2026-12-06T17:00:00Z',
  end: '2026-12-06T17:30:00Z',
};
const loadedBooking = {
  documentId: 'booking-a',
  contact_person: { first_name: 'Alex', last_name: 'Family', email: 'alex@example.com' },
  location: { street: 'Main Street', house_number: '1', zip_code: '93077', place: 'Bad Abbach' },
  present_location: 'Hallway',
  children: [{ name: 'Child', identification_trait: 'Blue scarf', speech: 'Very helpful' }],
  time_slots: [slot],
  confirmation: {
    documentId: 'confirmation-a',
    assigned_time_slot: slot,
    assigned_team: null,
    confirmation_sent: false,
  },
};
const emailConfig = {
  time_zone: 'Europe/Berlin',
  max_time_slots: 2,
  route_planning_deadline: '2026-11-20T00:00:00Z',
  confirmation_email_subject_template: 'Hello {{first_name}}',
  confirmation_email_body_template: [
    { type: 'paragraph', children: [{ type: 'text', text: 'Visit {{assigned_time_slot}}' }] },
  ],
  final_deadline: '2026-12-01T00:00:00Z',
};
const businessConfig = {
  time_zone: emailConfig.time_zone,
  max_time_slots: emailConfig.max_time_slots,
  registration_start: null,
  route_planning_deadline: emailConfig.route_planning_deadline,
  final_deadline: emailConfig.final_deadline,
  external_frontend_url: null,
  usesDefaultTemplates: false,
};

function request(
  token: string | undefined,
  responses: (Response | Error)[],
  values: Record<string, string | Blob>,
): Parameters<typeof load>[0] {
  const jar = new Map(token ? [['auth_token', token]] : []);
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.append(key, value);
  const event = {
    cookies: {
      get: (name: string) => jar.get(name),
      set: (name: string, value: string) => jar.set(name, value),
      delete: (name: string) => jar.delete(name),
    } as unknown as Cookies,
    locals: {},
    url: new URL('http://frontend.test/admin/send-emails'),
    request: { formData: vi.fn().mockResolvedValue(form) },
    fetch: vi.fn(async () => {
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

function page(data: unknown[], currentPage = 1, pageCount = 1): unknown {
  return {
    data,
    meta: { pagination: { page: currentPage, pageSize: 1, pageCount, total: pageCount } },
  };
}

function loadRequest(responses: (Response | Error)[]): Parameters<typeof load>[0] {
  return request('private-jwt', [Response.json(user), ...responses], {});
}

beforeEach(() => {
  vi.spyOn(serverConfig, 'getServerApiConfig').mockReturnValue({
    internalApiBaseUrl: origin,
    externalApiToken: 'public-secret',
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('send emails server load', () => {
  it.each(['preferences', 'assigned'] as const)(
    'Load_NonpositiveDurationIn%s_Expect_ParentCorrectionAndReloadGuidanceWithoutPartialPageOrSecrets',
    async (source) => {
      // Arrange
      const invalidSlot = { ...slot, end: slot.start, private: 'private-jwt public-secret' };
      const invalidBooking = {
        ...loadedBooking,
        ...(source === 'preferences'
          ? { time_slots: [invalidSlot] }
          : {
              confirmation: { ...loadedBooking.confirmation, assigned_time_slot: invalidSlot },
            }),
      };
      const event = loadRequest([
        Response.json(page([invalidBooking])),
        Response.json({ data: emailConfig }),
      ]);

      // Act
      const result = load(event);

      // Assert
      await expect(result).rejects.toMatchObject({
        status: 500,
        body: { message: expect.stringMatching(/Ende.*Beginn.*korrigier.*neu/) },
      });
      await expect(result).rejects.not.toMatchObject({
        body: { message: expect.stringMatching(/private-jwt|public-secret/) },
      });
      expect(event.fetch).toHaveBeenCalledTimes(3);
    },
  );

  it.each([
    ['booking-a', 'booking-a', false],
    ['unknown-booking', null, true],
    ['', null, true],
    [null, null, false],
  ])(
    'Load_BookingFocus%s_Expect_AuthorizedCollectionResolutionWithoutExtraFetch',
    async (requestedId, expectedId, unavailable) => {
      // Arrange
      const event = loadRequest([
        Response.json(page([loadedBooking])),
        Response.json({ data: emailConfig }),
        Response.json(page([], 1, 0)),
        Response.json(page([], 1, 0)),
      ]);
      if (requestedId !== null) event.url.searchParams.set('bookingId', requestedId);
      // Act
      const result = await loadPage(event);
      // Assert
      expect(result).toMatchObject({
        focusBookingId: expectedId,
        bookingFocusError: unavailable
          ? expect.stringMatching(/nicht verfügbar.*neu.*Liste/)
          : null,
      });
      expect(
        vi.mocked(event.fetch).mock.calls.map(([url]) => new URL(String(url)).pathname),
      ).toEqual(['/api/users/me', '/api/bookings', '/api/config', '/api/teams', '/api/time-slots']);
    },
  );

  it.each([user.id, 42])(
    'Load_ForgedLocalIdentityWithVerifiedUser%s_Expect_SanitizedDraftOwnerAndVerifiedTransport',
    async (userId) => {
      // Arrange
      const verified = { ...user, id: userId, password: 'never-expose', token: 'never-expose' };
      const event = request(
        'private-jwt',
        [
          Response.json(verified),
          Response.json(page([], 1, 0)),
          Response.json({ data: emailConfig }),
          Response.json(page([], 1, 0)),
          Response.json(page([], 1, 0)),
        ],
        {},
      );
      event.locals.user = { ...user, id: 999 };
      event.locals.jwt = 'forged-local-jwt';
      // Act
      const result = await loadPage(event);
      // Assert
      expect(result).toEqual({
        userId,
        focusBookingId: null,
        bookingFocusError: null,
        user: { ...user, id: userId },
        logoutUnconfirmed: false,
        bookings: [],
        bookingsError: null,
        config: businessConfig,
        configError: null,
        visitInventory: { teams: [], slots: [] },
      });
      expect(JSON.stringify(result)).not.toMatch(/never-expose|private-jwt|forged-local-jwt/);
      expect(event.locals.user).toEqual({ ...user, id: userId });
      expect(
        vi.mocked(event.fetch).mock.calls.filter(([url]) => String(url).includes('/api/users/me')),
      ).toHaveLength(1);
      expect(event.fetch).toHaveBeenCalledTimes(5);
      expect(event.fetch).toHaveBeenCalledWith(
        `${origin}/api/users/me?populate=role`,
        expect.objectContaining({ headers: new Headers({ Authorization: 'Bearer private-jwt' }) }),
      );
      for (const [url, options] of vi.mocked(event.fetch).mock.calls) {
        expect(new URL(String(url)).origin).toBe(origin);
        expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
        expect(options).toMatchObject({
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
        });
      }
    },
  );

  it.each(['missing', 'invalid', 'nonadmin', 'network'])(
    'Load_%sAuthentication_Expect_LoginRedirectWithoutProtectedReads',
    async (state) => {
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
      const event = request(state === 'missing' ? undefined : 'untrusted', responses, {});
      event.locals.user = user;
      event.locals.jwt = 'forged-local-jwt';
      event.url.searchParams.set('bookingId', 'booking-a');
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

  it.each([
    ['configured', origin, origin],
    ['another configured', 'https://second-send-api.test', 'https://second-send-api.test'],
  ])(
    'Load_%sOrigin_Expect_AllNormalizedBookingsAndOnlyTemplateMetadata',
    async (_, internalApiBaseUrl, expectedOrigin) => {
      // Arrange
      vi.mocked(serverConfig.getServerApiConfig).mockReturnValue({
        internalApiBaseUrl,
        externalApiToken: 'public-secret',
      });
      const sparseBooking = {
        documentId: 'booking-b',
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
        location: null,
        children: [],
        time_slots: [],
        confirmation: null,
      };
      const event = loadRequest([
        Response.json(page([{ ...loadedBooking, id: 100 }], 1, 2)),
        Response.json(page([sparseBooking], 2, 2)),
        Response.json({ data: { ...emailConfig, api_token: 'public-secret' } }),
        Response.json(page([], 1, 0)),
        Response.json(page([], 1, 0)),
      ]);
      // Act
      const result = await loadPage(event);
      // Assert
      expect(result).toEqual({
        user,
        logoutUnconfirmed: false,
        bookingsError: null,
        configError: null,
        userId: user.id,
        focusBookingId: null,
        bookingFocusError: null,
        bookings: [
          {
            ...loadedBooking,
            id: loadedBooking.documentId,
            time_slots: [{ ...slot, id: slot.documentId }],
            confirmation: {
              ...loadedBooking.confirmation,
              id: 'confirmation-a',
              assigned_time_slot: { ...slot, id: slot.documentId },
              assigned_visit_duration_ms: null,
            },
          },
          { ...sparseBooking, id: sparseBooking.documentId },
        ],
        config: businessConfig,
        visitInventory: { teams: [], slots: [] },
      });
      expect(result?.bookings).toHaveLength(2);
      expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret|api_token|Hello|Visit/);
      const calls = vi.mocked(event.fetch).mock.calls;
      expect(calls).toHaveLength(6);
      expect(calls.slice(1).map(([url]) => new URL(String(url)).pathname)).toEqual([
        '/api/bookings',
        '/api/bookings',
        '/api/config',
        '/api/teams',
        '/api/time-slots',
      ]);
      for (const [url, options] of calls) {
        expect(new URL(String(url)).origin).toBe(expectedOrigin);
        expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
        expect(options).toMatchObject({
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
        });
      }
      expect(new URL(String(calls[2][0])).searchParams.get('pagination[page]')).toBe('2');
      expect(new URL(String(calls[1][0])).searchParams.get('populate[location]')).toBe('true');
      expect(
        new URL(String(calls[1][0])).searchParams.get(
          'populate[confirmation][populate][assigned_time_slot]',
        ),
      ).toBe('true');
      expect([...new URL(String(calls[3][0])).searchParams.values()]).toEqual([
        'max_time_slots',
        'route_planning_deadline',
        'final_deadline',
        'confirmation_email_subject_template',
        'confirmation_email_body_template',
        'time_zone',
        'registration_start',
      ]);
    },
  );

  it.each([
    [
      'empty inventory and blank subject with empty body templates',
      page([], 1, 0),
      {
        data: {
          ...emailConfig,
          confirmation_email_subject_template: '  ',
          confirmation_email_body_template: [],
          final_deadline: '',
        },
      },
    ],
    [
      'empty inventory and missing optional template fields',
      page([], 1, 0),
      {
        data: {
          time_zone: emailConfig.time_zone,
          max_time_slots: 2,
          route_planning_deadline: emailConfig.route_planning_deadline,
        },
      },
    ],
    [
      'blank subject with populated rich text',
      page([], 1, 0),
      { data: { ...emailConfig, confirmation_email_subject_template: '  ', final_deadline: '' } },
    ],
    [
      'subject with blank nested rich text',
      page([], 1, 0),
      {
        data: {
          ...emailConfig,
          confirmation_email_body_template: [
            { type: 'paragraph', children: [{ type: 'text', text: '  ' }] },
          ],
          final_deadline: '',
        },
      },
    ],
    [
      'subject with unsupported string body',
      page([], 1, 0),
      {
        data: {
          ...emailConfig,
          confirmation_email_body_template: 'Not blocks',
          final_deadline: '',
        },
      },
    ],
  ])('Load_%s_Expect_EmptyPageInputs', async (_, inventory, configuration) => {
    // Arrange
    const event = loadRequest([
      Response.json(inventory),
      Response.json(configuration),
      Response.json(page([], 1, 0)),
      Response.json(page([], 1, 0)),
    ]);
    // Act
    const result = await loadPage(event);
    // Assert
    expect(result).toEqual({
      user,
      logoutUnconfirmed: false,
      bookingsError: null,
      configError: null,
      userId: user.id,
      focusBookingId: null,
      bookingFocusError: null,
      bookings: [],
      visitInventory: { teams: [], slots: [] },
      config: {
        time_zone: emailConfig.time_zone,
        registration_start: null,
        final_deadline: null,
        route_planning_deadline: emailConfig.route_planning_deadline,
        max_time_slots: 2,
        external_frontend_url: null,
        usesDefaultTemplates: true,
      },
    });
  });

  it.each([
    ['booking rejection', [Response.json({}, { status: 500 })], 2],
    ['booking network', [new Error('private-jwt public-secret')], 2],
    ['booking malformed JSON', [new Response('{')], 2],
    [
      'config rejection',
      [Response.json(page([loadedBooking])), Response.json({}, { status: 500 })],
      3,
    ],
    [
      'config network',
      [Response.json(page([loadedBooking])), new Error('private-jwt public-secret')],
      3,
    ],
    ['config malformed JSON', [Response.json(page([loadedBooking])), new Response('{')], 3],
    ['missing booking relations', [Response.json(page([{ documentId: 'booking-a' }]))], 2],
    ['missing pagination', [Response.json({ data: [loadedBooking] })], 2],
    [
      'later page failure',
      [Response.json(page([loadedBooking], 1, 2)), Response.json({}, { status: 500 })],
      3,
    ],
    [
      'invalid capacity',
      [
        Response.json(page([loadedBooking])),
        Response.json({ data: { ...emailConfig, max_time_slots: 0 } }),
      ],
      3,
    ],
  ] satisfies [string, (Response | Error)[], number][])(
    'Load_%s_Expect_FixedFailureWithoutPartialPageData',
    async (name, responses, requestCount) => {
      // Arrange
      const bookingsFailed =
        name.startsWith('booking') || name.startsWith('missing') || name === 'later page failure';
      const event = loadRequest([
        ...responses,
        ...(bookingsFailed ? [Response.json({ data: emailConfig })] : []),
      ]);
      event.url.searchParams.set('bookingId', 'booking-a');
      // Act
      const result = load(event);
      // Assert
      await expect(result).rejects.toMatchObject({
        status: 500,
        body: {
          message:
            'Buchungen oder Konfiguration konnten nicht geladen werden. Bitte versuche es erneut.',
        },
      });
      expect(event.fetch).toHaveBeenCalledTimes(requestCount + (bookingsFailed ? 1 : 0));
    },
  );

  it.each([
    ['null configuration', null, null, null],
    ['bookings failure', businessConfig, 'Unavailable bookings', null],
    ['configuration failure', businessConfig, null, 'Unavailable configuration'],
  ])(
    'Load_Parent%s_Expect_SafeFailureWithoutCompetingProtectedReads',
    async (_, config, bookingsError, configError) => {
      // Arrange
      const event = request('private-jwt', [Response.json(user)], {});
      event.parent = vi.fn().mockResolvedValue({ config, bookingsError, configError });
      // Act
      const result = load(event);
      // Assert
      await expect(result).rejects.toMatchObject({
        status: 500,
        body: {
          message:
            'Buchungen oder Konfiguration konnten nicht geladen werden. Bitte versuche es erneut.',
        },
      });
      expect(event.parent).toHaveBeenCalledOnce();
      expect(event.fetch).toHaveBeenCalledTimes(1);
    },
  );
});

describe('send emails action', () => {
  it.each(['missing', 'invalid', 'nonadmin', 'network'])(
    'SendEmails_%sAuthentication_Expect_FailureBeforeParsingOrDispatch',
    async (state) => {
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
      const event = request(state === 'missing' ? undefined : 'untrusted', responses, {});
      event.locals.user = user;
      event.locals.jwt = 'forged-local-jwt';
      vi.mocked(event.request.formData).mockRejectedValue(new Error('Do not parse'));
      // Act
      const result = await actions.sendEmails(event);
      // Assert
      expect(result).toEqual({
        status: state === 'nonadmin' ? 403 : 401,
        data: { error: authenticationError },
      });
      expect(event.request.formData).not.toHaveBeenCalled();
      expect(vi.mocked(event.fetch).mock.calls.map(([url]) => String(url))).toEqual(
        state === 'missing' ? [] : [`${origin}/api/users/me?populate=role`],
      );
    },
  );

  it.each(['Asia/Tokyo', 'UTC', 'Etc/GMT+1'])(
    'SendEmails_%sZone_Expect_PrivateEnvelopeAndUnchangedPerBookingResults',
    async (timeZone) => {
      // Arrange
      const event = request('private-jwt', [Response.json(user), Response.json({ results })], {
        ...fields,
        timeZone,
      });
      // Act
      const result = await actions.sendEmails(event);
      // Assert
      expect(result).toEqual({ success: true, results });
      const calls = vi.mocked(event.fetch).mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[1][0]).toBe(`${origin}/api/booking-confirmations/send-emails`);
      expect(calls[1][1]).toMatchObject({
        method: 'POST',
        body: JSON.stringify({
          bookingIds: JSON.parse(fields.bookingIds),
          customizations: JSON.parse(fields.customizations),
          timeZone,
        }),
      });
      for (const [, options] of calls) {
        expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
        expect(options).toMatchObject({
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
        });
      }
      expect(new Headers(calls[1][1]?.headers).get('Content-Type')).toBe('application/json');
      expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret/);
    },
  );

  it.each([
    [
      'offset timestamp',
      { assigned_time_slot_overwrite: offsetAppointmentTimestamp },
      appointmentTimestamp,
    ],
    ['explicit null', { assigned_time_slot_overwrite: null }, null],
    ['omitted override', { additional_hint_text: '' }, undefined],
  ])('SendEmails_%s_Expect_CanonicalOverrideBeforeDispatch', async (_, customization, expected) => {
    // Arrange
    const event = request('private-jwt', [Response.json(user), Response.json({ results })], {
      ...fields,
      customizations: JSON.stringify({ 'booking-a': customization, 'booking-b': {} }),
    });
    // Act
    const result = await actions.sendEmails(event);
    // Assert
    expect(result).toEqual({ success: true, results });
    expect(event.fetch).toHaveBeenCalledTimes(2);
    const body = JSON.parse(String(vi.mocked(event.fetch).mock.calls[1][1]?.body));
    expect(body.customizations).toEqual({
      'booking-a':
        expected === undefined ? customization : { assigned_time_slot_overwrite: expected },
      'booking-b': {},
    });
  });

  it.each([
    ['success without error', { success: true }, { success: true }],
    [
      'failure with error',
      { success: false, error: 'No time slot assigned' },
      { success: false, error: 'No time slot assigned' },
    ],
    ['empty error', { success: false, error: '' }, { success: false, error: '' }],
    [
      'native previous frontend wording',
      { success: false, error: nativeDeliveryError },
      { success: false, error: nativeDeliveryError },
    ],
  ])(
    'SendEmails_%sWithUnknownOutcomeField_Expect_OnlySupportedFieldsReturned',
    async (_, outcome, expected) => {
      // Arrange
      const event = request(
        'private-jwt',
        [
          Response.json(user),
          Response.json({
            results: { ...results, 'booking-b': { ...outcome, extra: 'upstream-only' } },
          }),
        ],
        fields,
      );
      // Act
      const result = await actions.sendEmails(event);
      // Assert
      expect(result).toEqual({ success: true, results: { ...results, 'booking-b': expected } });
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it('SendEmails_ExpiredAccess_Expect_RefreshBeforeParsingAndSingleDispatchWithRotatedJwt', async () => {
    // Arrange
    const now_ms = Date.UTC(2026, 10, 16);
    vi.useFakeTimers();
    vi.setSystemTime(now_ms);
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const token = (lifetime_s: number): string =>
      `header.${Buffer.from(JSON.stringify({ exp: now_ms / 1000 + lifetime_s })).toString('base64url')}.signature`;
    const jwt = token(600);
    const refreshToken = token(86400);
    const event = request(
      'expired',
      [
        Response.json({}, { status: 401 }),
        Response.json({ jwt, refreshToken }),
        Response.json(user),
        Response.json({
          data: [{ current: true, deviceId: 'login', loginAt: new Date(now_ms).toISOString() }],
        }),
        Response.json({ results }),
      ],
      fields,
    );
    event.cookies.set('auth_refresh', 'native-refresh', { path: '/' });
    vi.mocked(event.request.formData).mockImplementation(async () => {
      expect(event.fetch).toHaveBeenCalledTimes(4);
      return new Request('http://frontend.test', {
        method: 'POST',
        body: new URLSearchParams(fields),
      }).formData();
    });
    // Act
    const result = await actions.sendEmails(event);
    // Assert
    expect(result).toEqual({ success: true, results });
    const calls = vi.mocked(event.fetch).mock.calls;
    expect(calls.map(([url]) => String(url))).toEqual([
      `${origin}/api/users/me?populate=role`,
      `${origin}/api/auth/refresh`,
      `${origin}/api/users/me?populate=role`,
      `${origin}/api/auth/sessions`,
      `${origin}/api/booking-confirmations/send-emails`,
    ]);
    expect(new Headers(calls[4][1]?.headers).get('Authorization')).toBe(`Bearer ${jwt}`);
    expect(event.cookies.get('auth_token')).toBe(jwt);
    expect(event.cookies.get('auth_refresh')).toBe(refreshToken);
    expect(JSON.stringify(result)).not.toMatch(/signature|native-refresh|public-secret/);
  });

  it.each([
    ['missing IDs', 'bookingIds', undefined],
    ['file IDs', 'bookingIds', new Blob(['[]'])],
    ['malformed IDs', 'bookingIds', '['],
    ['null IDs', 'bookingIds', 'null'],
    ['object IDs', 'bookingIds', '{}'],
    ['empty IDs', 'bookingIds', '[]'],
    ['nonstring ID', 'bookingIds', '[42]'],
    ['blank ID', 'bookingIds', '["  "]'],
    ['missing customizations', 'customizations', undefined],
    ['file customizations', 'customizations', new Blob(['{}'])],
    ['malformed customizations', 'customizations', '{'],
    ['null customizations', 'customizations', 'null'],
    ['array customizations', 'customizations', '[]'],
    ['null customization', 'customizations', '{"booking-a":null}'],
    ['array customization', 'customizations', '{"booking-a":[]}'],
    ['scalar customization', 'customizations', '{"booking-a":"hint"}'],
    ['unknown field', 'customizations', '{"booking-a":{"confirmation_sent":true}}'],
    ['null field', 'customizations', '{"booking-a":{"additional_hint_text":null}}'],
    ['nonstring field', 'customizations', '{"booking-a":{"assigned_time_slot_overwrite":7}}'],
    ['missing zone', 'timeZone', undefined],
    ['file zone', 'timeZone', new Blob(['UTC'])],
    ['empty zone', 'timeZone', ''],
    ['invalid zone', 'timeZone', 'Not/AZone'],
    ['offset zone', 'timeZone', '+01:00'],
  ] satisfies [string, string, string | Blob | undefined][])(
    'SendEmails_%s_Expect_ValidationFailureWithoutDispatch',
    async (_, key, value) => {
      // Arrange
      const values: Record<string, string | Blob> = { ...fields };
      if (value === undefined) delete values[key];
      else values[key] = value;
      const event = request('private-jwt', [Response.json(user)], values);
      // Act
      const result = await actions.sendEmails(event);
      // Assert
      expect(result).toEqual({ status: 400, data: { error: inputError } });
      expect(event.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('SendEmails_MalformedForm_Expect_ValidationFailureWithoutDispatch', async () => {
    // Arrange
    const event = request('private-jwt', [Response.json(user)], fields);
    vi.mocked(event.request.formData).mockRejectedValue(new Error('private-jwt'));
    // Act
    const result = await actions.sendEmails(event);
    // Assert
    expect(result).toEqual({ status: 400, data: { error: inputError } });
    expect(event.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, 400, inputError],
    [401, 401, authenticationError],
    [403, 403, 'Prüfe deine Admin-Berechtigungen, bevor du Bestätigungs-E-Mails versendest.'],
  ])(
    'SendEmails_UpstreamStatus%s_Expect_FixedSafeFailureWithoutReplay',
    async (status, expected, error) => {
      // Arrange
      const event = request(
        'private-jwt',
        [
          Response.json(user),
          Response.json({ error: { message: 'private-jwt public-secret' } }, { status }),
        ],
        fields,
      );
      // Act
      const result = await actions.sendEmails(event);
      // Assert
      expect(result).toEqual({ status: expected, data: { error } });
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['network', new Error('private-jwt public-secret')],
    ['malformed JSON', new Response('{private-jwt')],
    ['missing results', Response.json({})],
    ['null response', Response.json(null)],
    ['null results', Response.json({ results: null })],
    ['array results', Response.json({ results: [] })],
    ['null outcome', Response.json({ results: { ...results, 'booking-b': null } })],
    ['array outcome', Response.json({ results: { ...results, 'booking-b': [] } })],
    ['string outcome', Response.json({ results: { ...results, 'booking-b': 'sent' } })],
    [
      'missing success',
      Response.json({ results: { ...results, 'booking-b': { error: 'Failed' } } }),
    ],
    [
      'nonboolean success',
      Response.json({ results: { ...results, 'booking-b': { success: 'false' } } }),
    ],
    [
      'null error',
      Response.json({ results: { ...results, 'booking-b': { success: false, error: null } } }),
    ],
    [
      'nonstring error',
      Response.json({ results: { ...results, 'booking-b': { success: false, error: 42 } } }),
    ],
  ])('SendEmails_%s_Expect_SafeFailureWithoutReplay', async (_, response) => {
    // Arrange
    const event = request('private-jwt', [Response.json(user), response], fields);
    // Act
    const result = await actions.sendEmails(event);
    // Assert
    const partial = ![
      'network',
      'malformed JSON',
      'missing results',
      'null response',
      'null results',
      'array results',
    ].includes(_);
    expect(result).toEqual({
      status: 502,
      data: {
        error: sendError,
        results: { 'booking-a': partial ? { success: true } : uncertain, 'booking-b': uncertain },
      },
    });
    expect(event.fetch).toHaveBeenCalledTimes(2);
  });

  it.each([200, 500])(
    'SendEmails_PartialOutcomesStatus%s_Expect_KeepSuccessAndIgnoreUnrequestedIds',
    async (status) => {
      // Arrange
      const event = request(
        'private-jwt',
        [
          Response.json(user),
          Response.json(
            {
              results: {
                'booking-a': { success: true },
                unrelated: { success: true },
              },
            },
            { status },
          ),
        ],
        fields,
      );
      // Act
      const result = await actions.sendEmails(event);
      // Assert
      expect(result).toEqual({
        status: 502,
        data: {
          error: sendError,
          results: {
            'booking-a': { success: true },
            'booking-b': uncertain,
          },
        },
      });
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    { success: true, deliveryUncertain: true },
    { success: false, deliveryUncertain: false },
    { success: false, deliveryUncertain: null },
  ])('SendEmails_InvalidUncertainty%j_Expect_NoClaimedSuccess', async (outcome) => {
    // Arrange
    const event = request(
      'private-jwt',
      [Response.json(user), Response.json({ results: { ...results, 'booking-b': outcome } })],
      fields,
    );
    // Act
    const result = await actions.sendEmails(event);
    // Assert
    expect(result).toEqual({
      status: 502,
      data: {
        error: sendError,
        results: { 'booking-a': { success: true }, 'booking-b': uncertain },
      },
    });
  });

  it('SendEmails_PretransportContextFailure_Expect_OrdinaryFailuresWithoutDispatch', async () => {
    // Arrange
    vi.mocked(serverConfig.getServerApiConfig)
      .mockReturnValueOnce({ internalApiBaseUrl: origin, externalApiToken: 'public-secret' })
      .mockImplementationOnce(() => {
        throw new Error('Configuration unavailable');
      });
    const event = request('private-jwt', [Response.json(user)], fields);
    // Act
    const result = await actions.sendEmails(event);
    // Assert
    const error =
      'Der Versand der Bestätigungs-E-Mails konnte nicht gestartet werden. Prüfe deine Verbindung und versuche es erneut.';
    expect(result).toEqual({
      status: 502,
      data: {
        error,
        results: { 'booking-a': { success: false, error }, 'booking-b': { success: false, error } },
      },
    });
    expect(event.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('reconcile sent status action', () => {
  const authError = 'Melde dich als Admin an, bevor du den Versandstatus prüfst.';
  const readError =
    'Der Versandstatus konnte nicht geprüft werden. Prüfe deine Verbindung und wiederhole die Statusprüfung vor einem erneuten Versand.';

  it.each(['missing', 'invalid', 'nonadmin', 'network'])(
    'ReconcileSentStatus_%sAuthentication_Expect_RejectionBeforeParsingOrReads',
    async (state) => {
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
      const event = request(state === 'missing' ? undefined : 'private-jwt', responses, {});
      vi.mocked(event.request.formData).mockRejectedValue(new Error('Must not parse'));
      // Act
      const result = await actions.reconcileSentStatus(event);
      // Assert
      expect(result).toEqual({
        status: state === 'nonadmin' ? 403 : 401,
        data: { error: authError },
      });
      expect(event.request.formData).not.toHaveBeenCalled();
      expect(event.fetch).toHaveBeenCalledTimes(state === 'missing' ? 0 : 1);
    },
  );

  it.each([undefined, new Blob(['[]']), '[', 'null', '{}', '[]', '[42]', '["  "]'])(
    'ReconcileSentStatus_InvalidIds%j_Expect_ValidationBeforeRead',
    async (bookingIds) => {
      // Arrange
      const event = request(
        'private-jwt',
        [Response.json(user)],
        bookingIds === undefined ? {} : { bookingIds },
      );
      // Act
      const result = await actions.reconcileSentStatus(event);
      // Assert
      expect(result).toEqual({
        status: 400,
        data: {
          error: 'Gib eine nicht leere Liste von Buchungs-IDs an, um den Versandstatus zu prüfen.',
        },
      });
      expect(event.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('ReconcileSentStatus_MalformedForm_Expect_ValidationBeforeRead', async () => {
    // Arrange
    const event = request('private-jwt', [Response.json(user)], {});
    vi.mocked(event.request.formData).mockRejectedValue(new Error('Invalid form'));
    // Act
    const result = await actions.reconcileSentStatus(event);
    // Assert
    expect(result).toMatchObject({ status: 400 });
    expect(event.fetch).toHaveBeenCalledTimes(1);
  });

  it('ReconcileSentStatus_MultiplePages_Expect_OnlyRequestedAvailableFlagsWithoutConfigOrWrites', async () => {
    // Arrange
    const inventory = [
      {
        ...loadedBooking,
        confirmation: { ...loadedBooking.confirmation, confirmation_sent: true },
      },
      { ...loadedBooking, documentId: 'booking-b', confirmation: null },
      {
        ...loadedBooking,
        documentId: 'booking-c',
        confirmation: { ...loadedBooking.confirmation, documentId: 'confirmation-c' },
      },
      { ...loadedBooking, documentId: 'unrelated' },
    ];
    const event = request(
      'private-jwt',
      [
        Response.json(user),
        ...inventory.map((booking, index) => Response.json(page([booking], index + 1, 4))),
      ],
      { bookingIds: JSON.stringify(['booking-a', 'booking-b', 'booking-c', 'missing']) },
    );
    // Act
    const result = await actions.reconcileSentStatus(event);
    // Assert
    expect(result).toEqual({
      sentStatuses: {
        'booking-a': { confirmationSent: true, confirmationDocumentId: 'confirmation-a' },
        'booking-b': { confirmationSent: false },
        'booking-c': { confirmationSent: false, confirmationDocumentId: 'confirmation-c' },
      },
    });
    expect(event.cookies.get('auth_token')).toBe('private-jwt');
    expect(event.fetch).toHaveBeenCalledTimes(5);
    for (const [url, options] of vi.mocked(event.fetch).mock.calls.slice(1)) {
      expect(new URL(String(url)).pathname).toBe('/api/bookings');
      expect(options?.method).toBeUndefined();
      expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
      expect(options).toMatchObject({ cache: 'no-store', credentials: 'omit', redirect: 'error' });
    }
  });

  it('ReconcileSentStatus_NonpositiveSlotDuration_Expect_CorrectionAndReloadGuidanceWithoutFlagsOrWrite', async () => {
    // Arrange
    const event = request(
      'private-jwt',
      [
        Response.json(user),
        Response.json(
          page([
            {
              ...loadedBooking,
              time_slots: [{ ...slot, end: slot.start, private: 'private-jwt public-secret' }],
            },
          ]),
        ),
      ],
      { bookingIds: fields.bookingIds },
    );

    // Act
    const result = await actions.reconcileSentStatus(event);

    // Assert
    expect(result).toMatchObject({
      status: 502,
      data: { error: expect.stringMatching(/Ende.*Beginn/) },
    });
    expect(result).not.toHaveProperty('sentStatuses');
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

  it.each([
    new Error('private-jwt'),
    new Response('{'),
    Response.json({}, { status: 401 }),
    Response.json({}, { status: 403 }),
    Response.json({}, { status: 500 }),
    Response.json(
      page([
        {
          ...loadedBooking,
          confirmation: { ...loadedBooking.confirmation, confirmation_sent: 'true' },
        },
      ]),
    ),
    ...[undefined, null, '', '  ', 42].map((documentId) =>
      Response.json(
        page([
          {
            ...loadedBooking,
            confirmation: { ...loadedBooking.confirmation, confirmation_sent: true, documentId },
          },
        ]),
      ),
    ),
  ])(
    'ReconcileSentStatus_ReadFailure%j_Expect_ActionableFailureWithoutLogoutOrReplay',
    async (response) => {
      // Arrange
      const event = request('private-jwt', [Response.json(user), response], {
        bookingIds: fields.bookingIds,
      });
      // Act
      const result = await actions.reconcileSentStatus(event);
      // Assert
      expect(result).toEqual({ status: 502, data: { error: readError } });
      expect(event.cookies.get('auth_token')).toBe('private-jwt');
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );
});

const customizationPatch = {
  additional_hint_text: '',
  assigned_time_slot_overwrite: appointmentTimestamp,
};
const customizationFields = {
  bookingId: 'booking-a',
  expectedOwnerId: String(user.id),
  customization: JSON.stringify(customizationPatch),
};
const savedConfirmation = {
  documentId: 'confirmation-a',
  assigned_time_slot: slot,
  assigned_team: { documentId: 'team-current', name: 'Current team', date: '2026-12-07' },
  confirmation_sent: false,
  ...customizationPatch,
};
const customizationAuthenticationError =
  'Melde dich als Admin an, bevor du Anpassungen speicherst.';
const customizationInputError =
  'Gib eine Buchung, die aktuelle Konto-ID und mindestens ein anzupassendes Feld an.';
const customizationError =
  'Die Anpassungen konnten nicht gespeichert werden. Prüfe deine Verbindung und versuche es erneut.';

describe('save customization action', () => {
  it.each([
    [slot.start, false],
    ['2026-12-06T16:59:59.999Z', false],
    ['2026-12-06T18:00:00+01:00', false],
    ['2026-12-06T18:30:00+01:00', true],
  ] as const)(
    'SaveCustomization_SavedSlotEnd%s_Expect_RejectNonpositiveDurationWithoutFalseAcknowledgmentOrTimestampRewrite',
    async (end, valid) => {
      // Arrange
      const event = request(
        'private-jwt',
        [
          Response.json(user),
          Response.json({
            data: {
              ...savedConfirmation,
              assigned_time_slot: { ...slot, end, jwt: 'private-jwt public-secret' },
            },
          }),
        ],
        customizationFields,
      );

      // Act
      const result = await actions.saveCustomization(event);

      // Assert
      if (valid) {
        expect(result).toMatchObject({
          customization: {
            assigned_time_slot: { documentId: slot.documentId, start: slot.start, end },
          },
        });
      } else {
        expect(result).toMatchObject({
          status: 502,
          data: { error: expect.stringMatching(/Ende.*Beginn/) },
        });
        expect(result).not.toHaveProperty('customization');
        expect(JSON.stringify(result)).toMatch(/korrigier/i);
        expect(JSON.stringify(result)).toMatch(/neu/);
      }
      expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret/);
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it('SaveCustomization_PreviousAccountOwner_Expect_ConflictBeforeUpstreamMutation', async () => {
    // Arrange
    const event = request('private-jwt', [Response.json({ ...user, id: 42 })], customizationFields);
    event.locals.user = user;
    // Act
    const result = await actions.saveCustomization(event);
    // Assert
    expect(result).toEqual({
      status: 409,
      data: {
        error:
          'Das Konto hat sich geändert. Lade diese Seite neu, bevor du Anpassungen speicherst.',
      },
    });
    expect(vi.mocked(event.fetch).mock.calls.map(([url]) => String(url))).toEqual([
      `${origin}/api/users/me?populate=role`,
    ]);
    expect(event.cookies.get('auth_token')).toBe('private-jwt');
    expect(event.locals.user?.id).toBe(42);
  });

  it.each(['missing', 'invalid', 'nonadmin', 'network'])(
    'SaveCustomization_%sAuthentication_Expect_FailureBeforeParsingOrDispatch',
    async (state) => {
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
      const event = request(state === 'missing' ? undefined : 'untrusted', responses, {});
      event.locals.user = user;
      event.locals.jwt = 'forged-local-jwt';
      vi.mocked(event.request.formData).mockRejectedValue(new Error('Do not parse'));
      // Act
      const result = await actions.saveCustomization(event);
      // Assert
      expect(result).toEqual({
        status: state === 'nonadmin' ? 403 : 401,
        data: { error: customizationAuthenticationError },
      });
      expect(event.request.formData).not.toHaveBeenCalled();
      expect(vi.mocked(event.fetch).mock.calls.map(([url]) => String(url))).toEqual(
        state === 'missing' ? [] : [`${origin}/api/users/me?populate=role`],
      );
    },
  );

  it.each([
    ['both fields', customizationPatch, savedConfirmation],
    [
      'omitted overwrite',
      { additional_hint_text: 'New hint' },
      {
        ...savedConfirmation,
        additional_hint_text: 'New hint',
        assigned_time_slot_overwrite: null,
      },
    ],
    [
      'cleared hint with retained overwrite',
      { additional_hint_text: '' },
      { ...savedConfirmation, additional_hint_text: '' },
    ],
    [
      'appointment-only with authoritative reassignment',
      { assigned_time_slot_overwrite: appointmentTimestamp },
      {
        ...savedConfirmation,
        assigned_time_slot: { ...slot, documentId: 'reassigned-slot' },
        assigned_time_slot_overwrite: appointmentTimestamp,
        additional_hint_text: 'Keep this hint',
      },
    ],
    [
      'omitted hint',
      { assigned_time_slot_overwrite: null },
      {
        ...savedConfirmation,
        assigned_time_slot_overwrite: null,
        additional_hint_text: 'Retained',
        confirmation_sent: true,
      },
    ],
  ])(
    'SaveCustomization_%s_Expect_PrivatePatchAndProjectedSavedMetadata',
    async (_, patch, saved) => {
      // Arrange
      const event = request(
        'private-jwt',
        [
          Response.json(user),
          Response.json({
            data: { ...saved, jwt: 'private-jwt', api_token: 'public-secret' },
          }),
        ],
        {
          bookingId: ' booking-a ',
          expectedOwnerId: String(user.id),
          customization: JSON.stringify(patch),
        },
      );
      // Act
      const result = await actions.saveCustomization(event);
      // Assert
      expect(result).toEqual({
        customization: {
          bookingId: 'booking-a',
          documentId: saved.documentId,
          confirmationSent: saved.confirmation_sent,
          assigned_time_slot: saved.assigned_time_slot,
          assigned_team: saved.assigned_team,
          assigned_time_slot_overwrite: saved.assigned_time_slot_overwrite,
          assigned_visit_duration_ms: null,
          additional_hint_text: saved.additional_hint_text,
        },
      });
      expect(event.fetch).toHaveBeenCalledTimes(2);
      const [url, options] = vi.mocked(event.fetch).mock.calls[1];
      expect(url).toBe(`${origin}/api/booking-confirmations`);
      expect(options).toMatchObject({
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({ data: { booking: 'booking-a', ...patch } }),
      });
      expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
      expect(new Headers(options?.headers).get('Content-Type')).toBe('application/json');
      expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret|api_token/);
    },
  );

  it.each([
    ['missing owner', 'expectedOwnerId', undefined],
    ['file owner', 'expectedOwnerId', new Blob(['7'])],
    ['blank owner', 'expectedOwnerId', ''],
    ['invalid owner', 'expectedOwnerId', 'admin'],
    ['zero owner', 'expectedOwnerId', '0'],
    ['negative owner', 'expectedOwnerId', '-7'],
    ['fractional owner', 'expectedOwnerId', '7.5'],
    ['infinite owner', 'expectedOwnerId', 'Infinity'],
    ['unsafe integer owner', 'expectedOwnerId', '9007199254740992'],
    ['missing ID', 'bookingId', undefined],
    ['blank ID', 'bookingId', '  '],
    ['file ID', 'bookingId', new Blob(['booking-a'])],
    ['missing patch', 'customization', undefined],
    ['malformed patch', 'customization', '{'],
    ['file patch', 'customization', new Blob(['{}'])],
    ['null patch', 'customization', 'null'],
    ['array patch', 'customization', '[]'],
    ['scalar patch', 'customization', '"hint"'],
    ['empty patch', 'customization', '{}'],
    ['unknown field', 'customization', '{"confirmation_sent":false}'],
    [
      'mixed unknown field',
      'customization',
      '{"additional_hint_text":"hint","assigned_time_slot":null}',
    ],
    ['null field', 'customization', '{"additional_hint_text":null}'],
    ['nonstring field', 'customization', '{"assigned_time_slot_overwrite":42}'],
  ] satisfies [string, string, string | Blob | undefined][])(
    'SaveCustomization_%s_Expect_ValidationFailureWithoutDispatch',
    async (_, key, value) => {
      // Arrange
      const values: Record<string, string | Blob> = { ...customizationFields };
      if (value === undefined) delete values[key];
      else values[key] = value;
      const event = request('private-jwt', [Response.json(user)], values);
      // Act
      const result = await actions.saveCustomization(event);
      // Assert
      expect(result).toEqual({ status: 400, data: { error: customizationInputError } });
      expect(event.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('SaveCustomization_MalformedForm_Expect_ValidationFailureWithoutDispatch', async () => {
    // Arrange
    const event = request('private-jwt', [Response.json(user)], customizationFields);
    vi.mocked(event.request.formData).mockRejectedValue(new Error('private-jwt'));
    // Act
    const result = await actions.saveCustomization(event);
    // Assert
    expect(result).toEqual({ status: 400, data: { error: customizationInputError } });
    expect(event.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, 502, customizationError],
    [401, 401, customizationAuthenticationError],
    [
      403,
      403,
      'Prüfe deine Admin-Berechtigungen und die Routenplanungsfrist. Lade die Buchungen neu und versuche es erneut.',
    ],
    [503, 502, customizationError],
  ])(
    'SaveCustomization_UpstreamStatus%s_Expect_SafeFailureWithoutReplay',
    async (status, expected, error) => {
      // Arrange
      const event = request(
        'private-jwt',
        [
          Response.json(user),
          Response.json(
            {
              error: 'private-jwt public-secret',
            },
            { status },
          ),
        ],
        customizationFields,
      );
      // Act
      const result = await actions.saveCustomization(event);
      // Assert
      expect(result).toEqual({ status: expected, data: { error } });
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['network', new Error('private-jwt public-secret')],
    ['malformed JSON', new Response('{private-jwt')],
    ['null response', Response.json(null)],
    ['missing data', Response.json({})],
    ['null data', Response.json({ data: null })],
    ['array data', Response.json({ data: [] })],
    ...(
      [
        ['missing identity', { ...savedConfirmation, documentId: undefined }],
        ['blank identity', { ...savedConfirmation, documentId: '  ' }],
        ['nonstring identity', { ...savedConfirmation, documentId: 42 }],
        ['missing sent flag', { ...savedConfirmation, confirmation_sent: undefined }],
        ['nonboolean sent flag', { ...savedConfirmation, confirmation_sent: 'false' }],
        ['missing slot', { ...savedConfirmation, assigned_time_slot: undefined }],
        [
          'missing slot identity',
          { ...savedConfirmation, assigned_time_slot: { ...slot, documentId: undefined } },
        ],
        [
          'invalid slot start',
          { ...savedConfirmation, assigned_time_slot: { ...slot, start: 'invalid' } },
        ],
        [
          'timezone-less slot start',
          { ...savedConfirmation, assigned_time_slot: { ...slot, start: '2026-12-06T17:00:00' } },
        ],
        ['invalid slot end', { ...savedConfirmation, assigned_time_slot: { ...slot, end: null } }],
        [
          'timezone-less slot end',
          { ...savedConfirmation, assigned_time_slot: { ...slot, end: '2026-12-06T17:30:00' } },
        ],
        ['missing hint', { ...savedConfirmation, additional_hint_text: undefined }],
        ['nonstring hint', { ...savedConfirmation, additional_hint_text: 42 }],
        ['missing overwrite', { ...savedConfirmation, assigned_time_slot_overwrite: undefined }],
        ['nonstring overwrite', { ...savedConfirmation, assigned_time_slot_overwrite: [] }],
        ['mismatched hint', { ...savedConfirmation, additional_hint_text: 'Other' }],
        [
          'mismatched overwrite',
          { ...savedConfirmation, assigned_time_slot_overwrite: '2026-12-06T19:30:00.000Z' },
        ],
        ['clearing lost to null', { ...savedConfirmation, additional_hint_text: null }],
      ] satisfies [string, Record<string, unknown>][]
    ).map(([label, saved]): [string, Response] => [label, Response.json({ data: saved })]),
  ] satisfies [string, Response | Error][])(
    'SaveCustomization_%s_Expect_SafeFailureWithoutReplay',
    async (_, response) => {
      // Arrange
      const event = request('private-jwt', [Response.json(user), response], customizationFields);
      // Act
      const result = await actions.saveCustomization(event);
      // Assert
      expect(result).toEqual({ status: 502, data: { error: customizationError } });
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([undefined, ...invalidAppointmentOverrides])(
    'SaveCustomization_InvalidSavedOverwrite%jWithHintOnlyPatch_Expect_SafeFailure',
    async (assigned_time_slot_overwrite) => {
      // Arrange
      const event = request(
        'private-jwt',
        [
          Response.json(user),
          Response.json({ data: { ...savedConfirmation, assigned_time_slot_overwrite } }),
        ],
        {
          ...customizationFields,
          customization: JSON.stringify({ additional_hint_text: '' }),
        },
      );
      // Act
      const result = await actions.saveCustomization(event);
      // Assert
      expect(result).toEqual({ status: 502, data: { error: customizationError } });
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    [appointmentTimestamp, appointmentTimestamp],
    [offsetAppointmentTimestamp, appointmentTimestamp],
    [appointmentTimestamp, offsetAppointmentTimestamp],
    [offsetAppointmentTimestamp, offsetAppointmentTimestamp],
  ])(
    'SaveCustomization_SubmittedTimestamp%sAndSavedTimestamp%s_Expect_CanonicalRequestAndAcknowledgement',
    async (submittedTimestamp, savedTimestamp) => {
      // Arrange
      const event = request(
        'private-jwt',
        [
          Response.json(user),
          Response.json({
            data: { ...savedConfirmation, assigned_time_slot_overwrite: savedTimestamp },
          }),
        ],
        {
          ...customizationFields,
          customization: JSON.stringify({
            ...customizationPatch,
            assigned_time_slot_overwrite: submittedTimestamp,
          }),
        },
      );
      // Act
      const result = await actions.saveCustomization(event);
      // Assert
      expect(result).toEqual({
        customization: {
          bookingId: 'booking-a',
          documentId: savedConfirmation.documentId,
          confirmationSent: savedConfirmation.confirmation_sent,
          assigned_time_slot: slot,
          assigned_team: savedConfirmation.assigned_team,
          assigned_visit_duration_ms: null,
          ...customizationPatch,
        },
      });
      expect(event.fetch).toHaveBeenCalledTimes(2);
      expect(vi.mocked(event.fetch).mock.calls[1][1]?.body).toBe(
        JSON.stringify({ data: { booking: 'booking-a', ...customizationPatch } }),
      );
    },
  );
});

const previewFields = {
  bookingId: 'booking-a',
  customization: JSON.stringify({
    assigned_time_slot_overwrite: null,
    additional_hint_text: 'A\nB',
  }),
  timeZone: 'Asia/Tokyo',
};
const previewContent = { subject: 'Visit', html: '<p>A<br />B</p>', text: 'A\nB' };
const previewAuthenticationError = 'Melde dich als Admin an, bevor du die E-Mail-Vorschau öffnest.';
const previewInputError =
  'Gib eine Buchung, gültige Anpassungen und die konfigurierte E-Mail-Zeitzone an. Lade die Seite neu und prüfe die aktuelle Vorschau.';
const previewError = 'Die E-Mail-Vorschau konnte nicht geladen werden. Bitte versuche es erneut.';

describe('preview email action', () => {
  it.each(['missing', 'invalid', 'nonadmin', 'network'])(
    'Preview_%sAuthentication_Expect_FailureBeforeParsingOrProtectedWork',
    async (state) => {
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
      const event = request(state === 'missing' ? undefined : 'untrusted', responses, {});
      event.locals.user = user;
      event.locals.jwt = 'forged-local-jwt';
      vi.mocked(event.request.formData).mockRejectedValue(new Error('Do not parse'));
      // Act
      const result = await actions.previewEmail(event);
      // Assert
      expect(result).toEqual({
        status: state === 'nonadmin' ? 403 : 401,
        data: { error: previewAuthenticationError },
      });
      expect(event.request.formData).not.toHaveBeenCalled();
      expect(vi.mocked(event.fetch).mock.calls.map(([url]) => String(url))).toEqual(
        state === 'missing' ? [] : [`${origin}/api/users/me?populate=role`],
      );
    },
  );

  it.each([
    ['omitted', undefined, undefined],
    ['empty object', '{}', {}],
    [
      'offset timestamp',
      JSON.stringify({ assigned_time_slot_overwrite: offsetAppointmentTimestamp }),
      { assigned_time_slot_overwrite: appointmentTimestamp },
    ],
    [
      'explicit clearing and newlines',
      previewFields.customization,
      JSON.parse(previewFields.customization),
    ],
  ])(
    'Preview_%sCustomization_Expect_CanonicalPrivateRequestAndProjectedContent',
    async (_, customization, expected) => {
      // Arrange
      const values: Record<string, string> = { ...previewFields };
      if (customization === undefined) delete values.customization;
      else values.customization = customization;
      const event = request(
        'private-jwt',
        [
          Response.json(user),
          Response.json({ ...previewContent, jwt: 'private-jwt', extra: 'public-secret' }),
        ],
        values,
      );
      // Act
      const result = await actions.previewEmail(event);
      // Assert
      expect(result).toEqual(previewContent);
      expect(event.fetch).toHaveBeenCalledTimes(2);
      const [url, options] = vi.mocked(event.fetch).mock.calls[1];
      expect(url).toBe(`${origin}/api/booking-confirmations/preview-email`);
      expect(options).toMatchObject({
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({
          bookingId: 'booking-a',
          ...(expected === undefined ? {} : { customization: expected }),
          timeZone: 'Asia/Tokyo',
        }),
      });
      expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
      expect(new Headers(options?.headers).get('Content-Type')).toBe('application/json');
    },
  );

  it.each([
    ['missing ID', 'bookingId', undefined],
    ['file ID', 'bookingId', new Blob(['booking-a'])],
    ['blank ID', 'bookingId', '  '],
    ['padded ID', 'bookingId', ' booking-a '],
    ['path ID', 'bookingId', '../booking-a'],
    ['malformed customization', 'customization', '{'],
    ['file customization', 'customization', new Blob(['{}'])],
    ['null customization', 'customization', 'null'],
    ['array customization', 'customization', '[]'],
    ['scalar customization', 'customization', '"hint"'],
    ['unknown customization field', 'customization', '{"confirmation_sent":true}'],
    ['null customization field', 'customization', '{"additional_hint_text":null}'],
    ['nonstring customization field', 'customization', '{"assigned_time_slot_overwrite":42}'],
    ['missing zone', 'timeZone', undefined],
    ['file zone', 'timeZone', new Blob(['UTC'])],
    ['blank zone', 'timeZone', ''],
    ['padded zone', 'timeZone', ' UTC '],
    ['invalid zone', 'timeZone', 'Not/AZone'],
    ['offset zone', 'timeZone', '+01:00'],
  ] satisfies [string, string, string | Blob | undefined][])(
    'Preview_%s_Expect_ValidationFailureWithoutProtectedWork',
    async (_, key, value) => {
      // Arrange
      const values: Record<string, string | Blob> = { ...previewFields };
      if (value === undefined) delete values[key];
      else values[key] = value;
      const event = request('private-jwt', [Response.json(user)], values);
      // Act
      const result = await actions.previewEmail(event);
      // Assert
      expect(result).toEqual({ status: 400, data: { error: previewInputError } });
      expect(event.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('Preview_MalformedForm_Expect_ValidationFailureWithoutProtectedWork', async () => {
    // Arrange
    const event = request('private-jwt', [Response.json(user)], previewFields);
    vi.mocked(event.request.formData).mockRejectedValue(new Error('private-jwt'));
    // Act
    const result = await actions.previewEmail(event);
    // Assert
    expect(result).toEqual({ status: 400, data: { error: previewInputError } });
    expect(event.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, 400, previewInputError],
    [401, 401, previewAuthenticationError],
    [403, 403, 'Prüfe deine Admin-Berechtigungen, bevor du die E-Mail-Vorschau öffnest.'],
    [404, 502, previewError],
    [500, 502, previewError],
    [503, 502, previewError],
  ])(
    'Preview_UpstreamStatus%s_Expect_FixedSafeFailureWithoutReplay',
    async (status, expected, error) => {
      // Arrange
      const event = request(
        'private-jwt',
        [Response.json(user), Response.json({ error: 'private-jwt public-secret' }, { status })],
        previewFields,
      );
      // Act
      const result = await actions.previewEmail(event);
      // Assert
      expect(result).toEqual({ status: expected, data: { error } });
      expect(event.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['network', new Error('private-jwt public-secret')],
    ['malformed JSON', new Response('{private-jwt')],
    ['null response', Response.json(null)],
    ['array response', Response.json([])],
    ['missing subject', Response.json({ html: '', text: '' })],
    ['nonstring subject', Response.json({ ...previewContent, subject: 1 })],
    ['missing HTML', Response.json({ subject: '', text: '' })],
    ['nonstring HTML', Response.json({ ...previewContent, html: null })],
    ['missing text', Response.json({ subject: '', html: '' })],
    ['nonstring text', Response.json({ ...previewContent, text: {} })],
  ])('Preview_%s_Expect_SafeFailureWithoutReplay', async (_, response) => {
    // Arrange
    const event = request('private-jwt', [Response.json(user), response], previewFields);
    // Act
    const result = await actions.previewEmail(event);
    // Assert
    expect(result).toEqual({ status: 502, data: { error: previewError } });
    expect(event.fetch).toHaveBeenCalledTimes(2);
  });
});

describe.each([
  {
    name: 'SaveCustomization',
    action: actions.saveCustomization,
    values: customizationFields,
    field: 'customization',
    inputError: customizationInputError,
  },
  {
    name: 'Preview',
    action: actions.previewEmail,
    values: previewFields,
    field: 'customization',
    inputError: previewInputError,
  },
  {
    name: 'SendEmails',
    action: actions.sendEmails,
    values: fields,
    field: 'customizations',
    inputError,
  },
])('$name appointment override validation', ({ action, values, field, inputError }) => {
  it.each(invalidAppointmentOverrides)(
    'Action_InvalidOverwrite%j_Expect_ValidationFailureWithoutDispatch',
    async (override) => {
      // Arrange
      const customization = { assigned_time_slot_overwrite: override };
      const event = request('private-jwt', [Response.json(user)], {
        ...values,
        [field]: JSON.stringify(
          field === 'customizations' ? { 'booking-a': customization } : customization,
        ),
      });
      // Act
      const result = await action(event);
      // Assert
      expect(result).toEqual({ status: 400, data: { error: inputError } });
      expect(event.fetch).toHaveBeenCalledTimes(1);
    },
  );
});
