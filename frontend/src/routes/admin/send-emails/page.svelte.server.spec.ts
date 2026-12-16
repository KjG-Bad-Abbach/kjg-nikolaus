import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import { useEmailSelectionStore } from '$lib/stores/emailSelectionStore.svelte';
import SendEmailsPage from './+page.svelte';
import EmailPreview, { type PreviewEmail } from '$lib/components/admin/EmailPreview.svelte';
import type { PageData } from './$types';
import EmailWizard from '$lib/components/admin/EmailWizard.svelte';

// Callback tests exercise the real action decoder without SvelteKit server startup.
vi.mock('../../../../node_modules/@sveltejs/kit/src/runtime/server/app.js', () => ({
  app: { decoders: {} },
}));

vi.mock('$lib/components/admin/EmailWizard.svelte', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('$lib/components/admin/EmailWizard.svelte')>();
  return { ...original, default: vi.fn(original.default) };
});

vi.mock('$lib/stores/emailSelectionStore.svelte', async (importOriginal) => {
  const original = await importOriginal<typeof import('$lib/stores/emailSelectionStore.svelte')>();
  return { ...original, useEmailSelectionStore: vi.fn(original.useEmailSelectionStore) };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const publicConfig = { externalApiBaseUrl: 'https://api.example.test', externalApiToken: '' };

function renderWithSelection(data: PageData): {
  html: string;
  store: ReturnType<typeof useEmailSelectionStore>;
} {
  const hook = vi.mocked(useEmailSelectionStore);
  hook.mockClear();
  const html = render(SendEmailsPage, { props: { data } }).body;
  const [store, ...otherStores] = hook.mock.results.map((result) => result.value);
  if (!store) throw new Error('Expected the render to use a selection store');
  for (const otherStore of otherStores) expect(otherStore).toBe(store);
  return { html, store };
}

describe('SendEmailsPage SSR', () => {
  it('SendEmailsPage_IndependentSSRRequests_Expect_IsolatedSelectionAndImmutableDataWithoutBrowserZoneGuess', () => {
    // Arrange
    const slot = {
      documentId: 'slot-a',
      start: '2026-12-06T17:00:00Z',
      end: '2026-12-06T17:30:00Z',
    };
    const team = { documentId: 'team-a', name: 'Team A', date: '2026-12-06' };
    const firstData: PageData = {
      publicConfig,
      user: null,
      userId: 7,
      logoutUnconfirmed: false,
      bookingsError: null,
      focusBookingId: null,
      bookingFocusError: null,
      configError: null,
      config: {
        time_zone: 'Europe/Berlin',
        final_deadline: '2026-12-01T00:00:00Z',
        route_planning_deadline: '2026-11-20T00:00:00Z',
        max_time_slots: 2,
        external_frontend_url: null,
        usesDefaultTemplates: false,
      },
      bookings: [
        {
          id: 'numeric-a',
          documentId: 'booking-a',
          contact_person: { first_name: 'Alex', last_name: 'Family', email: 'alex@example.com' },
          time_slots: [slot],
          confirmation: {
            id: 'confirmation-a',
            assigned_time_slot: slot,
            assigned_team: team,
            confirmation_sent: false,
          },
        },
      ],
    };
    const secondData: PageData = {
      ...firstData,
      bookings: [],
      config: { ...firstData.config, time_zone: 'Asia/Tokyo', usesDefaultTemplates: true },
    };
    const firstSnapshot = structuredClone(firstData);
    const secondSnapshot = structuredClone(secondData);
    const formatter = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockImplementation(() => {
        throw new Error('SSR must not sample a browser time zone');
      });
    try {
      // Act
      const first = renderWithSelection(firstData);
      first.store.selectAll(['booking-a']);
      first.store.setCustomization('booking-a', { additional_hint_text: 'First request only' });
      const second = renderWithSelection(secondData);
      const firstAgain = renderWithSelection(firstData);
      const mailZones = vi
        .mocked(EmailWizard)
        .mock.calls.slice(-3)
        .map(([, props]) => props.mailTimeZone);
      const onPreviewEmail = vi.fn<PreviewEmail>();
      const onReviewedTimeZone = vi.fn();
      const previewProps = {
        mailTimeZone: firstData.config.time_zone,
        selectedBookings: firstData.bookings,
        onPreviewEmail,
        onReviewedTimeZone,
      };
      const selectedPreview = render(EmailPreview, { props: previewProps }).body;
      const emptyPreview = render(EmailPreview, {
        props: { ...previewProps, selectedBookings: [] },
      }).body;
      // Assert
      expect(second.store).not.toBe(first.store);
      expect(firstAgain.store).not.toBe(first.store);
      expect(firstAgain.store).not.toBe(second.store);
      for (const { store } of [second, firstAgain]) {
        expect(store.getSelectedIds()).toEqual([]);
        expect(store.getAllCustomizations()).toEqual({});
      }
      expect(first.html).toContain('Alex Family');
      expect(second.html).not.toContain('Alex Family');
      expect(second.html).toContain('Standardvorlagen');
      expect(firstAgain.html).toBe(first.html);
      expect(mailZones).toEqual(['Europe/Berlin', 'Asia/Tokyo', 'Europe/Berlin']);
      expect(selectedPreview).toContain('Alex Family');
      expect(selectedPreview).toContain('alex@example.com');
      expect(selectedPreview).not.toContain('<iframe');
      expect(emptyPreview).toContain('Wähle zuerst Buchungen aus');
      expect(onPreviewEmail).not.toHaveBeenCalled();
      expect(onReviewedTimeZone).not.toHaveBeenCalled();
      expect(firstData).toEqual(firstSnapshot);
      expect(secondData).toEqual(secondSnapshot);
      expect(formatter).not.toHaveBeenCalled();
    } finally {
      formatter.mockRestore();
    }
  });
});

const callbackData: PageData = {
  publicConfig,
  user: null,
  userId: 7,
  logoutUnconfirmed: false,
  bookings: [],
  bookingsError: null,
  focusBookingId: null,
  bookingFocusError: null,
  configError: null,
  config: {
    time_zone: 'Europe/Berlin',
    final_deadline: null,
    route_planning_deadline: '2026-11-20T00:00:00Z',
    max_time_slots: 2,
    external_frontend_url: null,
    usesDefaultTemplates: false,
  },
};

describe('save customization callback', () => {
  it('HandleSaveCustomization_RetainedCallbackAfterAccountChange_Expect_ImmutableVerifiedOwnerPerWizard', async () => {
    // Arrange
    const current = structuredClone(callbackData);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Transport stopped')));
    void render(SendEmailsPage, { props: { data: current } }).body;
    const previous = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onSaveCustomization;
    current.userId = 8;
    void render(SendEmailsPage, { props: { data: current } }).body;
    const next = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onSaveCustomization;
    // Act
    await expect(
      previous('booking-a', { additional_hint_text: 'Old account edit' }),
    ).rejects.toThrow('Transport stopped');
    await expect(next('booking-a', { additional_hint_text: 'New account edit' })).rejects.toThrow(
      'Transport stopped',
    );
    // Assert
    expect(
      vi
        .mocked(fetch)
        .mock.calls.map(([, options]) => (options?.body as FormData).get('expectedOwnerId')),
    ).toEqual(['7', '8']);
  });

  it('HandleSaveCustomization_FieldPatch_Expect_PrivateFormEnvelopeDecodedMetadataAndDeadlineProp', async () => {
    // Arrange
    const saved = {
      bookingId: 'booking-a',
      documentId: 'confirmation-a',
      confirmationSent: false,
      assigned_time_slot_overwrite: null,
      additional_hint_text: '',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            type: 'success',
            status: 200,
            data: JSON.stringify([
              { customization: 1 },
              {
                bookingId: 2,
                documentId: 3,
                confirmationSent: 4,
                assigned_time_slot_overwrite: 5,
                additional_hint_text: 6,
              },
              'booking-a',
              'confirmation-a',
              false,
              null,
              '',
            ]),
          }),
        ),
      ),
    );
    void render(SendEmailsPage, { props: { data: callbackData } }).body;
    const props = vi.mocked(EmailWizard).mock.calls.at(-1)![1];
    // Act
    const result = await props.onSaveCustomization('booking-a', { additional_hint_text: '' });
    // Assert
    expect(result).toEqual(saved);
    expect(props.userId).toBe(callbackData.userId);
    expect(props.routePlanningDeadline).toBe(callbackData.config.route_planning_deadline);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('?/saveCustomization');
    expect(options?.method).toBe('POST');
    expect([...(options?.body as FormData).entries()]).toEqual([
      ['bookingId', 'booking-a'],
      ['customization', JSON.stringify({ additional_hint_text: '' })],
      ['expectedOwnerId', String(callbackData.userId)],
    ]);
  });

  it.each([
    [
      'failure',
      {
        type: 'failure',
        status: 401,
        data: JSON.stringify([
          { error: 1 },
          'Melde dich als Admin an, bevor du Anpassungen speicherst.',
        ]),
      },
      'Melde dich als Admin an, bevor du Anpassungen speicherst.',
    ],
    [
      'error',
      { type: 'error', status: 500, error: { message: 'private-upstream-error' } },
      'Die Anpassungen konnten nicht gespeichert werden. Bitte versuche es erneut.',
    ],
    [
      'redirect',
      { type: 'redirect', status: 303, location: '/admin/login' },
      'Die Anpassungen konnten nicht gespeichert werden. Bitte versuche es erneut.',
    ],
  ])(
    'HandleSaveCustomization_%sAction_Expect_RejectionWithoutReplay',
    async (_, action, message) => {
      // Arrange
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(action))));
      void render(SendEmailsPage, { props: { data: callbackData } }).body;
      const props = vi.mocked(EmailWizard).mock.calls.at(-1)![1];
      // Act
      const result = props.onSaveCustomization('booking-a', {
        assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
      });
      // Assert
      await expect(result).rejects.toThrow(message);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('HandleSaveCustomization_LostResponse_Expect_RejectionWithoutReplay', async () => {
    // Arrange
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Connection lost')));
    void render(SendEmailsPage, { props: { data: callbackData } }).body;
    const props = vi.mocked(EmailWizard).mock.calls.at(-1)![1];
    // Act
    const result = props.onSaveCustomization('booking-a', { additional_hint_text: 'Hint' });
    // Assert
    await expect(result).rejects.toThrow('Connection lost');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
