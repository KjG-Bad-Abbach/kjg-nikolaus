import { createRawSnippet, type ComponentProps, type Snippet } from 'svelte';
import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { AdminUser } from '$lib/types/admin';
import {
  readCustomizationDraftOwner,
  readCustomizationDrafts,
  CUSTOMIZATION_DRAFT_OWNER_KEY,
  setCustomizationDraftOwner,
  writeCustomizationDraft,
} from '$lib/utils/customizationDrafts';
import { formatAdminDateTime } from '$lib/utils/dateFormat';
import AdminLayout from './+layout.svelte';
import LayoutEditorHarness from './__mocks__/LayoutEditorHarness.svelte';

// Coupled editors run without SvelteKit startup; preserve its real action decoder boundary.
vi.mock('../../../node_modules/@sveltejs/kit/src/runtime/client/client.js', () => ({
  app: { decoders: {} },
  applyAction: vi.fn(),
  afterNavigate: vi.fn(),
  beforeNavigate: vi.fn(),
  disableScrollHandling: vi.fn(),
  get_navigation_intent: vi.fn(),
  goto: vi.fn(),
  invalidate: vi.fn(),
  invalidateAll: vi.fn(),
  refreshAll: vi.fn(),
  onNavigate: vi.fn(),
  preloadCode: vi.fn(),
  preloadData: vi.fn(),
  pushState: vi.fn(),
  replaceState: vi.fn(),
}));

const navigation = vi.hoisted(() => ({
  setDestination: vi.fn<(pathname: string | null) => void>(),
  setRoute: vi.fn<(id: string) => void>(),
}));

// Keep the framework navigation boundary reactive without mounting SvelteKit's router.
vi.mock('$app/state', async () => {
  const { SvelteMap } = await import('svelte/reactivity');
  const targets = new SvelteMap<string, { url: URL } | null>();
  const route = new SvelteMap<string, string>();
  navigation.setRoute.mockImplementation((id) => route.set('id', id));
  navigation.setDestination.mockImplementation((pathname) => {
    targets.set('to', pathname === null ? null : { url: new URL(pathname, 'https://example.com') });
  });
  return {
    page: {
      get route() {
        return { id: route.get('id') };
      },
    },
    navigating: {
      get to() {
        return targets.get('to') ?? null;
      },
    },
  };
});

const serverUser: AdminUser = {
  id: 1,
  username: 'Server administrator',
  email: 'server-admin@example.com',
  role: { id: 1, name: 'Administrator', type: 'admin' },
};
const publicConfig = { externalApiBaseUrl: 'https://api.example.test', externalApiToken: '' };
const layoutData: ComponentProps<typeof AdminLayout>['data'] = {
  publicConfig,
  user: serverUser,
  logoutUnconfirmed: false,
  bookings: [],
  bookingsError: null,
  config: {
    time_zone: 'Europe/Berlin',
    max_time_slots: 1,
    route_planning_deadline: '2026-12-01T12:00:00Z',
    final_deadline: '2026-12-04T12:00:00Z',
    external_frontend_url: null,
    usesDefaultTemplates: false,
  },
  configError: null,
};
const children = createRawSnippet(() => ({ render: () => '<p>Admin route content</p>' }));
const discardLogoutPrompt =
  'Es gibt nicht synchronisierte Admin-Änderungen oder Anpassungsentwürfe. Verwerfen und abmelden?';
const logoutStorageWarning =
  'Anpassungsentwürfe im Browser konnten nicht geprüft oder gelöscht werden. Die Abmeldung wird fortgesetzt, aber lokale Entwürfe können auf diesem Gerät verbleiben und andere Admin-Seiten können weiterhin aktiv sein. Schließe alle anderen geöffneten Admin-Seiten. Bevor du dieses Gerät weitergibst, lösche die Anpassungsentwürfe dieser Website (Schlüssel mit dem Präfix kjg:admin-customization:) über die Entwicklerwerkzeuge des Browsers.';
const draftStorageWarning =
  'Der Entwurfsspeicher im Browser konnte nicht initialisiert werden. Prüfe die Speicherberechtigungen des Browsers und den verfügbaren Speicherplatz und versuche es erneut. Eine lokale Sicherung kann nicht garantiert werden. Schließe alle anderen geöffneten Admin-Seiten. Bevor du dieses Gerät weitergibst, lösche die Anpassungsentwürfe dieser Website (Schlüssel mit dem Präfix kjg:admin-customization:) über die Entwicklerwerkzeuge des Browsers.';
const retiredWorkflowMessage =
  'Konto gewechselt oder abgemeldet. Lade diese Seite neu, bevor du weiterbearbeitest.';

function draftWorkflowChildren(teardown: () => void): Snippet {
  return createRawSnippet(() => ({
    render: () => '<p>Private draft workflow</p>',
    setup: () => teardown,
  }));
}

function unloadPrevented(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function wizardFixture(): {
  props: ComponentProps<typeof LayoutEditorHarness>;
  save: ReturnType<typeof vi.fn>;
} {
  const slot = {
    documentId: 'slot-a',
    start: '2026-12-06T17:00:00Z',
    end: '2026-12-06T17:30:00Z',
  };
  const booking = {
    id: 'booking-a',
    documentId: 'booking-a',
    contact_person: { first_name: 'Alex', last_name: 'Family', email: 'alex@example.com' },
    location: { street: 'Main Street', house_number: '1', zip_code: '93077', place: 'Bad Abbach' },
    time_slots: [slot],
    confirmation: { id: 'confirmation-a', assigned_time_slot: slot, confirmation_sent: false },
  };
  const save = vi.fn().mockRejectedValue(new Error('Unexpected network save'));
  const config = { ...layoutData.config!, route_planning_deadline: '2020-01-01T00:00:00Z' };
  return {
    save,
    props: {
      data: { ...layoutData, bookings: [booking], config },
      assignmentProps: null,
      wizardProps: {
        focusBookingId: null,
        userId: serverUser.id,
        allBookings: [booking],
        finalDeadline: config.final_deadline,
        publicBookingBaseUrl: null,
        maxTimeSlots: config.max_time_slots,
        mailTimeZone: config.time_zone,
        routePlanningDeadline: config.route_planning_deadline,
        onSaveCustomization: save,
        onReconcileSentStatus: vi.fn().mockResolvedValue({}),
        onPreviewEmail: vi
          .fn()
          .mockResolvedValue({ subject: 'Preview', html: '<p>Preview</p>', text: 'Preview' }),
      },
    },
  };
}

function storeDraft(userId: number): void {
  setCustomizationDraftOwner(window.localStorage, userId);
  writeCustomizationDraft(window.localStorage, userId, 'booking-a', {
    additional_hint_text: { value: 'Pending hint', version: 'pending-version' },
  });
}

function captureRetirementChannels(): BroadcastChannel[] {
  const channels: BroadcastChannel[] = [];
  const NativeBroadcastChannel = window.BroadcastChannel;
  vi.stubGlobal(
    'BroadcastChannel',
    class extends NativeBroadcastChannel {
      constructor(name: string) {
        super(name);
        channels.push(this);
      }
    },
  );
  return channels;
}

async function observeLogout(): Promise<{
  click: () => Promise<void>;
  submitted: ReturnType<typeof vi.fn>;
}> {
  await page.getByRole('button', { name: serverUser.username }).click();
  const button = page.getByRole('button', { name: 'Abmelden' });
  const form = (button.element() as HTMLButtonElement).form!;
  const submitted = vi.fn();
  const storage = window.localStorage;
  // Observe after the component handler while preventing the test iframe from navigating.
  document.addEventListener(
    'submit',
    (event) => {
      if (event.target !== form) return;
      submitted({
        method: form.method,
        action: new URL(form.action).pathname,
        prevented: event.defaultPrevented,
        owner: readCustomizationDraftOwner(storage),
      });
      event.preventDefault();
    },
    { once: true },
  );
  return { click: () => button.click(), submitted };
}

describe('AdminLayout', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    navigation.setDestination(null);
    navigation.setRoute('/admin');
  });

  it.each([
    { browserZone: 'Europe/Berlin', mailZone: 'Europe/Berlin', notice: false },
    { browserZone: 'Europe/Paris', mailZone: 'Europe/Berlin', notice: true },
    { browserZone: 'Asia/Tokyo', mailZone: 'Europe/Berlin', notice: true },
    { browserZone: '', mailZone: 'Europe/Berlin', notice: false },
    { browserZone: 'Asia/Tokyo', mailZone: null, notice: false },
  ])(
    'ZoneNotice_Browser$browserZone_Mail$mailZone_Expect_NonBlocking$notice',
    async ({ browserZone, mailZone, notice }) => {
      // Arrange
      const options = Intl.DateTimeFormat().resolvedOptions();
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
        ...options,
        timeZone: browserZone,
      });

      // Act
      render(AdminLayout, {
        data: {
          ...layoutData,
          config: mailZone === null ? null : { ...layoutData.config!, time_zone: mailZone },
        },
        children,
      });

      // Assert
      const zoneNotice = page.getByTestId('time-zone-notice');
      if (notice) {
        await expect.element(zoneNotice).toHaveTextContent(browserZone);
        await expect.element(zoneNotice).toHaveTextContent(mailZone!);
        expect(zoneNotice.elements()).toHaveLength(1);
      } else {
        await expect.element(zoneNotice).not.toBeInTheDocument();
      }
      await expect.element(page.getByText('Admin route content')).toBeVisible();
    },
  );

  it.each([
    ['/admin', true, false],
    ['/admin/assign-slots', true, true],
    ['/admin/send-emails', true, true],
    ['/admin/send-emails', false, false],
    ['/admin/login', true, false],
    ['/admin/login', false, false],
    ['/admin', false, false],
  ] as const)(
    'AdminLayout_Route%sSignedIn%s_Expect_OverviewBrandingAndBackVisibility%s',
    async (routeId, signedIn, showBack) => {
      // Arrange
      navigation.setRoute(routeId);
      const options = Intl.DateTimeFormat().resolvedOptions();
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
        ...options,
        timeZone: 'Asia/Tokyo',
      });

      // Act
      render(AdminLayout, {
        data: { ...layoutData, user: signedIn ? serverUser : null },
        children,
      });

      // Assert
      await expect.element(page.getByRole('heading', { name: 'KjG Admin' })).toBeVisible();
      const branding = page.getByRole('link', {
        name: 'KjG Admin Verwaltung der Nikolaus-Buchungen',
      });
      const back = page.getByRole('link', { name: 'Zur Übersicht', exact: true });
      if (signedIn) await expect.element(branding).toHaveAttribute('href', '/admin');
      else await expect.element(branding).not.toBeInTheDocument();
      const summary = page.getByTestId('deadline-summary');
      if (signedIn && routeId !== '/admin/login') {
        await expect.element(summary).toBeVisible();
        expect(summary.elements()).toHaveLength(1);
        await expect.element(summary).toHaveTextContent('Routenplanungsfrist');
        await expect.element(summary).toHaveTextContent('Endgültige Änderungsfrist');
      } else await expect.element(summary).not.toBeInTheDocument();
      if (!signedIn || routeId === '/admin/login')
        await expect.element(page.getByTestId('time-zone-notice')).not.toBeInTheDocument();
      if (showBack) {
        await expect.element(back).toHaveAttribute('href', '/admin');

        // Act
        navigation.setRoute('/admin');

        // Assert
        await expect.element(back).not.toBeInTheDocument();
        await expect.element(branding).toHaveAttribute('href', '/admin');
      } else await expect.element(back).not.toBeInTheDocument();
    },
  );

  it.each([false, true])(
    'AdminLayout_RealWizardFirstDraftWriteFailsAndDiscard%s_Expect_LiveWorkApprovalBeforeNativeLogout',
    async (discard) => {
      // Arrange
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
      const ownerReads: (string | null)[] = [];
      const nativeGetItem = window.localStorage.getItem.bind(window.localStorage);
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) => {
        const value = nativeGetItem(key);
        if (key === CUSTOMIZATION_DRAFT_OWNER_KEY) ownerReads.push(value);
        return value;
      });
      const activate = vi.spyOn(Storage.prototype, 'setItem');
      const { props, save } = wizardFixture();
      const view = render(LayoutEditorHarness, props);
      await page.getByRole('checkbox', { name: 'Auswählen: Alex Family' }).click();
      await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      const input = page.getByTestId('additional-hint-textarea-booking-a');
      await expect.element(input).toBeEnabled();
      expect(ownerReads.slice(0, 2)).toEqual([null, String(serverUser.id)]);
      expect(activate).toHaveBeenCalledExactlyOnceWith(
        CUSTOMIZATION_DRAFT_OWNER_KEY,
        String(serverUser.id),
      );
      const nativeSetItem = window.localStorage.setItem.bind(window.localStorage);
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key, value) => {
        if (key.startsWith('kjg:admin-customization:[')) throw new Error('quota unavailable');
        nativeSetItem(key, value);
      });
      await input.fill('Visible volatile hint');
      expect(window.localStorage.getItem('kjg:admin-customization:[1,"booking-a"]')).toBeNull();
      expect(unloadPrevented()).toBe(true);
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(discard);
      const { click, submitted } = await observeLogout();

      // Act
      await click();

      // Assert
      expect(confirm).toHaveBeenCalledExactlyOnceWith(discardLogoutPrompt);
      expect(submitted).toHaveBeenCalledExactlyOnceWith({
        method: 'post',
        action: '/admin/logout',
        prevented: !discard,
        owner: discard ? null : serverUser.id,
      });
      expect(save).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(!discard);
      if (discard) await expect.element(input).not.toBeInTheDocument();
      else await expect.element(input).toHaveValue('Visible volatile hint');

      // Act
      await view.unmount();

      // Assert
      expect(unloadPrevented()).toBe(false);
    },
  );

  it('AdminLayout_ConfigurationUpdates_Expect_SharedDeadlineDatesFollowCurrentDataInBrowserZone', async () => {
    // Arrange
    const { rerender } = render(AdminLayout, { data: layoutData, children });
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const planningCard = page.getByTestId('planning-deadline-card');
    await expect
      .element(planningCard)
      .toHaveTextContent(
        formatAdminDateTime(layoutData.config!.route_planning_deadline!, timeZone),
      );
    const updated = {
      ...layoutData,
      config: {
        ...layoutData.config!,
        route_planning_deadline: '2026-12-02T12:00:00Z',
        final_deadline: '2026-12-05T12:00:00Z',
      },
    };

    // Act
    await rerender({ data: updated });

    // Assert
    for (const [testId, deadline] of [
      ['planning-deadline-card', updated.config.route_planning_deadline],
      ['final-deadline-card', updated.config.final_deadline],
    ]) {
      await expect
        .element(page.getByTestId(testId))
        .toHaveTextContent(formatAdminDateTime(deadline, timeZone));
    }
    expect(page.getByTestId('deadline-summary').elements()).toHaveLength(1);
  });

  it.each(['bookings', 'config'] as const)(
    'AdminLayout_SharedReadFailure%s_Expect_DistinctErrorAndRecoveryWithoutHidingChildContent',
    async (failedRead) => {
      // Arrange
      const message = `Failed to load ${failedRead}. Please retry.`;
      const loaded = wizardFixture().props.data;
      const data = {
        ...loaded,
        bookings: failedRead === 'bookings' ? [] : loaded.bookings,
        bookingsError: failedRead === 'bookings' ? message : null,
        config: failedRead === 'config' ? null : loaded.config,
        configError: failedRead === 'config' ? message : null,
      };

      // Act
      const { rerender } = render(AdminLayout, { data, children });

      // Assert
      const error = page.getByTestId(`${failedRead}-error`);
      await expect.element(error).toBeVisible();
      await expect.element(error).toHaveTextContent(message);
      const healthyRead = failedRead === 'bookings' ? 'config' : 'bookings';
      await expect.element(page.getByTestId(`${healthyRead}-error`)).not.toBeInTheDocument();
      await expect.element(page.getByTestId('deadline-summary')).toBeVisible();
      await expect.element(page.getByText('Admin route content')).toBeVisible();
      for (const card of ['planning-deadline-card', 'final-deadline-card']) {
        await expect
          .element(page.getByTestId(card).getByTestId('completion-counts'))
          .toHaveTextContent('Buchungsstand unbekannt');
      }

      // Act
      await rerender({ data: loaded });

      // Assert
      await expect.element(page.getByTestId(`${failedRead}-error`)).not.toBeInTheDocument();
      await expect.element(page.getByTestId('deadline-summary')).toBeVisible();
      await expect.element(page.getByText('Admin route content')).toBeVisible();
      for (const [card, complete, partial] of [
        ['planning-deadline-card', 1, 0],
        ['final-deadline-card', 0, 1],
      ] as const) {
        const counts = page.getByTestId(card).getByTestId('completion-counts');
        await expect.element(counts).toHaveTextContent(`Vollständig: ${complete}`);
        await expect.element(counts).toHaveTextContent(`Teilweise: ${partial}`);
        await expect.element(counts).toHaveTextContent('Leer: 0');
      }
    },
  );

  it('AdminLayout_RealWizardAfterPartialPurgeFailure_Expect_NoSecondaryOwnerActivationAndReadonlyEditor', async () => {
    // Arrange
    storeDraft(2);
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    const nativeRemove = window.localStorage.removeItem.bind(window.localStorage);
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation((key) => {
      if (key !== CUSTOMIZATION_DRAFT_OWNER_KEY) throw new Error('record purge unavailable');
      nativeRemove(key);
    });
    const { props, save } = wizardFixture();

    // Act
    render(LayoutEditorHarness, props);
    await page.getByRole('checkbox', { name: 'Auswählen: Alex Family' }).click();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();

    // Assert
    await expect.element(page.getByTestId('additional-hint-textarea-booking-a')).toBeDisabled();
    expect(readCustomizationDraftOwner(window.localStorage)).toBeNull();
    expect(window.localStorage.getItem('kjg:admin-customization:[2,"booking-a"]')).not.toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it('AdminLayout_NativeRetirementChannel_Expect_PrivateChildTeardownEvenWhenOwnerStorageRemains', async () => {
    // Arrange
    const teardown = vi.fn();
    const privateChildren = draftWorkflowChildren(teardown);
    render(AdminLayout, {
      data: layoutData,
      children: privateChildren,
    });
    await expect.element(page.getByText('Private draft workflow')).toBeVisible();
    const peer = new BroadcastChannel('kjg:admin-customization:retirement');

    try {
      // Act
      peer.postMessage({ type: 'retire-customization-drafts', userId: serverUser.id });

      // Assert
      await expect.element(page.getByText(retiredWorkflowMessage)).toBeVisible();
      await expect.element(page.getByText('Private draft workflow')).not.toBeInTheDocument();
      await expect
        .element(page.getByRole('button', { name: serverUser.username }))
        .not.toBeInTheDocument();
      expect(teardown).toHaveBeenCalledOnce();
      expect(readCustomizationDraftOwner(window.localStorage)).toBe(serverUser.id);
    } finally {
      peer.close();
    }
  });

  it('AdminLayout_VerifiedNewOwnerWithUnreadableMarker_Expect_NativeAnnouncementRetiresOldChildWithoutClaimingStorage', async () => {
    // Arrange
    storeDraft(serverUser.id);
    const teardown = vi.fn();
    render(AdminLayout, {
      data: layoutData,
      children: draftWorkflowChildren(teardown),
    });
    await expect.element(page.getByText('Private draft workflow')).toBeVisible();
    const storage = window.localStorage;
    const nativeGetItem = storage.getItem.bind(storage);
    const send = vi.spyOn(BroadcastChannel.prototype, 'postMessage');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) => {
      if (key === CUSTOMIZATION_DRAFT_OWNER_KEY) throw new Error('private owner read failure');
      return nativeGetItem(key);
    });

    // Act
    render(AdminLayout, {
      data: {
        ...layoutData,
        user: { ...serverUser, id: 2, username: 'New administrator' },
      },
      children,
    });

    // Assert
    await expect.element(page.getByText(retiredWorkflowMessage)).toBeVisible();
    expect(teardown).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledExactlyOnceWith({
      type: 'retire-other-customization-owners',
      userId: 2,
    });
    expect(send.mock.invocationCallOrder[0]).toBeLessThan(read.mock.invocationCallOrder[0]);
    expect(write).not.toHaveBeenCalled();
    await expect
      .element(page.getByText(draftStorageWarning))
      .toHaveTextContent('Schließe alle anderen geöffneten Admin-Seiten.');
    expect(nativeGetItem(CUSTOMIZATION_DRAFT_OWNER_KEY)).toBe('1');

    // Act
    read.mockRestore();

    // Assert
    expect(() =>
      writeCustomizationDraft(storage, 2, 'booking-a', {
        additional_hint_text: { value: 'New account edit', version: 'new-account-version' },
      }),
    ).toThrow();
    expect(readCustomizationDrafts(storage, 1)).toHaveLength(1);
  });

  it('AdminLayout_SameOwnerNativeAnnouncement_Expect_ExistingPrivateWorkflowAndDraftsRetained', async () => {
    // Arrange
    const channels = captureRetirementChannels();
    storeDraft(serverUser.id);
    const teardown = vi.fn();
    render(AdminLayout, {
      data: layoutData,
      children: draftWorkflowChildren(teardown),
    });
    await expect.element(page.getByText('Private draft workflow')).toBeVisible();
    const received = new Promise<void>((resolve) => {
      channels[0].addEventListener('message', () => resolve(), { once: true });
    });

    // Act
    render(AdminLayout, {
      data: layoutData,
      children,
    });
    await received;

    // Assert
    await expect.element(page.getByText('Private draft workflow')).toBeVisible();
    expect(teardown).not.toHaveBeenCalled();
    expect(readCustomizationDraftOwner(window.localStorage)).toBe(serverUser.id);
    expect(readCustomizationDrafts(window.localStorage, serverUser.id)).toHaveLength(1);
  });

  it.each([
    null,
    [],
    { type: 'other', userId: 1 },
    { type: 'other', userId: 2 },
    { type: 'retire-customization-drafts', userId: 2 },
    { type: 'retire-customization-drafts', userId: '1' },
    { type: 'retire-customization-drafts' },
    { type: 'retire-customization-drafts', userId: 1, fields: 'private' },
    { type: 'retire-other-customization-owners', userId: 1 },
    { type: 'retire-other-customization-owners', userId: '2' },
    { type: 'retire-other-customization-owners', userId: null },
    { type: 'retire-other-customization-owners', userId: {} },
    { type: 'retire-other-customization-owners', userId: 0 },
    { type: 'retire-other-customization-owners', userId: -1 },
    { type: 'retire-other-customization-owners', userId: 1.5 },
    { type: 'retire-other-customization-owners', userId: NaN },
    { type: 'retire-other-customization-owners', userId: Infinity },
    { type: 'retire-other-customization-owners', userId: Number.MAX_SAFE_INTEGER + 1 },
    { type: 'retire-other-customization-owners', userId: 2, fields: 'private' },
  ])(
    'AdminLayout_MalformedOrUnrelatedRetirementMessage%j_Expect_ActiveChildUnchanged',
    async (data) => {
      // Arrange
      const channels = captureRetirementChannels();
      render(AdminLayout, {
        data: layoutData,
        children,
      });
      await expect.element(page.getByText('Admin route content')).toBeVisible();

      // Act
      channels[0].dispatchEvent(new MessageEvent('message', { data }));

      // Assert
      await expect.element(page.getByText('Admin route content')).toBeVisible();
      expect(readCustomizationDraftOwner(window.localStorage)).toBe(serverUser.id);
      expect(channels[0].onmessage).not.toBeNull();
    },
  );

  it('AdminLayout_RetirementChannelLifecycle_Expect_OldChannelClosedOnIdentityChangeAndUnmount', async () => {
    // Arrange
    const channels = captureRetirementChannels();
    const view = render(AdminLayout, {
      data: layoutData,
      children,
    });
    await expect.element(page.getByText('Admin route content')).toBeVisible();
    const closeOld = vi.spyOn(channels[0], 'close');

    // Act
    await view.rerender({
      data: { ...layoutData, user: { ...serverUser, id: 2 } },
    });

    // Assert
    expect(closeOld).toHaveBeenCalledOnce();
    expect(channels[0].onmessage).toBeNull();
    expect(channels).toHaveLength(2);
    const closeCurrent = vi.spyOn(channels[1], 'close');

    // Act
    await view.unmount();

    // Assert
    expect(closeCurrent).toHaveBeenCalledOnce();
    expect(channels[1].onmessage).toBeNull();
  });

  it.each([
    ['unavailable channel', false],
    ['unavailable channel', true],
    ['failed channel send', false],
    ['failed channel send', true],
  ] as const)(
    'AdminLayout_LogoutChannel%sAndStorageFailure%s_Expect_WarningOnlyForStorageFailureAndUnblockedNativePost',
    async (failure, storageFailed) => {
      // Arrange
      storeDraft(serverUser.id);
      if (failure === 'unavailable channel') vi.stubGlobal('BroadcastChannel', undefined);
      else
        vi.spyOn(BroadcastChannel.prototype, 'postMessage').mockImplementation(() => {
          throw new Error('private channel failure');
        });
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
      render(AdminLayout, {
        data: layoutData,
        children,
      });
      const { click, submitted } = await observeLogout();
      if (storageFailed) {
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
          throw new Error('private removal failure');
        });
      }

      // Act
      await click();

      // Assert
      expect(submitted).toHaveBeenCalledExactlyOnceWith({
        method: 'post',
        action: '/admin/logout',
        prevented: false,
        owner: storageFailed ? serverUser.id : null,
      });
      if (storageFailed) {
        expect(alert).toHaveBeenCalledExactlyOnceWith(logoutStorageWarning);
        expect(alert.mock.invocationCallOrder[0]).toBeLessThan(
          submitted.mock.invocationCallOrder[0],
        );
      } else {
        expect(alert).not.toHaveBeenCalled();
      }
      expect(readCustomizationDraftOwner(window.localStorage)).toBe(
        storageFailed ? serverUser.id : null,
      );
    },
  );

  it('AdminLayout_ConfirmedLogout_Expect_ChannelNotificationAndLocalChildTeardownBeforePurgeAndNativePost', async () => {
    // Arrange
    const channels = captureRetirementChannels();
    storeDraft(serverUser.id);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const teardown = vi.fn();
    const privateChildren = draftWorkflowChildren(teardown);
    render(AdminLayout, {
      data: layoutData,
      children: privateChildren,
    });
    const { click, submitted } = await observeLogout();
    const send = vi.spyOn(channels[0], 'postMessage');
    const close = vi.spyOn(channels[0], 'close');
    const nativeRemove = window.localStorage.removeItem.bind(window.localStorage);
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation((key) => {
      expect(teardown).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledExactlyOnceWith({
        type: 'retire-customization-drafts',
        userId: serverUser.id,
      });
      nativeRemove(key);
    });

    // Act
    await click();

    // Assert
    expect(remove).toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    expect(channels[0].onmessage).toBeNull();
    expect(teardown.mock.invocationCallOrder[0]).toBeLessThan(remove.mock.invocationCallOrder[0]);
    expect(submitted).toHaveBeenCalledExactlyOnceWith({
      method: 'post',
      action: '/admin/logout',
      prevented: false,
      owner: null,
    });
    await expect.element(page.getByText('Private draft workflow')).not.toBeInTheDocument();
  });

  it('AdminLayout_AnonymousSessionExpiry_Expect_DraftAndOwnerRetained', async () => {
    // Arrange
    storeDraft(serverUser.id);

    // Act
    render(AdminLayout, { data: { ...layoutData, user: null }, children });

    // Assert
    await expect.element(page.getByText('Admin route content')).toBeVisible();
    expect(readCustomizationDraftOwner(window.localStorage)).toBe(serverUser.id);
    expect(readCustomizationDrafts(window.localStorage, serverUser.id)).toHaveLength(1);
  });

  it('AdminLayout_VerifiedAccountSwitch_Expect_WarningBeforeScopedPurgeAndNewOwner', async () => {
    // Arrange
    storeDraft(2);
    window.localStorage.setItem('unrelated', 'keep');
    const send = vi.spyOn(BroadcastChannel.prototype, 'postMessage');
    const nativeRemove = window.localStorage.removeItem.bind(window.localStorage);
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation((key) => {
      expect(send).toHaveBeenNthCalledWith(1, {
        type: 'retire-other-customization-owners',
        userId: serverUser.id,
      });
      expect(send).toHaveBeenNthCalledWith(2, {
        type: 'retire-customization-drafts',
        userId: 2,
      });
      expect(send).toHaveBeenCalledTimes(2);
      nativeRemove(key);
    });
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {
      expect(readCustomizationDraftOwner(window.localStorage)).toBe(2);
      expect(readCustomizationDrafts(window.localStorage, 2)).toHaveLength(1);
    });

    // Act
    render(AdminLayout, {
      data: layoutData,
      children,
    });

    // Assert
    await expect.poll(() => readCustomizationDraftOwner(window.localStorage)).toBe(serverUser.id);
    expect(alert).toHaveBeenCalledExactlyOnceWith(
      'Das angemeldete Konto hat sich geändert. Nicht synchronisierte Anpassungsentwürfe vorheriger Konten werden verworfen, bevor du fortfährst.',
    );
    expect(window.localStorage.getItem('kjg:admin-customization:[2,"booking-a"]')).toBeNull();
    expect(window.localStorage.getItem('unrelated')).toBe('keep');
    expect(readCustomizationDrafts(window.localStorage, serverUser.id)).toEqual([]);
    expect(send.mock.invocationCallOrder[1]).toBeLessThan(remove.mock.invocationCallOrder[0]);
  });

  it.each([false, true])(
    'AdminLayout_AccountSwitchPurgeFailsAfterMarkerRemoval%s_Expect_VisibleFailureAndRetryWithoutClaimingOwner',
    async (markerRemoved) => {
      // Arrange
      storeDraft(2);
      vi.spyOn(window, 'alert').mockImplementation(() => {});
      const send = vi.spyOn(BroadcastChannel.prototype, 'postMessage');
      const removeItem = window.localStorage.removeItem.bind(window.localStorage);
      const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation((key) => {
        expect(send).toHaveBeenNthCalledWith(1, {
          type: 'retire-other-customization-owners',
          userId: serverUser.id,
        });
        expect(send).toHaveBeenNthCalledWith(2, {
          type: 'retire-customization-drafts',
          userId: 2,
        });
        expect(send).toHaveBeenCalledTimes(2);
        if (markerRemoved && key === CUSTOMIZATION_DRAFT_OWNER_KEY) {
          removeItem(key);
          return;
        }
        throw new Error('private data');
      });
      render(AdminLayout, {
        data: layoutData,
        children,
      });

      // Act
      await expect.element(page.getByRole('alert')).toHaveTextContent(draftStorageWarning);

      // Assert
      expect(readCustomizationDraftOwner(window.localStorage)).toBe(markerRemoved ? null : 2);
      expect(send.mock.invocationCallOrder[1]).toBeLessThan(remove.mock.invocationCallOrder[0]);
      await expect.element(page.getByRole('alert')).not.toHaveTextContent('private data');

      // Act
      remove.mockRestore();
      await page.getByRole('button', { name: 'Entwurfsspeicher erneut initialisieren' }).click();

      // Assert
      await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
      expect(readCustomizationDraftOwner(window.localStorage)).toBe(serverUser.id);
      expect(window.localStorage.getItem('kjg:admin-customization:[2,"booking-a"]')).toBeNull();
    },
  );

  it('AdminLayout_InterruptedPurgeAndFreshMount_Expect_AllForeignKeysDiscardedBeforeOriginalAccountCanRecover', async () => {
    // Arrange
    storeDraft(2);
    const oldKey = 'kjg:admin-customization:[2,"booking-a"]';
    const invalidForeignKey = 'kjg:admin-customization:[3,broken';
    window.localStorage.setItem(invalidForeignKey, 'invalid private record');
    window.localStorage.setItem('unrelated', 'keep');
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    const nativeRemove = window.localStorage.removeItem.bind(window.localStorage);
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation((key) => {
      if (key !== CUSTOMIZATION_DRAFT_OWNER_KEY) throw new Error('purge interrupted');
      nativeRemove(key);
    });
    const interrupted = render(AdminLayout, {
      data: layoutData,
      children,
    });
    await expect.element(page.getByRole('alert')).toHaveTextContent(draftStorageWarning);
    expect(readCustomizationDraftOwner(window.localStorage)).toBeNull();
    await interrupted.unmount();
    remove.mockRestore();

    // Act
    const fresh = render(AdminLayout, {
      data: layoutData,
      children,
    });

    // Assert
    await expect.poll(() => readCustomizationDraftOwner(window.localStorage)).toBe(serverUser.id);
    expect(window.localStorage.getItem(oldKey)).toBeNull();
    expect(window.localStorage.getItem(invalidForeignKey)).toBeNull();
    expect(window.localStorage.getItem('unrelated')).toBe('keep');

    // Act
    await fresh.unmount();
    render(AdminLayout, {
      data: { ...layoutData, user: { ...serverUser, id: 2 } },
      children,
    });

    // Assert
    await expect.poll(() => readCustomizationDraftOwner(window.localStorage)).toBe(2);
    expect(readCustomizationDrafts(window.localStorage, 2)).toEqual([]);
  });

  it('AdminLayout_MarkerAbsentWithSameAccountDrafts_Expect_RecoveryRecordsRetainedWithoutDiscardWarning', async () => {
    // Arrange
    storeDraft(serverUser.id);
    window.localStorage.removeItem(CUSTOMIZATION_DRAFT_OWNER_KEY);
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});

    // Act
    render(AdminLayout, {
      data: layoutData,
      children,
    });

    // Assert
    await expect.poll(() => readCustomizationDraftOwner(window.localStorage)).toBe(serverUser.id);
    expect(readCustomizationDrafts(window.localStorage, serverUser.id)).toHaveLength(1);
    expect(alert).not.toHaveBeenCalled();
  });

  it.each(['removed', 'changed', 'quick same-account login', 'cleared', 'focus', 'visibility'])(
    'AdminLayout_OwnerRetired%s_Expect_PrivateChildTeardownWithoutOwnerReactivation',
    async (transition) => {
      // Arrange
      const teardown = vi.fn();
      const privateChildren = draftWorkflowChildren(teardown);
      render(AdminLayout, {
        data: layoutData,
        children: privateChildren,
      });
      await expect.element(page.getByText('Private draft workflow')).toBeVisible();
      const storage = window.localStorage;
      const nextOwner =
        transition === 'changed' ? 2 : transition === 'quick same-account login' ? 1 : null;
      if (nextOwner === null) storage.removeItem(CUSTOMIZATION_DRAFT_OWNER_KEY);
      else setCustomizationDraftOwner(storage, nextOwner);

      // Act
      if (transition === 'focus') window.dispatchEvent(new Event('focus'));
      else if (transition === 'visibility') document.dispatchEvent(new Event('visibilitychange'));
      else
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: transition === 'cleared' ? null : CUSTOMIZATION_DRAFT_OWNER_KEY,
            oldValue: transition === 'cleared' ? null : '1',
            newValue: transition === 'changed' ? '2' : null,
            storageArea: storage,
          }),
        );

      // Assert
      await expect.element(page.getByText(retiredWorkflowMessage)).toBeVisible();
      await expect.element(page.getByText('Private draft workflow')).not.toBeInTheDocument();
      expect(teardown).toHaveBeenCalledOnce();
      expect(readCustomizationDraftOwner(storage)).toBe(nextOwner);

      // Act
      setCustomizationDraftOwner(storage, serverUser.id);
      window.dispatchEvent(new Event('focus'));

      // Assert
      await expect.element(page.getByText('Private draft workflow')).not.toBeInTheDocument();
      expect(teardown).toHaveBeenCalledOnce();
    },
  );

  it.each(['unrelated key', 'session storage', 'same owner', 'hidden document'])(
    'AdminLayout_UnrelatedTransition%s_Expect_ChildRetainedAndOwnerUnchanged',
    async (transition) => {
      // Arrange
      render(AdminLayout, {
        data: layoutData,
        children,
      });
      await expect.element(page.getByText('Admin route content')).toBeVisible();
      if (transition === 'hidden document') {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        window.localStorage.removeItem(CUSTOMIZATION_DRAFT_OWNER_KEY);
      }

      // Act
      if (transition === 'hidden document') document.dispatchEvent(new Event('visibilitychange'));
      else
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: transition === 'unrelated key' ? 'unrelated' : CUSTOMIZATION_DRAFT_OWNER_KEY,
            oldValue: '1',
            newValue: transition === 'same owner' ? '1' : null,
            storageArea:
              transition === 'session storage' ? window.sessionStorage : window.localStorage,
          }),
        );

      // Assert
      await expect.element(page.getByText('Admin route content')).toBeVisible();
      await expect.element(page.getByText(retiredWorkflowMessage)).not.toBeInTheDocument();
      expect(readCustomizationDraftOwner(window.localStorage)).toBe(
        transition === 'hidden document' ? null : 1,
      );
    },
  );

  it.each(['focus', 'storage'])(
    'AdminLayout_OwnerCheckStorageFailure%s_Expect_FailClosedTeardownAndActionableFeedback',
    async (eventType) => {
      // Arrange
      const teardown = vi.fn();
      const privateChildren = draftWorkflowChildren(teardown);
      render(AdminLayout, {
        data: layoutData,
        children: privateChildren,
      });
      await expect.element(page.getByText('Private draft workflow')).toBeVisible();
      const storage = window.localStorage;
      vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
        throw new Error('private failure');
      });

      // Act
      window.dispatchEvent(
        eventType === 'focus'
          ? new Event('focus')
          : new StorageEvent('storage', {
              key: CUSTOMIZATION_DRAFT_OWNER_KEY,
              storageArea: storage,
            }),
      );

      // Assert
      await expect.element(page.getByText(retiredWorkflowMessage)).toBeVisible();
      await expect.element(page.getByText(draftStorageWarning)).toBeVisible();
      await expect.element(page.getByText('Private draft workflow')).not.toBeInTheDocument();
      await expect
        .element(page.getByRole('button', { name: 'Entwurfsspeicher erneut initialisieren' }))
        .not.toBeInTheDocument();
      expect(teardown).toHaveBeenCalledOnce();
    },
  );

  it('AdminLayout_VerifiedIdentityChangesAfterRetirement_Expect_NewOwnerActivationAndAnonymousDraftRetention', async () => {
    // Arrange
    storeDraft(serverUser.id);
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const { rerender } = render(AdminLayout, {
      data: layoutData,
      children,
    });
    await expect.element(page.getByText('Admin route content')).toBeVisible();
    await page.getByRole('button', { name: serverUser.username }).click();
    await expect.element(page.getByRole('button', { name: 'Abmelden' })).toBeVisible();
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: CUSTOMIZATION_DRAFT_OWNER_KEY,
        oldValue: '1',
        newValue: null,
        storageArea: window.localStorage,
      }),
    );
    await expect.element(page.getByText(retiredWorkflowMessage)).toBeVisible();
    await expect
      .element(page.getByRole('button', { name: serverUser.username }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Abmelden' })).not.toBeInTheDocument();

    // Act
    await rerender({
      data: {
        ...layoutData,
        user: { ...serverUser, username: 'Renamed same account' },
      },
    });

    // Assert
    await expect.element(page.getByText('Admin route content')).not.toBeInTheDocument();

    // Act
    await rerender({
      data: { ...layoutData, user: { ...serverUser, id: 2 } },
    });

    // Assert
    await expect.element(page.getByText('Admin route content')).toBeVisible();
    expect(alert).toHaveBeenCalledOnce();
    expect(readCustomizationDraftOwner(window.localStorage)).toBe(2);
    expect(window.localStorage.getItem('kjg:admin-customization:[1,"booking-a"]')).toBeNull();

    // Arrange
    storeDraft(2);

    // Act
    await rerender({ data: { ...layoutData, user: null } });
    window.localStorage.removeItem(CUSTOMIZATION_DRAFT_OWNER_KEY);
    window.dispatchEvent(new Event('focus'));

    // Assert
    await expect.element(page.getByText('Admin route content')).toBeVisible();
    expect(window.localStorage.getItem('kjg:admin-customization:[2,"booking-a"]')).not.toBeNull();
    expect(readCustomizationDraftOwner(window.localStorage)).toBeNull();
  });

  it.each(['working channel', 'unavailable channel', 'failed channel send'])(
    'AdminLayout_StorageGetterFailsWith%s_Expect_VisibleActionableFailureAndWorkingRetry',
    async (channel) => {
      // Arrange
      if (channel === 'unavailable channel') vi.stubGlobal('BroadcastChannel', undefined);
      else if (channel === 'failed channel send') {
        vi.spyOn(BroadcastChannel.prototype, 'postMessage').mockImplementation(() => {
          throw new Error('private channel failure');
        });
      }
      const getter = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
        throw new Error('private browser error');
      });

      // Act
      render(AdminLayout, {
        data: layoutData,
        children,
      });

      // Assert
      await expect.element(page.getByRole('alert')).toHaveTextContent(draftStorageWarning);
      await expect.element(page.getByRole('alert')).not.toHaveTextContent('private browser error');
      await expect
        .element(page.getByRole('alert'))
        .toHaveTextContent('Schließe alle anderen geöffneten Admin-Seiten.');

      // Act
      getter.mockRestore();
      await page.getByRole('button', { name: 'Entwurfsspeicher erneut initialisieren' }).click();

      // Assert
      await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
      expect(readCustomizationDraftOwner(window.localStorage)).toBe(serverUser.id);
    },
  );

  it.each([false, true])(
    'AdminLayout_LogoutDiscard%s_Expect_ConfirmedPurgeOrCancelledNativePost',
    async (discard) => {
      // Arrange
      const channels = captureRetirementChannels();
      storeDraft(serverUser.id);
      window.localStorage.setItem('unrelated', 'keep');
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(discard);
      render(AdminLayout, {
        data: layoutData,
        children,
      });
      const { click, submitted } = await observeLogout();
      const send = vi.spyOn(channels[0], 'postMessage');

      // Act
      await click();

      // Assert
      expect(confirm).toHaveBeenCalledExactlyOnceWith(discardLogoutPrompt);
      expect(submitted).toHaveBeenCalledExactlyOnceWith({
        method: 'post',
        action: '/admin/logout',
        prevented: !discard,
        owner: discard ? null : serverUser.id,
      });
      expect(window.localStorage.getItem('kjg:admin-customization:[1,"booking-a"]') === null).toBe(
        discard,
      );
      expect(window.localStorage.getItem('unrelated')).toBe('keep');
      expect(send).toHaveBeenCalledTimes(discard ? 1 : 0);
      if (discard)
        await expect.element(page.getByText('Admin route content')).not.toBeInTheDocument();
      else await expect.element(page.getByText('Admin route content')).toBeVisible();
    },
  );

  it('AdminLayout_LogoutPurgeFails_Expect_AlertBeforeNativePostWithoutBlockingLogout', async () => {
    // Arrange
    storeDraft(serverUser.id);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('private failure');
    });
    render(AdminLayout, {
      data: layoutData,
      children,
    });
    const { click, submitted } = await observeLogout();

    // Act
    await click();

    // Assert
    expect(alert).toHaveBeenCalledExactlyOnceWith(logoutStorageWarning);
    expect(alert.mock.invocationCallOrder[0]).toBeLessThan(submitted.mock.invocationCallOrder[0]);
    expect(submitted).toHaveBeenCalledExactlyOnceWith({
      method: 'post',
      action: '/admin/logout',
      prevented: false,
      owner: serverUser.id,
    });
  });

  it.each(['invalid record', 'storage getter', 'owner read'])(
    'AdminLayout_LogoutStorageFailure%s_Expect_WarningAndUnblockedNativePost',
    async (failure) => {
      // Arrange
      const channels = captureRetirementChannels();
      storeDraft(serverUser.id);
      const confirm = vi.spyOn(window, 'confirm');
      const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
      render(AdminLayout, {
        data: layoutData,
        children,
      });
      const { click, submitted } = await observeLogout();
      const send = vi.spyOn(channels[0], 'postMessage');
      if (failure === 'invalid record') {
        window.localStorage.setItem('kjg:admin-customization:[1,"booking-a"]', 'invalid JSON');
      } else if (failure === 'storage getter') {
        vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
          throw new Error('private storage failure');
        });
      } else {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
          throw new Error('private owner read failure');
        });
      }

      // Act
      await click();

      // Assert
      expect(alert).toHaveBeenCalledExactlyOnceWith(logoutStorageWarning);
      expect(alert.mock.invocationCallOrder[0]).toBeLessThan(submitted.mock.invocationCallOrder[0]);
      expect(confirm).not.toHaveBeenCalled();
      expect(send).toHaveBeenCalledExactlyOnceWith({
        type: 'retire-customization-drafts',
        userId: serverUser.id,
      });
      expect(send.mock.invocationCallOrder[0]).toBeLessThan(submitted.mock.invocationCallOrder[0]);
      expect(submitted).toHaveBeenCalledExactlyOnceWith({
        method: 'post',
        action: '/admin/logout',
        prevented: false,
        owner: failure === 'storage getter' ? serverUser.id : null,
      });
    },
  );

  it('AdminLayout_OverviewNavigation_Expect_VisiblePendingStatusUntilNavigationEnds', async () => {
    // Arrange
    render(AdminLayout, { data: { ...layoutData, user: null }, children });
    await expect.element(page.getByRole('status')).not.toBeInTheDocument();
    await expect.element(page.getByRole('main')).toHaveAttribute('aria-busy', 'false');

    // Act
    navigation.setDestination('/admin?from=login');

    // Assert
    await expect.element(page.getByRole('status')).toBeVisible();
    await expect.element(page.getByRole('status')).toHaveTextContent('Buchungen werden geladen …');
    await expect.element(page.getByRole('main')).toHaveAttribute('aria-busy', 'true');
    await expect.element(page.getByText('Admin route content')).toBeVisible();

    // Act
    navigation.setDestination(null);

    // Assert
    await expect.element(page.getByRole('status')).not.toBeInTheDocument();
    await expect.element(page.getByRole('main')).toHaveAttribute('aria-busy', 'false');

    // Act
    navigation.setDestination('/admin/login');

    // Assert
    await expect.element(page.getByRole('status')).not.toBeInTheDocument();
    await expect.element(page.getByRole('main')).toHaveAttribute('aria-busy', 'false');
  });

  it.each([false, true])(
    'AdminLayout_AnonymousLogoutUnconfirmed%s_Expect_ServerWarningWithoutSignedInIdentity',
    async (logoutUnconfirmed) => {
      // Arrange
      // Act
      render(AdminLayout, { data: { ...layoutData, user: null, logoutUnconfirmed }, children });

      // Assert
      await expect.element(page.getByText('Admin route content')).toBeVisible();
      await expect.element(page.getByRole('button')).not.toBeInTheDocument();
      await expect
        .element(page.getByText(serverUser.username, { exact: true }))
        .not.toBeInTheDocument();
      await expect
        .element(page.getByText(serverUser.email, { exact: true }))
        .not.toBeInTheDocument();
      if (logoutUnconfirmed) {
        await expect
          .element(page.getByRole('alert'))
          .toHaveTextContent(
            'Die Zugangsdaten im Browser wurden gelöscht. Die Abmeldung der Backend-Sitzung konnte nicht bestätigt werden.',
          );
        await expect
          .element(page.getByRole('alert'))
          .toHaveTextContent(
            'Vermeide gemeinsam genutzte Geräte und wende dich bei Bedarf an eine Administratorin oder einen Administrator.',
          );
      } else {
        await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
      }
    },
  );

  it.each(['Administrator', ''])(
    'AdminLayout_ServerRole%s_Expect_ServerIdentityAndToggleableLogoutMenu',
    async (roleName) => {
      // Arrange
      const user = { ...serverUser, role: { ...serverUser.role, name: roleName } };
      const { container } = render(AdminLayout, {
        data: { ...layoutData, user },
        children,
      });
      const ringProbe = document.createElement('div');
      ringProbe.style.boxShadow = '0 0 0 1px color-mix(in oklab, black 5%, transparent)';
      container.append(ringProbe);
      await expect.element(page.getByRole('button', { name: user.username })).toBeVisible();
      await expect.element(page.getByRole('button', { name: 'Abmelden' })).not.toBeInTheDocument();

      // Act
      await page.getByRole('button', { name: user.username }).click();

      // Assert
      await expect.element(page.getByText(user.email, { exact: true })).toBeVisible();
      await expect.element(page.getByText(roleName || 'Admin', { exact: true })).toBeVisible();
      await expect.element(page.getByRole('button', { name: 'Abmelden' })).toBeVisible();

      const menu = page.getByText(user.email, { exact: true }).element().parentElement!
        .parentElement!;
      expect(getComputedStyle(menu).boxShadow).toContain(getComputedStyle(ringProbe).boxShadow);

      // Act
      await page.getByRole('button', { name: user.username }).click();

      // Assert
      await expect.element(page.getByRole('button', { name: 'Abmelden' })).not.toBeInTheDocument();
    },
  );

  it('AdminLayout_ServerIdentityChanges_Expect_CurrentServerUserThenAnonymousHeader', async () => {
    // Arrange
    const { rerender } = render(AdminLayout, {
      data: layoutData,
      children,
    });
    await page.getByRole('button', { name: serverUser.username }).click();
    const nextUser = { ...serverUser, username: 'Next administrator', email: 'next@example.com' };

    // Act
    await rerender({ data: { ...layoutData, user: nextUser } });

    // Assert
    await expect.element(page.getByRole('button', { name: nextUser.username })).toBeVisible();
    await expect.element(page.getByText(nextUser.email, { exact: true })).toBeVisible();
    await expect.element(page.getByText(serverUser.email, { exact: true })).not.toBeInTheDocument();
    await expect
      .element(page.getByText(serverUser.username, { exact: true }))
      .not.toBeInTheDocument();

    // Act
    await rerender({ data: { ...layoutData, user: null } });

    // Assert
    await expect.element(page.getByRole('button')).not.toBeInTheDocument();
    await expect.element(page.getByText(nextUser.email, { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByText('Admin route content')).toBeVisible();
  });

  it('AdminLayout_LogoutClicked_Expect_NativePostToServerRoute', async () => {
    // Arrange
    render(AdminLayout, {
      data: layoutData,
      children,
    });
    await page.getByRole('button', { name: serverUser.username }).click();
    const button = page.getByRole('button', { name: 'Abmelden' });
    const form = (button.element() as HTMLButtonElement).form!;
    const submitted = vi.fn();
    form.addEventListener(
      'submit',
      (event) => {
        submitted({
          method: form.method,
          action: new URL(form.action).pathname,
          prevented: event.defaultPrevented,
        });
        // Observe native submission without navigating the component-test iframe away.
        event.preventDefault();
      },
      { once: true },
    );

    // Act
    await button.click();

    // Assert
    expect(submitted).toHaveBeenCalledExactlyOnceWith({
      method: 'post',
      action: '/admin/logout',
      prevented: false,
    });
  });
});
