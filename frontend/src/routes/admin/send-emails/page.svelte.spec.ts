import { cdp, page, type Locator } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { AdminBooking, DailyTeam } from '$lib/types/admin';
import { getBookingName } from '$lib/utils/bookingName';
import { requirePositiveTimeSlotDuration } from '$lib/utils/timeSlotDuration';
import { applyAction } from '$app/forms';
import { goto, invalidate, invalidateAll, preloadData, refreshAll } from '$app/navigation';
import SendEmailsPage from './+page.svelte';
import type { PageData } from './$types';
import type { BookingCustomization } from '$lib/stores/emailSelectionStore.svelte';
import EmailWizard from '$lib/components/admin/EmailWizard.svelte';

vi.mock('$lib/components/admin/EmailWizard.svelte', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('$lib/components/admin/EmailWizard.svelte')>();
  return { ...original, default: vi.fn(original.default) };
});

// Component tests do not run SvelteKit's client startup; retain the real action decoder.
vi.mock('../../../../node_modules/@sveltejs/kit/src/runtime/client/client.js', () => ({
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

const slot = {
  documentId: 'slot-a',
  start: '2026-12-06T17:00:00Z',
  end: '2026-12-06T17:30:00Z',
};
const bookings: AdminBooking[] = ['a', 'b'].map((id) => ({
  id: `booking-${id}`,
  documentId: `booking-${id}`,
  contact_person: { first_name: id, last_name: 'Family', email: `${id}@example.com` },
  time_slots: [slot],
  confirmation: {
    id: `confirmation-${id}`,
    assigned_time_slot: slot,
    assigned_team: { documentId: `team-${id}`, name: `Team ${id}`, date: '2026-12-06' },
    confirmation_sent: false,
  },
}));
const data: PageData = {
  publicConfig: { externalApiBaseUrl: 'https://api.example.test', externalApiToken: '' },
  user: null,
  userId: 7,
  focusBookingId: null,
  bookingFocusError: null,
  logoutUnconfirmed: false,
  bookings,
  bookingsError: null,
  configError: null,
  config: {
    time_zone: 'Europe/Berlin',
    external_frontend_url: null,
    usesDefaultTemplates: false,
    max_time_slots: 3,
    final_deadline: '2026-12-01T00:00:00Z',
    route_planning_deadline: '2020-01-01T00:00:00Z',
  },
};
const uncertainMessage =
  'Die E-Mail-Zustellung konnte nicht bestätigt werden. Prüfe vor einem erneuten Versand den Versandstatus.';
const previewError = 'Die E-Mail-Vorschau konnte nicht geladen werden. Bitte versuche es erneut.';
const filterBookings: AdminBooking[] = [
  bookings[0],
  {
    ...bookings[1],
    contact_person: { first_name: 'Robin', last_name: 'Sent', email: 'sent@example.com' },
    confirmation: { ...bookings[1].confirmation!, confirmation_sent: true },
  },
  {
    ...bookings[0],
    id: 'booking-c',
    documentId: 'booking-c',
    contact_person: { first_name: 'Sam', last_name: 'Pending', email: 'unassigned@example.com' },
    confirmation: undefined,
  },
];

function recipientCheckboxes(): Locator {
  return page.getByRole('checkbox', { name: /^Auswählen:/ });
}

function teamlessFilter(): Locator {
  return page
    .getByRole('group', { name: 'Versandstatus' })
    .getByRole('checkbox', { name: 'Termin ohne Team', exact: true });
}

function recipientRow(booking: AdminBooking): Locator {
  return page.getByTestId('booking-row').filter({
    has: page.getByRole('checkbox', { name: `Auswählen: ${getBookingName(booking)}`, exact: true }),
  });
}

function sent(retry: boolean): Response {
  return new Response(
    JSON.stringify({
      type: 'success',
      status: 200,
      data: JSON.stringify([
        { success: 1, results: 2 },
        true,
        retry ? { 'booking-b': 3 } : { 'booking-a': 3, 'booking-b': 4 },
        { success: 1 },
        { success: 5, error: 6 },
        false,
        'No time slot assigned',
      ]),
    }),
  );
}

function completeEdit(input: ReturnType<typeof page.getByTestId>): void {
  input.element().dispatchEvent(new Event('change', { bubbles: true }));
  input.element().dispatchEvent(new FocusEvent('blur'));
}

async function editAndComplete(
  input: ReturnType<typeof page.getByTestId>,
  value: string,
): Promise<void> {
  await input.fill(value);
  completeEdit(input);
}

async function openPreview(): Promise<void> {
  render(SendEmailsPage, { data: structuredClone(data) });
  await page.getByRole('button', { name: 'Alle sichtbaren auswählen' }).click();
  const next = page.getByRole('button', { name: 'Weiter', exact: true });
  await next.click();
  const hint = page.getByTestId('additional-hint-textarea-booking-a');
  await hint.fill('Temporary');
  await editAndComplete(hint, '');
  expect(fetch).not.toHaveBeenCalled();
  await editAndComplete(page.getByTestId('timeslot-overwrite-input-booking-b'), '2026-12-06T19:30');
  await next.click();
}

async function openSendConfirmation(): Promise<Locator> {
  await openPreview();
  const next = page.getByRole('button', { name: 'Weiter', exact: true });
  await expect.element(page.getByTestId('email-preview-text')).toHaveTextContent('Canonical body');
  await expect.element(next).toBeEnabled();
  await next.click();
  await page.getByRole('button', { name: 'E-Mails versenden', exact: true }).click();
  return page.getByRole('dialog', { name: 'E-Mails wirklich versenden?', exact: true });
}

function previewed(): Response {
  return previewResponse({
    subject: 'Canonical subject',
    html: '<!doctype html><html lang="de"><head></head><body><p>Canonical body</p></body></html>',
    text: 'Canonical body',
  });
}

function previewResponse({
  subject,
  html,
  text,
}: {
  subject: string;
  html: string;
  text: string;
}): Response {
  return new Response(
    JSON.stringify({
      type: 'success',
      status: 200,
      data: JSON.stringify([{ subject: 1, html: 2, text: 3 }, subject, html, text]),
    }),
  );
}

function sendRequests(): Parameters<typeof fetch>[] {
  return vi.mocked(fetch).mock.calls.filter(([url]) => url === '?/sendEmails');
}

function previewRequests(): Parameters<typeof fetch>[] {
  return vi.mocked(fetch).mock.calls.filter(([url]) => url === '?/previewEmail');
}

interface SavedFields {
  assigned_time_slot_overwrite: string | null;
  additional_hint_text: string | null;
  assigned_team?: DailyTeam;
}

const savedFields = new Map<string, SavedFields>();

function customized(options: RequestInit | undefined): Response {
  const form = options?.body as FormData;
  const bookingId = form.get('bookingId') as string;
  const patch = JSON.parse(form.get('customization') as string);
  const saved = {
    assigned_time_slot_overwrite: null,
    additional_hint_text: null,
    ...savedFields.get(bookingId),
    ...patch,
  };
  savedFields.set(bookingId, saved);
  return customizationResponse(bookingId, saved, slot);
}

function customizationResponse(
  bookingId: string,
  saved: SavedFields,
  assignedSlot: typeof slot,
): Response {
  return new Response(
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
          assigned_time_slot: 7,
          ...(saved.assigned_team ? { assigned_team: 11 } : {}),
        },
        bookingId,
        bookingId.replace('booking-', 'confirmation-'),
        false,
        saved.assigned_time_slot_overwrite,
        saved.additional_hint_text,
        { documentId: 8, start: 9, end: 10 },
        assignedSlot.documentId,
        assignedSlot.start,
        assignedSlot.end,
        ...(saved.assigned_team
          ? [
              { documentId: 12, name: 13, date: 14 },
              saved.assigned_team.documentId,
              saved.assigned_team.name,
              saved.assigned_team.date,
            ]
          : []),
      ]),
    }),
  );
}

function mockRequests(other: typeof fetch): void {
  vi.mocked(fetch).mockImplementation((url, options) =>
    url === '?/saveCustomization' ? Promise.resolve(customized(options)) : other(url, options),
  );
}

function mockSend(send: () => Promise<Response>): void {
  mockRequests((url) => (url === '?/previewEmail' ? Promise.resolve(previewed()) : send()));
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('kjg:admin-customization:owner', String(data.userId));
  savedFields.clear();
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('customization autosave action integration', () => {
  it('SendEmailsPage_AuthoritativeSlotAcknowledgment_Expect_IndependentSaveAndUnfinishedHintFlushedBeforePreview', async () => {
    // Arrange
    vi.clearAllMocks();
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    const resolved = Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      ...resolved,
      timeZone: 'Europe/Berlin',
    });
    const current = structuredClone(data);
    for (const booking of current.bookings) booking.confirmation!.assigned_team = null;
    const [target, other] = current.bookings;
    const changedSlot = {
      documentId: 'slot-changed',
      start: '2026-12-08T18:00:00Z',
      end: '2026-12-08T18:30:00Z',
    };
    const appointment = '2026-12-07T20:15';
    const overwritePatch = { assigned_time_slot_overwrite: new Date(appointment).toISOString() };
    const savedAppointment = '2026-12-07T20:20';
    const savedOverwrite = {
      assigned_time_slot_overwrite: new Date(savedAppointment).toISOString(),
    };
    const otherPatch = { additional_hint_text: 'Independent booking hint' };
    const hintPatch = { additional_hint_text: 'Private unsaved hint\nSecond line' };
    const overwriteAck = Promise.withResolvers<Response>();
    const hintAck = Promise.withResolvers<Response>();
    const save = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(overwriteAck.promise)
      .mockImplementationOnce(async (_url, options) => customized(options))
      .mockReturnValueOnce(hintAck.promise);
    vi.mocked(fetch).mockImplementation((url, options) => {
      if (url === '?/saveCustomization') return save(url, options);
      if (url === '?/previewEmail') return Promise.resolve(previewed());
      throw new Error(`Unexpected request: ${String(url)}`);
    });
    const requests = () =>
      vi
        .mocked(fetch)
        .mock.calls.map(([url, options]) => [
          url,
          options?.method,
          options?.body instanceof FormData ? [...options.body.entries()].sort() : options?.body,
        ]);
    const customizationRequest = (bookingId: string, patch: BookingCustomization) => [
      '?/saveCustomization',
      'POST',
      [
        ['bookingId', bookingId],
        ['customization', JSON.stringify(patch)],
        ['expectedOwnerId', String(data.userId)],
      ],
    ];
    const expectedWrites = [
      customizationRequest(target.documentId, overwritePatch),
      customizationRequest(other.documentId, otherPatch),
      customizationRequest(target.documentId, hintPatch),
    ];
    render(SendEmailsPage, { data: current });
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }))
      .toBeVisible();
    const selectAll = page.getByRole('button', { name: 'Alle sichtbaren auswählen' });
    await expect.element(selectAll).toBeDisabled();
    expect(fetch).not.toHaveBeenCalled();
    await teamlessFilter().click();
    await selectAll.click();
    const next = page.getByRole('button', { name: 'Weiter', exact: true });
    await next.click();
    const overwrite = page.getByTestId(`timeslot-overwrite-input-${target.documentId}`);
    const displayedSlot = page.getByTestId(`booking-timeslot-${target.documentId}`);
    const hint = page.getByTestId(`additional-hint-textarea-${target.documentId}`);
    const otherHint = page.getByTestId(`additional-hint-textarea-${other.documentId}`);

    // Act
    await editAndComplete(overwrite, appointment);
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    await expect.element(overwrite).toBeDisabled();
    await expect.element(hint).toBeEnabled();
    await expect.element(otherHint).toBeEnabled();
    await expect.element(displayedSlot).toHaveTextContent('06.12.2026 18:00 - 18:30 Uhr');
    expect(requests()).toEqual(expectedWrites.slice(0, 1));

    // Act
    await editAndComplete(otherHint, otherPatch.additional_hint_text);
    await vi.advanceTimersByTimeAsync(0);
    await hint.fill(hintPatch.additional_hint_text);
    const unfinishedWait_ms = 2000;
    await vi.advanceTimersByTimeAsync(unfinishedWait_ms);

    // Assert
    expect(requests()).toEqual(expectedWrites.slice(0, 2));
    await expect.element(overwrite).toBeDisabled();
    await expect.element(displayedSlot).toHaveTextContent('06.12.2026 18:00 - 18:30 Uhr');
    await expect.element(otherHint).toBeEnabled();
    await expect.element(otherHint).toHaveValue(otherPatch.additional_hint_text);
    await expect.element(hint).toBeEnabled();

    // Act
    overwriteAck.resolve(
      customizationResponse(
        target.documentId,
        { ...savedOverwrite, additional_hint_text: null },
        changedSlot,
      ),
    );

    // Assert
    await expect.element(overwrite).toBeEnabled();
    await expect.element(overwrite).toHaveValue(savedAppointment);
    await expect.element(displayedSlot).toHaveTextContent('08.12.2026 19:00 - 19:30 Uhr');
    await expect.element(hint).toBeEnabled();
    await expect.element(hint).toHaveValue(hintPatch.additional_hint_text);
    await expect.element(page.getByTestId('customization-pending')).toBeVisible();
    await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
    expect(
      Object.entries(localStorage).filter(([key]) => key.startsWith('kjg:admin-customization:')),
    ).toEqual([['kjg:admin-customization:owner', String(data.userId)]]);
    expect(requests()).toEqual(expectedWrites.slice(0, 2));

    // Act
    await next.click();
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    expect(requests()).toEqual(expectedWrites);
    expect(previewRequests()).toHaveLength(0);

    // Act
    hintAck.resolve(
      customizationResponse(target.documentId, { ...savedOverwrite, ...hintPatch }, changedSlot),
    );

    // Assert
    await expect
      .element(page.getByTestId('email-preview-subject'))
      .toHaveTextContent(/^Canonical subject$/);
    await expect
      .element(page.getByTestId('email-preview-text'))
      .toHaveTextContent(/^Canonical body$/);
    const html = page.getByTitle('HTML-E-Mail-Vorschau');
    await expect.element(html).toBeVisible();
    expect(html.element().getAttribute('srcdoc')).toContain('<p>Canonical body</p>');
    await expect.element(next).toBeEnabled();
    expect(requests()).toEqual([
      ...expectedWrites,
      [
        '?/previewEmail',
        'POST',
        [
          ['bookingId', target.documentId],
          ['customization', '{}'],
          ['timeZone', data.config.time_zone],
        ],
      ],
    ]);
    for (const reload of [goto, invalidate, invalidateAll, preloadData, refreshAll])
      expect(reload).not.toHaveBeenCalled();
    expect(vi.mocked(applyAction).mock.calls.map(([result]) => result.type)).not.toContain(
      'redirect',
    );
  });

  it.each(filterBookings.map((booking) => [booking.documentId, booking] as const))(
    'SendEmailsPage_FollowUp%s_Expect_FocusedRowWithoutSelectionOrRequestsAndNoFocusSteal',
    async (_, booking) => {
      // Arrange
      const focusedBooking = { ...booking, id: 'numeric-focus-booking' };
      const loaded = {
        ...structuredClone(data),
        bookings: structuredClone(
          filterBookings.map((candidate) => (candidate === booking ? focusedBooking : candidate)),
        ),
        focusBookingId: focusedBooking.documentId,
      };
      // Act
      const view = render(SendEmailsPage, { data: loaded });
      const row = recipientRow(booking);
      const search = page.getByRole('searchbox', { name: 'Nach Name suchen' });

      // Assert
      await expect.element(row).toBeVisible();
      await expect.element(row).toHaveFocus();
      expect(recipientCheckboxes().elements()).toHaveLength(1);
      await expect.element(row.getByRole('checkbox')).not.toBeChecked();
      if (booking.confirmation?.confirmation_sent) {
        await expect.element(row.getByRole('checkbox')).toBeDisabled();
      }
      await expect
        .element(page.getByRole('button', { name: 'Weiter', exact: true }))
        .toBeDisabled();
      await expect.element(page.getByTestId('email-preview-text')).not.toBeInTheDocument();
      await expect
        .element(page.getByRole('button', { name: 'E-Mails versenden', exact: true }))
        .not.toBeInTheDocument();
      expect(fetch).not.toHaveBeenCalled();

      // Act
      await search.click();
      const wizard = vi.mocked(EmailWizard).mock.calls.at(-1)![1];
      wizard.allBookings = wizard.allBookings.map((savedBooking) =>
        savedBooking.confirmation
          ? {
              ...savedBooking,
              confirmation: {
                ...savedBooking.confirmation,
                additional_hint_text: 'Acknowledged hint',
              },
            }
          : savedBooking,
      );
      // Assert
      await expect.element(search).toHaveFocus();
      // Act
      await search.fill('no matching booking');
      await view.rerender({ data: structuredClone(loaded) });

      // Assert
      await expect.element(search).toHaveFocus();
      await expect.element(row).not.toBeInTheDocument();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('SendEmailsPage_UnavailableFollowUp_Expect_SafeGuidanceWithoutSelection', async () => {
    // Arrange
    const bookingFocusError =
      'Die angefragte Buchung ist nicht verfügbar. Lade die Buchungen neu oder suche in der Liste. Es wurde keine Buchung ausgewählt.';
    // Act
    render(SendEmailsPage, { data: { ...structuredClone(data), bookingFocusError } });
    // Assert
    await expect
      .element(page.getByRole('status').filter({ hasText: bookingFocusError }))
      .toBeVisible();
    expect(
      page.getByRole('checkbox', { name: /^Auswählen:/, checked: true }).elements(),
    ).toHaveLength(0);
    await expect.element(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('SendEmailsPage_ReturnToSelection_Expect_ConsumedEntryFocusAndUnchangedManualSelection', async () => {
    // Arrange
    render(SendEmailsPage, {
      data: {
        ...structuredClone(data),
        bookings: structuredClone(filterBookings),
        focusBookingId: 'booking-a',
      },
    });
    const row = recipientRow(filterBookings[0]);
    const checkbox = row.getByRole('checkbox');
    const next = page.getByRole('button', { name: 'Weiter', exact: true });
    await expect.element(row).toHaveFocus();
    expect(
      page
        .getByTestId('email-wizard-progress')
        .getByRole('button')
        .elements()
        .map((button) => button.textContent?.trim().replace(/\s+/g, ' ')),
    ).toEqual(['1 Auswahl', '2 Anpassungen', '3 Vorschau', '4 Bestätigung', '5 Ergebnisse']);

    // Act
    const details = row.getByRole('button', { name: 'Details: a Family' });
    await row.getByRole('cell').nth(1).click();
    const dialog = page.getByRole('dialog', { name: 'Buchungsdetails: a Family' });

    // Assert
    await expect.element(dialog.getByText('a@example.com', { exact: true })).toBeVisible();
    await expect
      .element(dialog.getByRole('link', { name: 'Bestätigung vorbereiten' }))
      .not.toBeInTheDocument();
    await expect.element(checkbox).not.toBeChecked();

    // Act
    await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();

    // Assert
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(details).toHaveFocus();

    // Act
    await checkbox.click();
    await next.click();
    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Anpassungen pro Buchung', exact: true }))
      .toBeVisible();
    expect(
      page
        .getByTestId('bookings-scroll-container')
        .getByTestId(/^booking-card-/)
        .elements(),
    ).toHaveLength(1);
    await expect.element(page.getByTestId('booking-card-booking-a')).toBeVisible();
    // Act
    await page.getByRole('button', { name: 'Zurück', exact: true }).click();
    // Assert
    await expect.element(row).toBeVisible();
    await expect.element(row).not.toHaveFocus();
    expect(page.getByRole('checkbox', { name: /^Auswählen:/, checked: true }).elements()).toEqual([
      checkbox.element(),
    ]);
    await expect.element(next).toBeEnabled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('SendEmailsPage_SelectAllVisible_Expect_HiddenSelectionAndVisibleRecipientInCustomization', async () => {
    // Arrange
    render(SendEmailsPage, { data: structuredClone(data) });
    const first = recipientRow(bookings[0]);
    const second = recipientRow(bookings[1]);

    // Act
    await first.getByRole('checkbox').click();
    await page.getByRole('searchbox', { name: 'Nach E-Mail suchen' }).fill('b@example.com');

    // Assert
    await expect.element(first).not.toBeInTheDocument();
    await expect.element(second.getByRole('checkbox')).not.toBeChecked();

    // Act
    await page.getByRole('button', { name: 'Alle sichtbaren auswählen' }).click();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();

    // Assert
    for (const booking of bookings) {
      await expect.element(page.getByTestId(`booking-card-${booking.documentId}`)).toBeVisible();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('HandleSaveCustomization_RetainedClientCallback_Expect_OwnerSnapshotUnaffectedByNewPageData', async () => {
    // Arrange
    mockRequests(async () => previewed());
    const view = render(SendEmailsPage, { data: structuredClone(data) });
    const previous = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onSaveCustomization;
    // Act
    await view.rerender({ data: { ...structuredClone(data), userId: 8 } });
    const next = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onSaveCustomization;
    await previous('booking-a', { additional_hint_text: 'Old account edit' });
    await next('booking-a', { additional_hint_text: 'New account edit' });
    // Assert
    expect(
      vi
        .mocked(fetch)
        .mock.calls.map(([, options]) => (options?.body as FormData).get('expectedOwnerId')),
    ).toEqual(['7', '8']);
  });

  it('SendEmailsPage_VerifiedAccountChanges_Expect_NewWizardWithoutPreviousSelectionOrPendingSaves', async () => {
    // Arrange
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    mockRequests(async () => previewed());
    const view = render(SendEmailsPage, { data: structuredClone(data) });
    await recipientCheckboxes().first().click();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await page.getByTestId('additional-hint-textarea-booking-a').fill('Previous account only');
    const unfinishedWait_ms = 2000;
    // Act
    await view.rerender({ data: { ...structuredClone(data), userId: 8 } });
    await vi.advanceTimersByTimeAsync(unfinishedWait_ms);
    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }))
      .toBeVisible();
    await expect.element(recipientCheckboxes().first()).not.toBeChecked();
    await expect.element(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
    expect(fetch).not.toHaveBeenCalled();
    await recipientCheckboxes().first().click();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect.element(page.getByTestId('additional-hint-textarea-booking-a')).toHaveValue('');
  });

  it.each([
    {
      state: 'failure',
      response: {
        type: 'failure',
        status: 502,
        data: JSON.stringify([{ error: 1 }, 'Connection lost; retry this edit.']),
      },
      message: 'Connection lost; retry this edit.',
    },
    {
      state: 'error',
      response: { type: 'error', status: 500, error: { message: 'private-upstream-error' } },
      message: 'Die Anpassungen konnten nicht gespeichert werden. Bitte versuche es erneut.',
    },
    {
      state: 'redirect',
      response: { type: 'redirect', status: 303, location: '/admin/login' },
      message: 'Die Anpassungen konnten nicht gespeichert werden. Bitte versuche es erneut.',
    },
    { state: 'network', response: new Error('Connection lost'), message: 'Connection lost' },
  ])(
    'SaveCustomization_$stateCompletedEditAndNewEditDuringRetry_Expect_DecodedFailureAndOnlyUnsyncedPatchesBeforePreview',
    async ({ response, message }) => {
      // Arrange
      vi.useFakeTimers({
        toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      });
      const current = structuredClone(data);
      current.bookings[0].confirmation!.assigned_team = null;
      current.bookings[0].confirmation!.additional_hint_text = 'Saved hint';
      current.bookings[0].confirmation!.assigned_time_slot_overwrite = new Date(
        2026,
        11,
        6,
        19,
        30,
      ).toISOString();
      savedFields.set('booking-a', {
        additional_hint_text: 'Saved hint',
        assigned_time_slot_overwrite: new Date(2026, 11, 6, 19, 30).toISOString(),
      });
      let resolveRetry!: (response: Response) => void;
      let retryOptions: RequestInit | undefined;
      const save = vi
        .fn()
        .mockImplementationOnce(() =>
          response instanceof Error
            ? Promise.reject(response)
            : Promise.resolve(new Response(JSON.stringify(response))),
        )
        .mockImplementationOnce((_url, options) => {
          retryOptions = options;
          return new Promise<Response>((resolve) => {
            resolveRetry = resolve;
          });
        })
        .mockImplementation((_url, options) => Promise.resolve(customized(options)));
      vi.mocked(fetch).mockImplementation((url, options) =>
        url === '?/saveCustomization' ? save(url, options) : Promise.resolve(previewed()),
      );
      render(SendEmailsPage, { data: current });
      await teamlessFilter().click();
      await recipientRow(current.bookings[0]).getByRole('checkbox').click();
      const next = page.getByRole('button', { name: 'Weiter', exact: true });
      await next.click();
      const hint = page.getByTestId('additional-hint-textarea-booking-a');
      const overwrite = page.getByTestId('timeslot-overwrite-input-booking-a');
      await expect.element(hint).toHaveValue('Saved hint');

      // Act
      await hint.fill('');
      const unfinishedWait_ms = 2000;
      await vi.advanceTimersByTimeAsync(unfinishedWait_ms);

      // Assert
      expect(fetch).not.toHaveBeenCalled();

      // Act
      completeEdit(hint);
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect.element(page.getByText(message, { exact: true })).toBeVisible();
      expect(previewRequests()).toHaveLength(0);
      await expect.element(hint).toHaveValue('');
      await expect.element(hint).toBeDisabled();
      await expect.element(overwrite).toBeEnabled();

      // Act
      await next.click();

      // Assert
      expect(save).toHaveBeenCalledTimes(1);
      expect(previewRequests()).toHaveLength(0);

      // Act
      await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(0);
      await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
      await editAndComplete(overwrite, '2026-12-07T20:15');
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(save).toHaveBeenCalledTimes(2);
      await expect.element(hint).toBeDisabled();
      await expect.element(overwrite).toHaveValue('2026-12-07T20:15');

      // Act
      resolveRetry(customized(retryOptions));
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expect.element(hint).toBeEnabled();
      await expect.element(overwrite).toBeEnabled();
      const patches = save.mock.calls.map(
        ([, options]) =>
          JSON.parse(
            (options.body as FormData).get('customization') as string,
          ) as BookingCustomization,
      );
      expect(patches).toEqual([
        { additional_hint_text: '' },
        { additional_hint_text: '' },
        { assigned_time_slot_overwrite: new Date(2026, 11, 7, 20, 15).toISOString() },
      ]);
      await expect.element(overwrite).toHaveValue('2026-12-07T20:15');
      await expect.element(hint).toHaveValue('');

      // Act
      await next.click();

      // Assert
      await expect
        .element(page.getByTestId('email-preview-text'))
        .toHaveTextContent('Canonical body');
      const previewForm = previewRequests()[0][1]?.body as FormData;
      expect(JSON.parse(previewForm.get('customization') as string)).toEqual({});
      expect(savedFields.get('booking-a')).toEqual({
        assigned_time_slot_overwrite: new Date(2026, 11, 7, 20, 15).toISOString(),
        additional_hint_text: '',
      });
      await expect
        .element(page.getByTestId('email-preview-slot-warning'))
        .toHaveTextContent('07.12.2026 20:15 Uhr');
      await expect.element(page.getByTestId('email-preview-hint-warning')).not.toBeInTheDocument();
    },
  );

  it.each([
    [
      'SentHint',
      'additional-hint-textarea-booking-a',
      'Cancelled hint',
      'Approved hint',
      { additional_hint_text: 'Approved hint' },
    ],
    [
      'OverlapClear',
      'timeslot-overwrite-input-booking-a',
      '',
      '',
      { assigned_time_slot_overwrite: null },
    ],
  ] as const)(
    'SaveCustomization_%s_Expect_CancelWithoutRequestThenApprovedImmediateAction',
    async (variant, testId, cancelledValue, approvedValue, patch) => {
      // Arrange
      vi.useFakeTimers({
        toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      });
      mockRequests(async () => previewed());
      const current = structuredClone(data);
      const view = render(SendEmailsPage, { data: current });
      await recipientCheckboxes().first().click();
      await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      const edit = page.getByTestId(testId);
      const standardValue = (edit.element() as HTMLInputElement | HTMLTextAreaElement).value;
      const sentHint = variant === 'SentHint';
      current.bookings[0].confirmation!.confirmation_sent = sentHint;
      const team = {
        documentId: 'team-current',
        name: 'Current team',
        date: new Intl.DateTimeFormat('sv-SE').format(new Date(slot.start)),
      };
      if (!sentHint) {
        const saved = {
          assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
          additional_hint_text: 'Keep current membership',
          assigned_team: team,
        };
        Object.assign(current.bookings[0].confirmation!, saved);
        current.bookings[1].confirmation!.assigned_team = team;
        savedFields.set('booking-a', saved);
      }
      await view.rerender({ data: structuredClone(current) });
      const initialValue = (edit.element() as HTMLInputElement | HTMLTextAreaElement).value;
      const hint = page.getByTestId('additional-hint-textarea-booking-a');

      // Act
      await edit.fill(cancelledValue);

      // Assert
      if (sentHint) await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      expect(fetch).not.toHaveBeenCalled();

      // Act
      if (sentHint) completeEdit(edit);
      await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      expect(fetch).not.toHaveBeenCalled();
      await expect.element(edit).toHaveValue(sentHint ? '' : initialValue);

      // Act
      await editAndComplete(edit, approvedValue);

      // Assert
      await expect.element(page.getByRole('dialog')).toBeVisible();
      expect(fetch).not.toHaveBeenCalled();

      // Act
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, options] = vi.mocked(fetch).mock.calls[0];
      expect(url).toBe('?/saveCustomization');
      expect(options?.method).toBe('POST');
      expect([...(options?.body as FormData).entries()]).toEqual([
        ['bookingId', 'booking-a'],
        ['customization', JSON.stringify(patch)],
        ['expectedOwnerId', String(data.userId)],
      ]);
      if (!sentHint) {
        expect(initialValue).not.toBe(standardValue);
        await expect.element(edit).toHaveValue(standardValue);
        await expect.element(hint).toHaveValue('Keep current membership');
        const wizard = vi.mocked(EmailWizard).mock.calls.at(-1)![1];
        expect(wizard.allBookings[0].confirmation).toMatchObject({
          assigned_time_slot: slot,
          assigned_team: team,
          assigned_time_slot_overwrite: null,
          additional_hint_text: 'Keep current membership',
          confirmation_sent: false,
        });
      }

      // Act
      await editAndComplete(hint, 'After saved flag reset');
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      await expect.element(hint).toHaveValue('After saved flag reset');
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(current.bookings[0].confirmation!.confirmation_sent).toBe(sentHint);
    },
  );
});

describe('send emails search and status characterization', () => {
  it('SendEmailsPage_InitialRender_Expect_ConsistentConfirmationEmailHeadingAndDescription', async () => {
    // Arrange
    // Act
    render(SendEmailsPage, { data: structuredClone(data) });

    // Assert
    await expect.element(page.getByTestId('deadline-summary')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('deadline-banner')).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('heading', { name: 'Bestätigungs-E-Mails versenden', exact: true }))
      .toBeVisible();
    await expect
      .element(
        page.getByText('Wähle Buchungen aus und versende Bestätigungs-E-Mails an die Familien', {
          exact: true,
        }),
      )
      .toBeVisible();
  });

  it('SendEmailsPage_InitialReadyFilterAndSearch_Expect_SeparateGlobalAndTableCounters', async () => {
    // Arrange
    render(SendEmailsPage, {
      data: { ...structuredClone(data), bookings: structuredClone(filterBookings) },
    });
    const search = page.getByRole('searchbox', { name: 'Nach E-Mail suchen' });
    const global = page.getByText(/^Alle Buchungen:/);
    const table = page.getByText(/^In der Tabelle:/);
    const count = page.getByTestId('booking-count');

    // Act
    await recipientRow(filterBookings[0]).getByRole('checkbox').click();

    // Assert
    await expect.element(count).toHaveTextContent(/^1 von 3 Buchungen$/);
    await expect
      .element(global)
      .toHaveTextContent(/1 ausgewählt \(2 zugewiesen \/ 3 mit Wunschzeiten \/ 3 gesamt\)/);
    await expect
      .element(table)
      .toHaveTextContent(/1 ausgewählt \(1 zugewiesen \/ 1 mit Wunschzeiten \/ 1 gesamt\)/);

    // Act
    await search.fill('SENT@EXAMPLE.COM');

    // Assert
    await expect.element(count).toHaveTextContent(/^0 von 3 Buchungen$/);
    await expect.element(global).toHaveTextContent(/1 ausgewählt/);
    await expect.element(table).toHaveTextContent(/0 ausgewählt/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('SendEmailsPage_BoundCanonicalBookingsAndNewLoad_Expect_FiltersFollowWizardUpdatesThenNewData', async () => {
    // Arrange
    const view = render(SendEmailsPage, { data: structuredClone(data) });
    const props = vi.mocked(EmailWizard).mock.calls.at(-1)![1];
    const delivery = page.getByRole('group', { name: 'Versandstatus' });
    await delivery.getByRole('checkbox', { name: 'Versendet', exact: true }).click();
    await delivery
      .getByRole('checkbox', { name: 'Termin und Team zugewiesen', exact: true })
      .click();
    // Act
    props.allBookings = props.allBookings.map((booking) => ({
      ...booking,
      confirmation: { ...booking.confirmation!, confirmation_sent: booking.id === 'booking-a' },
    }));
    // Assert
    await expect.element(page.getByText('1 von 2 Buchungen', { exact: true })).toBeVisible();
    await expect.element(page.getByText('a Family', { exact: true })).toBeVisible();
    await expect.element(page.getByText('b Family', { exact: true })).not.toBeInTheDocument();
    // Act
    await view.rerender({ data: structuredClone(data) });
    // Assert
    await expect.element(page.getByText('0 von 2 Buchungen', { exact: true })).toBeVisible();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [null, 'Name', '', ['a Family', 'Robin Sent', 'Sam Pending']],
    ['Termin und Team zugewiesen', 'Name', '', ['a Family']],
    ['Versendet', 'Name', '', ['Robin Sent']],
    ['Nicht zugewiesen', 'Name', '', ['Sam Pending']],
    [null, 'Name', 'ROBIN', ['Robin Sent']],
    [null, 'Name', 'PENDING', ['Sam Pending']],
    [null, 'E-Mail', 'A@EXAMPLE.COM', ['a Family']],
    ['Termin und Team zugewiesen', 'E-Mail', 'sent@example.com', []],
    [null, 'Name', 'no matching booking', []],
  ])(
    'SendEmailsPage_%sFilterAnd%sSearch%s_Expect_MatchingBookingsAndCount',
    async (status, column, search, expectedNames) => {
      // Arrange
      render(SendEmailsPage, {
        data: { ...structuredClone(data), bookings: structuredClone(filterBookings) },
      });
      // Act
      await page.getByRole('button', { name: 'Alle Filter zurücksetzen' }).click();
      if (status) {
        const delivery = page.getByRole('group', { name: 'Versandstatus' });
        for (const choice of delivery.getByRole('checkbox').all()) {
          const desired = choice.element().closest('label')?.textContent?.trim() === status;
          if ((choice.element() as HTMLInputElement).checked !== desired) await choice.click();
        }
      }
      await page.getByRole('searchbox', { name: `Nach ${column} suchen` }).fill(search);
      // Assert
      await expect
        .element(page.getByText(`${expectedNames.length} von 3 Buchungen`, { exact: true }))
        .toBeVisible();
      for (const booking of filterBookings) {
        const name = `${booking.contact_person.first_name} ${booking.contact_person.last_name}`;
        const rowName = page.getByText(name, { exact: true });
        if (expectedNames.includes(name)) await expect.element(rowName).toBeVisible();
        else await expect.element(rowName).not.toBeInTheDocument();
      }
      expect(recipientCheckboxes().elements()).toHaveLength(expectedNames.length);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('SendEmailsPage_EmptyInventoryAndTemplates_Expect_EmptySelectionWithDispatchDisabled', async () => {
    // Arrange
    const empty: PageData = {
      ...data,
      bookings: [],
      config: { ...data.config, usesDefaultTemplates: true, final_deadline: null },
    };
    // Act
    render(SendEmailsPage, { data: empty });
    // Assert
    await expect
      .element(page.getByTestId('booking-count'))
      .toHaveTextContent(/^0 von 0 Buchungen$/);
    await expect
      .element(page.getByText(/^Alle Buchungen:/))
      .toHaveTextContent(/0 ausgewählt \(0 zugewiesen \/ 0 mit Wunschzeiten \/ 0 gesamt\)/);
    await expect
      .element(page.getByText(/^In der Tabelle:/))
      .toHaveTextContent(/0 ausgewählt \(0 zugewiesen \/ 0 mit Wunschzeiten \/ 0 gesamt\)/);
    await expect.element(page.getByText('Keine Buchungen gefunden', { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole('button', { name: 'Alle sichtbaren auswählen' }))
      .toBeDisabled();
    await expect.element(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
    expect(fetch).not.toHaveBeenCalled();
    await expect
      .element(page.getByTestId('email-template-warning'))
      .toHaveTextContent('Standardvorlagen');
  });
});

describe('send emails callback', () => {
  it('HandleSendEmails_SendAndExplicitRetry_Expect_ConfiguredZoneDespiteBrowserMismatchAndPriorSuccess', async () => {
    // Arrange
    const resolvedOptions = Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      ...resolvedOptions,
      timeZone: 'Asia/Tokyo',
    });
    const send = vi.fn().mockResolvedValueOnce(sent(false)).mockResolvedValueOnce(sent(true));
    mockSend(send);
    const dialog = await openSendConfirmation();
    // Act
    await dialog.getByRole('button', { name: 'E-Mails versenden', exact: true }).click();
    // Assert
    await expect.element(page.getByRole('heading', { name: 'Versand-Ergebnisse' })).toBeVisible();
    await expect.element(page.getByText('No time slot assigned', { exact: false })).toBeVisible();
    await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
    expect(sendRequests()).toHaveLength(1);
    const [url, options] = sendRequests()[0];
    expect(url).toBe('?/sendEmails');
    expect(options?.method).toBe('POST');
    expect([...(options?.body as FormData).entries()]).toEqual([
      ['bookingIds', JSON.stringify(['booking-a', 'booking-b'])],
      [
        'customizations',
        JSON.stringify({
          'booking-b': {},
        }),
      ],
      ['timeZone', data.config.time_zone],
    ]);
    // Act
    await page
      .getByRole('button', { name: 'Fehlgeschlagene E-Mails erneut versenden (1)' })
      .click();
    // Assert
    await expect
      .poll(() => page.getByText('E-Mail versendet', { exact: true }).elements())
      .toHaveLength(2);
    await expect
      .element(page.getByText('No time slot assigned', { exact: false }))
      .not.toBeInTheDocument();
    expect(sendRequests()).toHaveLength(2);
    const retryBody = sendRequests()[1][1]?.body as FormData;
    expect(retryBody.get('bookingIds')).toBe(JSON.stringify(['booking-b']));
    expect(retryBody.get('customizations')).toBe((options?.body as FormData).get('customizations'));
    expect(retryBody.get('timeZone')).toBe(data.config.time_zone);
  });

  it.each([
    // Missing outcomes after possible dispatch must remain unresolved, not retryable failures.
    [
      'null-upstream-outcome rejection',
      {
        type: 'failure',
        status: 502,
        data: JSON.stringify([
          { error: 1 },
          'Email delivery could not be confirmed. Check sent status before retrying.',
        ]),
      },
      uncertainMessage,
    ],
    [
      'failure',
      {
        type: 'failure',
        status: 401,
        data: JSON.stringify([
          { error: 1 },
          'Melde dich als Admin an, bevor du Bestätigungs-E-Mails versendest.',
        ]),
      },
      'Melde dich als Admin an, bevor du Bestätigungs-E-Mails versendest.',
    ],
    [
      'error',
      { type: 'error', status: 500, error: { message: 'private-upstream-error' } },
      uncertainMessage,
    ],
    ['redirect', { type: 'redirect', status: 303, location: '/admin/login' }, uncertainMessage],
  ])(
    'HandleSendEmails_%sAction_Expect_DecodedRejectionOrUncertaintyWithoutReplay',
    async (_, result, message) => {
      // Arrange
      mockSend(
        async () =>
          new Response(JSON.stringify(result), {
            status: result.status === 303 ? 200 : result.status,
          }),
      );
      render(SendEmailsPage, { data: structuredClone(data) });
      const callback = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onSendEmails!;
      // Act
      const outcome = callback(['booking-a', 'booking-b'], {}, 'UTC');
      // Assert
      if (result.type === 'failure' && result.status === 401) {
        expect(Object.fromEntries(await outcome)).toEqual({
          'booking-a': { success: false, error: message },
          'booking-b': { success: false, error: message },
        });
      } else {
        expect(Object.fromEntries(await outcome)).toEqual({
          'booking-a': { success: false, deliveryUncertain: true, error: message },
          'booking-b': { success: false, deliveryUncertain: true, error: message },
        });
      }
      expect(sendRequests()).toHaveLength(1);
    },
  );

  it.each(['network', 'response text', 'deserialize', 'null action', 'scalar action'])(
    'HandleSendEmails_%sLoss_Expect_UncertainRequestedResultsWithoutAutomaticReplay',
    async (state) => {
      // Arrange
      mockSend(async () => {
        if (state === 'network') throw new Error('Connection lost');
        if (state === 'response text') {
          const response = new Response();
          vi.spyOn(response, 'text').mockRejectedValueOnce(new Error('Connection lost'));
          return response;
        }
        if (state === 'null action') return new Response('null');
        if (state === 'scalar action') return new Response('42');
        return new Response('not a serialized action');
      });
      render(SendEmailsPage, { data: structuredClone(data) });
      const callback = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onSendEmails!;
      // Act
      const result = await callback(['booking-a'], {}, 'UTC');
      // Assert
      expect(Object.fromEntries(result)).toEqual({
        'booking-a': {
          success: false,
          deliveryUncertain: true,
          error: uncertainMessage,
        },
      });
      expect(sendRequests()).toHaveLength(1);
    },
  );

  it.each(['success', 'failure'])(
    'HandleSendEmails_%sPartialEnvelope_Expect_IndependentSuccessAndMissingRequestedUncertainty',
    async (type) => {
      // Arrange
      mockSend(
        async () =>
          new Response(
            JSON.stringify({
              type,
              status: type === 'success' ? 200 : 502,
              data: JSON.stringify([
                { results: 1 },
                { 'booking-a': 2, unrelated: 2 },
                { success: 3 },
                true,
              ]),
            }),
          ),
      );
      render(SendEmailsPage, { data: structuredClone(data) });
      const callback = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onSendEmails!;
      // Act
      const result = await callback(['booking-a', 'booking-b'], {}, 'UTC');
      // Assert
      expect(Object.fromEntries(result)).toEqual({
        'booking-a': { success: true },
        'booking-b': {
          success: false,
          deliveryUncertain: true,
          error: uncertainMessage,
        },
      });
      expect(sendRequests()).toHaveLength(1);
    },
  );

  it.each([
    [400, true],
    [400, false],
    [401, true],
    [401, false],
    [403, true],
    [403, false],
  ] as const)(
    'HandleSendEmails_KnownRejection%sWithMessage%s_Expect_ActionableOrdinaryFailure',
    async (status, withMessage) => {
      // Arrange
      mockSend(
        async () =>
          new Response(
            JSON.stringify({
              type: 'failure',
              status,
              data: JSON.stringify(
                withMessage ? [{ error: 1 }, 'Check inputs or permissions, then retry.'] : [{}],
              ),
            }),
          ),
      );
      render(SendEmailsPage, { data: structuredClone(data) });
      const callback = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onSendEmails!;
      // Act
      const result = await callback(['booking-a'], {}, 'UTC');
      // Assert
      expect(Object.fromEntries(result)).toEqual({
        'booking-a': {
          success: false,
          error: withMessage
            ? 'Check inputs or permissions, then retry.'
            : 'Prüfe deine Eingaben und Admin-Berechtigungen, bevor du es erneut versuchst.',
        },
      });
      expect(sendRequests()).toHaveLength(1);
    },
  );

  it('HandleSendEmails_PretransportFailures_Expect_OrdinaryPerRequestedResults', async () => {
    // Arrange
    mockSend(
      async () =>
        new Response(
          JSON.stringify({
            type: 'failure',
            status: 502,
            data: JSON.stringify([
              { error: 1, results: 2 },
              'Sending could not start. Retry.',
              { 'booking-a': 3 },
              { success: 4, error: 1 },
              false,
            ]),
          }),
        ),
    );
    render(SendEmailsPage, { data: structuredClone(data) });
    const callback = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onSendEmails!;
    // Act
    const result = await callback(['booking-a'], {}, 'UTC');
    // Assert
    expect(Object.fromEntries(result)).toEqual({
      'booking-a': { success: false, error: 'Sending could not start. Retry.' },
    });
    expect(sendRequests()).toHaveLength(1);
  });
});

describe('sent status reconciliation callback', () => {
  it.each(['duration', 'unknown'] as const)(
    'ReconcileSentStatus_%sActionFailure_Expect_OnlySafeVisibleGuidanceAndRetainedUncertaintyWithoutDispatch',
    async (failure) => {
      // Arrange
      let diagnostic = 'private-jwt unknown upstream failure';
      if (failure === 'duration') {
        try {
          requirePositiveTimeSlotDuration(slot.start, slot.start);
        } catch (error) {
          diagnostic = (error as Error).message;
        }
      }
      mockRequests(async (url) => {
        if (url === '?/previewEmail') return previewed();
        if (url === '?/sendEmails') return new Response('malformed action');
        if (url === '?/reconcileSentStatus')
          return new Response(
            JSON.stringify({
              type: 'failure',
              status: 502,
              data: JSON.stringify([{ error: 1 }, diagnostic]),
            }),
          );
        throw new Error('Unexpected request');
      });
      const dialog = await openSendConfirmation();
      await dialog.getByRole('button', { name: 'E-Mails versenden', exact: true }).click();
      await expect
        .element(page.getByText('Zustellung ungewiss', { exact: true }).first())
        .toBeVisible();
      const dispatched = [...sendRequests()];

      // Act
      await page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }).click();

      // Assert
      if (failure === 'duration') {
        const guidance = page.getByText(diagnostic, { exact: true });
        await expect.element(guidance).toBeVisible();
        await expect.element(guidance).toHaveTextContent(/Ende.*Beginn/);
        await expect.element(guidance).toHaveTextContent(/korrigier/);
        await expect.element(guidance).toHaveTextContent(/lade.*neu/);
      } else {
        await expect
          .element(page.getByText(/Der Versandstatus ist nicht verfügbar.*Verbindung/))
          .toBeVisible();
        await expect.element(page.getByText(diagnostic, { exact: true })).not.toBeInTheDocument();
      }
      for (const booking of bookings)
        await expect
          .element(
            page.getByText(booking.contact_person.email, { exact: true }).element().parentElement!,
          )
          .toHaveTextContent('Zustellung ungewiss');
      await expect
        .element(page.getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (2)' }))
        .toBeEnabled();
      await expect
        .element(page.getByText('E-Mail versendet', { exact: true }))
        .not.toBeInTheDocument();
      const checks = vi.mocked(fetch).mock.calls.filter(([url]) => url === '?/reconcileSentStatus');
      expect(checks).toHaveLength(1);
      expect((checks[0][1]!.body as FormData).get('bookingIds')).toBe(
        JSON.stringify(['booking-a', 'booking-b']),
      );
      expect(dispatched).toHaveLength(1);
      expect(sendRequests()).toEqual(dispatched);
    },
  );

  it.each(['network', 'deserialize', 'null action'])(
    'HandleReconcileSentStatus_%sLoss_Expect_ActionableStatusCheckFailureWithoutDispatch',
    async (state) => {
      // Arrange
      vi.mocked(fetch).mockImplementation(async () => {
        if (state === 'network') throw new Error('Connection lost');
        return new Response(state === 'null action' ? 'null' : 'malformed action');
      });
      render(SendEmailsPage, { data: structuredClone(data) });
      const callback = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onReconcileSentStatus;
      // Act
      const result = callback(['booking-a']);
      // Assert
      await expect(result).rejects.toThrow(
        'Der Versandstatus konnte nicht geprüft werden. Wiederhole die Statusprüfung vor einem erneuten Versand.',
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(sendRequests()).toHaveLength(0);
    },
  );

  it('HandleReconcileSentStatus_AvailableStatuses_Expect_ReadOnlyActionAndRequestedConfirmationMetadata', async () => {
    // Arrange
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          type: 'success',
          status: 200,
          data: JSON.stringify([
            { sentStatuses: 1 },
            { 'booking-a': 2, 'booking-b': 3, unrelated: 2, malformed: 4, 'booking-c': 5 },
            { confirmationSent: 6, confirmationDocumentId: 7, fullBooking: 8 },
            { confirmationSent: 9 },
            { confirmationSent: 7 },
            { confirmationSent: 9, confirmationDocumentId: 10 },
            true,
            'confirmation-a',
            'private snapshot',
            false,
            'confirmation-c',
          ]),
        }),
      ),
    );
    render(SendEmailsPage, { data: structuredClone(data) });
    const callback = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onReconcileSentStatus;
    // Act
    const result = await callback(['booking-a', 'booking-b', 'booking-c', 'missing', 'malformed']);
    // Assert
    expect(result).toEqual({
      'booking-a': { confirmationSent: true, confirmationDocumentId: 'confirmation-a' },
      'booking-b': { confirmationSent: false },
      'booking-c': { confirmationSent: false, confirmationDocumentId: 'confirmation-c' },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('?/reconcileSentStatus');
    expect(options?.method).toBe('POST');
    expect([...(options?.body as FormData).entries()]).toEqual([
      [
        'bookingIds',
        JSON.stringify(['booking-a', 'booking-b', 'booking-c', 'missing', 'malformed']),
      ],
    ]);
    expect(sendRequests()).toHaveLength(0);
  });

  it.each([
    ['missing identity', true, undefined],
    ['blank identity', true, '  '],
    ['empty identity', true, ''],
    ['numeric identity', true, 42],
    ['null identity', true, null],
    ['malformed false identity', false, ''],
  ] satisfies [string, boolean, unknown][])(
    'HandleReconcileSentStatus_%s_Expect_UnavailableWithoutFalseDeliveryClaim',
    async (_, confirmationSent, confirmationDocumentId) => {
      // Arrange
      vi.mocked(fetch).mockResolvedValue(
        new Response(
          JSON.stringify({
            type: 'success',
            status: 200,
            data: JSON.stringify([
              { sentStatuses: 1 },
              { 'booking-a': 2 },
              {
                confirmationSent: 3,
                ...(confirmationDocumentId === undefined ? {} : { confirmationDocumentId: 4 }),
              },
              confirmationSent,
              confirmationDocumentId,
            ]),
          }),
        ),
      );
      render(SendEmailsPage, { data: structuredClone(data) });
      const callback = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onReconcileSentStatus;
      // Act
      const result = await callback(['booking-a']);
      // Assert
      expect(result).toEqual({});
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(sendRequests()).toHaveLength(0);
    },
  );

  it.each([
    {
      type: 'failure',
      status: 502,
      data: JSON.stringify([{ error: 1 }, 'Retry checking sent status before resending.']),
    },
    { type: 'error', status: 500, error: { message: 'private-error' } },
    { type: 'redirect', status: 303, location: '/admin/login' },
    { type: 'success', status: 200, data: JSON.stringify([{}]) },
  ])(
    'HandleReconcileSentStatus_InvalidAction%j_Expect_ActionableRejectionWithoutDispatch',
    async (action) => {
      // Arrange
      vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify(action)));
      render(SendEmailsPage, { data: structuredClone(data) });
      const callback = vi.mocked(EmailWizard).mock.calls.at(-1)![1].onReconcileSentStatus;
      // Act
      const result = callback(['booking-a']);
      // Assert
      await expect(result).rejects.toThrow(
        action.type === 'failure'
          ? 'Retry checking sent status before resending.'
          : 'Der Versandstatus konnte nicht geprüft werden. Wiederhole die Statusprüfung vor einem erneuten Versand.',
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(sendRequests()).toHaveLength(0);
    },
  );
});

describe('canonical preview callback', () => {
  const selectedBooking = bookings[1];
  const selectedPreview = {
    subject: 'Selected booking subject',
    html: '<!doctype html><html lang="de"><head></head><body><p>Selected booking HTML</p></body></html>',
    text: 'Selected booking plain text',
  };

  async function openSelectedBookingPreview(pageData: PageData): Promise<void> {
    render(SendEmailsPage, { data: pageData });
    await recipientRow(selectedBooking).getByRole('checkbox').click();
    const next = page.getByRole('button', { name: 'Weiter', exact: true });
    await next.click();
    await next.click();
  }

  async function expectSelectedCanonicalPreview(): Promise<void> {
    await expect
      .element(page.getByTestId('email-preview-subject'))
      .toHaveTextContent(/^Selected booking subject$/);
    await expect
      .element(page.getByTestId('email-preview-text'))
      .toHaveTextContent(/^Selected booking plain text$/);
    const htmlPreview = page.getByTitle('HTML-E-Mail-Vorschau');
    await expect.element(htmlPreview).toBeVisible();
    expect(htmlPreview.element().getAttribute('srcdoc')).toContain('<p>Selected booking HTML</p>');
    await expect.element(page.getByRole('button', { name: 'Weiter', exact: true })).toBeEnabled();
  }

  it('HandlePreviewEmail_SelectedBookingAndCustomization_Expect_ConfiguredZoneEnvelopeAndBrowserLocalDetails', async () => {
    // Arrange
    mockRequests(async () => previewed());
    await cdp().send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Berlin' });
    const resolved = Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      ...resolved,
      timeZone: 'Asia/Tokyo',
    });
    // Act
    try {
      await openPreview();
    } finally {
      await cdp().send('Emulation.setTimezoneOverride', { timezoneId: '' });
    }
    // Assert
    await expect
      .element(page.getByTestId('email-preview-subject'))
      .toHaveTextContent('Canonical subject');
    await expect
      .element(page.getByTestId('email-preview-text'))
      .toHaveTextContent('Canonical body');
    expect(previewRequests()).toHaveLength(1);
    const [url, options] = previewRequests()[0];
    expect(url).toBe('?/previewEmail');
    expect(options?.method).toBe('POST');
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    expect([...(options?.body as FormData).entries()]).toEqual([
      ['bookingId', 'booking-a'],
      ['timeZone', data.config.time_zone],
    ]);
    // Act
    await page.getByRole('combobox', { name: 'Vorschau für:' }).selectOptions('booking-b');
    // Assert
    await expect.poll(() => previewRequests().length).toBe(2);
    const switched = previewRequests()[1][1]?.body as FormData;
    expect(switched.get('bookingId')).toBe('booking-b');
    expect(switched.get('customization')).toBe(JSON.stringify({}));
    await expect
      .element(page.getByTestId('email-preview-slot-warning'))
      .toHaveTextContent('07.12.2026 03:30 Uhr');
    expect(switched.get('timeZone')).toBe(data.config.time_zone);
    expect(sendRequests()).toHaveLength(0);
  });

  it.each([
    [
      'failure',
      {
        type: 'failure',
        status: 403,
        data: JSON.stringify([
          { error: 1 },
          'Prüfe deine Admin-Berechtigungen, bevor du die E-Mail-Vorschau öffnest.',
        ]),
      },
      'Prüfe deine Admin-Berechtigungen, bevor du die E-Mail-Vorschau öffnest.',
    ],
    [
      'unavailable upstream',
      {
        type: 'failure',
        status: 502,
        data: JSON.stringify([{ error: 1 }, previewError]),
      },
      previewError,
    ],
    [
      'error',
      { type: 'error', status: 500, error: { message: 'private-upstream-error' } },
      previewError,
    ],
    ['redirect', { type: 'redirect', status: 303, location: '/admin/login' }, previewError],
  ])(
    'HandlePreviewEmail_%sAction_Expect_VisibleFailureAndExplicitRetryWithoutReplay',
    async (_, result, message) => {
      // Arrange
      const preview = vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify(result)))
        .mockResolvedValueOnce(previewResponse(selectedPreview));
      mockRequests(preview);
      // Act
      await openSelectedBookingPreview(structuredClone(data));
      // Assert
      const alert = page.getByRole('alert');
      await expect.element(alert).toBeVisible();
      await expect.element(alert).toHaveTextContent(message);
      await expect
        .element(page.getByRole('button', { name: 'Weiter', exact: true }))
        .toBeDisabled();
      const htmlPreview = page.getByTitle('HTML-E-Mail-Vorschau');
      await expect.element(htmlPreview).not.toBeInTheDocument();
      expect(previewRequests()).toHaveLength(1);
      // Act
      await page.getByRole('button', { name: 'Vorschau aktualisieren' }).click();
      // Assert
      await expectSelectedCanonicalPreview();
      await expect.element(alert).not.toBeInTheDocument();
      const requests = previewRequests();
      expect(requests).toHaveLength(2);
      expect(requests.map(([, options]) => (options?.body as FormData).get('bookingId'))).toEqual([
        selectedBooking.documentId,
        selectedBooking.documentId,
      ]);
      expect(sendRequests()).toHaveLength(0);
    },
  );

  it('HandlePreviewEmail_DefaultTemplatesWithoutOverride_Expect_WarningAndCanonicalPreview', async () => {
    // Arrange
    mockRequests(async () => previewResponse(selectedPreview));
    const defaultTemplateData = structuredClone(data);
    defaultTemplateData.config.usesDefaultTemplates = true;
    // Act
    await openSelectedBookingPreview(defaultTemplateData);
    // Assert
    const warning = page.getByTestId('email-template-warning');
    await expect.element(warning).toBeVisible();
    await expect.element(warning).toHaveTextContent('Standardvorlagen');
    await expectSelectedCanonicalPreview();
    expect(previewRequests()).toHaveLength(1);
    expect(sendRequests()).toHaveLength(0);
    const form = previewRequests()[0][1]?.body as FormData;
    expect([...form.keys()]).toEqual(['bookingId', 'timeZone']);
    expect(form.get('bookingId')).toBe(selectedBooking.documentId);
    expect(form.get('timeZone')).toBe(data.config.time_zone);
  });
});
