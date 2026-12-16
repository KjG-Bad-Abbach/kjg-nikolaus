import { page } from 'vitest/browser';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { tick } from 'svelte';
import { render } from 'vitest-browser-svelte';
import EmailPreview, { type EmailPreviewContent, type PreviewEmail } from './EmailPreview.svelte';
import {
  useEmailSelectionStore,
  type BookingCustomization,
} from '$lib/stores/emailSelectionStore.svelte';
import type { AdminBooking } from '$lib/types/admin';
import { formatAdminDateTime, formatAdminDateTimeRange } from '$lib/utils/dateFormat';
import { formatAppointmentTimestamp } from '@kjg/booking-completion/appointment';

vi.mock('$lib/stores/emailSelectionStore.svelte', async (importOriginal) => {
  const actual = await importOriginal<typeof import('$lib/stores/emailSelectionStore.svelte')>();
  return { ...actual, useEmailSelectionStore: vi.fn(actual.useEmailSelectionStore) };
});

const mockBookings: AdminBooking[] = [
  {
    id: 'booking-1',
    documentId: 'booking-1',
    contact_person: {
      first_name: 'Max',
      last_name: 'Mustermann',
      email: 'max@example.com',
      phone_number: '0123456789',
    },
    confirmation: {
      id: 'conf-1',
      documentId: 'conf-1',
      assigned_time_slot: {
        documentId: 'slot-1',
        start: '2024-12-05T19:30:00+01:00',
        end: '2024-12-05T20:00:00+01:00',
        max_bookings: 4,
      },
      assigned_time_slot_overwrite: null,
      additional_hint_text: null,
      confirmation_sent: false,
    },
    children: [
      { documentId: 'child-1', name: 'Anna' },
      { documentId: 'child-2', name: 'Bob' },
    ],
  },
  {
    id: 'booking-2',
    documentId: 'booking-2',
    contact_person: {
      first_name: 'Lisa',
      last_name: 'Müller',
      email: 'lisa@example.com',
      phone_number: '0987654321',
    },
    confirmation: {
      id: 'conf-2',
      documentId: 'conf-2',
      assigned_time_slot: {
        documentId: 'slot-2',
        start: '2024-12-05T20:00:00+01:00',
        end: '2024-12-05T20:30:00+01:00',
        max_bookings: 4,
      },
      assigned_time_slot_overwrite: null,
      additional_hint_text: null,
      confirmation_sent: false,
    },
    children: [{ documentId: 'child-3', name: 'Charlie' }],
  },
];

function backendHtmlFixture(body: string): string {
  return `<!doctype html><html lang="de"><head><style>p { color: #123456; }</style></head><body>${body}</body></html>`;
}

const canonicalPreview: EmailPreviewContent = {
  subject: 'Nikolaus-Besuch am Do., 05.12., 19:30',
  html: backendHtmlFixture('<p>Hallo Max Mustermann,</p><p>Kinder: Anna, Bob</p>'),
  text: 'Hallo Max Mustermann,\nKinder: Anna, Bob',
};

const overrideTimestamp = '2024-12-06T18:30:00.000Z';
const mailTimeZone = 'Europe/Berlin';
const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const overrideLabel = formatAppointmentTimestamp(overrideTimestamp, browserTimeZone);
const adminOverrideLabel = formatAdminDateTime(overrideTimestamp, browserTimeZone);

function renderPreview(selectedBookings: AdminBooking[], onPreviewEmail: PreviewEmail) {
  const onReviewedTimeZone = vi.fn<(timeZone: string | null) => void>();
  const view = render(EmailPreview, {
    selectedBookings,
    mailTimeZone,
    onPreviewEmail,
    onReviewedTimeZone,
  });
  const store = vi.mocked(useEmailSelectionStore).mock.results.at(-1)!.value;
  return { ...view, store, onReviewedTimeZone };
}

type RequestChange = 'booking' | 'customization' | 'retry';

async function changePreviewRequest(
  change: RequestChange,
  store: ReturnType<typeof useEmailSelectionStore>,
): Promise<void> {
  if (change === 'booking') {
    await page
      .getByRole('combobox', { name: 'Vorschau für:', exact: true })
      .selectOptions('booking-2');
  } else if (change === 'customization') {
    store.setCustomization('booking-1', { additional_hint_text: 'Updated hint' });
  } else {
    await page.getByRole('button', { name: 'Vorschau aktualisieren' }).click();
  }
}

interface DeferredPreview {
  promise: Promise<EmailPreviewContent>;
  resolve: (content: EmailPreviewContent) => void;
  reject: (error: unknown) => void;
}

const heldPreviews: DeferredPreview[] = [];

function deferPreview(): DeferredPreview {
  let resolve!: DeferredPreview['resolve'];
  let reject!: DeferredPreview['reject'];
  const promise = new Promise<EmailPreviewContent>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  const deferred = { promise, resolve, reject };
  heldPreviews.push(deferred);
  return deferred;
}

async function expectContent(content: EmailPreviewContent): Promise<void> {
  await expect
    .poll(() => page.getByTestId('email-preview-subject').element().textContent)
    .toBe(content.subject);
  await expect
    .poll(() => page.getByTestId('email-preview-text').element().textContent)
    .toBe(content.text);
  const frame = page.getByTestId('email-preview-body').element() as HTMLIFrameElement;
  const parser = new DOMParser();
  const original = parser.parseFromString(content.html, 'text/html');
  const isolated = parser.parseFromString(frame.srcdoc, 'text/html');
  expect(isolated.body.innerHTML).toBe(original.body.innerHTML);
  expect(isolated.querySelector('style')?.textContent).toBe(
    original.querySelector('style')?.textContent,
  );
}

describe('EmailPreview.svelte', () => {
  afterEach(async () => {
    for (const deferred of heldPreviews.splice(0)) deferred.resolve(canonicalPreview);
    await tick();
    vi.restoreAllMocks();
    vi.mocked(useEmailSelectionStore).mockClear();
  });

  it('EmailPreview_NoSelection_Expect_EmptyStateWithoutRequestOrReview', async () => {
    // Arrange
    const onPreviewEmail = vi.fn<PreviewEmail>().mockResolvedValue(canonicalPreview);

    // Act
    const { onReviewedTimeZone } = renderPreview([], onPreviewEmail);

    // Assert
    await expect
      .element(page.getByTestId('email-preview'))
      .toHaveTextContent('Wähle zuerst Buchungen aus');
    await expect.element(page.getByTestId('email-preview-body')).not.toBeInTheDocument();
    expect(onPreviewEmail).not.toHaveBeenCalled();
    expect(onReviewedTimeZone.mock.calls).toEqual([[null]]);
  });

  it('EmailPreview_SelectedBookings_Expect_NamedSelectorAndStaticDetails', async () => {
    // Arrange
    const selector = page.getByRole('combobox', { name: 'Vorschau für:', exact: true });
    const details = page.getByTestId('email-preview-details');
    const slot = mockBookings[0].confirmation!.assigned_time_slot!;
    const detailsSlot = formatAdminDateTimeRange(slot.start, slot.end, browserTimeZone);

    // Act
    renderPreview(mockBookings, vi.fn<PreviewEmail>().mockResolvedValue(canonicalPreview));

    // Assert
    await expect.element(selector).toBeVisible();
    for (const name of ['Max Mustermann', 'Lisa Müller']) {
      await expect.element(selector.getByRole('option', { name, exact: true })).toBeInTheDocument();
    }
    await expect.element(details).toHaveTextContent('Name: Max Mustermann');
    await expect.element(details).toHaveTextContent('E-Mail: max@example.com');
    await expect.element(details).toHaveTextContent(`Zeitslot: ${detailsSlot}`);
    await expect.element(details).toHaveTextContent('Kinder (2): Anna, Bob');
    await expect
      .element(page.getByTestId('email-preview'))
      .toHaveTextContent('zuletzt gespeicherte Änderungen haben Vorrang');
  });

  // These are backend-rendered triples, not a second implementation of placeholder replacement.
  it.each([
    { scenario: 'AssignedSlotSubject', content: canonicalPreview },
    {
      scenario: 'FirstAndLastName',
      content: {
        subject: 'Greeting',
        html: backendHtmlFixture('<p>Hallo Max Mustermann,</p>'),
        text: 'Hallo Max Mustermann,',
      },
    },
    {
      scenario: 'ChildrenNames',
      content: {
        subject: 'Children',
        html: backendHtmlFixture('<p>Kinder: Anna, Bob</p>'),
        text: 'Kinder: Anna, Bob',
      },
    },
    {
      scenario: 'ChildrenCount',
      content: {
        subject: 'Count',
        html: backendHtmlFixture('<p>Anzahl: 2</p>'),
        text: 'Anzahl: 2',
      },
    },
    {
      scenario: 'ChildrenHtmlList',
      content: {
        subject: 'List',
        html: backendHtmlFixture('<ul><li>Anna</li><li>Bob</li></ul>'),
        text: '* Anna\n* Bob',
      },
    },
    {
      scenario: 'MultiplePlaceholders',
      content: {
        subject: 'Greeting and children',
        html: backendHtmlFixture('<p>Hello Max Mustermann, children: 2 - Anna, Bob</p>'),
        text: 'Hello Max Mustermann, children: 2 - Anna, Bob',
      },
    },
    {
      scenario: 'DefaultAssignedSlot',
      content: {
        subject: 'Slot',
        html: backendHtmlFixture('<p>Slot: Do., 05.12., 19:30</p>'),
        text: 'Slot: Do., 05.12., 19:30',
      },
    },
  ])('EmailPreview($scenario)_Expect_UnchangedCanonicalTriple', async ({ content }) => {
    // Arrange
    const onPreviewEmail = vi.fn<PreviewEmail>().mockResolvedValue(content);

    // Act
    renderPreview(mockBookings, onPreviewEmail);

    // Assert
    await expectContent(content);
    expect(onPreviewEmail).toHaveBeenCalledWith(
      'booking-1',
      undefined,
      mailTimeZone,
      expect.any(AbortSignal),
    );
  });

  it.each([
    {
      scenario: 'WithoutChildren',
      children: [],
      content: {
        subject: 'No children',
        html: backendHtmlFixture('<p>Kinder (0): </p>'),
        text: 'Kinder (0): ',
      },
    },
    {
      scenario: 'EmptyChildrenNames',
      children: [],
      content: {
        subject: 'Empty names',
        html: backendHtmlFixture('<p>Kinder: </p>'),
        text: 'Kinder: ',
      },
    },
    {
      scenario: 'UndefinedChildrenList',
      children: undefined,
      content: {
        subject: 'Empty list',
        html: backendHtmlFixture('<p>Liste: </p>'),
        text: 'Liste: ',
      },
    },
  ])(
    'EmailPreview($scenario)_Expect_CanonicalOutputAndNoChildrenDetails',
    async ({ children, content }) => {
      // Arrange
      const booking = { ...mockBookings[0], children };

      // Act
      renderPreview([booking], vi.fn<PreviewEmail>().mockResolvedValue(content));

      // Assert
      await expectContent(content);
      await expect
        .element(page.getByTestId('email-preview-details'))
        .not.toHaveTextContent('Kinder');
    },
  );

  it.each([
    {
      scenario: 'WithoutAssignedSlot',
      confirmation: { ...mockBookings[0].confirmation!, assigned_time_slot: null },
    },
    { scenario: 'WithoutConfirmation', confirmation: undefined },
  ])(
    'EmailPreview($scenario)_Expect_CanonicalOutputAndMissingSlotDetails',
    async ({ confirmation }) => {
      // Arrange
      const content = {
        subject: 'Nikolaus-Besuch am Kein Zeitslot zugewiesen',
        html: backendHtmlFixture('<p>Zeitslot: Kein Zeitslot zugewiesen</p>'),
        text: 'Zeitslot: Kein Zeitslot zugewiesen',
      };

      // Act
      renderPreview(
        [{ ...mockBookings[0], confirmation }],
        vi.fn<PreviewEmail>().mockResolvedValue(content),
      );

      // Assert
      await expectContent(content);
      await expect
        .element(page.getByTestId('email-preview-details'))
        .toHaveTextContent('Zeitslot: Kein Zeitslot zugewiesen');
    },
  );

  it('EmailPreview_SavedDirectVisit_Expect_CanonicalContentWithoutSlotOverwriteWarning', async () => {
    // Arrange
    const booking = {
      ...mockBookings[0],
      confirmation: {
        ...mockBookings[0].confirmation!,
        assigned_time_slot: null,
        assigned_time_slot_overwrite: overrideTimestamp,
      },
    };
    const content = {
      subject: 'Bestätigung für den Nikolausbesuch',
      html: backendHtmlFixture('<p>Wir besuchen euch um 19:30 Uhr.</p>'),
      text: 'Wir besuchen euch um 19:30 Uhr.',
    };
    const preview = vi.fn<PreviewEmail>().mockResolvedValue(content);

    // Act
    renderPreview([booking], preview);

    // Assert
    await expectContent(content);
    expect(preview).toHaveBeenCalledWith(
      booking.documentId,
      undefined,
      expect.any(String),
      expect.any(AbortSignal),
    );
    await expect
      .element(page.getByTestId('email-preview-details'))
      .toHaveTextContent('Direkt geplanter Besuch:');
    await expect.element(page.getByTestId('email-preview-slot-warning')).not.toBeInTheDocument();
  });

  it.each<{
    scenario: string;
    customization: BookingCustomization;
    content: EmailPreviewContent;
  }>([
    {
      scenario: 'SlotOverwriteWarning',
      customization: { assigned_time_slot_overwrite: overrideTimestamp },
      content: {
        subject: 'Overwrite',
        html: backendHtmlFixture(`<p>${overrideLabel}</p>`),
        text: overrideLabel,
      },
    },
    {
      scenario: 'HintWarning',
      customization: { additional_hint_text: 'Bitte Glocke läuten' },
      content: {
        subject: 'Hint',
        html: backendHtmlFixture('<p>Bitte Glocke läuten</p>'),
        text: 'Bitte Glocke läuten',
      },
    },
    {
      scenario: 'OverwritePlaceholder',
      customization: { assigned_time_slot_overwrite: overrideTimestamp },
      content: {
        subject: 'Time',
        html: backendHtmlFixture(`<p>Zeit: ${overrideLabel}</p>`),
        text: `Zeit: ${overrideLabel}`,
      },
    },
    {
      scenario: 'HintPlaceholder',
      customization: { additional_hint_text: 'Wichtiger Hinweis' },
      content: {
        subject: 'Hint',
        html: backendHtmlFixture('<p>Hinweis: Wichtiger Hinweis</p>'),
        text: 'Hinweis: Wichtiger Hinweis',
      },
    },
    {
      scenario: 'AssignedSlotOverwrite',
      customization: { assigned_time_slot_overwrite: overrideTimestamp },
      content: {
        subject: 'Custom time',
        html: backendHtmlFixture(`<p>Time: ${overrideLabel}</p>`),
        text: `Time: ${overrideLabel}`,
      },
    },
    {
      scenario: 'BothCustomizations',
      customization: {
        assigned_time_slot_overwrite: overrideTimestamp,
        additional_hint_text: 'Custom Hint',
      },
      content: {
        subject: 'Both',
        html: backendHtmlFixture(`<p>${overrideLabel}</p><p>Custom Hint</p>`),
        text: `${overrideLabel}\nCustom Hint`,
      },
    },
  ])(
    'EmailPreview($scenario)_Expect_ForwardedCustomizationAndWarnings',
    async ({ customization, content }) => {
      // Arrange
      const onPreviewEmail = vi.fn<PreviewEmail>().mockResolvedValue(content);
      const { store } = renderPreview(mockBookings, onPreviewEmail);

      // Act
      store.setCustomization('booking-1', customization);

      // Assert
      await expect.poll(() => onPreviewEmail.mock.calls.at(-1)?.[1]).toEqual(customization);
      await expectContent(content);
      if (customization.assigned_time_slot_overwrite) {
        await expect
          .element(page.getByTestId('email-preview-slot-warning'))
          .toHaveTextContent(`Zeitslot überschrieben: ${adminOverrideLabel}`);
      }
      if (customization.additional_hint_text) {
        await expect
          .element(page.getByTestId('email-preview-hint-warning'))
          .toHaveTextContent(`Zusätzlicher Hinweis: ${customization.additional_hint_text}`);
      }
    },
  );

  it('EmailPreview_NoCustomizations_Expect_NoWarnings', async () => {
    // Arrange
    const container = page.getByTestId('email-preview');

    // Act
    renderPreview(mockBookings, vi.fn<PreviewEmail>().mockResolvedValue(canonicalPreview));

    // Assert
    await expect.element(container).toBeInTheDocument();
    await expect.element(container).not.toHaveTextContent('Zeitslot überschrieben');
    await expect.element(container).not.toHaveTextContent('Zusätzlicher Hinweis');
    await expect.element(page.getByTestId('email-preview-slot-warning')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('email-preview-hint-warning')).not.toBeInTheDocument();
  });

  it.each([
    {
      scenario: 'EmptyOverwrite',
      patch: { assigned_time_slot_overwrite: null },
      overwrite: null,
      hint: 'Saved hint',
    },
    {
      scenario: 'EmptyHint',
      patch: { additional_hint_text: '' },
      overwrite: adminOverrideLabel,
      hint: '',
    },
    {
      scenario: 'BothEmpty',
      patch: { assigned_time_slot_overwrite: null, additional_hint_text: '' },
      overwrite: null,
      hint: '',
    },
    {
      scenario: 'NewHint',
      patch: { additional_hint_text: 'Pending hint' },
      overwrite: adminOverrideLabel,
      hint: 'Pending hint',
    },
  ])(
    'EmailPreview_SavedFieldsAnd($scenario)_Expect_EmptyPatchWinsAndOmittedFieldRetained',
    async ({ patch, overwrite, hint }) => {
      // Arrange
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.assigned_time_slot_overwrite = overrideTimestamp;
      booking.confirmation!.additional_hint_text = 'Saved hint';
      const onPreviewEmail = vi.fn<PreviewEmail>().mockResolvedValue(canonicalPreview);
      const { store } = renderPreview([booking], onPreviewEmail);
      const slotWarning = page.getByTestId('email-preview-slot-warning');
      const hintWarning = page.getByTestId('email-preview-hint-warning');

      // Act / Assert
      await expect.element(slotWarning).toHaveTextContent(adminOverrideLabel);
      await expect.element(hintWarning).toHaveTextContent('Saved hint');
      expect(store.getCustomization(booking.documentId)).toBeUndefined();

      // Act
      store.setCustomization(booking.documentId, patch);

      // Assert
      await expect.poll(() => onPreviewEmail.mock.calls.at(-1)?.[1]).toEqual(patch);
      if (overwrite) await expect.element(slotWarning).toHaveTextContent(overwrite);
      else await expect.element(slotWarning).not.toBeInTheDocument();
      if (hint) await expect.element(hintWarning).toHaveTextContent(hint);
      else await expect.element(hintWarning).not.toBeInTheDocument();
    },
  );

  it.each([
    { source: 'loaded', value: '' },
    { source: 'loaded', value: 'Freitag 19:30 Uhr' },
    { source: 'customization', value: '' },
    { source: 'customization', value: 'Freitag 19:30 Uhr' },
  ])(
    'EmailPreview_MalformedOverride($source, $value)_Expect_NoRequestOrReviewUntilCorrected',
    async ({ source, value }) => {
      // Arrange
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.assigned_time_slot_overwrite = source === 'loaded' ? value : null;
      const onPreviewEmail = vi.fn<PreviewEmail>().mockResolvedValue(canonicalPreview);

      // Act
      const { store, onReviewedTimeZone } = renderPreview([booking], onPreviewEmail);
      if (source === 'customization') {
        await expect.poll(() => onReviewedTimeZone.mock.calls.at(-1)?.[0]).toBeTruthy();
        onPreviewEmail.mockClear();
        store.setCustomization(booking.documentId, { assigned_time_slot_overwrite: value });
      }

      // Assert
      await expect
        .element(page.getByRole('alert'))
        .toHaveTextContent(
          'Ungültiger Besuchstermin. Bitte unter Anpassungen neu auswählen oder löschen.',
        );
      expect(onPreviewEmail).not.toHaveBeenCalled();
      expect(onReviewedTimeZone.mock.calls.at(-1)).toEqual([null]);
      await expect.element(page.getByTestId('email-preview-body')).not.toBeInTheDocument();
      await expect.element(page.getByTestId('email-preview-slot-warning')).not.toBeInTheDocument();

      // Act
      store.setCustomization(booking.documentId, { assigned_time_slot_overwrite: null });

      // Assert
      await expectContent(canonicalPreview);
      expect(onPreviewEmail).toHaveBeenCalledWith(
        booking.documentId,
        { assigned_time_slot_overwrite: null },
        mailTimeZone,
        expect.any(AbortSignal),
      );
      await expect.poll(() => onReviewedTimeZone.mock.calls.at(-1)?.[0]).toBeTruthy();
    },
  );

  it('EmailPreview_SingleChild_Expect_ChildNameAndCount', async () => {
    // Arrange
    const content = {
      subject: 'Lisa',
      html: backendHtmlFixture('<p>Charlie</p>'),
      text: 'Charlie',
    };

    // Act
    renderPreview([mockBookings[1]], vi.fn<PreviewEmail>().mockResolvedValue(content));

    // Assert
    await expectContent(content);
    await expect
      .element(page.getByTestId('email-preview-details'))
      .toHaveTextContent('Kinder (1): Charlie');
  });

  it('EmailPreview_EmptyNames_Expect_CanonicalEmptySubjectAndBody', async () => {
    // Arrange
    const booking = {
      ...mockBookings[0],
      contact_person: { ...mockBookings[0].contact_person, first_name: '', last_name: '' },
    };
    const content = { subject: ' ', html: backendHtmlFixture('<p>Test</p>'), text: 'Test' };

    // Act
    renderPreview([booking], vi.fn<PreviewEmail>().mockResolvedValue(content));

    // Assert
    await expectContent(content);
    await expect.element(page.getByTestId('email-preview-subject')).toHaveTextContent(/^\s*$/);
  });

  it('EmailPreview_FormattedHtml_Expect_PreservedSrcdocAndDistinctEscapedPlaintext', async () => {
    // Arrange
    const content = {
      subject: '<img src=x onerror=alert(1)> & subject',
      html: backendHtmlFixture('<p>Test <strong>bold</strong> text</p>'),
      text: '<strong>Different plaintext</strong> & text',
    };

    // Act
    renderPreview(mockBookings, vi.fn<PreviewEmail>().mockResolvedValue(content));

    // Assert
    await expectContent(content);
    expect(page.getByTestId('email-preview-subject').element().childElementCount).toBe(0);
    expect(page.getByTestId('email-preview-text').element().childElementCount).toBe(0);
    await expect.element(page.getByTestId('email-preview-body')).toHaveAttribute('sandbox', '');
    await expect
      .element(page.getByTestId('email-preview-body'))
      .toHaveAttribute('referrerpolicy', 'no-referrer');
  });

  it('EmailPreview_BookingSwitch_Expect_NewCanonicalTripleAndDetails', async () => {
    // Arrange
    const lisa = {
      subject: 'Lisa subject',
      html: backendHtmlFixture('<p>Hallo Lisa Müller,</p>'),
      text: 'Hallo Lisa Müller,',
    };
    const onPreviewEmail = vi
      .fn<PreviewEmail>()
      .mockResolvedValueOnce(canonicalPreview)
      .mockResolvedValueOnce(lisa);
    renderPreview(mockBookings, onPreviewEmail);
    await expectContent(canonicalPreview);

    // Act
    await page
      .getByRole('combobox', { name: 'Vorschau für:', exact: true })
      .selectOptions('booking-2');

    // Assert
    await expectContent(lisa);
    await expect
      .element(page.getByTestId('email-preview-details'))
      .toHaveTextContent('Name: Lisa Müller');
    await expect
      .element(page.getByTestId('email-preview-details'))
      .toHaveTextContent('E-Mail: lisa@example.com');
    await expect
      .element(page.getByTestId('email-preview-details'))
      .not.toHaveTextContent('Max Mustermann');
    expect(onPreviewEmail.mock.calls.at(-1)?.[0]).toBe('booking-2');
  });

  it('EmailPreview_RefreshedBookingData_Expect_PreservedSelectionAndNewReviewWithoutMutatingInputs', async () => {
    // Arrange
    const refreshedPreview = deferPreview();
    const onPreviewEmail = vi
      .fn<PreviewEmail>()
      .mockResolvedValueOnce(canonicalPreview)
      .mockResolvedValueOnce(canonicalPreview)
      .mockReturnValueOnce(refreshedPreview.promise);
    const { rerender, onReviewedTimeZone } = renderPreview(mockBookings, onPreviewEmail);
    await expect
      .poll(() => onReviewedTimeZone.mock.calls.filter(([zone]) => zone !== null).length)
      .toBe(1);
    await page
      .getByRole('combobox', { name: 'Vorschau für:', exact: true })
      .selectOptions('booking-2');
    await expect
      .poll(() => onReviewedTimeZone.mock.calls.filter(([zone]) => zone !== null).length)
      .toBe(2);
    const refreshedBookings = structuredClone(mockBookings);
    refreshedBookings[1].contact_person.last_name = 'Updated';
    refreshedBookings[1].contact_person.email = 'updated@example.com';
    const snapshot = structuredClone(refreshedBookings);
    const content = {
      subject: 'Refreshed booking',
      html: backendHtmlFixture('<p>Current booking data</p>'),
      text: 'Current booking data',
    };

    // Act
    await rerender({ selectedBookings: refreshedBookings });

    // Assert
    await expect.poll(() => onPreviewEmail.mock.calls.length).toBe(3);
    expect(onPreviewEmail.mock.calls[2][0]).toBe('booking-2');
    expect(onReviewedTimeZone.mock.calls.at(-1)).toEqual([null]);
    await expect
      .element(page.getByRole('combobox', { name: 'Vorschau für:', exact: true }))
      .toHaveValue('booking-2');
    await expect
      .element(page.getByRole('option', { name: 'Lisa Updated', exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.getByTestId('email-preview-details'))
      .toHaveTextContent('updated@example.com');
    await expect.element(page.getByTestId('email-preview-body')).not.toBeInTheDocument();

    // Act
    refreshedPreview.resolve(content);

    // Assert
    await expectContent(content);
    await expect
      .poll(() => onReviewedTimeZone.mock.calls.filter(([zone]) => zone !== null).length)
      .toBe(3);
    expect(refreshedBookings).toEqual(snapshot);
  });

  it('EmailPreview_PendingThenLoaded_Expect_ReviewOnlyAfterActualIframeLoad', async () => {
    // Arrange
    const options = Intl.DateTimeFormat().resolvedOptions();
    const resolvedOptions = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ ...options, timeZone: 'Europe/Berlin' });
    const deferred = deferPreview();
    const events: string[] = [];
    const loaded = (event: Event): void => {
      if (
        event.target instanceof HTMLIFrameElement &&
        event.target.title === 'HTML-E-Mail-Vorschau'
      )
        events.push('load');
    };
    document.addEventListener('load', loaded, true);
    const onReviewedTimeZone = vi.fn((zone: string | null) => {
      if (zone) events.push(zone);
    });
    const onPreviewEmail = vi.fn<PreviewEmail>().mockReturnValue(deferred.promise);

    try {
      // Act
      render(EmailPreview, {
        selectedBookings: mockBookings,
        mailTimeZone,
        onPreviewEmail,
        onReviewedTimeZone,
      });

      // Assert
      await expect.element(page.getByRole('status')).toHaveTextContent('Vorschau wird geladen');
      expect(onReviewedTimeZone.mock.calls).toEqual([[null]]);
      expect(events).toEqual([]);
      expect(onPreviewEmail).toHaveBeenCalledWith(
        'booking-1',
        undefined,
        'Europe/Berlin',
        expect.any(AbortSignal),
      );
      resolvedOptions.mockReturnValue({ ...options, timeZone: 'America/New_York' });
      deferred.resolve(canonicalPreview);
      await expect.poll(() => onReviewedTimeZone.mock.calls.at(-1)?.[0]).toBe('Europe/Berlin');
      expect(events).toEqual(['load', 'Europe/Berlin']);
      await expect
        .element(page.getByTestId('email-preview-details'))
        .toHaveTextContent('Zeitslot: 05.12.2024 19:30 - 20:00 Uhr');
      await expect.element(page.getByRole('status')).not.toBeInTheDocument();
    } finally {
      document.removeEventListener('load', loaded, true);
    }
  });

  it.each([
    { scenario: 'Error', error: new Error('Backend unavailable'), message: 'Backend unavailable' },
    {
      scenario: 'NonError',
      error: 'offline',
      message: 'Die Vorschau konnte nicht geladen werden.',
    },
  ])(
    'EmailPreview($scenario)_Expect_ErrorWithoutReviewAndSuccessfulRetry',
    async ({ error, message }) => {
      // Arrange
      const onPreviewEmail = vi
        .fn<PreviewEmail>()
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce(canonicalPreview);
      const { onReviewedTimeZone } = renderPreview(mockBookings, onPreviewEmail);
      await expect.element(page.getByRole('alert')).toHaveTextContent(message);
      expect(onReviewedTimeZone.mock.calls).toEqual([[null]]);
      await expect.element(page.getByTestId('email-preview-body')).not.toBeInTheDocument();
      await expect.element(page.getByRole('status')).not.toBeInTheDocument();

      // Act
      await page.getByRole('button', { name: 'Vorschau aktualisieren' }).click();

      // Assert
      await expectContent(canonicalPreview);
      await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
      await expect.poll(() => onReviewedTimeZone.mock.calls.at(-1)?.[0]).toBe(mailTimeZone);
      expect(onPreviewEmail).toHaveBeenCalledTimes(2);
      expect(onPreviewEmail.mock.calls[0][3].aborted).toBe(true);
    },
  );

  it('EmailPreview_MissingConfiguredZone_Expect_FailureWithoutRequestOrReview', async () => {
    // Arrange
    const onPreviewEmail = vi.fn<PreviewEmail>().mockResolvedValue(canonicalPreview);

    // Act
    const onReviewedTimeZone = vi.fn();
    render(EmailPreview, {
      selectedBookings: mockBookings,
      mailTimeZone: '',
      onPreviewEmail,
      onReviewedTimeZone,
    });

    // Assert
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('Die konfigurierte E-Mail-Zeitzone fehlt. Bitte lade die Seite neu.');
    expect(onPreviewEmail).not.toHaveBeenCalled();
    expect(onReviewedTimeZone.mock.calls).toEqual([[null]]);
  });

  it.each(['pending', 'reviewed'] as const)(
    'EmailPreview_ConfigZoneChangesWhile%s_Expect_AbortStaleContentAndReviewCurrentMailZone',
    async (state) => {
      // Arrange
      const old = deferPreview();
      const current = deferPreview();
      const onPreviewEmail = vi
        .fn<PreviewEmail>()
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(current.promise);
      const { rerender, onReviewedTimeZone } = renderPreview(mockBookings, onPreviewEmail);
      await expect.poll(() => onPreviewEmail.mock.calls.length).toBe(1);
      if (state === 'reviewed') {
        old.resolve(canonicalPreview);
        await expect.poll(() => onReviewedTimeZone.mock.calls.at(-1)?.[0]).toBe(mailTimeZone);
      }

      // Act
      await rerender({ mailTimeZone: 'Asia/Tokyo' });
      await expect.poll(() => onPreviewEmail.mock.calls.length).toBe(2);
      old.resolve(canonicalPreview);
      await old.promise;
      await tick();

      // Assert
      expect(onPreviewEmail.mock.calls[0][3].aborted).toBe(true);
      expect(onPreviewEmail.mock.calls[1][2]).toBe('Asia/Tokyo');
      expect(onReviewedTimeZone.mock.calls.at(-1)).toEqual([null]);
      await expect.element(page.getByTestId('email-preview-body')).not.toBeInTheDocument();

      // Act
      current.resolve({ ...canonicalPreview, text: 'Current configured mail zone' });

      // Assert
      await expect
        .element(page.getByTestId('email-preview-text'))
        .toHaveTextContent('Current configured mail zone');
      await expect.poll(() => onReviewedTimeZone.mock.calls.at(-1)?.[0]).toBe('Asia/Tokyo');
    },
  );

  it.each(['Asia/Tokyo', ''])(
    'EmailPreview_BrowserZone%s_Expect_ConfiguredMailAndBrowserLocalDetails',
    async (browserZone) => {
      // Arrange
      const options = Intl.DateTimeFormat().resolvedOptions();
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
        ...options,
        timeZone: browserZone,
      });
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.assigned_time_slot_overwrite = overrideTimestamp;
      const onPreviewEmail = vi.fn<PreviewEmail>().mockResolvedValue(canonicalPreview);

      // Act
      const { onReviewedTimeZone } = renderPreview([booking], onPreviewEmail);

      // Assert
      await expectContent(canonicalPreview);
      await expect.poll(() => onReviewedTimeZone.mock.calls.at(-1)?.[0]).toBe(mailTimeZone);
      expect(onPreviewEmail.mock.calls[0][2]).toBe(mailTimeZone);
      if (browserZone) {
        await expect
          .element(page.getByTestId('email-preview-slot-warning'))
          .toHaveTextContent('Zeitslot überschrieben: 07.12.2024 03:30 Uhr');
      } else {
        await expect
          .element(page.getByTestId('email-preview-slot-warning'))
          .not.toBeInTheDocument();
      }
    },
  );

  it('EmailPreview_IndependentInstances_Expect_SeparateConfiguredMailZonesAndReviews', async () => {
    // Arrange
    const firstPreview = vi.fn<PreviewEmail>().mockResolvedValue(canonicalPreview);
    const secondPreview = vi.fn<PreviewEmail>().mockResolvedValue(canonicalPreview);
    const firstReview = vi.fn();
    const secondReview = vi.fn();

    // Act
    const first = render(EmailPreview, {
      selectedBookings: mockBookings,
      mailTimeZone: 'Europe/Berlin',
      onPreviewEmail: firstPreview,
      onReviewedTimeZone: firstReview,
    });
    render(EmailPreview, {
      selectedBookings: mockBookings,
      mailTimeZone: 'Asia/Tokyo',
      onPreviewEmail: secondPreview,
      onReviewedTimeZone: secondReview,
    });

    // Assert
    await expect.poll(() => firstReview.mock.calls.at(-1)?.[0]).toBe('Europe/Berlin');
    await expect.poll(() => secondReview.mock.calls.at(-1)?.[0]).toBe('Asia/Tokyo');
    expect(firstPreview.mock.calls[0][2]).toBe('Europe/Berlin');
    expect(secondPreview.mock.calls[0][2]).toBe('Asia/Tokyo');

    // Act
    await first.rerender({ mailTimeZone: 'America/New_York' });

    // Assert
    await expect.poll(() => firstReview.mock.calls.at(-1)?.[0]).toBe('America/New_York');
    expect(secondPreview).toHaveBeenCalledTimes(1);
    expect(secondReview.mock.calls.at(-1)).toEqual(['Asia/Tokyo']);
  });

  it.each(['booking', 'customization', 'retry'] as const)(
    'EmailPreview_StaleRequestAfter_%s_Expect_AbortAndIgnoreOldResponse',
    async (change) => {
      // Arrange
      const old = deferPreview();
      const current = deferPreview();
      const onPreviewEmail = vi
        .fn<PreviewEmail>()
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(current.promise);
      const { store, onReviewedTimeZone } = renderPreview(mockBookings, onPreviewEmail);
      await expect.poll(() => onPreviewEmail.mock.calls.length).toBe(1);

      // Act
      await changePreviewRequest(change, store);
      await expect.poll(() => onPreviewEmail.mock.calls.length).toBe(2);
      current.resolve(canonicalPreview);
      await expectContent(canonicalPreview);
      await expect.poll(() => onReviewedTimeZone.mock.calls.at(-1)?.[0]).toBe(mailTimeZone);
      old.resolve({ subject: 'Stale', html: backendHtmlFixture('<p>Stale</p>'), text: 'Stale' });
      await old.promise;
      await tick();

      // Assert
      expect(onPreviewEmail.mock.calls[0][3].aborted).toBe(true);
      expect(onPreviewEmail.mock.calls[1][3].aborted).toBe(false);
      await expectContent(canonicalPreview);
      await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
      expect(onReviewedTimeZone.mock.calls.filter(([zone]) => zone !== null)).toHaveLength(1);
      if (change === 'customization')
        expect(onPreviewEmail.mock.calls[1][1]).toEqual({ additional_hint_text: 'Updated hint' });
    },
  );

  it.each(['booking', 'customization', 'retry'] as const)(
    'EmailPreview_ReviewedThen_%s_Expect_HiddenStaleContentAndClearedReviewUntilReload',
    async (change) => {
      // Arrange
      const replacement = deferPreview();
      const onPreviewEmail = vi
        .fn<PreviewEmail>()
        .mockResolvedValueOnce(canonicalPreview)
        .mockReturnValueOnce(replacement.promise);
      const { store, onReviewedTimeZone } = renderPreview(mockBookings, onPreviewEmail);
      const zone = mailTimeZone;
      await expect.poll(() => onReviewedTimeZone.mock.calls.at(-1)?.[0]).toBe(zone);

      // Act
      await changePreviewRequest(change, store);
      await expect.poll(() => onPreviewEmail.mock.calls.length).toBe(2);

      // Assert
      await expect.element(page.getByRole('status')).toBeInTheDocument();
      expect(onReviewedTimeZone.mock.calls.at(-1)).toEqual([null]);
      for (const id of ['email-preview-subject', 'email-preview-body', 'email-preview-text']) {
        await expect.element(page.getByTestId(id)).not.toBeInTheDocument();
      }
      if (change === 'retry') {
        replacement.reject(new Error('Refresh failed'));
        await expect.element(page.getByRole('alert')).toHaveTextContent('Refresh failed');
        expect(onReviewedTimeZone.mock.calls.at(-1)).toEqual([null]);
        await expect.element(page.getByRole('status')).not.toBeInTheDocument();
      } else {
        const content = {
          subject: 'Replacement',
          html: backendHtmlFixture('<p>Replacement</p>'),
          text: 'Replacement',
        };
        replacement.resolve(content);
        await expectContent(content);
        await expect.poll(() => onReviewedTimeZone.mock.calls.at(-1)?.[0]).toBe(zone);
      }
      expect(onPreviewEmail.mock.calls[0][3].aborted).toBe(true);
    },
  );

  it('EmailPreview_StaleFailure_Expect_CurrentPendingStateUnaffected', async () => {
    // Arrange
    const old = deferPreview();
    const current = deferPreview();
    const onPreviewEmail = vi
      .fn<PreviewEmail>()
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const { onReviewedTimeZone } = renderPreview(mockBookings, onPreviewEmail);
    await expect.poll(() => onPreviewEmail.mock.calls.length).toBe(1);

    // Act
    await page.getByRole('button', { name: 'Vorschau aktualisieren' }).click();
    old.reject(new Error('Stale failure'));
    await tick();

    // Assert
    await expect.element(page.getByRole('status')).toBeInTheDocument();
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
    expect(onReviewedTimeZone.mock.calls.every(([zone]) => zone === null)).toBe(true);
    current.resolve(canonicalPreview);
    await expectContent(canonicalPreview);
  });

  it.each(['resolve', 'reject'] as const)(
    'EmailPreview_UnmountBefore_%s_Expect_AbortedRequestWithoutLateReview',
    async (settlement) => {
      // Arrange
      const deferred = deferPreview();
      const onPreviewEmail = vi.fn<PreviewEmail>().mockReturnValue(deferred.promise);
      const { unmount, onReviewedTimeZone } = renderPreview(mockBookings, onPreviewEmail);
      await expect.poll(() => onPreviewEmail.mock.calls.length).toBe(1);

      // Act
      await unmount();
      if (settlement === 'resolve') deferred.resolve(canonicalPreview);
      else deferred.reject(new Error('Late failure'));
      await tick();

      // Assert
      expect(onPreviewEmail.mock.calls[0][3].aborted).toBe(true);
      expect(onReviewedTimeZone.mock.calls).toEqual([[null]]);
      await expect.element(page.getByTestId('email-preview')).not.toBeInTheDocument();
    },
  );

  it('EmailPreview_UnmountedDuringActualIframeLoad_Expect_NoLateReviewCallback', async () => {
    // Arrange
    const deferred = deferPreview();
    const view = renderPreview(
      mockBookings,
      vi.fn<PreviewEmail>().mockReturnValue(deferred.promise),
    );
    let unmounted: PromiseLike<void> | undefined;
    const closePreview = (event: Event): void => {
      if (
        event.target instanceof HTMLIFrameElement &&
        event.target.title === 'HTML-E-Mail-Vorschau'
      ) {
        // Navigation can destroy the preview before the same load event reaches its target handler.
        unmounted = view.unmount();
      }
    };
    document.addEventListener('load', closePreview, true);
    try {
      // Act
      deferred.resolve(canonicalPreview);
      await expect.poll(() => unmounted !== undefined).toBe(true);
      await unmounted;

      // Assert
      expect(view.onReviewedTimeZone.mock.calls).toEqual([[null]]);
      await expect.element(page.getByTestId('email-preview')).not.toBeInTheDocument();
    } finally {
      document.removeEventListener('load', closePreview, true);
    }
  });

  it('EmailPreview_SelectedBookingRemoved_Expect_FirstRemainingBookingThenEmptyState', async () => {
    // Arrange
    const onPreviewEmail = vi.fn<PreviewEmail>().mockResolvedValue(canonicalPreview);
    const { rerender, onReviewedTimeZone } = renderPreview(mockBookings, onPreviewEmail);
    await page
      .getByRole('combobox', { name: 'Vorschau für:', exact: true })
      .selectOptions('booking-2');
    await expect.poll(() => onPreviewEmail.mock.calls.at(-1)?.[0]).toBe('booking-2');

    // Act
    await rerender({ selectedBookings: [mockBookings[0]] });

    // Assert
    await expect.poll(() => onPreviewEmail.mock.calls.at(-1)?.[0]).toBe('booking-1');
    await expect
      .element(page.getByRole('combobox', { name: 'Vorschau für:', exact: true }))
      .toHaveValue('booking-1');
    await expect
      .element(page.getByTestId('email-preview-details'))
      .toHaveTextContent('Max Mustermann');
    await rerender({ selectedBookings: [] });
    await expect
      .element(page.getByTestId('email-preview'))
      .toHaveTextContent('Wähle zuerst Buchungen aus');
    await expect.element(page.getByTestId('email-preview-body')).not.toBeInTheDocument();
    expect(onReviewedTimeZone.mock.calls.at(-1)).toEqual([null]);
    expect(onPreviewEmail.mock.calls.at(-1)?.[3].aborted).toBe(true);
  });
});
