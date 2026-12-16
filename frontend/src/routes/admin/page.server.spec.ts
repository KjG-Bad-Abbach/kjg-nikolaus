import type { Cookies } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as serverConfig from '$lib/server/config';
import { load } from './+page.server';

const origin = 'http://overview-api.test';
const user = {
  id: 7,
  username: 'admin',
  email: 'admin@example.com',
  role: { id: 2, type: 'admin', name: 'Admin' },
};
const slot = {
  id: 95,
  documentId: 'slot-document',
  start: '2026-12-05T23:45:00Z',
  end: '2026-12-06T00:15:00Z',
  max_bookings: 3,
  available_reservations: 0,
};

function page(data: unknown[], currentPage: number, total: number): unknown {
  return {
    data,
    meta: { pagination: { page: currentPage, pageSize: 1, pageCount: total, total } },
  };
}

function request(
  token: string | undefined,
  responses: (Response | Error)[],
): Parameters<typeof load>[0] {
  return {
    cookies: {
      get: (name: string) => (name === 'auth_token' ? token : undefined),
      delete: vi.fn(),
    } as unknown as Cookies,
    locals: {},
    parent: vi.fn().mockResolvedValue({}),
    fetch: vi.fn(async () => {
      const response = responses.shift();
      if (response instanceof Error) throw response;
      if (!response) throw new Error('Unexpected protected request');
      return response;
    }),
  } as unknown as Parameters<typeof load>[0];
}

beforeEach(() => {
  vi.spyOn(serverConfig, 'getServerApiConfig').mockReturnValue({
    internalApiBaseUrl: origin,
    externalApiToken: 'public-secret',
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('overview server load', () => {
  it('Load_NonpositiveSlotDuration_Expect_CorrectionAndReloadGuidanceWithoutPartialInventory', async () => {
    // Arrange
    const event = request('private-jwt', [
      Response.json(user),
      Response.json(
        page([{ ...slot, end: slot.start, private: 'private-jwt public-secret' }], 1, 1),
      ),
    ]);

    // Act
    const result = await load(event);

    // Assert
    expect(result).toMatchObject({
      timeSlots: [],
      inventoryError: expect.stringMatching(/Ende.*Beginn/),
    });
    expect(result?.inventoryError).toMatch(/korrigier/i);
    expect(result?.inventoryError).toMatch(/neu/);
    expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret/);
  });

  it.each(['missing', 'invalid', 'nonadmin'])(
    'Load_%sAuthentication_Expect_RedirectWithoutInventoryReads',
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

  it('Load_PaginatedInventory_Expect_AllNativeAvailabilitySortedWithoutCompetingSharedReadsOrCredentials', async () => {
    // Arrange
    const earlier = {
      ...slot,
      documentId: 'earlier',
      start: '2026-12-05T22:00:00Z',
      available_reservations: 2,
    };
    const event = request('private-jwt', [
      Response.json(user),
      Response.json(page([slot], 1, 2)),
      Response.json(page([earlier], 2, 2)),
    ]);
    // Act
    const result = await load(event);
    // Assert
    expect(result).toEqual({
      timeSlots: [earlier, slot].map((value) => ({ ...value, id: value.documentId })),
      inventoryError: null,
    });
    const calls = vi.mocked(event.fetch).mock.calls;
    expect(calls).toHaveLength(3);
    expect(event.parent).toHaveBeenCalledOnce();
    expect(calls.slice(1).map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/api/time-slots',
      '/api/time-slots',
    ]);
    const inventoryCalls = calls.filter(
      ([url]) => new URL(String(url)).pathname === '/api/time-slots',
    );
    for (const [index, [url, options]] of inventoryCalls.entries()) {
      expect(new URL(String(url)).pathname).toBe('/api/time-slots');
      expect(Object.fromEntries(new URL(String(url)).searchParams)).toEqual({
        sort: 'documentId:asc',
        'pagination[page]': String(index + 1),
        'pagination[pageSize]': index === 0 ? '100' : '1',
      });
      expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer private-jwt');
      expect(options).toMatchObject({ credentials: 'omit', cache: 'no-store', redirect: 'error' });
    }
    expect(JSON.stringify(result)).not.toMatch(/private-jwt|public-secret|api_token/);
  });

  it('Load_EmptyInventory_Expect_SuccessWithoutError', async () => {
    // Arrange
    const event = request('private-jwt', [Response.json(user), Response.json(page([], 1, 0))]);
    // Act
    const result = await load(event);
    // Assert
    expect(result).toEqual({ timeSlots: [], inventoryError: null });
  });

  it.each([
    ['http', [Response.json({}, { status: 503 })]],
    ['network', [new Error('private-jwt')]],
    [
      'malformed availability',
      [Response.json(page([{ ...slot, available_reservations: undefined }], 1, 1))],
    ],
    ['later page', [Response.json(page([slot], 1, 2)), Response.json({}, { status: 503 })]],
  ] as const)(
    'Load_%sFailure_Expect_DistinctGermanErrorWithoutPartialInventory',
    async (_, responses) => {
      // Arrange
      const event = request('private-jwt', [Response.json(user), ...responses]);
      // Act
      const result = await load(event);
      // Assert
      expect(result).toEqual({
        timeSlots: [],
        inventoryError: 'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.',
      });
    },
  );
});
