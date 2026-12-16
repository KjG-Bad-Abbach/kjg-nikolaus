import { createRawSnippet, type ComponentProps, type Snippet } from 'svelte';
import { page, userEvent } from 'vitest/browser';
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
  invalidateAll: vi.fn().mockResolvedValue(undefined),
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
    confirmation: {
      id: 'confirmation-a',
      assigned_time_slot: slot,
      assigned_team: { documentId: 'team-a', name: 'Team A', date: '2026-12-06' },
      confirmation_sent: false,
    },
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

function inlineSaveResponse(
  action: 'assignment' | 'customization',
  booking: ReturnType<typeof wizardFixture>['props']['data']['bookings'][number],
  team: NonNullable<NonNullable<typeof booking.confirmation>['assigned_team']>,
  hint: string | null,
): Response {
  const confirmation = booking.confirmation!;
  const slot = confirmation.assigned_time_slot!;
  return Response.json({
    type: 'success',
    status: 200,
    data: JSON.stringify([
      { [action]: 1 },
      {
        bookingId: 2,
        documentId: 3,
        confirmationSent: 4,
        assigned_time_slot: 5,
        assigned_team: 9,
        assigned_time_slot_overwrite: 12,
        additional_hint_text: 13,
      },
      booking.documentId,
      confirmation.id,
      false,
      { documentId: 6, start: 7, end: 8 },
      slot.documentId,
      slot.start,
      slot.end,
      { documentId: 10, name: 11, date: 14 },
      team.documentId,
      team.name,
      null,
      hint,
      team.date,
    ]),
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

  it('VisitEditor_SlotlessAppointment_Expect_AutosaveBeforePreviewWithoutSending', async () => {
    // Arrange
    const { props } = wizardFixture();
    const wizard = props.wizardProps!;
    const booking = wizard.allBookings[0];
    wizard.focusBookingId = booking.documentId;
    booking.confirmation!.assigned_time_slot = null;
    booking.confirmation!.assigned_team = null;
    booking.confirmation!.additional_hint_text = 'Ring the lower bell';
    const appointment = '2026-12-06T18:15';
    const timestamp = new Date(appointment).toISOString();
    const directVisitDuration_ms = 1_800_000;
    let finishSave!: (response: Response) => void;
    const send = vi.fn();
    const fetch = vi.fn(() => new Promise<Response>((resolve) => (finishSave = resolve)));
    vi.stubGlobal('fetch', fetch);
    render(LayoutEditorHarness, { ...props, wizardProps: { ...wizard, onSendEmails: send } });
    await page.getByRole('checkbox', { name: /Alex Family/ }).click();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();

    // Act
    await page.getByLabelText('Besuchstermin', { exact: true }).fill(appointment);

    // Assert
    await expect.poll(() => fetch.mock.calls.length).toBe(1);
    expect(fetch).toHaveBeenCalledWith(
      '/admin/assign-slots?/saveAssignment',
      expect.objectContaining({ method: 'POST' }),
    );
    const body = (vi.mocked(window.fetch).mock.calls[0][1] as RequestInit).body as FormData;
    expect(Object.fromEntries(body)).toEqual({
      bookingId: booking.documentId,
      expectedOwnerId: String(serverUser.id),
      assigned_time_slot_overwrite: JSON.stringify(timestamp),
    });
    await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
    expect(readCustomizationDrafts(window.localStorage, serverUser.id)).toMatchObject([
      {
        bookingId: booking.documentId,
        fields: { assigned_time_slot_overwrite: { value: timestamp } },
      },
    ]);
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    expect(wizard.onPreviewEmail).not.toHaveBeenCalled();
    finishSave(
      new Response(
        JSON.stringify({
          type: 'success',
          status: 200,
          data: JSON.stringify([
            { assignment: 1 },
            {
              bookingId: 2,
              documentId: 3,
              confirmationSent: 4,
              assigned_time_slot: 5,
              assigned_team: 5,
              assigned_time_slot_overwrite: 6,
              assigned_visit_duration_ms: 7,
              additional_hint_text: 8,
            },
            booking.documentId,
            booking.confirmation!.id,
            false,
            null,
            timestamp,
            directVisitDuration_ms,
            'Ring the lower bell',
          ]),
        }),
      ),
    );
    await expect.element(page.getByTestId('autosave-loading')).not.toBeInTheDocument();
    await expect.poll(() => vi.mocked(wizard.onPreviewEmail).mock.calls.length).toBe(1);
    expect(readCustomizationDrafts(window.localStorage, serverUser.id)).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['Step 2', '17:02', '17:00', '17:35', true],
    ['Step 2', '17:33', '17:35', '17:35', false],
    ['Step 2', '17:02', '17:02', '17:02', false],
    ['details', '17:03', '17:05', '17:35', true],
    ['details', '17:33', '17:35', '17:35', false],
    ['details', '17:02', '17:02', '17:02', false],
    ['details', '23:59', '00:00', '17:35', true],
  ] as const)(
    'VisitEditor_OffGridEditIn%sFrom%s_Expect_Display%sForSaved%sAndSaveOnlyIfChanged',
    async (surface, editClock, resultClock, savedClock, changed) => {
      // Arrange
      const edited = `2026-12-06T${editClock}`;
      const rounded = `${resultClock === '00:00' ? '2026-12-07' : '2026-12-06'}T${resultClock}`;
      const { props } = wizardFixture();
      const booking = props.data.bookings[0];
      booking.confirmation!.assigned_time_slot!.start = new Date('2026-12-06T17:30').toISOString();
      booking.confirmation!.assigned_time_slot!.end = new Date('2026-12-06T18:00').toISOString();
      booking.confirmation!.assigned_time_slot_overwrite = new Date(
        `2026-12-06T${savedClock}:12.123`,
      ).toISOString();
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      const fetch = vi.fn(() => new Promise<Response>(() => {}));
      vi.stubGlobal('fetch', fetch);
      render(LayoutEditorHarness, {
        ...props,
        wizardProps: surface === 'Step 2' ? props.wizardProps : null,
      });
      if (surface === 'Step 2') {
        await page.getByRole('checkbox', { name: /Alex Family/ }).click();
        await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      } else {
        await page.getByRole('button', { name: 'Details: Alex Family' }).click();
        await page.getByRole('button', { name: 'Besuchstermin bearbeiten' }).click();
      }
      const appointment = page.getByLabelText('Besuchstermin', { exact: true });
      await expect.element(appointment).toHaveAttribute('step', '300');
      const control = appointment.element() as HTMLInputElement;

      // Act
      control.focus();
      if (editClock === savedClock) await appointment.fill('2026-12-06T17:03');
      await appointment.fill(edited);

      // Assert
      expect(control.value).toBe(edited);
      expect(control.validity.customError).toBe(false);
      expect(control.getAttribute('aria-invalid')).not.toBe('true');
      expect(fetch).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();

      // Act
      control.blur();

      // Assert
      if (!changed) {
        await expect.element(appointment).toHaveValue(rounded);
        expect(fetch).not.toHaveBeenCalled();
        expect(confirm).not.toHaveBeenCalled();
        expect(control.validity.customError).toBe(false);
        expect(control.getAttribute('aria-invalid')).not.toBe('true');
        return;
      }
      await expect.poll(() => fetch.mock.calls.length).toBe(1);
      const body = (vi.mocked(window.fetch).mock.calls[0][1] as RequestInit).body as FormData;
      expect(body.get('assigned_time_slot_overwrite')).toBe(
        JSON.stringify(new Date(rounded).toISOString()),
      );
      if (surface === 'details') await expect.element(appointment).toHaveValue(rounded);
    },
  );

  it.each([
    ['Step 2', 'pointer reset'],
    ['Step 2', 'keyboard reset'],
    ['Step 2', 'keyboard restore'],
    ['Step 2', 'bypass'],
    ['details', 'pointer restore'],
    ['details', 'keyboard restore'],
    ['details', 'bypass'],
  ] as const)('VisitEditor_FocusedOffGridDraftIn%s_Expect_%s', async (surface, action) => {
    // Arrange
    const { props } = wizardFixture();
    const booking = props.data.bookings[0];
    booking.confirmation!.assigned_time_slot_overwrite = '2026-12-06T18:00:00Z';
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const fetch = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetch);
    render(LayoutEditorHarness, {
      ...props,
      wizardProps: surface === 'Step 2' ? props.wizardProps : null,
    });
    if (surface === 'Step 2') {
      await page.getByRole('checkbox', { name: /Alex Family/ }).click();
      await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    } else {
      await page.getByRole('button', { name: 'Details: Alex Family' }).click();
      await page.getByRole('button', { name: 'Besuchstermin bearbeiten' }).click();
    }
    const appointment = page.getByLabelText('Besuchstermin', { exact: true });
    await expect.element(appointment).not.toHaveValue('');
    const control = appointment.element() as HTMLInputElement;
    const saved = control.value;
    const edited = '2026-12-06T17:03';
    const discard = page.getByRole('button', {
      name:
        surface === 'Step 2'
          ? 'Auf Zeitslot-Zeit zurücksetzen'
          : 'Gespeicherten Termin wiederherstellen',
      exact: true,
    });

    // Act
    await appointment.fill(edited);
    control.focus();
    if (action.startsWith('pointer')) {
      await discard.click();
    } else {
      // Native datetime controls can tab between segments before leaving the input.
      for (let segment = 0; segment < 10 && document.activeElement === control; segment++) {
        await userEvent.tab({ shift: surface === 'details' });
      }
      expect(control.value).toBe(edited);
      expect(fetch).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
      await expect.element(discard).toHaveFocus();
      if (surface === 'Step 2' && (action === 'keyboard restore' || action === 'bypass')) {
        await userEvent.tab();
        await expect
          .element(page.getByRole('button', { name: 'Gespeicherten Wert wiederherstellen' }))
          .toHaveFocus();
        expect(fetch).not.toHaveBeenCalled();
      }
      if (action === 'bypass') await userEvent.tab({ shift: surface === 'details' });
      else await userEvent.keyboard('{Enter}');
    }

    // Assert
    if (action === 'bypass' || action.endsWith('reset')) {
      await expect.poll(() => fetch.mock.calls.length).toBe(1);
      const body = (vi.mocked(window.fetch).mock.calls[0][1] as RequestInit).body as FormData;
      expect(body.get('assigned_time_slot_overwrite')).toBe(
        action === 'bypass' ? JSON.stringify(new Date('2026-12-06T17:05').toISOString()) : 'null',
      );
    } else {
      expect(confirm).not.toHaveBeenCalled();
      if (surface === 'details') await expect.element(appointment).not.toBeInTheDocument();
      else await expect.element(appointment).toHaveValue(saved);
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it('VisitEditor_OverviewReceiptThenNewLoad_Expect_TableAndDetailsUseSameCurrentBooking', async () => {
    // Arrange
    const { props } = wizardFixture();
    const booking = props.data.bookings[0];
    booking.confirmation!.confirmation_sent = true;
    const confirmedTime = '2026-12-06T18:15';
    const fetchedTime = '2026-12-06T19:45';
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          type: 'success',
          status: 200,
          data: JSON.stringify([
            { assignment: 1 },
            {
              bookingId: 2,
              documentId: 3,
              confirmationSent: 4,
              assigned_time_slot: 5,
              assigned_team: 7,
              assigned_time_slot_overwrite: 6,
              additional_hint_text: 5,
            },
            booking.documentId,
            booking.confirmation!.id,
            false,
            null,
            new Date(confirmedTime).toISOString(),
            { documentId: 8, name: 9, date: 10 },
            booking.confirmation!.assigned_team!.documentId,
            booking.confirmation!.assigned_team!.name,
            booking.confirmation!.assigned_team!.date,
          ]),
        }),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    const view = render(LayoutEditorHarness, { ...props, wizardProps: null });
    const open = page.getByRole('button', { name: 'Details: Alex Family' });
    const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
    const emailWork = page.getByTestId('email-work-focus');
    await expect.element(emailWork).toHaveTextContent('Alle Bestätigungen versendet');

    // Act
    await open.click();
    const pencil = details.getByRole('button', { name: 'Besuchstermin bearbeiten' });
    const editor = details.getByLabelText('Besuchstermin', { exact: true });
    await expect.element(editor).not.toBeInTheDocument();
    (pencil.element() as HTMLButtonElement).focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(editor).toHaveFocus();
    await editor.fill(confirmedTime);

    // Assert
    await expect.element(editor).not.toBeInTheDocument();
    await expect.element(pencil).toHaveFocus();
    await expect
      .element(details.getByTestId('effective-appointment'))
      .toHaveTextContent(
        formatAdminDateTime(
          new Date(confirmedTime).toISOString(),
          new Intl.DateTimeFormat().resolvedOptions().timeZone,
        ),
      );
    await details.getByRole('button', { name: 'Schließen', exact: true }).click();
    await expect.element(page.getByTestId('confirmed-sent')).not.toBeInTheDocument();
    await expect
      .element(emailWork)
      .toHaveTextContent('1 Buchung mit Termin und Team: Bestätigungen versenden.');

    // Act
    await view.rerender({
      ...props,
      wizardProps: null,
      data: {
        ...props.data,
        bookings: [
          {
            ...booking,
            confirmation: {
              ...booking.confirmation!,
              assigned_time_slot_overwrite: new Date(fetchedTime).toISOString(),
            },
          },
        ],
      },
    });

    // Assert
    await expect.element(page.getByTestId('confirmed-sent')).toBeVisible();
    await expect.element(emailWork).toHaveTextContent('Alle Bestätigungen versendet');
    await open.click();
    await expect.element(editor).not.toBeInTheDocument();
    await pencil.click();
    await expect.element(editor).toHaveValue(fetchedTime);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('VisitEditor_RejectedTeamChange_Expect_AcknowledgedTeamAfterRestore', async () => {
    // Arrange
    const { props } = wizardFixture();
    const booking = props.data.bookings[0];
    const oldTeam = { documentId: 'old-team', name: 'Old Team', date: '2026-12-06' };
    const newTeam = { ...oldTeam, documentId: 'new-team', name: 'New Team' };
    booking.confirmation!.assigned_team = oldTeam;
    const fetch = vi.fn().mockRejectedValue(new Error('Offline'));
    vi.stubGlobal('fetch', fetch);
    render(LayoutEditorHarness, {
      ...props,
      data: { ...props.data, visitInventory: { teams: [oldTeam, newTeam], slots: [] } },
    });
    await page.getByRole('button', { name: 'Details: Alex Family' }).click();
    const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
    const team = details.getByRole('combobox', { name: 'Team', exact: true });
    const pencil = details.getByRole('button', { name: 'Team bearbeiten', exact: true });

    // Act
    await expect.element(team).not.toBeInTheDocument();
    await pencil.click();
    await team.selectOptions(newTeam.documentId);
    await expect.element(team).toHaveValue(newTeam.documentId);
    await details.getByRole('button', { name: 'Gespeichertes Team wiederherstellen' }).click();

    // Assert
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect.element(team).not.toBeInTheDocument();
    await expect.element(details.getByText('Old Team (06.12.2026)')).toBeVisible();
    await expect.element(pencil).toHaveFocus();
  });

  it('VisitEditor_EmptyTeam_Expect_OnlyTeamWrittenAndAppointmentUnchanged', async () => {
    // Arrange
    const { props } = wizardFixture();
    const booking = props.data.bookings[0];
    const team = booking.confirmation!.assigned_team!;
    booking.confirmation!.assigned_team = null;
    const fetch = vi.fn().mockResolvedValue(inlineSaveResponse('assignment', booking, team, null));
    vi.stubGlobal('fetch', fetch);
    render(LayoutEditorHarness, {
      ...props,
      wizardProps: null,
      data: { ...props.data, visitInventory: { teams: [team], slots: [] } },
    });
    const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
    const editor = details.getByRole('combobox', { name: 'Team', exact: true });

    // Act
    await page.getByRole('button', { name: 'Details: Alex Family' }).click();
    const appointment = details.getByTestId('effective-appointment');
    const originalTime = appointment.element().textContent;
    await details.getByRole('button', { name: 'Team bearbeiten', exact: true }).click();
    await expect.element(editor).toHaveValue('');
    await editor.selectOptions(team.documentId);

    // Assert
    await expect.element(editor).not.toBeInTheDocument();
    await expect.element(details.getByText('Team A (06.12.2026)')).toBeVisible();
    await expect.element(appointment).toHaveTextContent(originalTime!);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [[url, request]] = fetch.mock.calls;
    expect(url).toBe('/admin/assign-slots?/saveAssignment');
    expect(Object.fromEntries(request.body as FormData)).toEqual({
      bookingId: booking.documentId,
      expectedOwnerId: String(serverUser.id),
      teamId: team.documentId,
    });
  });

  it('VisitEditor_StepTwoMessagePending_Expect_PopupBlockedUntilStepTwoRetrySucceeds', async () => {
    // Arrange
    const { props, save } = wizardFixture();
    const booking = props.data.bookings[0];
    const firstSave = Promise.withResolvers<never>();
    const updatedHint = 'Step Two message';
    const confirmation = booking.confirmation!;
    save.mockReturnValueOnce(firstSave.promise).mockResolvedValueOnce({
      bookingId: booking.documentId,
      documentId: confirmation.id,
      confirmationSent: false,
      assigned_time_slot: confirmation.assigned_time_slot,
      assigned_team: confirmation.assigned_team,
      assigned_time_slot_overwrite: null,
      additional_hint_text: updatedHint,
    });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(LayoutEditorHarness, props);
    const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
    const open = page.getByRole('button', { name: 'Details: Alex Family' });
    const pencil = details.getByRole('button', { name: 'Nachricht an die Familie bearbeiten' });
    const next = page.getByRole('button', { name: 'Weiter', exact: true });
    const back = page.getByRole('button', { name: 'Zurück', exact: true });

    // Act
    await page.getByRole('checkbox', { name: /Auswählen: Alex Family/ }).click();
    await next.click();
    await page
      .getByRole('textbox', { name: 'Nachricht an die Familie (optional)' })
      .fill(updatedHint);
    await back.click();
    await expect.poll(() => save.mock.calls.length).toBe(1);
    await open.click();

    // Assert
    await expect.element(pencil).not.toBeInTheDocument();
    await expect
      .element(details.getByRole('button', { name: 'Besuchstermin bearbeiten' }))
      .toBeVisible();
    firstSave.reject(new Error('Offline'));
    await details.getByRole('button', { name: 'Schließen', exact: true }).click();
    await open.click();
    await expect.element(pencil).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();

    // Act
    await details.getByRole('button', { name: 'Schließen', exact: true }).click();
    await next.click();
    await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await expect.poll(() => save.mock.calls.length).toBe(2);
    await back.click();
    await open.click();

    // Assert
    await expect.element(pencil).toBeVisible();
    await expect.element(details.getByText(updatedHint, { exact: true })).toBeVisible();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('VisitEditor_StepTwoMessageAcrossRoutes_Expect_PopupBlockedThroughWriteAndDraftRecovery', async () => {
    // Arrange
    const { props, save } = wizardFixture();
    const booking = props.data.bookings[0];
    const hint = 'Message submitted before navigation';
    const held = Promise.withResolvers<unknown>();
    const confirmation = booking.confirmation!;
    const acknowledged = {
      bookingId: booking.documentId,
      documentId: confirmation.id,
      confirmationSent: false,
      assigned_time_slot: confirmation.assigned_time_slot,
      assigned_team: confirmation.assigned_team,
      assigned_time_slot_overwrite: null,
      additional_hint_text: hint,
    };
    save.mockReturnValueOnce(held.promise).mockResolvedValueOnce(acknowledged);
    const view = render(LayoutEditorHarness, props);
    const open = page.getByRole('button', { name: 'Details: Alex Family' });
    const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
    const pencil = details.getByRole('button', { name: 'Nachricht an die Familie bearbeiten' });

    // Act
    await page.getByRole('checkbox', { name: /Auswählen: Alex Family/ }).click();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await page.getByRole('textbox', { name: 'Nachricht an die Familie (optional)' }).fill(hint);
    await userEvent.keyboard('{Tab}');
    await expect.poll(() => save.mock.calls.length).toBe(1);
    await view.rerender({ ...props, wizardProps: null });
    await open.click();

    // Assert
    await expect.element(pencil).not.toBeInTheDocument();
    expect(readCustomizationDrafts(window.localStorage, serverUser.id)).toMatchObject([
      { bookingId: booking.documentId, fields: { additional_hint_text: { value: hint } } },
    ]);

    // Act
    held.resolve(acknowledged);
    await details.getByRole('button', { name: 'Schließen', exact: true }).click();
    await open.click();

    // Assert: an unmounted wizard leaves its browser draft for the existing recovery path.
    await expect.element(pencil).not.toBeInTheDocument();

    // Act
    await view.rerender(props);
    await expect.poll(() => save.mock.calls.length).toBe(2);
    await expect
      .poll(() => readCustomizationDrafts(window.localStorage, serverUser.id))
      .toEqual([]);
    await view.rerender({ ...props, wizardProps: null });
    await open.click();

    // Assert
    await expect.element(pencil).toBeVisible();
    await expect.element(details.getByText(hint, { exact: true })).toBeVisible();
  });

  it('VisitEditor_EmptyAppointment_Expect_KeyboardCancellationWithoutWritingOrClosingDetails', async () => {
    // Arrange
    const { props } = wizardFixture();
    props.data.bookings[0].confirmation = undefined;
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(LayoutEditorHarness, { ...props, wizardProps: null });
    const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
    const pencil = details.getByRole('button', { name: 'Besuchstermin bearbeiten' });
    const editor = details.getByLabelText('Besuchstermin', { exact: true });

    // Act
    await page.getByRole('button', { name: 'Details: Alex Family' }).click();
    await pencil.click();
    await expect.element(editor).toHaveValue('');
    await userEvent.keyboard('{Escape}');

    // Assert
    await expect.element(details).toBeVisible();
    await expect.element(editor).not.toBeInTheDocument();
    await expect.element(pencil).toHaveFocus();
    await expect
      .element(details.getByRole('button', { name: 'Team bearbeiten' }))
      .not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['', 'Ring the lower bell'],
    ['Ring the lower bell', ''],
  ] as const)(
    'VisitEditor_FamilyMessageFromWizardFrom%jTo%j_Expect_ApprovalRetryAndAcknowledgedReadOnlyValue',
    async (initialMessage, message) => {
      // Arrange
      const { props, save } = wizardFixture();
      const booking = props.data.bookings[0];
      const sent = initialMessage !== '';
      props.wizardProps!.focusBookingId = booking.documentId;
      booking.confirmation!.confirmation_sent = sent;
      booking.confirmation!.additional_hint_text = initialMessage;
      const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
      const fetch = vi
        .fn()
        .mockRejectedValueOnce(new Error('Offline'))
        .mockResolvedValueOnce(
          inlineSaveResponse(
            'customization',
            booking,
            booking.confirmation!.assigned_team!,
            message,
          ),
        );
      vi.stubGlobal('fetch', fetch);
      render(LayoutEditorHarness, props);
      const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
      const pencil = details.getByRole('button', { name: 'Nachricht an die Familie bearbeiten' });
      const editor = details.getByRole('textbox', { name: 'Nachricht an die Familie' });

      // Act
      await page.getByRole('button', { name: 'Details: Alex Family' }).click();
      await expect.element(editor).not.toBeInTheDocument();
      await pencil.click();
      await expect.element(editor).toHaveFocus();
      await expect.element(editor).toHaveValue(initialMessage);
      await expect
        .element(details.getByLabelText('Besuchstermin', { exact: true }))
        .not.toBeInTheDocument();
      await expect.element(details.getByRole('combobox', { name: 'Team' })).not.toBeInTheDocument();
      if (sent) {
        await editor.fill(message);
        await userEvent.keyboard('{Tab}');

        // Assert
        expect(confirm).toHaveBeenCalledWith(
          expect.stringContaining('Versandstatus zurückgesetzt'),
        );
        expect(fetch).not.toHaveBeenCalled();
        await expect.element(editor).toHaveValue(initialMessage);
      }

      // Act
      await editor.fill(message);
      await userEvent.keyboard('{Tab}');
      await expect.element(details.getByRole('alert')).toHaveTextContent('Offline');
      await expect.element(editor).toHaveValue(message);
      await details.getByRole('button', { name: 'Schließen', exact: true }).click();
      if (!sent) {
        await page.getByRole('checkbox', { name: /Auswählen: Alex Family/ }).click();
        const next = page.getByRole('button', { name: 'Weiter', exact: true });
        await next.click();
        await next.click();
        await expect
          .element(page.getByText(/Gehe zur Buchungsauswahl zurück und prüfe/))
          .toBeVisible();
        await page.getByRole('button', { name: 'Zurück', exact: true }).click();
      }
      await expect
        .element(page.getByText(/nicht gespeicherte Nachricht.*Buchungsdetails/i))
        .toBeVisible();
      await page.getByRole('button', { name: 'Nachricht prüfen: Alex Family' }).click();
      await pencil.click();
      await details.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

      // Assert
      await expect.element(editor).not.toBeInTheDocument();
      expect(
        details.getByText('Bestätigungshinweis', { exact: true }).element().nextElementSibling,
      ).toHaveTextContent(message || '—');
      await expect.element(pencil).toHaveFocus();
      await expect
        .element(details.getByTestId('confirmation-status'))
        .toHaveTextContent('Bestätigung ausstehend');
      expect(save).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(2);
      for (const [url, request] of fetch.mock.calls) {
        expect(url).toBe('/admin/send-emails?/saveCustomization');
        expect(Object.fromEntries(request.body as FormData)).toEqual({
          bookingId: booking.documentId,
          customization: JSON.stringify({ additional_hint_text: message }),
          expectedOwnerId: String(serverUser.id),
        });
      }
    },
  );

  it.each(['rejected', 'redirected', 'wrong booking'] as const)(
    'VisitEditor_UnacknowledgedHint%s_Expect_RetainedInputAndExplicitRestore',
    async (result) => {
      // Arrange
      const { props } = wizardFixture();
      const booking = props.data.bookings[0];
      props.wizardProps!.focusBookingId = booking.documentId;
      booking.confirmation!.confirmation_sent = false;
      booking.confirmation!.additional_hint_text = 'Saved entrance';
      const rejectedMessage = 'The hint was rejected';
      const response =
        result === 'rejected'
          ? Response.json({
              type: 'failure',
              status: 400,
              data: JSON.stringify([{ error: 1 }, rejectedMessage]),
            })
          : result === 'redirected'
            ? Response.json({ type: 'redirect', status: 303, location: '/admin/login' })
            : inlineSaveResponse(
                'customization',
                { ...booking, documentId: 'other-booking' },
                booking.confirmation!.assigned_team!,
                'Other entrance',
              );
      const fetch = vi.fn().mockResolvedValue(response);
      vi.stubGlobal('fetch', fetch);
      render(LayoutEditorHarness, props);
      const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
      const pencil = details.getByRole('button', { name: 'Nachricht an die Familie bearbeiten' });
      const editor = details.getByRole('textbox', { name: 'Nachricht an die Familie' });

      // Act
      await page.getByRole('button', { name: 'Details: Alex Family' }).click();
      await pencil.click();
      await editor.fill('New entrance');
      await userEvent.keyboard('{Tab}');

      // Assert
      await expect
        .element(details.getByRole('alert'))
        .toHaveTextContent(
          result === 'rejected'
            ? rejectedMessage
            : 'Die Anpassungen konnten nicht gespeichert werden',
        );
      await expect.element(editor).toHaveValue('New entrance');
      await expect.element(details.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();

      // Act
      const restore = details.getByRole('button', {
        name: 'Gespeicherte Nachricht wiederherstellen',
      });
      (restore.element() as HTMLButtonElement).focus();
      await userEvent.keyboard('{Enter}');

      // Assert
      await expect.element(pencil).toHaveFocus();
      await expect.element(editor).not.toBeInTheDocument();
      await expect.element(details.getByText('Saved entrance', { exact: true })).toBeVisible();
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['invalid', 'declined'] as const)(
    'VisitEditor_%sAppointmentEdit_Expect_SavedTimeRetainedWithoutWriting',
    async (edit) => {
      // Arrange
      const { props } = wizardFixture();
      const booking = props.data.bookings[0];
      props.wizardProps!.focusBookingId = booking.documentId;
      booking.confirmation!.confirmation_sent = true;
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      render(LayoutEditorHarness, props);
      await page.getByRole('button', { name: 'Details: Alex Family' }).click();
      const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
      const appointment = details.getByLabelText('Besuchstermin', { exact: true });
      await details.getByRole('button', { name: 'Besuchstermin bearbeiten' }).click();
      await expect.element(appointment).not.toHaveValue('');
      const input = appointment.element() as HTMLInputElement;
      const saved = input.value;

      // Act
      if (edit === 'invalid') {
        await appointment.fill('');
        expect(input.validationMessage).toBe('Wähle ein gültiges Datum und eine gültige Uhrzeit.');
        expect(confirm).not.toHaveBeenCalled();
        await appointment.fill(saved);
      } else {
        await appointment.fill('2026-12-06T21:15');
        expect(confirm).toHaveBeenCalledWith(
          expect.stringContaining('Die Bestätigung muss erneut versendet werden.'),
        );
      }

      // Assert
      await expect.element(appointment).toHaveValue(saved);
      expect(input.validationMessage).toBe('');
      await expect
        .element(details.getByRole('button', { name: 'Gespeicherten Termin wiederherstellen' }))
        .not.toBeInTheDocument();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('VisitEditor_IncompleteAppointment_Expect_ReportOncePerPartialEditWithoutSaving', async () => {
    // Arrange
    const { props } = wizardFixture();
    delete props.data.bookings[0].confirmation;
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(LayoutEditorHarness, { ...props, wizardProps: null });
    await page.getByRole('button', { name: 'Details: Alex Family' }).click();
    await page.getByRole('button', { name: 'Besuchstermin bearbeiten' }).click();
    const appointment = page.getByLabelText('Besuchstermin', { exact: true });
    const input = appointment.element() as HTMLInputElement;
    const reportValidity = vi.spyOn(input, 'reportValidity');

    // Act
    input.blur();

    // Assert
    expect(input.validationMessage).toBe('');
    expect(reportValidity).not.toHaveBeenCalled();

    // Act
    input.focus();
    await userEvent.keyboard('{ArrowUp}');

    // Assert
    expect(input.value).toBe('');
    expect(input.validity.badInput).toBe(true);
    expect(reportValidity).not.toHaveBeenCalled();
    await expect
      .element(page.getByRole('button', { name: 'Gespeicherten Termin wiederherstellen' }))
      .not.toBeInTheDocument();

    // Act
    input.blur();

    // Assert
    expect(input.validationMessage).toBe('Wähle ein gültiges Datum und eine gültige Uhrzeit.');
    expect(reportValidity).toHaveBeenCalledTimes(1);

    // Act
    input.focus();
    input.blur();

    // Assert
    expect(reportValidity).toHaveBeenCalledTimes(1);

    // Act
    input.focus();
    await userEvent.keyboard('{Delete}');
    expect(input.validity.badInput).toBe(false);
    input.blur();

    // Assert
    expect(input.validationMessage).toBe('');
    expect(reportValidity).toHaveBeenCalledTimes(1);

    // Act
    input.focus();
    await userEvent.keyboard('{ArrowUp}');
    expect(input.validity.badInput).toBe(true);
    input.blur();

    // Assert
    expect(input.validationMessage).toBe('Wähle ein gültiges Datum und eine gültige Uhrzeit.');
    expect(reportValidity).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('VisitEditor_SlotResetRetry_Expect_NoSecondWriteUntilFreshVisitIsApproved', async () => {
    // Arrange
    const { props } = wizardFixture();
    const booking = props.data.bookings[0];
    const confirmation = booking.confirmation!;
    const freshTime = '2026-12-06T19:00:00Z';
    props.wizardProps!.focusBookingId = booking.documentId;
    confirmation.assigned_team = null;
    confirmation.assigned_time_slot_overwrite = '2026-12-06T18:00:00Z';
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('Save connection lost'))
      .mockResolvedValueOnce(Response.json({ type: 'error', status: 503, error: {} }))
      .mockResolvedValueOnce(
        Response.json({
          type: 'success',
          status: 200,
          data: JSON.stringify([
            { assignment: 1 },
            {
              bookingId: 2,
              documentId: 3,
              confirmationSent: 4,
              assigned_time_slot: 5,
              assigned_team: 9,
              assigned_time_slot_overwrite: 10,
            },
            booking.documentId,
            confirmation.id,
            false,
            { documentId: 6, start: 7, end: 8 },
            confirmation.assigned_time_slot!.documentId,
            confirmation.assigned_time_slot!.start,
            confirmation.assigned_time_slot!.end,
            null,
            freshTime,
          ]),
        }),
      );
    vi.stubGlobal('fetch', fetch);
    render(LayoutEditorHarness, props);
    await page.getByRole('button', { name: 'Details: Alex Family' }).click();
    const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
    const retry = details.getByRole('button', { name: 'Erneut versuchen', exact: true });

    // Act
    await details.getByRole('button', { name: 'Besuchstermin bearbeiten' }).click();
    await details.getByRole('button', { name: 'Auf Zeitslot-Zeit zurücksetzen' }).click();
    await retry.click();

    // Assert
    await expect
      .element(details.getByRole('alert'))
      .toHaveTextContent('Der aktuelle Besuchsplan konnte nicht geprüft werden.');
    expect(confirm).not.toHaveBeenCalled();

    // Act
    await retry.click();

    // Assert
    await expect.poll(() => confirm.mock.calls.length).toBe(1);
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(confirm.mock.calls[0][0]).toContain(
      'Änderung für den aktuellen Besuchsplan bestätigen?',
    );
    expect(confirm.mock.calls[0][0]).toContain(formatAdminDateTime(freshTime, zone));
    await expect
      .element(details.getByTestId('effective-appointment'))
      .toHaveTextContent(formatAdminDateTime(freshTime, zone));
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/admin/assign-slots?/saveAssignment',
      '/admin/assign-slots?/refreshAssignment',
      '/admin/assign-slots?/refreshAssignment',
    ]);
  });

  it.each([false, true])(
    'VisitEditor_GridTeamSwitchWithOverrideAndConflict%s_Expect_ActualTimeAndOnlyTeamInPatch',
    async (conflict) => {
      // Arrange
      const { props } = wizardFixture();
      const booking = props.data.bookings[0];
      const assigned = booking.confirmation!;
      const oldTeam = assigned.assigned_team!;
      const newTeam = { ...oldTeam, documentId: 'team-b', name: 'Team B' };
      const slot = { ...assigned.assigned_time_slot!, max_bookings: 2 };
      assigned.assigned_time_slot_overwrite = '2026-12-06T19:00:00Z';
      if (conflict) {
        const competingSlot = {
          ...slot,
          documentId: 'other-slot',
          start: '2026-12-06T19:10:00Z',
          end: '2026-12-06T19:40:00Z',
        };
        props.data.bookings.push({
          ...booking,
          id: 'other-booking',
          documentId: 'other-booking',
          contact_person: { ...booking.contact_person, first_name: 'Other' },
          confirmation: {
            id: 'other-confirmation',
            confirmation_sent: false,
            assigned_team: newTeam,
            assigned_time_slot: competingSlot,
          },
        });
      }
      const fetch = vi.fn().mockRejectedValue(new Error('Offline'));
      vi.stubGlobal('fetch', fetch);
      render(LayoutEditorHarness, {
        ...props,
        wizardProps: null,
        assignmentProps: {
          data: {
            ...props.data,
            timeSlots: [slot],
            teams: [oldTeam, newTeam],
            teamsError: null,
            error: null,
          },
        },
      });

      // Act
      const chooser = page.getByRole('combobox', { name: 'Team: Alex Family' }).first();
      const option = chooser.getByRole('option', { name: /New Team|Team B/ });
      if (conflict) await expect.element(option).toHaveTextContent('Zeitkonflikte: 1');
      await chooser.selectOptions(newTeam.documentId);
      if (conflict) {
        const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich' });
        await expect.element(approval).toHaveTextContent('Zeitkonflikt im Team');
        expect(fetch).not.toHaveBeenCalled();
        await approval.getByRole('button', { name: 'Ja, fortfahren' }).click();
      }

      // Assert
      await expect.poll(() => fetch.mock.calls.length).toBe(1);
      const [url, options] = fetch.mock.calls[0];
      expect(url).toBe('?/saveAssignment');
      expect(Object.fromEntries(options.body as FormData)).toEqual({
        bookingId: booking.documentId,
        expectedOwnerId: String(serverUser.id),
        teamId: newTeam.documentId,
      });
    },
  );

  it.each(['details', 'wizard'] as const)(
    'VisitEditor_DirectTeamVisitClearIn%s_Expect_FreshApprovalAndUnchangedHint',
    async (surface) => {
      // Arrange
      const { props } = wizardFixture();
      const wizard = props.wizardProps!;
      const booking = wizard.allBookings[0];
      const team = { documentId: 'team-a', name: 'Team A', date: '2026-12-06' };
      wizard.focusBookingId = booking.documentId;
      Object.assign(booking.confirmation!, {
        assigned_time_slot: null,
        assigned_time_slot_overwrite: '2026-12-06T17:00:00Z',
        assigned_visit_duration_ms: 1_800_000,
        assigned_team: team,
        additional_hint_text: 'Ring the lower bell',
      });
      const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
      const fetch = vi
        .fn()
        .mockRejectedValueOnce(new Error('Offline'))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              type: 'success',
              status: 200,
              data: JSON.stringify([
                { assignment: 1 },
                {
                  bookingId: 2,
                  documentId: 3,
                  confirmationSent: 4,
                  assigned_time_slot: 5,
                  assigned_team: 6,
                  assigned_time_slot_overwrite: 10,
                  additional_hint_text: 11,
                },
                booking.documentId,
                booking.confirmation!.id,
                false,
                null,
                { documentId: 7, name: 8, date: 9 },
                team.documentId,
                'Newly assigned Team',
                team.date,
                '2026-12-06T19:00:00Z',
                'Ring the lower bell',
              ]),
            }),
          ),
        )
        .mockResolvedValue(
          new Response(
            JSON.stringify({
              type: 'success',
              status: 200,
              data: JSON.stringify([
                { assignment: 1 },
                {
                  bookingId: 2,
                  documentId: 3,
                  confirmationSent: 4,
                  assigned_time_slot: 5,
                  assigned_team: 5,
                  assigned_time_slot_overwrite: 5,
                  assigned_visit_duration_ms: 5,
                  additional_hint_text: 6,
                },
                booking.documentId,
                booking.confirmation!.id,
                false,
                null,
                'Ring the lower bell',
              ]),
            }),
          ),
        );
      vi.stubGlobal('fetch', fetch);
      render(LayoutEditorHarness, {
        ...props,
        data: { ...props.data, visitInventory: { teams: [team], slots: [] } },
      });
      if (surface === 'wizard') {
        await page.getByRole('checkbox', { name: /Auswählen: Alex Family/ }).click();
        await page.getByRole('button', { name: 'Weiter', exact: true }).click();
        const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich' });

        // Act
        await page.getByRole('button', { name: 'Terminüberschreibung löschen' }).click();
        await approval.getByRole('button', { name: 'Ja, fortfahren' }).click();
        await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

        // Assert
        await expect.element(approval).toHaveTextContent('Newly assigned Team');
        await expect
          .element(approval)
          .toHaveTextContent(
            formatAdminDateTime(
              '2026-12-06T19:00:00Z',
              new Intl.DateTimeFormat().resolvedOptions().timeZone,
            ),
          );
        await approval.getByRole('button', { name: 'Abbrechen' }).click();
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(fetch.mock.calls[1][0]).toBe('/admin/assign-slots?/refreshAssignment');
        expect(readCustomizationDrafts(window.localStorage, serverUser.id)).toMatchObject([
          {
            bookingId: booking.documentId,
            fields: { assigned_time_slot_overwrite: { value: null } },
          },
        ]);
        return;
      }
      await page.getByRole('button', { name: 'Details: Alex Family' }).click();
      const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
      const clear = details.getByRole('button', { name: 'Terminüberschreibung löschen' });

      // Act
      await details.getByRole('button', { name: 'Besuchstermin bearbeiten' }).click();
      await clear.click();
      expect(fetch).not.toHaveBeenCalled();
      await clear.click();
      await details.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

      // Assert
      expect(confirm).toHaveBeenCalledWith(
        expect.stringContaining('Besuchstermin und Teamzuweisung entfernen?'),
      );
      await expect.poll(() => fetch.mock.calls.length).toBe(3);
      expect(fetch.mock.calls[1][0]).toBe('/admin/assign-slots?/refreshAssignment');
      expect(confirm).toHaveBeenCalledTimes(3);
      for (const [, request] of fetch.mock.calls.filter(([url]) =>
        url.endsWith('?/saveAssignment'),
      )) {
        expect(Object.fromEntries(request.body as FormData)).toEqual({
          bookingId: booking.documentId,
          expectedOwnerId: String(serverUser.id),
          teamId: '',
          assigned_time_slot_overwrite: 'null',
        });
      }
      await expect.element(clear).not.toBeInTheDocument();
      await expect.element(details.getByText('Ring the lower bell', { exact: true })).toBeVisible();
      await expect.element(details.getByTestId('effective-appointment')).not.toBeInTheDocument();
    },
  );

  it.each([
    ['Abbrechen', undefined],
    ['Abweichenden Termin behalten', '2026-12-06T17:15:00Z'],
    ['Neuen Zeitslot verwenden', null],
  ] as const)(
    'SlotChooser_ExistingOverrideAndChoice%s_Expect_ExplicitSavePatch',
    async (choice, override) => {
      // Arrange
      const { props } = wizardFixture();
      const booking = props.data.bookings[0];
      const original = { ...booking.confirmation!.assigned_time_slot!, max_bookings: 2 };
      const replacement = {
        documentId: 'slot-b',
        start: '2026-12-06T18:00:00Z',
        end: '2026-12-06T18:30:00Z',
        max_bookings: 2,
      };
      booking.time_slots = [original, replacement];
      booking.confirmation!.assigned_time_slot_overwrite = '2026-12-06T17:15:00Z';
      const fetch = vi.fn().mockRejectedValue(new Error('Offline'));
      vi.stubGlobal('fetch', fetch);
      render(LayoutEditorHarness, {
        ...props,
        wizardProps: null,
        assignmentProps: {
          data: {
            ...props.data,
            timeSlots: [original, replacement],
            teams: [],
            teamsError: null,
            error: null,
          },
        },
      });
      await page.getByRole('button', { name: 'Details: Alex Family', exact: true }).first().click();
      const select = page.getByTestId('booking-details').getByRole('combobox', {
        name: 'Zeitslot: Alex Family',
      });

      // Act
      await select.selectOptions(replacement.documentId);
      const dialog = page.getByRole('dialog', { name: 'Termin beim Slotwechsel' });
      await dialog.getByRole('button', { name: choice, exact: true }).click();

      // Assert
      await expect.element(dialog).not.toBeInTheDocument();
      if (override === undefined) {
        expect(fetch).not.toHaveBeenCalled();
        await expect.element(select).toHaveValue(original.documentId);
      } else {
        await expect.poll(() => fetch.mock.calls.length).toBe(1);
        const [url, options] = fetch.mock.calls[0];
        expect(url).toBe('?/saveAssignment');
        expect(Object.fromEntries(options.body as FormData)).toEqual({
          bookingId: booking.documentId,
          expectedOwnerId: String(serverUser.id),
          timeSlotId: replacement.documentId,
          assigned_time_slot_overwrite: JSON.stringify(override),
        });
      }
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
