import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as config from '$lib/server/config';
import { load } from './+page.server';
import { POST } from './+server';
import {
  historyFields,
  historyRows,
  maxComparison_bytes,
  withinFieldLimit,
  type ComparisonField,
  type HistorySelection,
} from './history';

const route = 'https://portal.example.test/admin/history';
const api = 'https://internal.example.test';
const jwt = 'test-admin-cookie';
const bookingId = 'booking-a';
const otherId = 'booking-b';
const firstAt = '2026-11-01T10:00:00.000Z';
const middleAt = '2026-11-02T10:00:00.000Z';
const lastAt = '2026-11-03T10:00:00.000Z';
const email = 'parent@example.test';
const privateNotes = 'Private family notes';
const detail = {
  name: 'First child',
  identification_trait: 'Red jacket',
  speech: 'First private speech',
};
const another = { ...detail, name: 'Second child', speech: 'Second private speech' };
const latest = { ...detail, speech: 'Updated private speech' };
const slot = {
  documentId: 'private-slot-id',
  start: '2026-12-06T16:00:00Z',
  end: '2026-12-06T16:30:00Z',
};
const baseState = {
  documentId: bookingId,
  contact_person: { first_name: 'Sample Parent', email, phone_number: '00000' },
  location: { street: 'Private Street' },
  present_location: 'Private hiding place',
  additional_notes: privateNotes,
  time_slots: [slot],
  children: [detail, another],
};

function version(documentId: string, timestamp: string, state: unknown, change: unknown = null) {
  return { documentId, timestamp, state: JSON.stringify(state), change: JSON.stringify(change) };
}

const first = version('initial', firstAt, baseState);
const middle = version('middle', middleAt, {
  ...baseState,
  contact_person: { ...baseState.contact_person, email: 'temporary@example.test' },
  children: [another],
});
const last = version(
  'latest',
  lastAt,
  { ...baseState, children: [latest, another], confirmation: { confirmation_sent: true } },
  { after: { assigned_time_slot: slot.documentId } },
);
const other = version('unrelated', middleAt, {
  ...baseState,
  documentId: otherId,
  contact_person: { first_name: 'Other Parent' },
});
const selection: HistorySelection = {
  bookingId,
  beforeId: first.documentId,
  afterId: last.documentId,
  cutoff: middleAt,
  individual: false,
  fields: ['Kinder', 'E-Mail'],
};

function page(data: unknown[], number = 1, pageSize = 100, total = data.length) {
  return Response.json({
    data,
    meta: { pagination: { page: number, pageSize, total, pageCount: Math.ceil(total / pageSize) } },
  });
}

function verified(type = 'admin'): Response {
  return Response.json({
    id: 1,
    username: 'operator',
    email: 'operator@example.test',
    role: { id: 2, name: type, type },
  });
}

function event(
  request: Request,
  responses: Response[],
  token: string | null = jwt,
): Parameters<typeof POST>[0] & Parameters<typeof load>[0] {
  return {
    request,
    url: new URL(request.url),
    cookies: {
      get: vi.fn((name: string) => (name === 'auth_token' ? (token ?? undefined) : undefined)),
      delete: vi.fn(),
    },
    fetch: vi.fn(async () => {
      const response = responses.shift();
      if (!response) throw new Error('Unexpected upstream request');
      return response;
    }),
    locals: {},
    setHeaders: vi.fn(),
  } as unknown as Parameters<typeof POST>[0] & Parameters<typeof load>[0];
}

function comparisonRequest(
  body: BodyInit | null = JSON.stringify(selection),
  origin: string | null = new URL(route).origin,
): Request {
  return new Request(route, {
    method: 'POST',
    body,
    headers: {
      ...(origin === null ? {} : { origin }),
      'content-type': 'application/json',
      authorization: 'Bearer untrusted-browser-token',
    },
  });
}

async function expectPrivateFailure(response: Response, status: number): Promise<void> {
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  await expect(response.json()).resolves.toBeNull();
}

function expectPrivateReads(request: ReturnType<typeof event>, reads: string[]): void {
  const calls = vi.mocked(request.fetch).mock.calls;
  expect(calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/api/users/me', ...reads]);
  for (const [url, options] of calls) {
    expect(new URL(String(url)).origin).toBe(api);
    expect(new Headers(options?.headers).get('authorization')).toBe(`Bearer ${jwt}`);
    expect(options).toMatchObject({ cache: 'no-store', credentials: 'omit', redirect: 'error' });
  }
}

beforeEach(() => {
  vi.spyOn(config, 'getServerApiConfig').mockReturnValue({
    internalApiBaseUrl: api,
    externalApiToken: 'unused-public-token',
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('admin history page data', () => {
  it.each([true, false])(
    'LoadAndCompare_RenameAfterUnrecordedSend_Expect_NoRenameRowOrBaseline (individual=%s)',
    async (individual) => {
      // Arrange
      const unsentState = { ...baseState, confirmation: { confirmation_sent: false } };
      const assigned = version('assigned', firstAt, unsentState);
      const sentState = { ...unsentState, confirmation: { confirmation_sent: true } };
      const renameChange = {
        actor: { id: 1 },
        before: { assigned_team_name: 'Old team' },
        after: { assigned_team_name: 'New team' },
      };
      const renamed = version('renamed', middleAt, sentState, renameChange);
      const moved = version(
        'moved',
        lastAt,
        { ...sentState, confirmation: { confirmation_sent: false } },
        {
          ...renameChange,
          before: { ...renameChange.before, assigned_time_slot: null },
          after: { ...renameChange.after, assigned_time_slot: slot.documentId },
        },
      );
      const laterEditPages = () => [
        page([assigned], 1, 1, 3),
        page([renamed], 2, 1, 3),
        page([moved], 3, 1, 3),
      ];
      const list = (pages: Response[]) => load(event(new Request(route), [verified(), ...pages]));
      const compare = (pages: Response[], afterId: string, fields: HistorySelection['fields']) =>
        POST(
          event(
            comparisonRequest(
              JSON.stringify({
                bookingId,
                beforeId: assigned.documentId,
                afterId,
                cutoff: afterId === renamed.documentId ? middleAt : lastAt,
                individual,
                fields,
              }),
            ),
            [verified(), ...pages],
          ),
        );

      // Act
      const atRename = await list([page([assigned, renamed])]);
      const rejectedRename = await compare([page([assigned, renamed])], renamed.documentId, [
        'Versandstatus',
      ]);
      const afterMove = await list(laterEditPages());
      const comparison = await compare(laterEditPages(), moved.documentId, [
        'Zugewiesener Zeitslot',
        'Versandstatus',
      ]);

      // Assert
      expect(
        historyRows(atRename.histories[0].history, middleAt, individual, [...historyFields]),
      ).toEqual([]);
      const wideWindow = historyRows(atRename.histories[0].history, firstAt, individual, [
        ...historyFields,
      ]);
      expect(wideWindow).toMatchObject([
        {
          id: assigned.documentId,
          beforeId: null,
          afterId: assigned.documentId,
          at: firstAt,
        },
      ]);
      expect(wideWindow[0].fields).not.toContain('Versandstatus');
      await expectPrivateFailure(rejectedRename, 404);
      expect(
        historyRows(afterMove.histories[0].history, lastAt, individual, [...historyFields]),
      ).toEqual([
        {
          id: moved.documentId,
          beforeId: assigned.documentId,
          afterId: moved.documentId,
          at: lastAt,
          fields: ['Zugewiesener Zeitslot'],
        },
      ]);
      expect(comparison.status).toBe(200);
      await expect(comparison.json()).resolves.toEqual([
        {
          field: 'Zugewiesener Zeitslot',
          before: '',
          after: JSON.stringify([slot.start, slot.end, null]),
        },
      ]);
    },
  );

  it('Load_SentFlagTransition_Expect_OneVersandstatusChange', async () => {
    // Arrange
    const assigned = version(
      'assigned',
      firstAt,
      { ...baseState, confirmation: { confirmation_sent: false } },
      { after: { assigned_time_slot: slot.documentId, confirmation_sent: false } },
    );
    const sent = version(
      'sent',
      middleAt,
      { ...baseState, confirmation: { confirmation_sent: true } },
      { before: { confirmation_sent: false }, after: { confirmation_sent: true } },
    );
    const entries = [assigned, sent];
    const request = event(new Request(`${route}?bookingId=${bookingId}`), [
      verified(),
      page(entries),
    ]);
    const comparison = event(
      comparisonRequest(
        JSON.stringify({
          ...selection,
          beforeId: assigned.documentId,
          afterId: sent.documentId,
          individual: true,
          fields: ['Versandstatus'],
        }),
      ),
      [verified(), page(entries)],
    );

    // Act
    const data = await load(request);
    const response = await POST(comparison);

    // Assert
    expect(historyRows(data.histories[0].history, middleAt, true, [...historyFields])).toEqual([
      {
        id: 'sent',
        beforeId: 'assigned',
        afterId: 'sent',
        at: middleAt,
        fields: ['Versandstatus'],
      },
    ]);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual([
      { field: 'Versandstatus', before: 'Nicht versendet', after: 'Versendet' },
    ]);
  });

  it.each([
    [null, [first, middle, other, last], [bookingId, otherId]],
    [bookingId, [first, middle, last], [bookingId]],
    ['missing-booking', [], []],
  ])(
    'Load_BookingFilter%s_Expect_ChronologicalEqualityMarkersWithoutSnapshotValues',
    async (filter, entries, ids) => {
      // Arrange
      const url = new URL(route);
      if (filter !== null) url.searchParams.set('bookingId', filter);
      const request = event(new Request(url), [verified(), page(entries)]);

      // Act
      const data = await load(request);

      // Assert
      const history = data.histories;
      expect(data.bookingId).toBe(filter);
      expect(history.map(({ id }) => id)).toEqual(ids);
      if (history.length) {
        expect(history[0].name).toBe('Sample Parent');
        const [old, temporary, current] = history[0].history;
        expect(history[0].history.map(({ id, at }) => [id, at])).toEqual([
          [first.documentId, firstAt],
          [middle.documentId, middleAt],
          [last.documentId, lastAt],
        ]);
        expect(old.fields['E-Mail']).toBe(current.fields['E-Mail']);
        expect(old.fields['E-Mail']).not.toBe(temporary.fields['E-Mail']);
        expect(old.fields.Versandstatus).toBe(0);
        expect(current.fields.Versandstatus).toBeGreaterThan(0);
        for (const entry of history.flatMap((group) => group.history)) {
          expect(Object.keys(entry).sort()).toEqual(
            entry.id === last.documentId
              ? ['at', 'fields', 'id', 'slotTiming']
              : ['at', 'fields', 'id'],
          );
          if (entry.id === last.documentId) expect(Number.isInteger(entry.slotTiming)).toBe(true);
          expect(Object.keys(entry.fields)).toEqual(historyFields);
          expect(Object.values(entry.fields).every(Number.isInteger)).toBe(true);
        }
      }
      expect(JSON.stringify(data)).not.toMatch(
        /parent@example|Private|private-slot-id|First child|00000|test-admin-cookie/,
      );
      expect(request.setHeaders).toHaveBeenCalledExactlyOnceWith({
        'cache-control': 'private, no-store',
      });
      expectPrivateReads(request, ['/api/booking-histories']);
      const [input, options] = vi.mocked(request.fetch).mock.calls[1];
      expect(new URL(String(input)).searchParams.get('filters[booking][documentId][$eq]')).toBe(
        filter,
      );
      if (filter !== null) expect(options?.signal).toBeInstanceOf(AbortSignal);
    },
  );

  it('Load_RetainedDeletion_Expect_PublicMarkersWithoutFamilyData', async () => {
    // Arrange
    const tombstone = version('tombstone', lastAt, baseState, { operation: 'delete' });
    const request = event(new Request(`${route}?bookingId=${bookingId}`), [
      verified(),
      page([first, tombstone]),
    ]);

    // Act
    const data = await load(request);

    // Assert
    expect(data.histories[0].history.at(-1)).toMatchObject({ id: 'tombstone', deleted: true });
    expect(JSON.stringify(data)).not.toContain(email);
    expectPrivateReads(request, ['/api/booking-histories']);
  });

  it('Load_SparseLegacyAssignmentThenSendAndSlotEdit_Expect_OnlyRealChanges', async () => {
    // Arrange
    const state = { ...baseState, time_slots: [] };
    const legacy = version('sparse', firstAt, state, {
      after: { assigned_time_slot: slot.documentId },
    });
    const sent = version('sent', middleAt, {
      ...state,
      confirmation: { confirmation_sent: true, assigned_time_slot: slot },
    });
    const edited = version('slot-edited', lastAt, {
      ...state,
      confirmation: {
        confirmation_sent: true,
        assigned_time_slot: { ...slot, end: '2026-12-06T17:00:00Z' },
      },
    });
    const request = event(new Request(`${route}?bookingId=${bookingId}`), [
      verified(),
      page([legacy, sent], 1, 2, 3),
      page([edited], 2, 2, 3),
    ]);

    // Act
    const data = await load(request);
    const rows = historyRows(data.histories[0].history, middleAt, true, [
      'Versandstatus',
      'Zugewiesener Zeitslot',
    ]);

    // Assert
    expect(rows.map(({ id, fields }) => [id, fields])).toEqual([
      ['slot-edited', ['Zugewiesener Zeitslot']],
      ['sent', ['Versandstatus']],
    ]);
    expectPrivateReads(request, ['/api/booking-histories', '/api/booking-histories']);
    expect(JSON.stringify(data)).not.toContain(slot.documentId);
    const comparison = await POST(
      event(
        comparisonRequest(
          JSON.stringify({
            ...selection,
            beforeId: sent.documentId,
            afterId: edited.documentId,
            cutoff: middleAt,
            individual: true,
            fields: ['Zugewiesener Zeitslot'],
          }),
        ),
        [verified(), page([legacy, sent, edited])],
      ),
    );
    expect(await comparison.json()).toEqual([
      {
        field: 'Zugewiesener Zeitslot',
        before: JSON.stringify([slot.start, slot.end, null]),
        after: JSON.stringify([slot.start, '2026-12-06T17:00:00Z', null]),
      },
    ]);
  });

  it('Load_EmptyBookingFilter_Expect_EmptyListWithoutAnUnscopedRead', async () => {
    // Arrange
    const request = event(new Request(`${route}?bookingId=`), [verified()]);

    // Act
    const result = await load(request);

    // Assert
    expect(result).toEqual({ bookingId: '', histories: [] });
    expectPrivateReads(request, []);
  });

  it.each(['count limit', 'read deadline'] as const)(
    'Load_ScopedHistoryExceeds%s_Expect_LimitStateRatherThanPartialList',
    async (limit) => {
      // Arrange
      const deadline = AbortSignal.abort(new DOMException('Deadline exceeded', 'TimeoutError'));
      if (limit === 'read deadline') vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline);
      const request = event(new Request(`${route}?bookingId=${bookingId}`), [
        verified(),
        limit === 'count limit' ? page([first], 1, 100, 2_001) : page([first]),
      ]);

      // Act
      const result = await load(request);

      // Assert
      expect(result).toEqual({ bookingId, histories: [], scopedReadLimited: true });
      expectPrivateReads(request, ['/api/booking-histories']);
    },
  );

  it('Load_NoAdminCookie_Expect_LoginRedirectWithoutUpstreamRead', async () => {
    // Arrange
    const request = event(new Request(route), [], null);

    // Act
    const result = load(request);

    // Assert
    await expect(result).rejects.toMatchObject({ status: 303, location: '/admin/login' });
    expect(request.fetch).not.toHaveBeenCalled();
  });

  it('Load_HistoryPermissionDenied_Expect_ActionableErrorWithoutUpstreamDetails', async () => {
    // Arrange
    const request = event(new Request(`${route}?bookingId=${bookingId}`), [
      verified(),
      Response.json({ secret: email }, { status: 403 }),
    ]);

    // Act
    const result = load(request);

    // Assert
    await expect(result).rejects.toMatchObject({
      status: 502,
      body: { message: expect.stringContaining('Admin-Leseberechtigung') },
    });
    await expect(result).rejects.not.toMatchObject({
      body: { message: expect.stringContaining(email) },
    });
    expectPrivateReads(request, ['/api/booking-histories']);
  });
});

describe('admin history comparison', () => {
  it.each([null, 'https://unrelated.example.test'])(
    'POST_Origin%s_Expect_ForbiddenWithoutAuthenticationOrBodyRead',
    async (origin) => {
      // Arrange
      const request = event(comparisonRequest(JSON.stringify(selection), origin), [verified()]);

      // Act
      const result = await POST(request);

      // Assert
      await expectPrivateFailure(result, 403);
      expect(request.cookies.get).not.toHaveBeenCalled();
      expect(request.fetch).not.toHaveBeenCalled();
      expect(request.request.bodyUsed).toBe(false);
    },
  );

  it.each([
    { name: 'missing cookie', token: null, responses: () => [] },
    { name: 'rejected JWT', token: jwt, responses: () => [new Response(null, { status: 401 })] },
    { name: 'non-admin account', token: jwt, responses: () => [verified('authenticated')] },
  ])('POST_$name_Expect_NoHistoryOrBodyRead', async ({ token, responses }) => {
    // Arrange
    const request = event(comparisonRequest(), responses(), token);

    // Act
    const result = await POST(request);

    // Assert
    await expectPrivateFailure(result, 403);
    if (token) expectPrivateReads(request, []);
    else expect(request.fetch).not.toHaveBeenCalled();
    expect(request.request.bodyUsed).toBe(false);
  });

  it.each([
    ['missing body', null],
    ['different shape', JSON.stringify(false)],
    ['invalid booking', JSON.stringify({ ...selection, bookingId: '' })],
    ['invalid before version', JSON.stringify({ ...selection, beforeId: 1 })],
    ['invalid after version', JSON.stringify({ ...selection, afterId: null })],
    ['invalid cutoff type', JSON.stringify({ ...selection, cutoff: null })],
    ['short cutoff', JSON.stringify({ ...selection, cutoff: '2026-11-01' })],
    ['unparseable cutoff', JSON.stringify({ ...selection, cutoff: '2026-99-01T00:00:00.000Z' })],
    ['noncanonical cutoff', JSON.stringify({ ...selection, cutoff: '2026-02-31T00:00:00.000Z' })],
    ['invalid mode', JSON.stringify({ ...selection, individual: 'false' })],
    ['scalar field', JSON.stringify({ ...selection, fields: 'Kinder' })],
    ['empty fields', JSON.stringify({ ...selection, fields: [] })],
    ['too many fields', JSON.stringify({ ...selection, fields: [...historyFields, 'Kinder'] })],
    ['unknown field', JSON.stringify({ ...selection, fields: ['state'] })],
    ['duplicate field', JSON.stringify({ ...selection, fields: ['Kinder', 'Kinder'] })],
  ])('POST_%s_Expect_BadRequestWithoutHistoryRead', async (_name, body) => {
    // Arrange
    const request = event(comparisonRequest(body), [verified()]);

    // Act
    const result = await POST(request);

    // Assert
    await expectPrivateFailure(result, 400);
    expectPrivateReads(request, []);
  });

  it('POST_NetSelectionAcrossScopedPages_Expect_BothSelectedChildListsAndNoUnchangedOrUnselectedValues', async () => {
    // Arrange
    const request = event(comparisonRequest(), [
      verified(),
      page([first, middle], 1, 2, 3),
      page([last], 2, 2, 3),
    ]);

    // Act
    const result = await POST(request);

    // Assert
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    await expect(result.json()).resolves.toEqual([
      {
        field: 'Kinder',
        before: { children: [detail, another], notes: privateNotes },
        after: { children: [latest, another], notes: privateNotes },
      },
    ]);
    expectPrivateReads(request, ['/api/booking-histories', '/api/booking-histories']);
    for (const [index, [input, options]] of vi
      .mocked(request.fetch)
      .mock.calls.slice(1)
      .entries()) {
      expect(Object.fromEntries(new URL(String(input)).searchParams)).toEqual({
        'fields[0]': 'state',
        'fields[1]': 'timestamp',
        'fields[2]': 'change',
        'sort[0]': 'timestamp:asc',
        'sort[1]': 'id:asc',
        'filters[booking][documentId][$eq]': bookingId,
        'pagination[page]': String(index + 1),
        'pagination[pageSize]': index === 0 ? '100' : '2',
      });
      expect(options?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('POST_IndividualSelectionAtCutoff_Expect_ImmediatelyPrecedingVersionAndOnlyRequestedChanges', async () => {
    // Arrange
    const body = JSON.stringify({
      ...selection,
      afterId: middle.documentId,
      individual: true,
      fields: ['E-Mail', 'Kinder'],
    });
    const request = event(comparisonRequest(body), [verified(), page([first, middle, last])]);

    // Act
    const result = await POST(request);

    // Assert
    expect(result.status).toBe(200);
    await expect(result.json()).resolves.toEqual([
      { field: 'E-Mail', before: email, after: 'temporary@example.test' },
      {
        field: 'Kinder',
        before: { children: [detail, another], notes: privateNotes },
        after: { children: [another], notes: privateNotes },
      },
    ]);
  });

  it.each([
    {
      name: 'first version',
      patch: { beforeId: null, afterId: first.documentId, cutoff: '', individual: true },
      fields: ['Name', 'Kinder'],
      expected: [
        { field: 'Name', before: '', after: 'Sample Parent' },
        {
          field: 'Kinder',
          before: { children: [], notes: '' },
          after: { children: [detail, another], notes: privateNotes },
        },
      ],
    },
    {
      name: 'assignment and sent status',
      patch: { beforeId: middle.documentId, individual: true },
      fields: ['Versandstatus', 'Zugewiesener Zeitslot'],
      expected: [
        { field: 'Versandstatus', before: 'Nicht versendet', after: 'Versendet' },
        {
          field: 'Zugewiesener Zeitslot',
          before: '',
          after: JSON.stringify([slot.start, slot.end, null]),
        },
      ],
    },
    {
      name: 'previously sent confirmation cleared',
      patch: { beforeId: last.documentId, afterId: 'cleared', individual: true },
      fields: ['Versandstatus'],
      expected: [{ field: 'Versandstatus', before: 'Versendet', after: 'Nicht versendet' }],
    },
  ])('POST_$name_Expect_SelectedPresentationValues', async ({ patch, fields, expected }) => {
    // Arrange
    const cleared = version('cleared', '2026-11-04T10:00:00.000Z', baseState);
    const body = JSON.stringify({ ...selection, ...patch, fields });
    const request = event(comparisonRequest(body), [
      verified(),
      page([first, middle, last, cleared]),
    ]);

    // Act
    const result = await POST(request);

    // Assert
    expect(result.status).toBe(200);
    await expect(result.json()).resolves.toEqual(expected);
  });

  it.each([
    ['nonadjacent individual versions', { individual: true }],
    ['wrong net baseline', { beforeId: middle.documentId }],
    ['before cutoff', { afterId: first.documentId, beforeId: null, individual: true }],
    ['other booking version', { afterId: other.documentId }],
    ['unchanged net field', { fields: ['E-Mail'] }],
  ])('POST_%s_Expect_NoComparison', async (_name, patch) => {
    // Arrange
    const body = JSON.stringify({ ...selection, ...patch });
    const request = event(comparisonRequest(body), [verified(), page([first, middle, last])]);

    // Act
    const result = await POST(request);

    // Assert
    await expectPrivateFailure(result, 404);
  });

  it.each([
    ['no history', () => page([]), 404],
    ['permission denied', () => Response.json({ secret: email }, { status: 403 }), 502],
    ['mismatched booking', () => page([first, other, last]), 502],
    ['excessive snapshot count', () => page([first], 1, 100, 2_001), 413],
  ] as const)(
    'POST_%s_Expect_PrivateFailureWithoutAnotherRead',
    async (_name, upstream, status) => {
      // Arrange
      const request = event(comparisonRequest(), [verified(), upstream()]);

      // Act
      const result = await POST(request);

      // Assert
      await expectPrivateFailure(result, status);
      expectPrivateReads(request, ['/api/booking-histories']);
    },
  );

  it('POST_OversizedMultibyteSelection_Expect_SizeFailureBeforeHistoryRead', async () => {
    // Arrange
    const body = JSON.stringify({ ...selection, extra: 'ä'.repeat(1_024) });
    const request = event(comparisonRequest(body), [verified()]);

    // Act
    const result = await POST(request);

    // Assert
    await expectPrivateFailure(result, 413);
    expectPrivateReads(request, []);
  });

  it('POST_OversizedSelectedField_Expect_WholeComparisonRejected', async () => {
    // Arrange
    const oversized = version(last.documentId, lastAt, {
      ...baseState,
      additional_notes: 'ä'.repeat(65_537),
    });
    const request = event(comparisonRequest(), [verified(), page([first, oversized])]);

    // Act
    const result = await POST(request);

    // Assert
    await expectPrivateFailure(result, 413);
  });

  it.each([0, 1])(
    'POST_AggregateLimitPlus%sBytes_Expect_ExactBoundaryWithoutPartialResponse',
    async (extra_bytes) => {
      // Arrange
      const fields = ['Name', 'E-Mail', 'Kontakt', 'Adresse', 'Geschenkablage'] as const;
      const header_bytes = new TextEncoder().encode(
        JSON.stringify(fields.map((field) => ({ field, before: '', after: '' }))),
      ).length;
      const content_bytes = maxComparison_bytes - header_bytes;
      const normalField_bytes = Math.floor(content_bytes / (fields.length * 2));
      const before = 'a'.repeat(normalField_bytes);
      const after = 'b'.repeat(normalField_bytes);
      const lastAfter = after + 'b'.repeat((content_bytes % (fields.length * 2)) + extra_bytes);
      const state = (text: string, gift: string) => ({
        documentId: bookingId,
        contact_person: { first_name: text, email: text, phone_number: text },
        location: { street: text },
        present_location: gift,
      });
      const expected: ComparisonField[] = fields.map((field) => ({
        field,
        before,
        after: field === 'Geschenkablage' ? lastAfter : after,
      }));
      expect([before, after, lastAfter].every(withinFieldLimit)).toBe(true);
      const body = JSON.stringify({ ...selection, fields });
      const request = event(comparisonRequest(body), [
        verified(),
        page([
          version(first.documentId, firstAt, state(before, before)),
          version(last.documentId, lastAt, state(after, lastAfter)),
        ]),
      ]);

      // Act
      const result = await POST(request);

      // Assert
      if (extra_bytes) {
        await expectPrivateFailure(result, 413);
      } else {
        expect(result.status).toBe(200);
        const payload = await result.text();
        expect(new TextEncoder().encode(payload).length).toBe(maxComparison_bytes);
        expect(JSON.parse(payload)).toEqual(expected);
      }
    },
  );

  it('POST_ComparisonDeadlineElapsedAfterRead_Expect_NoPrivateValuesReturned', async () => {
    // Arrange
    const request = event(comparisonRequest(), [verified(), page([first, middle, last])]);
    vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValueOnce(30_000);

    // Act
    const result = await POST(request);

    // Assert
    await expectPrivateFailure(result, 413);
    expectPrivateReads(request, ['/api/booking-histories']);
  });
});
