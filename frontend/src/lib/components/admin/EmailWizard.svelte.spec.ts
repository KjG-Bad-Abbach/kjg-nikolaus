import { cdp, page, type Locator } from 'vitest/browser';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { flushSync, type ComponentProps } from 'svelte';
import { fromStore, writable } from 'svelte/store';
import type { BeforeNavigate } from '@sveltejs/kit';
import { render } from 'vitest-browser-svelte';
import EmailWizard from './EmailWizard.svelte';
import type { AdminBooking, DailyTeam } from '$lib/types/admin';
import {
  readCustomizationDrafts,
  type CustomizationFieldEdits,
} from '$lib/utils/customizationDrafts';
import { createAutoSave } from '$lib/utils/autoSave.svelte';
import { UNCERTAIN_DELIVERY_MESSAGE } from '$lib/utils/emailDelivery';
import {
  useEmailSelectionStore,
  type BookingCustomization,
  type EmailSendResult,
  type SavedAssignment as SavedCustomization,
  type ReconciledSentStatus,
} from '$lib/stores/emailSelectionStore.svelte';

const navigation = vi.hoisted(() => ({
  beforeNavigate: vi.fn<(callback: (navigation: BeforeNavigate) => void) => void>(),
}));
vi.mock('$app/navigation', () => ({
  beforeNavigate: navigation.beforeNavigate,
  invalidateAll: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('$lib/utils/autoSave.svelte', async (importOriginal) => {
  const actual = await importOriginal<typeof import('$lib/utils/autoSave.svelte')>();
  return { ...actual, createAutoSave: vi.fn(actual.createAutoSave) };
});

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
    time_slots: [
      {
        documentId: 'slot-1',
        start: '2024-12-05T19:30:00+01:00',
        end: '2024-12-05T20:00:00+01:00',
        max_bookings: 4,
      },
    ],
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
      assigned_visit_duration_ms: null,
      additional_hint_text: null,
      confirmation_sent: false,
    },
    children: [{ documentId: 'child-1', name: 'Anna' }],
    address: {
      street: 'Musterstraße',
      house_number: '42',
      zip_code: '12345',
      place: 'Musterstadt',
    },
  } as AdminBooking,
  {
    id: 'booking-2',
    documentId: 'booking-2',
    contact_person: {
      first_name: 'Lisa',
      last_name: 'Müller',
      email: 'lisa@example.com',
      phone_number: '0987654321',
    },
    time_slots: [
      {
        documentId: 'slot-2',
        start: '2024-12-05T20:00:00+01:00',
        end: '2024-12-05T20:30:00+01:00',
        max_bookings: 4,
      },
    ],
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
      assigned_visit_duration_ms: null,
      additional_hint_text: null,
      confirmation_sent: false,
    },
    children: [{ documentId: 'child-2', name: 'Bob' }],
    address: {
      street: 'Teststraße',
      house_number: '1',
      zip_code: '54321',
      place: 'Teststadt',
    },
  } as AdminBooking,
];

const previewContent = {
  subject: 'Canonical subject',
  html: '<!doctype html><html lang="de"><head></head><body><p>Canonical email</p></body></html>',
  text: 'Canonical email',
};
const mailTimeZone = 'Europe/Berlin';
const successfulResults = new Map<string, EmailSendResult>([['booking-1', { success: true }]]);
const failedResults = new Map<string, EmailSendResult>([
  ['booking-1', { success: false, error: 'Failed' }],
]);
const mixedResults = new Map<string, EmailSendResult>([
  ['booking-1', { success: true }],
  ['booking-2', { success: false, error: 'Failed' }],
]);
const recoveredResults = new Map<string, EmailSendResult>([['booking-2', { success: true }]]);

function renderWizard(props: Partial<ComponentProps<typeof EmailWizard>> = {}) {
  const saved = new Map<string, SavedCustomization>(
    (props.allBookings ?? mockBookings).map((booking) => [
      booking.documentId,
      {
        bookingId: booking.documentId,
        documentId: booking.confirmation?.documentId ?? `confirmation-${booking.documentId}`,
        confirmationSent: false,
        assigned_time_slot: booking.confirmation?.assigned_time_slot ?? null,
        assigned_team: booking.confirmation?.assigned_team ?? null,
        assigned_time_slot_overwrite: booking.confirmation?.assigned_time_slot_overwrite ?? null,
        additional_hint_text: booking.confirmation?.additional_hint_text ?? null,
      },
    ]),
  );
  const defaults = {
    focusBookingId: null,
    userId: 1,
    allBookings: mockBookings,
    finalDeadline: null,
    publicBookingBaseUrl: null,
    maxTimeSlots: 3,
    mailTimeZone,
    onPreviewEmail: vi.fn().mockResolvedValue(previewContent),
    onReconcileSentStatus: vi.fn().mockResolvedValue({}),
    routePlanningDeadline: '2020-01-01T00:00:00Z',
    onSaveCustomization: vi.fn(
      async (bookingId: string, patch: BookingCustomization): Promise<SavedCustomization> => {
        const acknowledgment = { ...saved.get(bookingId)!, ...patch };
        saved.set(bookingId, acknowledgment);
        return acknowledgment;
      },
    ),
  };
  const view = render(
    EmailWizard,
    Object.defineProperties(defaults, Object.getOwnPropertyDescriptors(props)),
  );
  // Most editor tests intentionally use teamless appointments so only the warning under test applies.
  includeTeamlessAppointments(view.container);
  const store = vi.mocked(useEmailSelectionStore).mock.results.at(-1)!.value;
  return { ...view, store };
}

function includeTeamlessAppointments(container: Document | HTMLElement): void {
  const choice = container.querySelector<HTMLInputElement>('input[value="teamless"]');
  if (choice && !choice.checked) flushSync(() => choice.click());
}

function nextButton() {
  return page.getByRole('button', { name: 'Weiter', exact: true });
}

function initialSendButton(): Locator {
  return page.getByRole('button', { name: 'E-Mails versenden', exact: true });
}

function sendConfirmationDialog(): Locator {
  return page.getByRole('dialog', { name: 'E-Mails wirklich versenden?', exact: true });
}

async function completeInput(
  input: ReturnType<typeof page.getByTestId>,
  value: string,
): Promise<void> {
  await input.fill(value);
  input.element().dispatchEvent(new Event('change', { bubbles: true }));
  input.element().dispatchEvent(new FocusEvent('blur'));
}

function progressStep(label: string) {
  return page
    .getByTestId('email-wizard-progress')
    .getByRole('button')
    .filter({ has: page.getByText(label, { exact: true }) });
}

async function resultFor(booking: AdminBooking): Promise<Locator> {
  const recipient = page.getByText(booking.contact_person.email, { exact: true });
  await expect.element(recipient).toBeVisible();
  return page.elementLocator(recipient.element().parentElement!);
}

const recipientCheckbox = { name: /^Auswählen:/ };

async function showAllBookings(): Promise<void> {
  await page.getByRole('button', { name: 'Alle Filter zurücksetzen' }).click();
  includeTeamlessAppointments(document);
}

async function selectBookings(indexes: number[]): Promise<void> {
  for (const index of indexes) {
    await page.getByRole('checkbox', recipientCheckbox).nth(index).click();
  }
}

async function openPreview(indexes: number[]): Promise<void> {
  await selectBookings(indexes);
  await nextButton().click();
  await nextButton().click();
}

async function finishPreview(): Promise<void> {
  // Only the real sandbox iframe load marks the preview as reviewed.
  await expect.element(nextButton()).toBeEnabled();
  await nextButton().click();
}

async function openConfirmation(indexes: number[]): Promise<void> {
  await openPreview(indexes);
  await finishPreview();
}

async function confirmSend(): Promise<void> {
  await initialSendButton().click();
  await sendConfirmationDialog()
    .getByRole('button', { name: 'E-Mails versenden', exact: true })
    .click();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function holdCustomizationFlush(): {
  gate: ReturnType<typeof deferred<void>>;
  scheduler: ReturnType<typeof createAutoSave>;
} {
  const scheduler = vi.mocked(createAutoSave).mock.results.at(-1)!.value;
  const flush = scheduler.flush;
  const gate = deferred<void>();
  vi.spyOn(scheduler, 'flush').mockImplementation(async (ids) => {
    await gate.promise;
    return flush(ids);
  });
  return { gate, scheduler };
}

function setBrowserTimeZone(timeZone: string): void {
  const options = Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    ...options,
    timeZone,
  });
}

function autosaveClock(): void {
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });
  vi.setSystemTime(new Date('2026-11-16T00:00:00Z'));
}

function unloadPrevented(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function navigateFromWizard(willUnload: boolean): ReturnType<typeof vi.fn> {
  const cancel = vi.fn();
  navigation.beforeNavigate.mock.calls.at(-1)![0]({
    type: 'goto',
    from: null,
    to: {
      url: new URL('https://example.com/admin'),
      scroll: null,
      params: {},
      route: { id: '/admin' },
    },
    willUnload,
    complete: Promise.resolve(),
    cancel,
  });
  return cancel;
}

function customizationAck(patch: BookingCustomization): SavedCustomization {
  return {
    bookingId: 'booking-1',
    documentId: 'conf-1',
    confirmationSent: false,
    assigned_time_slot: mockBookings[0].confirmation!.assigned_time_slot!,
    assigned_team: null,
    assigned_time_slot_overwrite: null,
    additional_hint_text: null,
    ...patch,
  };
}

const draftOwnerKey = 'kjg:admin-customization:owner';
const immediateSave_ms = 0;
const appointment = new Date(2024, 11, 6, 19, 30).toISOString();
const newerAppointment = new Date(2024, 11, 7, 20, 15).toISOString();
const teamDay = { documentId: 'team-1', name: 'Evening team', date: '2024-12-06' };
const teamDayEdits = [
  { scenario: 'timestamp', input: '2024-12-07T20:15', value: newerAppointment },
  { scenario: 'restore-slot', input: '', value: null },
] as const;
const schedulingReviewCases = teamDayEdits.flatMap((edit) =>
  [
    { warning: 'team-day', overlap: false, dayMismatch: true },
    { warning: 'overlap', overlap: true, dayMismatch: false },
    { warning: 'team-day-and-overlap', overlap: true, dayMismatch: true },
  ].map((review) => ({ ...edit, ...review })),
);

function teamBookings(value: string | null, team: DailyTeam): AdminBooking[] {
  const bookings = structuredClone(mockBookings);
  bookings[0].confirmation!.assigned_team = team;
  bookings[0].confirmation!.assigned_time_slot_overwrite = appointment;
  bookings[1].confirmation!.assigned_team = team;
  bookings[1].confirmation!.assigned_time_slot_overwrite =
    value ?? bookings[0].confirmation!.assigned_time_slot!.start;
  bookings[1].time_slots = [];
  return bookings;
}

const customizationCases = [
  {
    testId: 'additional-hint-textarea-booking-1',
    value: 'Unfinished hint',
    field: 'additional_hint_text',
    saved: 'Unfinished hint',
  },
  {
    testId: 'timeslot-overwrite-input-booking-1',
    value: '2024-12-07T20:15',
    field: 'assigned_time_slot_overwrite',
    saved: newerAppointment,
  },
] as const;

function draftKey(userId: number, bookingId: string): string {
  return `kjg:admin-customization:${JSON.stringify([userId, bookingId])}`;
}

function seedDraft(userId: number, bookingId: string, fields: CustomizationFieldEdits): string {
  localStorage.setItem(draftOwnerKey, JSON.stringify(userId));
  const key = draftKey(userId, bookingId);
  localStorage.setItem(key, JSON.stringify({ schema: 1, userId, bookingId, fields }));
  return key;
}

describe('EmailWizard.svelte', () => {
  it.each(['visible', 'hidden', 'removed'] as const)(
    'Details_CloseWith%sRow_Expect_ReturnFocusToVisibleTriggerOrSelectionHeading',
    async (rowState) => {
      // Arrange
      const [booking, otherBooking] = mockBookings;
      const followingBooking = {
        ...otherBooking,
        contact_person: { ...otherBooking.contact_person, last_name: 'Zeller' },
      };
      const inventory = fromStore(writable([booking, followingBooking]));
      renderWizard({
        get allBookings() {
          return inventory.current;
        },
      });
      const trigger = page.getByRole('button', { name: 'Details: Max Mustermann', exact: true });
      const button = trigger.element() as HTMLButtonElement;
      const scroller = button.closest('table')!.parentElement!;
      if (rowState === 'visible') scroller.style.maxHeight = '160px';
      await trigger.click();
      const dialog = page.getByRole('dialog', {
        name: 'Buchungsdetails: Max Mustermann',
        exact: true,
      });
      await expect.element(dialog).toBeVisible();
      expect(dialog.getByRole('link', { name: 'Bestätigung vorbereiten' }).elements()).toHaveLength(
        0,
      );
      let nearestScrollTop_px = 0;
      if (rowState === 'visible') {
        const viewportBottom_px = scroller.getBoundingClientRect().top + scroller.clientHeight;
        const clippedBy_px = 12;
        nearestScrollTop_px =
          scroller.scrollTop + button.getBoundingClientRect().bottom - viewportBottom_px;
        // Clip the trigger after opening so closing must scroll, but not recenter.
        scroller.scrollTop = nearestScrollTop_px - clippedBy_px;
        expect(button.getBoundingClientRect().bottom).toBeGreaterThan(viewportBottom_px);
      }

      // Act
      if (rowState === 'removed') {
        inventory.current = [followingBooking];
      } else {
        if (rowState === 'hidden') button.hidden = true;
        await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
      }

      // Assert
      await expect.element(dialog).not.toBeInTheDocument();
      if (rowState === 'visible') {
        await expect.element(trigger).toHaveFocus();
        const tolerance_px = 1;
        await expect
          .poll(() => Math.abs(scroller.scrollTop - nearestScrollTop_px))
          .toBeLessThanOrEqual(tolerance_px);
      } else {
        await expect
          .element(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }))
          .toHaveFocus();
      }
    },
  );

  it.each([
    { warning: 'team-day', input: '2030-12-06T19:30', value: '2030-12-06T18:30:00.000Z' },
    { warning: 'overlap', input: '', value: null },
  ])(
    'Customize_FreshSchedulingException($warning)_Expect_OnlyApprovedWritesAndSavedValuesOnRemount',
    async ({ warning, input, value }) => {
      // Arrange
      autosaveClock();
      await cdp().send('Emulation.setTimezoneOverride', { timezoneId: mailTimeZone });
      try {
        localStorage.setItem(draftOwnerKey, '41');
        const team = { documentId: 'team-current', name: 'Current team', date: '2030-12-05' };
        const standardInput = '2030-12-05T18:00';
        const assignedSlot = {
          ...mockBookings[0].confirmation!.assigned_time_slot!,
          start: '2030-12-05T17:00:00.000Z',
          end: '2030-12-05T17:30:00.000Z',
        };
        const overlap = warning === 'overlap';
        const inventory = structuredClone(mockBookings);
        const [booking, blocker] = inventory;
        booking.time_slots = [assignedSlot];
        Object.assign(booking.confirmation!, {
          assigned_team: team,
          assigned_time_slot: assignedSlot,
          assigned_time_slot_overwrite: overlap
            ? '2030-12-05T16:00:00.000Z'
            : '2030-12-05T18:30:00.000Z',
        });
        blocker.contact_person.first_name = 'Linus';
        blocker.contact_person.last_name = 'Charlie';
        Object.assign(blocker.confirmation!, {
          assigned_team: team,
          assigned_time_slot_overwrite: '2030-12-05T17:15:00.000Z',
        });
        const original = structuredClone(booking.confirmation!);
        const savedBookings = fromStore(writable(overlap ? inventory : [booking]));
        const sameDayInput = '2030-12-05T00:30';
        const sameDay = { assigned_time_slot_overwrite: '2030-12-04T23:30:00.000Z' };
        const savedHint = { additional_hint_text: 'Keep current membership' };
        const approved = { assigned_time_slot_overwrite: value };
        const acknowledgment = {
          ...customizationAck({
            assigned_time_slot_overwrite: booking.confirmation!.assigned_time_slot_overwrite,
            ...savedHint,
          }),
          assigned_team: team,
          assigned_time_slot: assignedSlot,
        };
        const onSaveCustomization = vi
          .fn()
          .mockResolvedValueOnce(acknowledgment)
          .mockResolvedValueOnce({ ...acknowledgment, ...sameDay })
          .mockResolvedValueOnce({ ...acknowledgment, ...approved });
        const onPreviewEmail = vi.fn();
        const onSendEmails = vi.fn();
        const props = { userId: 41, onSaveCustomization, onPreviewEmail, onSendEmails };
        const view = renderWizard({
          ...props,
          get allBookings() {
            return savedBookings.current;
          },
          set allBookings(bookings) {
            savedBookings.current = bookings;
          },
        });
        const hint = page.getByTestId('additional-hint-textarea-booking-1');
        const picker = page.getByTestId('timeslot-overwrite-input-booking-1');
        const dialog = page.getByRole('dialog');
        const recipient = page.getByRole('checkbox', {
          name: 'Auswählen: Max Mustermann',
          exact: true,
        });
        await recipient.click();
        await nextButton().click();

        // Act
        await completeInput(hint, savedHint.additional_hint_text);
        await vi.advanceTimersByTimeAsync(immediateSave_ms);

        // Assert
        await expect.element(page.getByTestId('autosave-success')).toBeVisible();

        // Act
        await completeInput(picker, sameDayInput);
        await vi.advanceTimersByTimeAsync(immediateSave_ms);

        // Assert
        await expect.element(picker).toBeEnabled();
        await expect.element(picker).not.toHaveAttribute('readonly');
        await expect.element(dialog).not.toBeInTheDocument();
        const initialCalls = [
          [booking.documentId, savedHint],
          [booking.documentId, sameDay],
        ];
        expect(onSaveCustomization.mock.calls).toEqual(initialCalls);
        const beforeException = structuredClone(savedBookings.current);
        expect(beforeException[0].confirmation).toEqual({ ...original, ...savedHint, ...sameDay });

        // Act
        await completeInput(picker, input);

        // Assert
        expect(dialog.elements()).toHaveLength(1);
        if (overlap) {
          await expect.element(dialog).toHaveTextContent('Zeitkonflikt im Team Current team');
          await expect.element(dialog).toHaveTextContent('Linus Charlie');
          await expect.element(dialog).toHaveTextContent('Dauer des ursprünglichen Zeitslots');
          await expect.element(dialog).not.toHaveTextContent('Teamtag');
        } else {
          await expect.element(dialog).toHaveTextContent('Teamtag 05.12.2030');
          await expect.element(dialog).toHaveTextContent('Die Teamzugehörigkeit bleibt erhalten.');
        }
        await expect.element(dialog).not.toHaveTextContent('als gesendet markiert');

        // Act
        await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
        await vi.advanceTimersByTimeAsync(immediateSave_ms);

        // Assert
        await expect.element(picker).toHaveValue(sameDayInput);
        expect(savedBookings.current).toEqual(beforeException);
        expect(onSaveCustomization.mock.calls).toEqual(initialCalls);
        expect(
          Object.fromEntries(
            Object.entries(localStorage).filter(([key]) =>
              key.startsWith('kjg:admin-customization:'),
            ),
          ),
        ).toEqual({ [draftOwnerKey]: '41' });

        // Act
        await completeInput(picker, input);
        await dialog.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
        await vi.advanceTimersByTimeAsync(immediateSave_ms);

        // Assert
        await expect.element(picker).toBeEnabled();
        await expect.element(picker).not.toHaveAttribute('readonly');
        await expect.element(dialog).not.toBeInTheDocument();
        await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
        expect(savedBookings.current[0].confirmation).toEqual({
          ...original,
          ...approved,
          ...savedHint,
        });

        // Act
        await view.unmount();
        const reloaded = structuredClone(savedBookings.current);
        renderWizard({ ...props, allBookings: reloaded });
        await recipient.click();
        await nextButton().click();
        await vi.advanceTimersByTimeAsync(immediateSave_ms);

        // Assert
        await expect.element(hint).toHaveValue(savedHint.additional_hint_text);
        await expect.element(picker).toHaveValue(input || standardInput);
        expect(onSaveCustomization.mock.calls).toEqual([
          ...initialCalls,
          [booking.documentId, approved],
        ]);
        expect(onPreviewEmail).not.toHaveBeenCalled();
        expect(onSendEmails).not.toHaveBeenCalled();
      } finally {
        await cdp().send('Emulation.setTimezoneOverride', { timezoneId: '' });
      }
    },
  );

  it.each(schedulingReviewCases)(
    'Customize_SchedulingException($warning,$scenario)_Expect_CancelUnchangedThenApprovalRetainsMembership',
    async ({ input, value, overlap, dayMismatch }) => {
      // Arrange
      autosaveClock();
      const team = dayMismatch
        ? teamDay
        : { ...teamDay, date: value ? '2024-12-07' : '2024-12-05' };
      const inventory = teamBookings(value, team);
      const booking = inventory[0];
      const savedBookings = fromStore(writable(overlap ? inventory : [booking]));
      const appointmentPatch = { assigned_time_slot_overwrite: value };
      const beforeException = structuredClone(booking.confirmation!);
      const onSaveCustomization = vi.fn().mockResolvedValue({
        ...customizationAck(appointmentPatch),
        assigned_team: team,
      });
      const onPreviewEmail = vi.fn();
      const onSendEmails = vi.fn();
      renderWizard({
        get allBookings() {
          return savedBookings.current;
        },
        set allBookings(value) {
          savedBookings.current = value;
        },
        onSaveCustomization,
        onPreviewEmail,
        onSendEmails,
      });
      await selectBookings([0]);
      await nextButton().click();
      const picker = page.getByTestId('timeslot-overwrite-input-booking-1');
      const dialog = page.getByRole('dialog', { name: 'Bestätigung erforderlich' });

      // Act
      await completeInput(picker, input);

      // Assert
      expect(page.getByRole('dialog').elements()).toHaveLength(1);
      if (dayMismatch) {
        await expect.element(dialog).toHaveTextContent(`Teamtag 06.12.2024 (${team.name})`);
        await expect.element(dialog).toHaveTextContent('Die Teamzugehörigkeit bleibt erhalten.');
      } else await expect.element(dialog).not.toHaveTextContent('Teamtag');
      if (overlap) {
        await expect.element(dialog).toHaveTextContent(`Zeitkonflikt im Team ${team.name}`);
        await expect.element(dialog).toHaveTextContent('Lisa Müller');
        await expect.element(dialog).toHaveTextContent('Dauer des ursprünglichen Zeitslots');
        await expect.element(dialog).toHaveTextContent('Fahrtzeiten, Verfügbarkeit und Pausen');
      } else await expect.element(dialog).not.toHaveTextContent('Zeitkonflikt');
      await expect
        .element(page.getByRole('dialog'))
        .not.toHaveTextContent('Bestätigung als gesendet markiert');
      await expect.element(picker).toHaveValue('2024-12-06T19:30');
      expect(onSaveCustomization).not.toHaveBeenCalled();
      expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();

      // Act
      await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      await expect.element(picker).toHaveValue('2024-12-06T19:30');
      expect(savedBookings.current[0].confirmation).toEqual(beforeException);
      expect(onSaveCustomization).not.toHaveBeenCalled();
      expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
      expect(unloadPrevented()).toBe(false);

      // Act
      await completeInput(picker, input);
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', appointmentPatch);
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expect.element(picker).toBeEnabled();
      await expect.element(dialog).not.toBeInTheDocument();
      await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
      expect(savedBookings.current[0].confirmation).toEqual({
        ...beforeException,
        ...appointmentPatch,
      });
      expect(onPreviewEmail).not.toHaveBeenCalled();
      expect(onSendEmails).not.toHaveBeenCalled();
      expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
    },
  );

  it('Customize_SentDayAndOverlapException_Expect_OneDialogWithAllWarningsAndCancelBeforeApproval', async () => {
    // Arrange
    autosaveClock();
    const onSaveCustomization = vi.fn().mockResolvedValue({
      ...customizationAck({ assigned_time_slot_overwrite: newerAppointment }),
      assigned_team: teamDay,
    });
    const view = renderWizard({ onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();
    const inventory = teamBookings(newerAppointment, teamDay);
    const booking = inventory[0];
    booking.confirmation!.confirmation_sent = true;
    await view.rerender({ allBookings: inventory });
    const original = structuredClone(booking.confirmation);
    const picker = page.getByTestId('timeslot-overwrite-input-booking-1');

    // Act
    await completeInput(picker, '2024-12-07T20:15');

    // Assert
    const dialog = page.getByRole('dialog', { name: 'Bestätigung erforderlich' });
    expect(page.getByRole('dialog').elements()).toHaveLength(1);
    await expect.element(dialog).toHaveTextContent(`Teamtag 06.12.2024 (${teamDay.name})`);
    await expect.element(dialog).toHaveTextContent('Die Teamzugehörigkeit bleibt erhalten.');
    await expect.element(dialog).toHaveTextContent('Bestätigung als gesendet markiert');
    await expect.element(dialog).toHaveTextContent('wird der Versandstatus zurückgesetzt');
    await expect.element(dialog).toHaveTextContent('Zeitkonflikt im Team');
    expect(onSaveCustomization).not.toHaveBeenCalled();

    // Act
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(booking.confirmation).toEqual(original);
    expect(onSaveCustomization).not.toHaveBeenCalled();
    expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
    await expect.element(picker).toHaveValue('2024-12-06T19:30');

    // Act
    await completeInput(picker, '2024-12-07T20:15');
    await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      assigned_time_slot_overwrite: newerAppointment,
    });
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  });

  it('Customize_SentTeamDayException_Expect_CancelWithoutSaveAndAcknowledgmentDropsOnlySentWarning', async () => {
    // Arrange
    autosaveClock();
    const [booking] = teamBookings(newerAppointment, teamDay);
    booking.confirmation!.additional_hint_text = 'Keep this hint';
    const savedBookings = fromStore(writable([booking]));
    const acknowledgment = {
      ...customizationAck({
        assigned_time_slot_overwrite: newerAppointment,
        additional_hint_text: 'Keep this hint',
      }),
      assigned_team: teamDay,
    };
    const write = deferred<SavedCustomization>();
    const onSaveCustomization = vi.fn().mockReturnValue(write.promise);
    const onSendEmails = vi.fn().mockResolvedValue(successfulResults);
    renderWizard({
      get allBookings() {
        return savedBookings.current;
      },
      set allBookings(value) {
        savedBookings.current = value;
      },
      onSaveCustomization,
      onSendEmails,
    });
    await openConfirmation([0]);
    await confirmSend();
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
      .toBeVisible();
    const sentConfirmation = structuredClone(savedBookings.current[0].confirmation);
    expect(sentConfirmation?.confirmation_sent).toBe(true);
    await progressStep('Anpassungen').click();
    const picker = page.getByTestId('timeslot-overwrite-input-booking-1');
    const dialog = page.getByRole('dialog');
    const cancel = page.getByRole('button', { name: 'Abbrechen', exact: true });

    // Act
    await completeInput(picker, '2024-12-07T20:15');

    // Assert
    expect(dialog.elements()).toHaveLength(1);
    await expect.element(dialog).toHaveTextContent('Teamtag 06.12.2024');
    await expect.element(dialog).toHaveTextContent('Die Teamzugehörigkeit bleibt erhalten.');
    await expect.element(dialog).toHaveTextContent('als gesendet markiert');
    await expect
      .element(dialog)
      .toHaveTextContent('Die Familie benötigt eine aktualisierte Bestätigung.');

    // Act
    await cancel.click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    await expect.element(picker).toHaveValue('2024-12-06T19:30');
    expect(savedBookings.current[0].confirmation).toEqual(sentConfirmation);
    expect(onSaveCustomization).not.toHaveBeenCalled();

    // Act
    await completeInput(picker, '2024-12-07T20:15');
    await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      assigned_time_slot_overwrite: newerAppointment,
    });
    await expect.element(picker).toBeDisabled();
    expect(savedBookings.current[0].confirmation).toEqual(sentConfirmation);

    // Act
    write.resolve(acknowledgment);

    // Assert
    await expect.element(picker).toBeEnabled();
    await expect.element(dialog).not.toBeInTheDocument();
    const savedConfirmation = {
      ...sentConfirmation,
      confirmation_sent: false,
      assigned_time_slot_overwrite: newerAppointment,
    };
    expect(savedBookings.current[0].confirmation).toEqual(savedConfirmation);

    // Act
    await completeInput(picker, '2024-12-08T20:15');

    // Assert
    expect(dialog.elements()).toHaveLength(1);
    await expect.element(dialog).toHaveTextContent('Teamtag 06.12.2024');
    await expect.element(dialog).not.toHaveTextContent('als gesendet markiert');

    // Act
    await cancel.click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(savedBookings.current[0].confirmation).toEqual(savedConfirmation);
    expect(onSaveCustomization).toHaveBeenCalledTimes(1);
    expect(onSendEmails).toHaveBeenCalledExactlyOnceWith(['booking-1'], {}, mailTimeZone);
  });

  it.each(schedulingReviewCases)(
    'DraftRecovery_SchedulingException($warning,$scenario)_Expect_ExplicitReviewAndNoReplayThroughIndependentHintOrBackupRetry',
    async ({ input, value, overlap, dayMismatch }) => {
      // Arrange
      autosaveClock();
      const configuredMailZone = 'Asia/Tokyo';
      setBrowserTimeZone(mailTimeZone);
      const deferredField = { value, version: 'team-day-review' };
      const key = seedDraft(1, 'booking-1', {
        assigned_time_slot_overwrite: deferredField,
        additional_hint_text: { value: 'Recovered hint', version: 'safe-hint' },
      });
      const team = dayMismatch
        ? teamDay
        : { ...teamDay, date: value ? '2024-12-07' : '2024-12-05' };
      const inventory = teamBookings(value, team);
      const booking = inventory[0];
      const original = structuredClone(booking.confirmation!);
      const savedBookings = fromStore(writable(overlap ? inventory : [booking]));
      const restoredParts = Object.fromEntries(
        new Intl.DateTimeFormat('sv-SE', {
          numberingSystem: 'latn',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        })
          .formatToParts(new Date(booking.confirmation!.assigned_time_slot!.start))
          .map(({ type, value }) => [type, value]),
      );
      const restoredSlot = `${restoredParts.year}-${restoredParts.month}-${restoredParts.day}T${restoredParts.hour}:${restoredParts.minute}`;
      const acknowledgment = {
        ...customizationAck({
          assigned_time_slot_overwrite: appointment,
          additional_hint_text: 'Recovered hint',
        }),
        assigned_team: team,
      };
      const onSaveCustomization = vi
        .fn()
        .mockResolvedValueOnce(acknowledgment)
        .mockResolvedValueOnce({ ...acknowledgment, additional_hint_text: 'Independent hint' })
        .mockResolvedValueOnce({
          ...acknowledgment,
          assigned_time_slot_overwrite: value,
          additional_hint_text: 'Independent hint',
        });
      const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
      const onSendEmails = vi.fn();
      const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
        throw new Error('Storage temporarily unavailable');
      });
      renderWizard({
        get allBookings() {
          return savedBookings.current;
        },
        set allBookings(value) {
          savedBookings.current = value;
        },
        mailTimeZone: configuredMailZone,
        onSaveCustomization,
        onPreviewEmail,
        onSendEmails,
      });
      await expect.element(page.getByRole('alert')).toHaveTextContent('Entwurfssicherung');
      read.mockRestore();

      // Act
      await page
        .getByRole('button', { name: 'Entwurfssicherung erneut versuchen', exact: true })
        .click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      await selectBookings([0]);
      await nextButton().click();

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
        additional_hint_text: 'Recovered hint',
      });
      await expect.element(page.getByTestId('timeslot-overwrite-input-booking-1')).toBeDisabled();
      await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toBeEnabled();
      await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      expect(savedBookings.current[0].confirmation).toEqual({
        ...original,
        additional_hint_text: 'Recovered hint',
      });
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual({
        schema: 1,
        userId: 1,
        bookingId: 'booking-1',
        fields: { assigned_time_slot_overwrite: deferredField },
      });
      const split = localStorage.getItem(key);

      // Act
      await completeInput(
        page.getByTestId('additional-hint-textarea-booking-1'),
        'Independent hint',
      );
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      await nextButton().click();

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledTimes(2);
      expect(onSaveCustomization).toHaveBeenLastCalledWith('booking-1', {
        additional_hint_text: 'Independent hint',
      });
      expect(onPreviewEmail).not.toHaveBeenCalled();
      expect(onSendEmails).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(true);
      expect(JSON.parse(localStorage.getItem(key)!).fields).toEqual({
        assigned_time_slot_overwrite: deferredField,
      });
      const recover = page.getByRole('button', {
        name: 'Entwurf wiederherstellen für Max Mustermann',
        exact: true,
      });

      // Act
      await recover.click();

      // Assert
      const dialog = page.getByRole('dialog');
      expect(dialog.elements()).toHaveLength(1);
      if (dayMismatch) {
        await expect.element(dialog).toHaveTextContent('Teamtag 06.12.2024');
        await expect.element(dialog).toHaveTextContent('Die Teamzugehörigkeit bleibt erhalten.');
      } else await expect.element(dialog).not.toHaveTextContent('Teamtag');
      if (overlap) {
        await expect.element(dialog).toHaveTextContent(`Zeitkonflikt im Team ${team.name}`);
        await expect.element(dialog).toHaveTextContent('Lisa Müller');
        await expect.element(dialog).toHaveTextContent('Fahrtzeiten, Verfügbarkeit und Pausen');
      } else await expect.element(dialog).not.toHaveTextContent('Zeitkonflikt');
      await expect
        .element(page.getByRole('dialog'))
        .not.toHaveTextContent('Bestätigung als gesendet markiert');

      // Act
      await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      await nextButton().click();

      // Assert
      await expect
        .element(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' }))
        .toBeVisible();
      await expect.element(recover).toBeVisible();
      expect(onSaveCustomization).toHaveBeenCalledTimes(2);
      expect(onPreviewEmail).not.toHaveBeenCalled();
      expect(onSendEmails).not.toHaveBeenCalled();
      expect(localStorage.getItem(key)).toBe(split);
      expect(savedBookings.current[0].confirmation).toEqual({
        ...original,
        additional_hint_text: 'Independent hint',
      });

      // Act
      await recover.click();
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      const picker = page.getByTestId('timeslot-overwrite-input-booking-1');
      await expect.element(picker).toBeEnabled();
      await expect.element(picker).toHaveValue(input || restoredSlot);
      await expect.element(recover).not.toBeInTheDocument();
      const saved = {
        ...original,
        assigned_time_slot_overwrite: value,
        additional_hint_text: 'Independent hint',
      };
      expect(savedBookings.current[0].confirmation).toEqual(saved);

      // Act
      await nextButton().click();

      // Assert
      expect(onSaveCustomization).toHaveBeenNthCalledWith(3, 'booking-1', {
        assigned_time_slot_overwrite: value,
      });
      expect(onSaveCustomization).toHaveBeenCalledTimes(3);
      await expect.element(page.getByTestId('email-preview')).toBeVisible();
      expect(onPreviewEmail).toHaveBeenCalledExactlyOnceWith(
        'booking-1',
        {},
        configuredMailZone,
        expect.any(AbortSignal),
      );
      expect(savedBookings.current[0].confirmation).toEqual(saved);
      expect(onSendEmails).not.toHaveBeenCalled();
      expect(localStorage.getItem(draftOwnerKey)).toBe('1');
      expect(localStorage.getItem(key)).toBeNull();
      expect(unloadPrevented()).toBe(false);
    },
  );

  it('DraftRecovery_TeamDayMetadataDrift_Expect_BackupRetryRetainsDeferredAppointmentUntilExplicitCurrentReview', async () => {
    // Arrange
    autosaveClock();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const deferredField = { value: newerAppointment, version: 'deferred-day-exception' };
    const key = seedDraft(1, 'booking-1', {
      assigned_time_slot_overwrite: deferredField,
      additional_hint_text: { value: 'Membership refresh', version: 'safe-hint' },
    });
    const booking = structuredClone(mockBookings[0]);
    booking.confirmation!.assigned_team = teamDay;
    booking.confirmation!.assigned_time_slot_overwrite = appointment;
    const acknowledgment = {
      ...customizationAck({
        assigned_time_slot_overwrite: appointment,
        additional_hint_text: 'Membership refresh',
      }),
      assigned_team: { ...teamDay, documentId: 'team-current', date: '2024-12-07' },
    };
    const onSaveCustomization = vi
      .fn()
      .mockResolvedValueOnce(acknowledgment)
      .mockResolvedValueOnce({ ...acknowledgment, additional_hint_text: 'Independent hint' })
      .mockResolvedValueOnce({
        ...acknowledgment,
        additional_hint_text: 'Independent hint',
        assigned_time_slot_overwrite: newerAppointment,
      });
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    renderWizard({
      allBookings: [booking],
      onSaveCustomization,
      onPreviewEmail,
    });
    await selectBookings([0]);
    await nextButton().click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await expect
      .element(page.getByTestId('additional-hint-textarea-booking-1'))
      .toHaveValue('Membership refresh');
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage temporarily unavailable');
    });
    await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Independent hint');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await expect.element(page.getByRole('alert')).toHaveTextContent('Entwurfssicherung');
    write.mockRestore();

    // Act
    await page
      .getByRole('button', { name: 'Entwurfssicherung erneut versuchen', exact: true })
      .click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await nextButton().click();

    // Assert
    expect(onSaveCustomization.mock.calls).toEqual([
      ['booking-1', { additional_hint_text: 'Membership refresh' }],
      ['booking-1', { additional_hint_text: 'Independent hint' }],
    ]);
    expect(onPreviewEmail).not.toHaveBeenCalled();
    await expect.element(page.getByTestId('timeslot-overwrite-input-booking-1')).toBeDisabled();
    expect(JSON.parse(localStorage.getItem(key)!).fields).toEqual({
      assigned_time_slot_overwrite: deferredField,
    });
    expect(unloadPrevented()).toBe(true);

    // Act
    await page
      .getByRole('button', { name: 'Entwurf wiederherstellen für Max Mustermann', exact: true })
      .click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await nextButton().click();

    // Assert
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    expect(onSaveCustomization).toHaveBeenNthCalledWith(3, 'booking-1', {
      assigned_time_slot_overwrite: newerAppointment,
    });
    await expect.element(page.getByTestId('email-preview')).toBeVisible();
    expect(localStorage.getItem(key)).toBeNull();
    expect(unloadPrevented()).toBe(false);
  });

  it.each(
    [
      { initialDate: '2024-12-07', acknowledgedDate: '2024-12-06', requiresApproval: true },
      { initialDate: '2024-12-06', acknowledgedDate: '2024-12-07', requiresApproval: false },
    ].flatMap((review) => ['team-day', 'overlap'].map((warning) => ({ ...review, warning }))),
  )(
    'Autosave_SchedulingRetry($warning,$requiresApproval)_Expect_CurrentAcknowledgedMembershipControlsApproval',
    async ({ initialDate, acknowledgedDate, requiresApproval, warning }) => {
      // Arrange
      autosaveClock();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const overlap = warning === 'overlap';
      const initialTeam = { ...teamDay, date: overlap ? '2024-12-07' : initialDate };
      const currentTeam = {
        ...teamDay,
        documentId: 'team-current',
        date: overlap ? '2024-12-07' : acknowledgedDate,
      };
      const inventory = teamBookings(newerAppointment, initialTeam);
      const booking = inventory[0];
      inventory[1].confirmation!.assigned_team = requiresApproval ? currentTeam : initialTeam;
      const acknowledgment = {
        ...customizationAck({
          assigned_time_slot_overwrite: appointment,
          additional_hint_text: 'Current membership',
        }),
        assigned_team: currentTeam,
      };
      const onSaveCustomization = vi
        .fn()
        .mockRejectedValueOnce(new Error('Appointment failed'))
        .mockResolvedValueOnce(acknowledgment)
        .mockResolvedValueOnce({
          ...acknowledgment,
          assigned_time_slot_overwrite: newerAppointment,
        });
      renderWizard({
        allBookings: overlap ? inventory : [booking],
        onSaveCustomization,
      });
      await selectBookings([0]);
      await nextButton().click();
      await completeInput(
        page.getByTestId('timeslot-overwrite-input-booking-1'),
        '2024-12-07T20:15',
      );
      if (!requiresApproval)
        await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      const key = draftKey(1, 'booking-1');
      const failedField = JSON.parse(localStorage.getItem(key)!).fields
        .assigned_time_slot_overwrite;
      await completeInput(
        page.getByTestId('additional-hint-textarea-booking-1'),
        'Current membership',
      );
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Act
      await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

      // Assert
      if (requiresApproval) {
        await expect
          .element(page.getByRole('dialog'))
          .toHaveTextContent(overlap ? 'Zeitkonflikt im Team' : 'Teamtag 06.12.2024');
        expect(onSaveCustomization).toHaveBeenCalledTimes(2);
        expect(JSON.parse(localStorage.getItem(key)!).fields.assigned_time_slot_overwrite).toEqual(
          failedField,
        );

        // Act
        await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
        await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
        await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      } else {
        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      }
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization.mock.calls).toEqual([
        ['booking-1', { assigned_time_slot_overwrite: newerAppointment }],
        ['booking-1', { additional_hint_text: 'Current membership' }],
        ['booking-1', { assigned_time_slot_overwrite: newerAppointment }],
      ]);
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      expect(localStorage.getItem(key)).toBeNull();
    },
  );

  it.each([
    'self-only',
    'nonconflict',
    'touching',
    'different-team',
    'hint-existing-conflict',
    'unchanged-appointment',
    'unchanged-null',
  ])('Customize_NoNewSchedulingException(%s)_Expect_NoOverlapApproval', async (scenario) => {
    // Arrange
    autosaveClock();
    const inventory = teamBookings(newerAppointment, { ...teamDay, date: '2024-12-07' });
    const booking = inventory[0];
    if (scenario === 'self-only')
      booking.confirmation!.assigned_time_slot_overwrite = new Date(
        2024,
        11,
        7,
        20,
        0,
      ).toISOString();
    if (scenario === 'nonconflict' || scenario === 'touching') {
      const other = new Date(newerAppointment);
      const offset_min = scenario === 'touching' ? 30 : 60;
      other.setMinutes(other.getMinutes() + offset_min);
      inventory[1].confirmation!.assigned_time_slot_overwrite = other.toISOString();
    }
    if (scenario === 'different-team')
      inventory[1].confirmation!.assigned_team = { ...teamDay, documentId: 'other-team' };
    const hint = scenario === 'hint-existing-conflict';
    const unchanged = scenario.startsWith('unchanged-');
    if (hint || unchanged) booking.confirmation!.assigned_time_slot_overwrite = newerAppointment;
    if (scenario === 'unchanged-null') {
      booking.confirmation!.assigned_time_slot_overwrite = null;
      inventory[1].confirmation!.assigned_time_slot_overwrite =
        booking.confirmation!.assigned_time_slot!.start;
    }
    const onSaveCustomization = vi.fn().mockResolvedValue({
      ...customizationAck(
        hint
          ? { additional_hint_text: 'Independent hint' }
          : { assigned_time_slot_overwrite: newerAppointment },
      ),
      assigned_team: booking.confirmation!.assigned_team,
    });
    renderWizard({
      allBookings: scenario === 'self-only' ? [booking] : inventory,
      onSaveCustomization,
    });
    await selectBookings([0]);
    await nextButton().click();

    // Act
    await completeInput(
      page.getByTestId(
        hint ? 'additional-hint-textarea-booking-1' : 'timeslot-overwrite-input-booking-1',
      ),
      hint ? 'Independent hint' : scenario === 'unchanged-null' ? '' : '2024-12-07T20:15',
    );
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    if (unchanged) expect(onSaveCustomization).not.toHaveBeenCalled();
    else
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith(
        'booking-1',
        hint
          ? { additional_hint_text: 'Independent hint' }
          : { assigned_time_slot_overwrite: newerAppointment },
      );
    expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
    expect(unloadPrevented()).toBe(false);
  });

  it.each([null, newerAppointment])(
    'DraftRecovery_UnchangedConflictingAppointment(%s)_Expect_NoOverlapApprovalOrDeferredHint',
    async (value) => {
      // Arrange
      autosaveClock();
      const team = { ...teamDay, date: value ? '2024-12-07' : '2024-12-05' };
      const inventory = teamBookings(value, team);
      inventory[0].confirmation!.assigned_time_slot_overwrite = value;
      const key = seedDraft(1, 'booking-1', {
        assigned_time_slot_overwrite: { value, version: 'unchanged-conflicting-appointment' },
        additional_hint_text: { value: 'Recovered hint', version: 'safe-hint' },
      });
      const onSaveCustomization = vi.fn().mockResolvedValue({
        ...customizationAck({
          assigned_time_slot_overwrite: value,
          additional_hint_text: 'Recovered hint',
        }),
        assigned_team: team,
      });

      // Act
      renderWizard({
        allBookings: inventory,
        onSaveCustomization,
      });
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
        assigned_time_slot_overwrite: value,
        additional_hint_text: 'Recovered hint',
      });
      await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      await expect
        .element(page.getByRole('button', { name: 'Entwurf wiederherstellen für Max Mustermann' }))
        .not.toBeInTheDocument();
      expect(localStorage.getItem(key)).toBeNull();
    },
  );

  it.each([
    { scenario: 'no-team-cross-day', team: null, edit: customizationCases[1] },
    {
      scenario: 'same-team-day-different-mail-zone',
      team: { ...teamDay, date: '2024-12-07' },
      edit: customizationCases[1],
    },
    { scenario: 'hint-with-existing-day-mismatch', team: teamDay, edit: customizationCases[0] },
  ])(
    'Customize_TeamDayUnaffected($scenario)_Expect_ImmediatePatchWithoutGenericDayOrMailZoneApproval',
    async ({ team, edit }) => {
      // Arrange
      autosaveClock();
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.assigned_team = team;
      const onSaveCustomization = vi.fn().mockResolvedValue({
        ...customizationAck({ [edit.field]: edit.saved }),
        assigned_team: team,
      });
      renderWizard({
        allBookings: [booking],
        mailTimeZone: 'Pacific/Auckland',
        onSaveCustomization,
      });
      await selectBookings([0]);
      await nextButton().click();

      // Act
      await completeInput(page.getByTestId(edit.testId), edit.value);
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
        [edit.field]: edit.saved,
      });
    },
  );

  it.each(customizationCases)(
    'Autosave_Membership($field)_Expect_ParentReceivesAuthoritativeMembershipAlongsideCustomization',
    async ({ testId, value, field, saved }) => {
      // Arrange
      autosaveClock();
      const team = { documentId: 'team-current', name: 'Current team', date: '2024-12-07' };
      const bookings = structuredClone(mockBookings);
      bookings[0].confirmation!.assigned_team = { ...team, documentId: 'team-previous' };
      const savedBookings = fromStore(writable(bookings));
      const acknowledgment = { ...customizationAck({ [field]: saved }), assigned_team: team };
      const onSaveCustomization = vi.fn().mockResolvedValue(acknowledgment);
      renderWizard({
        get allBookings() {
          return savedBookings.current;
        },
        set allBookings(value) {
          savedBookings.current = value;
        },
        onSaveCustomization,
      });
      await selectBookings([0]);
      await nextButton().click();

      // Act
      await completeInput(page.getByTestId(testId), value);
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', { [field]: saved });
      await vi.waitFor(() =>
        expect(savedBookings.current[0].confirmation).toMatchObject({
          assigned_team: team,
          assigned_time_slot: acknowledgment.assigned_time_slot,
          assigned_time_slot_overwrite: acknowledgment.assigned_time_slot_overwrite,
          additional_hint_text: acknowledgment.additional_hint_text,
        }),
      );
    },
  );

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(draftOwnerKey, '1');
  });

  it.each(customizationCases)(
    "Customize_UnfinishedThenCompleted($field,'change-then-blur')_Expect_NoTypingWritesAndOneImmediatePatch",
    async ({ testId, value, field, saved }) => {
      // Arrange
      autosaveClock();
      const write = deferred<SavedCustomization>();
      const onSaveCustomization = vi.fn().mockReturnValue(write.promise);
      renderWizard({ onSaveCustomization });
      await selectBookings([0]);
      await nextButton().click();
      const input = page.getByTestId(testId);
      const element = input.element() as HTMLInputElement;

      // Act
      element.value = value;
      element.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      expect(onSaveCustomization).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(true);
      expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();

      // Act
      element.dispatchEvent(new Event('change', { bubbles: true }));
      element.dispatchEvent(new FocusEvent('blur'));
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', { [field]: saved });
      await expect.element(input).toBeDisabled();
      write.resolve(customizationAck({ [field]: saved }));
      await expect.element(input).toBeEnabled();
      expect(unloadPrevented()).toBe(false);
    },
  );

  it.each([
    { firstEdit: customizationCases[0], unfinishedEdit: customizationCases[1], clearsSlot: false },
    { firstEdit: customizationCases[1], unfinishedEdit: customizationCases[0], clearsSlot: false },
    { firstEdit: customizationCases[0], unfinishedEdit: customizationCases[1], clearsSlot: true },
  ])(
    'Autosave_UnfinishedSibling($firstEdit.field,clearsSlot=$clearsSlot)_Expect_AcknowledgmentPreservesRawInputAndPreviewBarrier',
    async ({ firstEdit, unfinishedEdit, clearsSlot }) => {
      // Arrange
      autosaveClock();
      const write = deferred<SavedCustomization>();
      const onSaveCustomization = vi.fn().mockReturnValue(write.promise);
      const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
      const { store } = renderWizard({ onSaveCustomization, onPreviewEmail });
      await selectBookings([0]);
      await nextButton().click();
      const savedInput = page.getByTestId(firstEdit.testId);
      const unfinishedInput = page.getByTestId(unfinishedEdit.testId);
      await completeInput(savedInput, firstEdit.value);
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Act
      const element = unfinishedInput.element() as HTMLInputElement | HTMLTextAreaElement;
      if (clearsSlot) {
        element.focus();
        expect(document.activeElement).toBe(element);
      }
      element.value = unfinishedEdit.value;
      element.dispatchEvent(new Event('input', { bubbles: true }));
      write.resolve({
        ...customizationAck({ [firstEdit.field]: firstEdit.saved }),
        assigned_time_slot: clearsSlot ? null : mockBookings[0].confirmation!.assigned_time_slot!,
      });
      await expect.element(savedInput).toBeEnabled();
      if (clearsSlot) {
        await expect.element(unfinishedInput).toBeDisabled();
        await expect.element(unfinishedInput).toHaveValue(unfinishedEdit.value);
        element.dispatchEvent(new FocusEvent('blur'));
        await vi.advanceTimersByTimeAsync(immediateSave_ms);
      }
      await nextButton().click();

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
        [firstEdit.field]: firstEdit.saved,
      });
      expect(onPreviewEmail).not.toHaveBeenCalled();
      const guidance = page.getByRole('status').filter({
        hasText: 'Die Vorschau ist erst verfügbar, wenn die Änderungen gespeichert sind.',
      });
      await expect
        .element(guidance)
        .toHaveTextContent(
          'Prüfe die markierten Felder oder stelle die gespeicherten Werte wieder her.',
        );
      await expect.element(unfinishedInput).toHaveValue(unfinishedEdit.value);
      if (clearsSlot) await expect.element(unfinishedInput).toBeDisabled();
      else await expect.element(unfinishedInput).toBeEnabled();
      await expect.element(page.getByText('Nicht gespeichert', { exact: true })).toBeVisible();
      expect(store.getCustomization('booking-1')).toEqual({});
      expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
      expect(unloadPrevented()).toBe(true);

      // Act
      await page
        .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
        .click();
      await expect.element(savedInput).toHaveValue(firstEdit.value);
      await nextButton().click();

      // Assert
      await expect.element(page.getByTestId('email-preview')).toBeVisible();
      await expect.element(guidance).not.toBeInTheDocument();
      expect(onSaveCustomization).toHaveBeenCalledTimes(1);
      expect(unloadPrevented()).toBe(false);
    },
  );

  it.each(['', '2024-12-05T19:30'])(
    'Customize_RestoreOriginalMinute(%s)_Expect_NullPatchAndOriginalMinuteFallback',
    async (value) => {
      // Arrange
      autosaveClock();
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.assigned_time_slot!.start = new Date(
        2024,
        11,
        5,
        19,
        30,
        45,
        123,
      ).toISOString();
      booking.confirmation!.assigned_time_slot_overwrite = appointment;
      const onSaveCustomization = vi.fn().mockResolvedValue({
        ...customizationAck({ assigned_time_slot_overwrite: null }),
        assigned_time_slot: booking.confirmation!.assigned_time_slot!,
      });
      renderWizard({ allBookings: [booking], onSaveCustomization });
      await selectBookings([0]);
      await nextButton().click();
      const overwrite = page.getByTestId('timeslot-overwrite-input-booking-1');

      // Act
      await completeInput(overwrite, value);
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
        assigned_time_slot_overwrite: null,
      });
      await expect.element(overwrite).toHaveValue('2024-12-05T19:30');
      expect(unloadPrevented()).toBe(false);

      if (value === '') {
        // Act
        await completeInput(overwrite, '');
        await vi.advanceTimersByTimeAsync(immediateSave_ms);

        // Assert
        await expect.element(overwrite).toHaveValue('2024-12-05T19:30');
        expect(onSaveCustomization).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
      }
    },
  );

  it.each([null, appointment])(
    'Customize_SlotlessBooking(%s)_Expect_AppointmentDisabledAndIndependentHintCanSave',
    async (override) => {
      // Arrange
      autosaveClock();
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.assigned_time_slot = undefined;
      booking.confirmation!.assigned_time_slot_overwrite = override;
      const onSaveCustomization = vi.fn().mockResolvedValue({
        ...customizationAck({
          additional_hint_text: 'Slotless hint',
          assigned_time_slot_overwrite: override,
        }),
        assigned_time_slot: null,
      });
      const { store } = renderWizard({
        allBookings: [booking],
        onSaveCustomization,
      });
      store.selectAll(['booking-1']);
      await nextButton().click();

      // Act / Assert
      await expect.element(page.getByTestId('timeslot-overwrite-input-booking-1')).toBeDisabled();
      expect(onSaveCustomization).not.toHaveBeenCalled();

      // Act
      await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Slotless hint');
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
        additional_hint_text: 'Slotless hint',
      });
      await expect.element(page.getByTestId('timeslot-overwrite-input-booking-1')).toBeDisabled();
      expect(unloadPrevented()).toBe(false);
    },
  );

  it('Customize_UnchangedCompletion_Expect_NoDraftWriteOrSentApproval', async () => {
    // Arrange
    autosaveClock();
    const onSaveCustomization = vi.fn();
    const view = renderWizard({ onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();
    const booking = structuredClone(mockBookings[0]);
    booking.confirmation!.confirmation_sent = true;
    booking.confirmation!.assigned_time_slot_overwrite = appointment;
    booking.confirmation!.additional_hint_text = 'Saved hint';
    await view.rerender({ allBookings: [booking] });

    // Act
    await completeInput(page.getByTestId('timeslot-overwrite-input-booking-1'), '2024-12-06T19:30');
    await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Saved hint');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).not.toHaveBeenCalled();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
    expect(unloadPrevented()).toBe(false);
  });

  it.each([
    {
      scenario: 'reassigned',
      slot: {
        documentId: 'authoritative-slot',
        start: new Date(2024, 11, 8, 17, 45).toISOString(),
        end: new Date(2024, 11, 8, 18, 15).toISOString(),
      },
      displayed: '2024-12-08T17:45',
    },
    { scenario: 'unassigned', slot: null, displayed: '' },
  ])(
    'Autosave_AuthoritativeSlot($scenario)_Expect_FullConfirmationReplacementWithoutCleanupWrite',
    async ({ slot, displayed }) => {
      // Arrange
      autosaveClock();
      const booking = structuredClone(mockBookings[0]);
      const oldMinute = new Date(
        booking.confirmation!.assigned_time_slot!.start,
      ).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      booking.confirmation!.assigned_time_slot_overwrite = appointment;
      const original = structuredClone(booking);
      const onSaveCustomization = vi.fn().mockResolvedValue({
        ...customizationAck({
          additional_hint_text: 'Saved hint',
          assigned_time_slot_overwrite: null,
        }),
        assigned_time_slot: slot,
      });
      renderWizard({ allBookings: [booking], onSaveCustomization });
      await selectBookings([0]);
      await nextButton().click();

      // Act
      await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Saved hint');
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
        additional_hint_text: 'Saved hint',
      });
      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      await expect.element(input).toHaveValue(displayed);
      if (slot) {
        await expect.element(input).toBeEnabled();
        await expect
          .element(page.getByTestId('booking-timeslot-booking-1'))
          .toHaveTextContent('08.12.2024 17:45 - 18:15 Uhr');
      } else {
        await expect.element(input).toBeDisabled();
        await expect
          .element(page.getByTestId('booking-timeslot-booking-1'))
          .toHaveTextContent('Kein Zeitslot zugewiesen');
      }
      await expect
        .element(page.getByTestId('booking-timeslot-booking-1'))
        .not.toHaveTextContent(oldMinute);
      expect(booking).toEqual(original);
      expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
      expect(unloadPrevented()).toBe(false);
    },
  );

  it('Autosave_ReassignmentDuringWrite_Expect_UnfinishedHintAndIndependentBookingPreserved', async () => {
    // Arrange
    autosaveClock();
    const [booking, other] = mockBookings;
    const updatedSlot = {
      ...booking.confirmation!.assigned_time_slot!,
      documentId: 'updated-slot',
      start: new Date(2024, 11, 8, 17, 45).toISOString(),
      end: new Date(2024, 11, 8, 18, 15).toISOString(),
    };
    const appointmentPatch = { assigned_time_slot_overwrite: newerAppointment };
    const otherPatch = { additional_hint_text: 'Independent booking hint' };
    const hintPatch = { additional_hint_text: 'Unfinished hint' };
    const appointmentSaved = {
      ...customizationAck(appointmentPatch),
      assigned_time_slot: updatedSlot,
    };
    const write = deferred<SavedCustomization>();
    const onSaveCustomization = vi
      .fn()
      .mockReturnValueOnce(write.promise)
      .mockResolvedValueOnce({
        ...customizationAck(otherPatch),
        bookingId: other.documentId,
        documentId: other.confirmation!.documentId,
        assigned_time_slot: other.confirmation!.assigned_time_slot,
      })
      .mockResolvedValueOnce({ ...appointmentSaved, ...hintPatch });
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    const onSendEmails = vi.fn();
    renderWizard({ onSaveCustomization, onPreviewEmail, onSendEmails });
    await selectBookings([0, 1]);
    await nextButton().click();
    const appointmentInput = page.getByTestId('timeslot-overwrite-input-booking-1');
    const hint = page.getByTestId('additional-hint-textarea-booking-1');
    const otherHint = page.getByTestId('additional-hint-textarea-booking-2');
    const slot = page.getByTestId('booking-timeslot-booking-1');
    const originalSlot = slot.element().textContent;

    // Act
    await completeInput(appointmentInput, '2024-12-07T20:15');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    await expect.element(appointmentInput).toBeDisabled();
    await expect.element(hint).toBeEnabled();
    await expect.element(otherHint).toBeEnabled();

    // Act
    await completeInput(otherHint, otherPatch.additional_hint_text);
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await hint.fill(hintPatch.additional_hint_text);
    const unfinishedWait_ms = 2000;
    await vi.advanceTimersByTimeAsync(unfinishedWait_ms);

    // Assert
    expect(onSaveCustomization.mock.calls).toEqual([
      [booking.documentId, appointmentPatch],
      [other.documentId, otherPatch],
    ]);
    await expect.element(hint).toBeEnabled();
    expect(slot.element().textContent).toBe(originalSlot);

    // Act
    write.resolve(appointmentSaved);

    // Assert
    await expect.element(appointmentInput).toBeEnabled();
    await expect.element(appointmentInput).toHaveValue('2024-12-07T20:15');
    await expect.element(slot).toHaveTextContent('08.12.2024 17:45 - 18:15 Uhr');
    await expect.element(hint).toBeEnabled();
    await expect.element(hint).toHaveValue(hintPatch.additional_hint_text);
    await expect.element(page.getByTestId('customization-pending')).toBeVisible();
    await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
    expect(localStorage.getItem(draftKey(1, booking.documentId))).toBeNull();
    expect(localStorage.getItem(draftKey(1, other.documentId))).toBeNull();

    // Act
    await nextButton().click();

    // Assert
    await expect.element(page.getByTestId('email-preview')).toBeVisible();
    expect(onSaveCustomization).toHaveBeenNthCalledWith(3, booking.documentId, hintPatch);
    expect(onSaveCustomization).toHaveBeenCalledTimes(3);
    expect(onPreviewEmail).toHaveBeenCalledExactlyOnceWith(
      booking.documentId,
      {},
      mailTimeZone,
      expect.any(AbortSignal),
    );
    expect(onSendEmails).not.toHaveBeenCalled();
  });

  it.each(['', 'Friday evening'])(
    'DraftRecovery_InvalidAppointment(%s)_Expect_DeferredWithActionableFeedbackAndNeverReplayed',
    async (value) => {
      // Arrange
      autosaveClock();
      const key = seedDraft(1, 'booking-1', {
        assigned_time_slot_overwrite: { value, version: 'invalid' },
      });
      const stored = localStorage.getItem(key);
      const onSaveCustomization = vi.fn();
      const onPreviewEmail = vi.fn();
      renderWizard({ onSaveCustomization, onPreviewEmail });
      // Act
      await page
        .getByRole('button', { name: 'Entwurf wiederherstellen für Max Mustermann' })
        .click();
      await selectBookings([0]);
      await nextButton().click();
      await nextButton().click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      // Assert
      await expect.element(page.getByRole('alert')).toHaveTextContent(/Entwurf.*Termin.*entferne/i);
      await expect.element(page.getByTestId('timeslot-overwrite-input-booking-1')).toBeDisabled();
      expect(onSaveCustomization).not.toHaveBeenCalled();
      expect(onPreviewEmail).not.toHaveBeenCalled();
      expect(localStorage.getItem(key)).toBe(stored);
      expect(unloadPrevented()).toBe(true);
    },
  );

  it.each([null, newerAppointment])(
    'DraftRecovery_Appointment(%s)_Expect_ExactPatchWithoutReplayingOmittedHint',
    async (timestamp) => {
      // Arrange
      autosaveClock();
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.assigned_time_slot_overwrite = appointment;
      booking.confirmation!.additional_hint_text = 'Retained hint';
      seedDraft(1, 'booking-1', {
        assigned_time_slot_overwrite: { value: timestamp, version: 'recovered' },
      });
      const onSaveCustomization = vi.fn().mockResolvedValue(
        customizationAck({
          assigned_time_slot_overwrite: timestamp,
          additional_hint_text: 'Retained hint',
        }),
      );
      // Act
      renderWizard({ allBookings: [booking], onSaveCustomization });
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
        assigned_time_slot_overwrite: timestamp,
      });
    },
  );

  it.each([
    { scenario: 'invalid', value: 'Friday evening', slotless: false },
    { scenario: 'slotless-set', value: newerAppointment, slotless: true },
    { scenario: 'slotless-clear', value: null, slotless: true },
  ])(
    'DraftRecovery_DeferredAppointment($scenario)_Expect_OnlySafeSiblingRecoversAndSelectedPreviewStaysBlocked',
    async ({ value, slotless }) => {
      // Arrange
      autosaveClock();
      const deferredField = { value, version: 'deferred-appointment' };
      const key = seedDraft(1, 'booking-1', {
        assigned_time_slot_overwrite: deferredField,
        additional_hint_text: { value: 'Recovered safe hint', version: 'safe-hint' },
      });
      const booking = structuredClone(mockBookings[0]);
      if (slotless) booking.confirmation!.assigned_time_slot = undefined;
      const acknowledgment = {
        ...customizationAck({ additional_hint_text: 'Recovered safe hint' }),
        assigned_time_slot: booking.confirmation!.assigned_time_slot ?? null,
      };
      const onSaveCustomization = vi
        .fn()
        .mockResolvedValueOnce(acknowledgment)
        .mockResolvedValueOnce({
          ...acknowledgment,
          additional_hint_text: 'Fresh independent hint',
        });
      const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
      const { store } = renderWizard({
        allBookings: [booking],
        onSaveCustomization,
        onPreviewEmail,
      });
      store.selectAll(['booking-1']);
      await nextButton().click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
        additional_hint_text: 'Recovered safe hint',
      });
      await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toBeEnabled();
      await expect.element(page.getByTestId('timeslot-overwrite-input-booking-1')).toBeDisabled();
      await expect.element(page.getByRole('alert')).toHaveTextContent(/Entwurf.*Termin.*Entferne/i);
      expect(JSON.parse(localStorage.getItem(key)!).fields).toEqual({
        assigned_time_slot_overwrite: deferredField,
      });

      // Act
      await completeInput(
        page.getByTestId('additional-hint-textarea-booking-1'),
        'Fresh independent hint',
      );
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      await nextButton().click();

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledTimes(2);
      expect(onSaveCustomization).toHaveBeenLastCalledWith('booking-1', {
        additional_hint_text: 'Fresh independent hint',
      });
      expect(onPreviewEmail).not.toHaveBeenCalled();
      expect(JSON.parse(localStorage.getItem(key)!).fields).toEqual({
        assigned_time_slot_overwrite: deferredField,
      });
      expect(unloadPrevented()).toBe(true);
    },
  );

  it('DraftRecovery_UnconfirmedAppointment_Expect_ExplicitRestoreCannotReplayOrOpenPreview', async () => {
    // Arrange
    autosaveClock();
    const key = seedDraft(1, 'booking-1', {
      assigned_time_slot_overwrite: { value: newerAppointment, version: 'slotless-appointment' },
    });
    const originalDraft = localStorage.getItem(key);
    const booking = { ...mockBookings[0], confirmation: undefined };
    const onSaveCustomization = vi.fn();
    const onPreviewEmail = vi.fn();
    const onSendEmails = vi.fn();
    renderWizard({
      allBookings: [booking],
      onSaveCustomization,
      onPreviewEmail,
      onSendEmails,
    });
    await showAllBookings();
    await selectBookings([0]);
    await nextButton().click();
    const recover = page.getByRole('button', {
      name: 'Entwurf wiederherstellen für Max Mustermann',
      exact: true,
    });

    // Act
    await recover.click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await nextButton().click();

    // Assert
    await expect.element(recover).toBeVisible();
    await expect.element(page.getByRole('alert')).toHaveTextContent('Entwurf');
    await expect.element(page.getByTestId('timeslot-overwrite-input-booking-1')).toBeDisabled();
    await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toBeEnabled();
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' }))
      .toBeVisible();
    expect(localStorage.getItem(key)).toBe(originalDraft);
    expect(localStorage.getItem(draftOwnerKey)).toBe('1');
    expect(onSaveCustomization).not.toHaveBeenCalled();
    expect(onPreviewEmail).not.toHaveBeenCalled();
    expect(onSendEmails).not.toHaveBeenCalled();
  });

  it('DraftRecovery_CurrentSlotAndSentFlagChange_Expect_RevalidationBeforeApprovalAndSubmission', async () => {
    // Arrange
    autosaveClock();
    const key = seedDraft(1, 'booking-1', {
      assigned_time_slot_overwrite: { value: newerAppointment, version: 'slotless-recovery' },
    });
    const stored = localStorage.getItem(key);
    const slotless = structuredClone(mockBookings[0]);
    slotless.confirmation!.assigned_time_slot = undefined;
    const unconfirmed = { ...slotless, confirmation: undefined };
    const onSaveCustomization = vi
      .fn()
      .mockResolvedValue(customizationAck({ assigned_time_slot_overwrite: newerAppointment }));
    const onPreviewEmail = vi.fn();
    const view = renderWizard({
      allBookings: [unconfirmed],
      onSaveCustomization,
      onPreviewEmail,
    });
    await showAllBookings();
    await selectBookings([0]);
    await nextButton().click();
    const picker = page.getByTestId('timeslot-overwrite-input-booking-1');
    await expect.element(picker).toBeDisabled();
    await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toBeEnabled();
    const recover = page.getByRole('button', {
      name: 'Entwurf wiederherstellen für Max Mustermann',
      exact: true,
    });
    const current = structuredClone(mockBookings[0]);
    current.confirmation!.confirmation_sent = true;

    // Act
    await recover.click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await nextButton().click();

    // Assert
    await expect.element(page.getByRole('alert')).toHaveTextContent('Entwurf');
    await expect.element(recover).toBeVisible();
    await expect.element(picker).toBeDisabled();
    expect(onSaveCustomization).not.toHaveBeenCalled();
    expect(onPreviewEmail).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(stored);

    // Act
    await view.rerender({ allBookings: [current] });
    await recover.click();

    // Assert
    await expect.element(page.getByRole('dialog')).toBeVisible();
    expect(onSaveCustomization).not.toHaveBeenCalled();

    // Act
    await view.rerender({ allBookings: [slotless] });
    await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).not.toBeNull();

    // Act
    await view.rerender({ allBookings: [current] });
    await recover.click();
    await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      assigned_time_slot_overwrite: newerAppointment,
    });
    expect(localStorage.getItem(key)).toBeNull();
    expect(current.confirmation!.confirmation_sent).toBe(true);
  });

  it('DraftRecovery_StoredEmptyField_Expect_RestoredValueAndVersionUntilAcknowledged', async () => {
    // Arrange
    autosaveClock();
    const key = 'kjg:admin-customization:[1,"booking-1"]';
    const fields = { additional_hint_text: { value: '', version: 'recovered-version' } };
    localStorage.setItem('kjg:admin-customization:owner', '1');
    localStorage.setItem(
      key,
      JSON.stringify({ schema: 1, userId: 1, bookingId: 'booking-1', fields }),
    );
    const stored = localStorage.getItem(key);
    const write = deferred<SavedCustomization>();
    const onSaveCustomization = vi.fn().mockReturnValue(write.promise);
    renderWizard({ onSaveCustomization });

    // Act
    await selectBookings([0]);
    await nextButton().click();

    // Assert
    await expect
      .element(
        page.getByText('Ungespeicherte Anpassungsentwürfe wurden wiederhergestellt.', {
          exact: true,
        }),
      )
      .toBeVisible();
    await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toHaveValue('');
    expect(JSON.parse(localStorage.getItem(key)!).fields).toEqual(fields);
    // Act
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      additional_hint_text: '',
    });
    expect(localStorage.getItem(key)).toBe(stored);

    // Act
    write.resolve(customizationAck({ additional_hint_text: '' }));

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('DraftBackup_StorageWriteFails_Expect_NoNetworkUntilExplicitSuccessfulRetry', async () => {
    // Arrange
    autosaveClock();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onSaveCustomization = vi
      .fn()
      .mockResolvedValue(customizationAck({ additional_hint_text: 'Latest private hint' }));
    renderWizard({ onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('private storage failure');
    });
    const input = page.getByTestId('additional-hint-textarea-booking-1');

    // Act
    await completeInput(input, 'Latest private hint');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent(
        'Die Entwurfssicherung ist nicht verfügbar. Erlaube den Browserspeicher oder entferne ungültige Arbeitsentwürfe und versuche es erneut. Lass diese Seite geöffnet; ungespeicherte Änderungen sind nicht sicher gesichert.',
      );
    await expect.element(input).toHaveValue('Latest private hint');
    expect(onSaveCustomization).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(true);
    expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();

    // Act
    write.mockRestore();
    await page
      .getByRole('button', { name: 'Entwurfssicherung erneut versuchen', exact: true })
      .click();

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      additional_hint_text: 'Latest private hint',
    });
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
    expect(unloadPrevented()).toBe(false);
  });

  it('DraftRecovery_NonDefaultVerifiedOwner_Expect_OnlyOwnedFieldsRestoredAndBackedUp', async () => {
    // Arrange
    autosaveClock();
    const foreignKey = seedDraft(1, 'booking-1', {
      additional_hint_text: { value: 'Foreign secret', version: 'foreign' },
    });
    const foreignRecord = localStorage.getItem(foreignKey);
    const ownedKey = seedDraft(2, 'booking-1', {
      additional_hint_text: { value: 'Own recovered hint', version: 'owned' },
    });
    const write = deferred<SavedCustomization>();
    const siblingWrite = deferred<SavedCustomization>();
    const onSaveCustomization = vi
      .fn()
      .mockReturnValueOnce(write.promise)
      .mockReturnValueOnce(siblingWrite.promise);
    renderWizard({ userId: 2, onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();
    const input = page.getByTestId('additional-hint-textarea-booking-1');
    await expect.element(input).toHaveValue('Own recovered hint');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Act
    await expect.element(input).toBeDisabled();
    await completeInput(page.getByTestId('timeslot-overwrite-input-booking-1'), '2024-12-07T20:15');

    // Assert
    expect(JSON.parse(localStorage.getItem(ownedKey)!).fields.additional_hint_text.value).toBe(
      'Own recovered hint',
    );
    expect(
      JSON.parse(localStorage.getItem(ownedKey)!).fields.assigned_time_slot_overwrite.value,
    ).toBe(newerAppointment);
    expect(localStorage.getItem(foreignKey)).toBe(foreignRecord);
    expect(document.body.textContent).not.toContain('Foreign secret');
    // Act
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      additional_hint_text: 'Own recovered hint',
    });

    // Act
    write.resolve(customizationAck({ additional_hint_text: 'Own recovered hint' }));
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).toHaveBeenLastCalledWith('booking-1', {
      assigned_time_slot_overwrite: newerAppointment,
    });
    siblingWrite.resolve(
      customizationAck({
        assigned_time_slot_overwrite: newerAppointment,
        additional_hint_text: 'Own recovered hint',
      }),
    );
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    expect(localStorage.getItem(ownedKey)).toBeNull();
    expect(localStorage.getItem(foreignKey)).toBe(foreignRecord);
  });

  it.each(['malformed', 'foreign', 'unavailable'] as const)(
    'DraftRecovery_%s_Expect_ActionableFailureWithoutStagingOrLeakingStoredText',
    async (failure) => {
      // Arrange
      const key = seedDraft(failure === 'foreign' ? 2 : 1, 'booking-1', {
        additional_hint_text: { value: 'Never expose this foreign hint', version: 'stored' },
      });
      if (failure === 'malformed') localStorage.setItem(key, '{');
      const unavailable =
        failure === 'unavailable'
          ? vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
              throw new Error('Never expose this foreign hint');
            })
          : null;
      const onSaveCustomization = vi.fn();
      renderWizard({ onSaveCustomization });

      // Act / Assert
      await expect
        .element(page.getByRole('alert'))
        .toHaveTextContent('Die Entwurfssicherung ist nicht verfügbar');
      expect(onSaveCustomization).not.toHaveBeenCalled();
      expect(document.body.textContent).not.toContain('Never expose this foreign hint');

      // Act
      unavailable?.mockRestore();
      localStorage.removeItem(key);
      localStorage.setItem(draftOwnerKey, '1');
      await page
        .getByRole('button', { name: 'Entwurfssicherung erneut versuchen', exact: true })
        .click();

      // Assert
      await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
    },
  );

  it('DraftRecovery_ClosedDeadline_Expect_BackupDeferredUntilClockAllowsEditing', async () => {
    // Arrange
    autosaveClock();
    const key = seedDraft(1, 'booking-1', {
      additional_hint_text: { value: 'Deferred hint', version: 'held' },
    });
    const write = deferred<SavedCustomization>();
    const onSaveCustomization = vi.fn().mockReturnValue(write.promise);
    renderWizard({ routePlanningDeadline: '2026-11-16T00:00:00Z', onSaveCustomization });

    // Act / Assert
    const recover = page.getByRole('button', {
      name: 'Entwurf wiederherstellen für Max Mustermann',
      exact: true,
    });
    await expect.element(recover).toBeDisabled();
    expect(onSaveCustomization).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).not.toBeNull();

    // Act
    const clockTick_ms = 1000;
    await vi.advanceTimersByTimeAsync(clockTick_ms);

    // Assert
    await expect
      .element(
        page.getByText('Ungespeicherte Anpassungsentwürfe wurden wiederhergestellt.', {
          exact: true,
        }),
      )
      .toBeVisible();
    await expect.element(recover).not.toBeInTheDocument();

    // Act
    // Fake timers defer zero-delay work created by the deadline tick to the next timer tick.
    const nestedTimerTick_ms = 1;
    await vi.advanceTimersByTimeAsync(nestedTimerTick_ms);

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      additional_hint_text: 'Deferred hint',
    });
    expect(localStorage.getItem(key)).not.toBeNull();
  });

  it('DraftRecovery_UnchangedSentHint_Expect_ExplicitRecoveryWithoutInaccurateSentWarning', async () => {
    // Arrange
    autosaveClock();
    const key = seedDraft(1, 'booking-1', {
      additional_hint_text: { value: 'Saved hint', version: 'unchanged-sent-hint' },
    });
    const booking = structuredClone(mockBookings[0]);
    booking.confirmation!.confirmation_sent = true;
    booking.confirmation!.additional_hint_text = 'Saved hint';
    const onSaveCustomization = vi.fn().mockResolvedValue({
      ...customizationAck({ additional_hint_text: 'Saved hint' }),
      confirmationSent: true,
    });
    renderWizard({ allBookings: [booking], onSaveCustomization });
    const recover = page.getByRole('button', {
      name: 'Entwurf wiederherstellen für Max Mustermann',
      exact: true,
    });

    // Act
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    await expect.element(recover).toBeVisible();
    expect(onSaveCustomization).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).not.toBeNull();

    // Act
    await recover.click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(recover).not.toBeInTheDocument();
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      additional_hint_text: 'Saved hint',
    });
    await showAllBookings();
    await expect.element(page.getByRole('checkbox', recipientCheckbox)).toBeDisabled();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it.each([
    { change: 'unchanged', field: { value: 'Recovered sent hint', version: 'sent-edit' } },
    { change: 'replaced', field: { value: 'Replacement sent hint', version: 'replacement-edit' } },
    { change: 'deleted', field: null },
  ])(
    'DraftRecovery_SentConfirmation($change)_Expect_CancelRetainsBackupAndFreshStorageBeforeApproval',
    async ({ field }) => {
      // Arrange
      autosaveClock();
      const key = seedDraft(1, 'booking-1', {
        additional_hint_text: { value: 'Recovered sent hint', version: 'sent-edit' },
      });
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.confirmation_sent = true;
      const write = deferred<SavedCustomization>();
      const onSaveCustomization = vi.fn().mockReturnValue(write.promise);
      renderWizard({ allBookings: [booking], onSaveCustomization });
      const recover = page.getByRole('button', {
        name: 'Entwurf wiederherstellen für Max Mustermann',
        exact: true,
      });

      // Act
      await recover.click();
      await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).not.toHaveBeenCalled();
      expect(localStorage.getItem(key)).not.toBeNull();
      expect(JSON.parse(localStorage.getItem(key)!).fields.additional_hint_text).toEqual({
        value: 'Recovered sent hint',
        version: 'sent-edit',
      });
      await showAllBookings();
      await expect.element(page.getByRole('checkbox', recipientCheckbox)).toBeDisabled();

      // Act
      if (field) seedDraft(1, 'booking-1', { additional_hint_text: field });
      else localStorage.removeItem(key);
      await recover.click();
      if (!field) {
        // Assert
        await expect.element(recover).not.toBeInTheDocument();
        expect(onSaveCustomization).not.toHaveBeenCalled();
        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
        expect(booking.confirmation!.confirmation_sent).toBe(true);
        return;
      }
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
        additional_hint_text: field.value,
      });
      expect(JSON.parse(localStorage.getItem(key)!).fields.additional_hint_text).toEqual(field);
      await expect.element(page.getByRole('checkbox', recipientCheckbox)).toBeDisabled();

      // Act
      write.resolve(customizationAck({ additional_hint_text: field.value }));

      // Assert
      await expect.element(page.getByRole('checkbox', recipientCheckbox)).toBeEnabled();
      expect(localStorage.getItem(key)).toBeNull();
      expect(booking.confirmation!.confirmation_sent).toBe(true);
    },
  );

  it('DraftRecovery_MissingBooking_Expect_RetainedBackupAndUnrelatedBookingCanSavePreviewAndSend', async () => {
    // Arrange
    const key = seedDraft(1, 'removed-booking', {
      additional_hint_text: { value: 'Keep until bookings refreshed', version: 'missing' },
    });
    const onSaveCustomization = vi
      .fn()
      .mockResolvedValue(customizationAck({ additional_hint_text: 'Available booking edit' }));
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    const onSendEmails = vi.fn().mockResolvedValue(successfulResults);
    renderWizard({ onSaveCustomization, onPreviewEmail, onSendEmails });
    await selectBookings([0]);
    await nextButton().click();

    // Act
    await completeInput(
      page.getByTestId('additional-hint-textarea-booking-1'),
      'Available booking edit',
    );
    await nextButton().click();

    // Assert
    await expect
      .element(
        page.getByRole('button', {
          name: 'Entwurf wiederherstellen für nicht verfügbare Buchung',
          exact: true,
        }),
      )
      .toBeDisabled();
    await expect.element(page.getByTestId('email-preview')).toBeVisible();
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      additional_hint_text: 'Available booking edit',
    });
    expect(onPreviewEmail).toHaveBeenCalledExactlyOnceWith(
      'booking-1',
      {},
      expect.any(String),
      expect.any(AbortSignal),
    );
    expect(localStorage.getItem(key)).not.toBeNull();

    // Act
    await finishPreview();
    await confirmSend();

    // Assert
    expect(onSendEmails).toHaveBeenCalledExactlyOnceWith(
      ['booking-1'],
      { 'booking-1': {} },
      expect.any(String),
    );
    expect(JSON.parse(localStorage.getItem(key)!).fields.additional_hint_text).toEqual({
      value: 'Keep until bookings refreshed',
      version: 'missing',
    });
  });

  it('DraftBackup_AcknowledgmentCleanupFails_Expect_SavedFieldsRetiredAndMutationFreeCleanupRetry', async () => {
    // Arrange
    autosaveClock();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onSaveCustomization = vi
      .fn()
      .mockResolvedValue(customizationAck({ additional_hint_text: 'Saved hint' }));
    const { store } = renderWizard({ onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();
    await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Saved hint');
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('Cannot clear draft');
    });

    // Act
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('Die Änderungen sind auf dem Server gespeichert');
    expect(onSaveCustomization).toHaveBeenCalledTimes(1);
    expect(store.getCustomization('booking-1')).toEqual({});
    expect(localStorage.getItem(draftKey(1, 'booking-1'))).not.toBeNull();
    expect(unloadPrevented()).toBe(true);

    // Act
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const cancel = navigateFromWizard(false);

    // Assert
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(
        'Die Browsersicherung oder das Entfernen der Entwürfe ist unvollständig. Beim Verlassen können ungespeicherte Änderungen verloren gehen oder bereits gespeicherte Entwürfe später wiederhergestellt werden. Trotzdem verlassen?',
      ),
    );
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(onSaveCustomization).toHaveBeenCalledTimes(1);

    // Act
    remove.mockRestore();
    await page.getByRole('button', { name: 'Entwürfe erneut entfernen', exact: true }).click();

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
    expect(onSaveCustomization).toHaveBeenCalledTimes(1);

    // Act
    confirm.mockClear();
    const cancelAfterCleanup = navigateFromWizard(false);

    // Assert
    expect(confirm).not.toHaveBeenCalled();
    expect(cancelAfterCleanup).not.toHaveBeenCalled();
    expect(onSaveCustomization).toHaveBeenCalledTimes(1);
  });

  it('DraftBackup_PartialAcknowledgmentCleanupFails_Expect_OnlyNewerSiblingSentAndVersionsRetained', async () => {
    // Arrange
    autosaveClock();
    const first = deferred<SavedCustomization>();
    const second = deferred<SavedCustomization>();
    const onSaveCustomization = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { store } = renderWizard({ onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();
    await completeInput(page.getByTestId('timeslot-overwrite-input-booking-1'), '2024-12-06T19:30');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Pending B');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    const key = draftKey(1, 'booking-1');
    const pendingVersion = JSON.parse(localStorage.getItem(key)!).fields.additional_hint_text;
    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem')
      .mockImplementationOnce(() => {
        throw new Error('Cannot preserve sibling');
      })
      .mockImplementation(originalSetItem);

    // Act
    first.resolve(customizationAck({ assigned_time_slot_overwrite: appointment }));

    // Assert
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('Die Änderungen sind auf dem Server gespeichert');
    expect(store.getCustomization('booking-1')).toEqual({ additional_hint_text: 'Pending B' });
    expect(onSaveCustomization).toHaveBeenCalledTimes(2);

    // Act
    await page.getByRole('button', { name: 'Entwürfe erneut entfernen', exact: true }).click();

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledTimes(2);
    expect(JSON.parse(localStorage.getItem(key)!).fields).toEqual({
      additional_hint_text: pendingVersion,
    });
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();

    // Act
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization.mock.calls).toEqual([
      ['booking-1', { assigned_time_slot_overwrite: appointment }],
      ['booking-1', { additional_hint_text: 'Pending B' }],
    ]);

    // Act
    second.resolve(
      customizationAck({
        assigned_time_slot_overwrite: newerAppointment,
        additional_hint_text: 'Pending B',
      }),
    );

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    await expect
      .element(page.getByTestId('timeslot-overwrite-input-booking-1'))
      .toHaveValue('2024-12-07T20:15');
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('DraftRecovery_MissingOwnerMarker_Expect_ReadOnlyUntilLayoutActivatesVerifiedOwner', async () => {
    // Arrange
    localStorage.removeItem(draftOwnerKey);
    const onSaveCustomization = vi.fn();
    renderWizard({ onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();

    // Act / Assert
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('Die Entwurfssicherung ist nicht verfügbar');
    await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toBeDisabled();
    expect(localStorage.getItem(draftOwnerKey)).toBeNull();
    expect(onSaveCustomization).not.toHaveBeenCalled();

    // Act
    localStorage.setItem(draftOwnerKey, '1');
    await page
      .getByRole('button', { name: 'Entwurfssicherung erneut versuchen', exact: true })
      .click();

    // Assert
    await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toBeEnabled();
  });

  it.each([
    { backing: 'failed-write', accept: false, willUnload: false, prompt: true, cancelled: true },
    { backing: 'failed-write', accept: true, willUnload: false, prompt: true, cancelled: false },
    { backing: 'removed', accept: false, willUnload: false, prompt: true, cancelled: true },
    { backing: 'other-version', accept: false, willUnload: false, prompt: true, cancelled: true },
    { backing: 'other-value', accept: false, willUnload: false, prompt: true, cancelled: true },
    { backing: 'unreadable', accept: false, willUnload: false, prompt: true, cancelled: true },
    { backing: 'durable', accept: false, willUnload: false, prompt: false, cancelled: false },
    { backing: 'unfinished', accept: false, willUnload: false, prompt: true, cancelled: true },
    { backing: 'failed-write', accept: false, willUnload: true, prompt: false, cancelled: false },
  ])(
    'DraftNavigation($backing,$accept,$willUnload)_Expect_OnlyUnsafeSpaExitRequiresApproval',
    async ({ backing, accept, willUnload, prompt, cancelled }) => {
      // Arrange
      autosaveClock();
      const write = deferred<SavedCustomization>();
      const onSaveCustomization = vi.fn().mockReturnValue(write.promise);
      renderWizard({ onSaveCustomization });
      await selectBookings([0]);
      await nextButton().click();
      if (backing === 'failed-write') {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new Error('Quota');
        });
      }
      const input = page.getByTestId('additional-hint-textarea-booking-1');
      if (backing === 'unfinished') await input.fill('Live unsynced value');
      else await completeInput(input, 'Live unsynced value');
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      if (backing === 'removed') localStorage.removeItem(draftKey(1, 'booking-1'));
      if (backing === 'other-version' || backing === 'other-value') {
        const { fields } = JSON.parse(localStorage.getItem(draftKey(1, 'booking-1'))!);
        seedDraft(1, 'booking-1', {
          additional_hint_text: {
            value: backing === 'other-value' ? 'Replaced value' : fields.additional_hint_text.value,
            version:
              backing === 'other-version'
                ? 'replaced-version'
                : fields.additional_hint_text.version,
          },
        });
      }
      if (backing === 'unreadable')
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
          throw new Error('Unreadable');
        });
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(accept);

      // Act
      const cancel = navigateFromWizard(willUnload);

      // Assert
      expect(confirm).toHaveBeenCalledTimes(prompt ? 1 : 0);
      expect(cancel).toHaveBeenCalledTimes(cancelled ? 1 : 0);
      await expect.element(input).toHaveValue('Live unsynced value');
      expect(onSaveCustomization).toHaveBeenCalledTimes(
        backing === 'unfinished' || backing === 'failed-write' ? 0 : 1,
      );
      expect(unloadPrevented()).toBe(true);
    },
  );

  it.each([
    {
      unselectedState: 'failed',
      acknowledgment: 'after-results',
      outcome: 'success',
      reset: false,
    },
    {
      unselectedState: 'in-flight',
      acknowledgment: 'before-dispatch',
      outcome: 'success',
      reset: false,
    },
    {
      unselectedState: 'in-flight',
      acknowledgment: 'after-results',
      outcome: 'success',
      reset: false,
    },
    {
      unselectedState: 'in-flight',
      acknowledgment: 'after-results',
      outcome: 'partial-failure',
      reset: false,
    },
    { unselectedState: 'failed', acknowledgment: 'after-results', outcome: 'success', reset: true },
    {
      unselectedState: 'in-flight',
      acknowledgment: 'after-results',
      outcome: 'success',
      reset: true,
    },
  ])(
    'DraftFlush_UnselectedSave($unselectedState,$acknowledgment,$outcome,reset=$reset)_Expect_SelectedReviewResultsAndRetryTargetsPreserved',
    async ({ unselectedState, acknowledgment, outcome, reset }) => {
      // Arrange
      autosaveClock();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const unselectedWrite = deferred<SavedCustomization>();
      const latestWrite = deferred<SavedCustomization>();
      const saveUnselected = vi
        .fn()
        .mockReturnValueOnce(unselectedWrite.promise)
        .mockReturnValue(latestWrite.promise);
      const unselectedPatch = {
        ...(reset ? { assigned_time_slot_overwrite: null } : {}),
        additional_hint_text: 'Unselected unsynced hint',
      };
      const unselectedAcknowledgment = {
        ...customizationAck(unselectedPatch),
        bookingId: 'booking-2',
        documentId: 'conf-2',
        assigned_time_slot: mockBookings[1].confirmation!.assigned_time_slot!,
      };
      const onSaveCustomization = vi.fn((bookingId: string, patch: BookingCustomization) =>
        bookingId === 'booking-2'
          ? saveUnselected(patch)
          : Promise.resolve(customizationAck(patch)),
      );
      const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
      const results = new Map(successfulResults);
      const selectedIds = ['booking-1'];
      const allBookings = structuredClone(mockBookings);
      if (reset) {
        allBookings[1].confirmation!.assigned_time_slot_overwrite = appointment;
        allBookings[1].confirmation!.additional_hint_text = 'Old saved hint';
        seedDraft(1, 'booking-2', {
          assigned_time_slot_overwrite: { value: null, version: 'unselected-reset' },
          additional_hint_text: {
            value: unselectedPatch.additional_hint_text,
            version: 'unselected-hint',
          },
        });
      }
      if (outcome === 'partial-failure') {
        const thirdBooking = structuredClone(mockBookings[0]);
        thirdBooking.id = thirdBooking.documentId = 'booking-3';
        thirdBooking.contact_person.first_name = 'Charlie';
        thirdBooking.confirmation!.id = thirdBooking.confirmation!.documentId = 'conf-3';
        allBookings.push(thirdBooking);
        selectedIds.push('booking-3');
        results.set('booking-3', { success: false, error: 'Selected delivery failed' });
      }
      const onSendEmails = vi
        .fn()
        .mockResolvedValueOnce(results)
        .mockResolvedValueOnce(
          new Map<string, EmailSendResult>([['booking-3', { success: true }]]),
        );
      const { store } = renderWizard({
        allBookings,
        onSaveCustomization,
        onPreviewEmail,
        onSendEmails,
      });
      const lisa = page.getByRole('checkbox', { name: 'Auswählen: Lisa Müller', exact: true });
      await page.getByRole('checkbox', { name: 'Auswählen: Max Mustermann', exact: true }).click();
      await lisa.click();
      await nextButton().click();
      if (!reset)
        await completeInput(
          page.getByTestId('additional-hint-textarea-booking-2'),
          'Unselected unsynced hint',
        );
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      if (unselectedState === 'failed') {
        unselectedWrite.reject(new Error('Unselected save failed'));
        await expect
          .element(page.getByTestId('autosave-error'))
          .toHaveTextContent('Unselected save failed');
      }
      const key = draftKey(1, 'booking-2');
      const unselectedBackup = localStorage.getItem(key);
      store.selectAll(selectedIds);
      await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Selected hint');

      // Act
      await nextButton().click();
      await finishPreview();
      if (acknowledgment === 'before-dispatch') {
        unselectedWrite.resolve(unselectedAcknowledgment);
        await expect.poll(() => store.getCustomization('booking-2')).toEqual({});
      }
      await confirmSend();

      // Assert
      expect(onSaveCustomization.mock.calls).toEqual([
        ['booking-2', unselectedPatch],
        ['booking-1', { additional_hint_text: 'Selected hint' }],
      ]);
      expect(onPreviewEmail).toHaveBeenCalledExactlyOnceWith(
        'booking-1',
        {},
        expect.any(String),
        expect.any(AbortSignal),
      );
      expect(onSendEmails).toHaveBeenCalledTimes(1);
      expect(onSendEmails.mock.calls[0][0]).toEqual(selectedIds);
      expect(onSendEmails.mock.calls[0][2]).toBe(mailTimeZone);
      await expect
        .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse', exact: true }))
        .toBeVisible();
      await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
      if (acknowledgment === 'after-results') {
        expect(localStorage.getItem(key)).toBe(unselectedBackup);
        expect(store.getCustomization('booking-2')).toEqual(unselectedPatch);
        expect(unloadPrevented()).toBe(true);
      }
      if (reset) {
        // Act
        await page.getByRole('button', { name: 'Neue E-Mails versenden', exact: true }).click();

        // Assert
        await expect.element(nextButton()).toBeDisabled();
        expect(store.getSelectedIds()).toEqual([]);
        expect(localStorage.getItem(key)).toBe(unselectedBackup);
        expect(onSaveCustomization).toHaveBeenCalledTimes(2);
        expect(onSendEmails).toHaveBeenCalledTimes(1);

        // Act
        await lisa.click();
        await nextButton().click();
        const overwrite = page.getByTestId('timeslot-overwrite-input-booking-2');
        const hint = page.getByTestId('additional-hint-textarea-booking-2');

        // Assert
        expect(new Date((overwrite.element() as HTMLInputElement).value).toISOString()).toBe(
          new Date(mockBookings[1].confirmation!.assigned_time_slot!.start).toISOString(),
        );
        await expect.element(hint).toHaveValue('Unselected unsynced hint');
        await expect
          .element(
            page.getByTestId(unselectedState === 'failed' ? 'autosave-error' : 'autosave-loading'),
          )
          .toBeVisible();
        expect(unloadPrevented()).toBe(true);
        expect(localStorage.getItem(key)).toBe(unselectedBackup);

        // Assert
        await expect.element(overwrite).toBeDisabled();
        await expect.element(hint).toBeDisabled();
        expect(localStorage.getItem(key)).toBe(unselectedBackup);
        expect(onSaveCustomization).toHaveBeenCalledTimes(2);
        expect(unloadPrevented()).toBe(true);

        // Act
        if (unselectedState === 'failed') {
          await page
            .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
            .first()
            .click();
          await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
        } else {
          unselectedWrite.resolve(unselectedAcknowledgment);
          await expect.element(hint).toBeEnabled();
          await completeInput(hint, '');
        }
        await vi.advanceTimersByTimeAsync(immediateSave_ms);
        const latestBackup = localStorage.getItem(key);
        const latestHint = unselectedState === 'failed' ? 'Unselected unsynced hint' : '';
        const latestOverride = unselectedState === 'failed' ? appointment : null;

        // Assert
        expect(onSaveCustomization).toHaveBeenCalledTimes(3);
        expect(onSaveCustomization).toHaveBeenLastCalledWith('booking-2', {
          additional_hint_text: latestHint,
        });
        await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
        expect(localStorage.getItem(key)).toBe(latestBackup);

        // Act
        latestWrite.resolve({
          ...unselectedAcknowledgment,
          assigned_time_slot_overwrite: latestOverride,
          additional_hint_text: latestHint,
        });

        // Assert
        await expect.element(page.getByTestId('autosave-success')).toBeVisible();
        const displayedAppointment = (overwrite.element() as HTMLInputElement).value;
        expect(new Date(displayedAppointment).toISOString()).toBe(
          latestOverride ??
            new Date(mockBookings[1].confirmation!.assigned_time_slot!.start).toISOString(),
        );
        await expect.element(hint).toHaveValue(latestHint);
        expect(store.getCustomization('booking-2')).toEqual({});
        expect(localStorage.getItem(key)).toBeNull();
        expect(unloadPrevented()).toBe(false);
        expect(onSaveCustomization).toHaveBeenCalledTimes(3);
        expect(onSendEmails).toHaveBeenCalledTimes(1);
        return;
      }
      if (unselectedState === 'failed') return;

      // Act
      if (acknowledgment === 'after-results') {
        unselectedWrite.resolve(unselectedAcknowledgment);
      }

      // Assert
      await expect.poll(() => store.getCustomization('booking-2')).toEqual({});
      expect(localStorage.getItem(key)).toBeNull();
      expect(unloadPrevented()).toBe(false);
      await expect
        .element(page.getByRole('heading', { name: 'Versand-Ergebnisse', exact: true }))
        .toBeVisible();
      await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
      expect(onSendEmails).toHaveBeenCalledTimes(1);
      const retry = page.getByRole('button', {
        name: 'Fehlgeschlagene E-Mails erneut versenden (1)',
        exact: true,
      });
      if (outcome === 'partial-failure') {
        await expect
          .element(page.getByText('Fehler: Selected delivery failed', { exact: true }))
          .toBeVisible();
        await expect.element(retry).toBeVisible();

        // Act
        await retry.click();

        // Assert
        expect(onSendEmails).toHaveBeenCalledTimes(2);
        expect(onSendEmails).toHaveBeenLastCalledWith(
          ['booking-3'],
          { 'booking-1': {}, 'booking-2': {} },
          mailTimeZone,
        );
        await expect.element(retry).not.toBeInTheDocument();
        expect(page.getByText('E-Mail versendet', { exact: true }).elements()).toHaveLength(2);
      } else {
        await expect.element(retry).not.toBeInTheDocument();
      }
      expect(onSaveCustomization).toHaveBeenCalledTimes(2);
    },
  );

  it('DraftRecovery_CancelledSentDraft_Expect_OnlyAffectedSelectedBookingBlocksUnrelatedWork', async () => {
    // Arrange
    autosaveClock();
    const key = seedDraft(1, 'booking-1', {
      additional_hint_text: { value: 'Deferred sent draft', version: 'held-sent' },
    });
    const allBookings = structuredClone(mockBookings);
    allBookings[0].confirmation!.confirmation_sent = true;
    const onSaveCustomization = vi.fn(async (bookingId: string, patch: BookingCustomization) => ({
      ...customizationAck(patch),
      bookingId,
      documentId: `confirmation-${bookingId}`,
    }));
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    const { store } = renderWizard({
      allBookings,
      onSaveCustomization,
      onPreviewEmail,
    });
    await page
      .getByRole('button', { name: 'Entwurf wiederherstellen für Max Mustermann', exact: true })
      .click();
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    // Selection can precede a later server-side sent-status change.
    store.selectAll(['booking-1', 'booking-2']);
    await nextButton().click();

    // Act
    await completeInput(
      page.getByTestId('additional-hint-textarea-booking-2'),
      'Unrelated editable hint',
    );
    await nextButton().click();

    // Assert
    await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toBeDisabled();
    await expect.element(page.getByTestId('email-preview')).not.toBeInTheDocument();
    expect(onPreviewEmail).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).not.toBeNull();
    expect(allBookings[0].confirmation!.confirmation_sent).toBe(true);

    // Act
    store.selectAll(['booking-2']);
    await nextButton().click();

    // Assert
    await expect.element(page.getByTestId('email-preview')).toBeVisible();
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-2', {
      additional_hint_text: 'Unrelated editable hint',
    });
    expect(onPreviewEmail).toHaveBeenCalledExactlyOnceWith(
      'booking-2',
      {},
      expect.any(String),
      expect.any(AbortSignal),
    );
    expect(localStorage.getItem(key)).not.toBeNull();
    expect(allBookings[0].confirmation!.confirmation_sent).toBe(true);
  });

  it('Autosave_CompletedEditWithoutRandomUUID_Expect_ImmediateWriteInFlightWarningThenSavedFeedback', async () => {
    // Arrange
    autosaveClock();
    let entropyByte = 0;
    const getRandomValues = vi.fn((bytes: Uint8Array) => bytes.fill(entropyByte));
    vi.stubGlobal('crypto', { getRandomValues });
    const write = deferred<SavedCustomization>();
    const onSaveCustomization = vi.fn().mockReturnValue(write.promise);
    const hint = page.getByTestId('additional-hint-textarea-booking-1');
    const draftVersion = (): string | undefined =>
      readCustomizationDrafts(localStorage, 1).find(({ bookingId }) => bookingId === 'booking-1')
        ?.fields.additional_hint_text?.version;
    renderWizard({ onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();
    expect(unloadPrevented()).toBe(false);

    // Act
    await completeInput(hint, 'Latest hint');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      additional_hint_text: 'Latest hint',
    });
    expect(unloadPrevented()).toBe(true);
    expect(getRandomValues).toHaveBeenCalled();
    const initialVersion = draftVersion();
    expect(initialVersion).toBeTruthy();

    // Act
    write.resolve(customizationAck({ additional_hint_text: 'Latest hint' }));

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    expect(unloadPrevented()).toBe(false);

    // Act
    await vi.advanceTimersByTimeAsync(2000);

    // Assert
    await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();

    // Act
    onSaveCustomization.mockResolvedValueOnce(
      customizationAck({ additional_hint_text: 'Another hint' }),
    );
    await completeInput(hint, 'Another hint');

    // Assert
    expect(draftVersion()).toBe(initialVersion);

    // Act
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    entropyByte = 255;
    await completeInput(hint, 'Final hint');

    // Assert
    const finalVersion = draftVersion();
    expect(finalVersion).toBeTruthy();
    expect(finalVersion).not.toBe(initialVersion);
  });

  it.each([
    {
      rejection: new Error('Connection lost; retry this edit.'),
      message: 'Connection lost; retry this edit.',
    },
    {
      rejection: 'Offline',
      message:
        'Anpassungen konnten nicht gespeichert werden. Verbindung prüfen und erneut versuchen.',
    },
  ])(
    'Autosave_FailedWrite($message)_Expect_DirtyValueAndExplicitRetry',
    async ({ rejection, message }) => {
      // Arrange
      autosaveClock();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const onSaveCustomization = vi
        .fn()
        .mockRejectedValueOnce(rejection)
        .mockResolvedValue(customizationAck({ additional_hint_text: '' }));
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.additional_hint_text = 'Saved hint';
      renderWizard({ allBookings: [booking], onSaveCustomization });
      await selectBookings([0]);
      await nextButton().click();
      const input = page.getByTestId('additional-hint-textarea-booking-1');

      // Act
      await completeInput(input, '');
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      await expect.element(page.getByText(message, { exact: true })).toBeVisible();
      await expect.element(input).toHaveValue('');
      await expect.element(input).toBeDisabled();
      expect(unloadPrevented()).toBe(true);

      // Act
      await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      expect(onSaveCustomization).toHaveBeenNthCalledWith(2, 'booking-1', {
        additional_hint_text: '',
      });
      expect(unloadPrevented()).toBe(false);
      await expect.element(input).toHaveValue('');
    },
  );

  it.each([
    {
      failedEdit: customizationCases[0],
      independentEdit: customizationCases[1],
      recovery: 'retry',
      sibling: 'sent-on-ack',
    },
    {
      failedEdit: customizationCases[1],
      independentEdit: customizationCases[0],
      recovery: 'retry',
      sibling: 'sent-on-ack',
    },
    {
      failedEdit: customizationCases[0],
      independentEdit: customizationCases[1],
      recovery: 'restore',
      sibling: 'pending-at-restore',
    },
    {
      failedEdit: customizationCases[1],
      independentEdit: customizationCases[0],
      recovery: 'restore',
      sibling: 'pending-at-restore',
    },
    ...(['retry', 'restore'] as const).map((recovery) => ({
      failedEdit: customizationCases[0],
      independentEdit: customizationCases[1],
      recovery,
      sibling: 'settled-unsent',
    })),
  ])(
    'Autosave_FailedGroup($failedEdit.field,$recovery,$sibling)_Expect_NoIndependentReplayAndExplicitFieldRecovery',
    async ({ failedEdit, independentEdit, recovery, sibling }) => {
      // Arrange
      autosaveClock();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const first = deferred<SavedCustomization>();
      const independent = deferred<SavedCustomization>();
      const retry = deferred<SavedCustomization>();
      const onSaveCustomization = vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(independent.promise)
        .mockReturnValueOnce(retry.promise);
      const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
      const onSendEmails = vi.fn();
      const { store } = renderWizard({ onSaveCustomization, onPreviewEmail, onSendEmails });
      await selectBookings([0]);
      await nextButton().click();
      const failedInput = page.getByTestId(failedEdit.testId);
      const independentInput = page.getByTestId(independentEdit.testId);
      await completeInput(failedInput, failedEdit.value);
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      if (sibling !== 'settled-unsent') {
        await completeInput(independentInput, independentEdit.value);
        await vi.advanceTimersByTimeAsync(immediateSave_ms);
      }

      // Act
      first.reject(new Error('First group failed'));
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      await nextButton().click();

      // Assert
      if (sibling === 'settled-unsent') {
        expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
          [failedEdit.field]: failedEdit.saved,
        });
        await expect.element(failedInput).toBeDisabled();
        await expect.element(independentInput).toBeEnabled();
        await expect.element(page.getByTestId('autosave-error')).toBeVisible();
        expect(onPreviewEmail).not.toHaveBeenCalled();

        // Act
        await completeInput(independentInput, independentEdit.value);
        await vi.advanceTimersByTimeAsync(immediateSave_ms);
      }
      expect(onSaveCustomization.mock.calls).toEqual([
        ['booking-1', { [failedEdit.field]: failedEdit.saved }],
        ['booking-1', { [independentEdit.field]: independentEdit.saved }],
      ]);
      await expect.element(failedInput).toBeDisabled();
      await expect.element(independentInput).toBeDisabled();
      await expect.element(failedInput).toHaveValue(failedEdit.value);
      expect(onPreviewEmail).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(true);
      const key = draftKey(1, 'booking-1');
      const failedIdentity = JSON.parse(localStorage.getItem(key)!).fields[failedEdit.field];
      const independentAcknowledgment = customizationAck({
        [independentEdit.field]: independentEdit.saved,
      });

      // Act
      if (sibling === 'pending-at-restore') {
        await page
          .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
          .click();
        await expect.element(failedInput).toBeEnabled();
        await expect.element(independentInput).toBeDisabled();
        if (failedEdit.field === 'additional_hint_text') {
          await expect.element(failedInput).toHaveValue('');
        } else {
          expect(new Date((failedInput.element() as HTMLInputElement).value).toISOString()).toBe(
            new Date(mockBookings[0].confirmation!.assigned_time_slot!.start).toISOString(),
          );
        }
        expect(store.getCustomization('booking-1')).toEqual({
          [independentEdit.field]: independentEdit.saved,
        });
        expect(JSON.parse(localStorage.getItem(key)!).fields[failedEdit.field]).toBeUndefined();
      }
      independent.resolve({
        ...independentAcknowledgment,
        confirmationSent: sibling === 'sent-on-ack',
      });
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledTimes(2);
      await expect.element(independentInput).toHaveValue(independentEdit.value);
      if (sibling === 'settled-unsent') {
        await expect.element(independentInput).toBeEnabled();
        await expect.element(failedInput).toBeDisabled();
        await expect.element(failedInput).toHaveValue(failedEdit.value);
        await expect.element(page.getByTestId('autosave-error')).toBeVisible();
        await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();

        // Act
        await nextButton().click();

        // Assert
        await expect
          .element(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' }))
          .toBeVisible();
        expect(onSaveCustomization).toHaveBeenCalledTimes(2);
        expect(onPreviewEmail).not.toHaveBeenCalled();
        expect(JSON.parse(localStorage.getItem(key)!).fields).toEqual({
          [failedEdit.field]: failedIdentity,
        });

        // Act
        if (recovery === 'restore') {
          await page
            .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
            .click();
        }
      }
      if (sibling === 'sent-on-ack') {
        expect(JSON.parse(localStorage.getItem(key)!).fields).toEqual({
          [failedEdit.field]: failedIdentity,
        });
        await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();

        // Act
        await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

        // Assert
        await expect
          .element(page.getByRole('dialog'))
          .toHaveTextContent('Bestätigung als gesendet markiert');
        expect(onSaveCustomization).toHaveBeenCalledTimes(2);

        // Act
        await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
        await nextButton().click();

        // Assert
        expect(onSaveCustomization).toHaveBeenCalledTimes(2);
        expect(onPreviewEmail).not.toHaveBeenCalled();
        expect(JSON.parse(localStorage.getItem(key)!).fields[failedEdit.field]).toEqual(
          failedIdentity,
        );

        // Act
        await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
        await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      } else if (recovery === 'retry') {
        // Act
        await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      }
      if (recovery === 'retry') {
        await vi.advanceTimersByTimeAsync(immediateSave_ms);

        // Assert
        expect(onSaveCustomization).toHaveBeenNthCalledWith(3, 'booking-1', {
          [failedEdit.field]: failedEdit.saved,
        });
        await expect.element(failedInput).toBeDisabled();
        await expect.element(independentInput).toBeEnabled();

        // Act
        retry.resolve(
          customizationAck({
            [failedEdit.field]: failedEdit.saved,
            [independentEdit.field]: independentEdit.saved,
          }),
        );
        await vi.advanceTimersByTimeAsync(immediateSave_ms);
      }

      if (sibling === 'settled-unsent') {
        // Assert
        await expect.element(failedInput).toBeEnabled();
        await expect.element(failedInput).toHaveValue(recovery === 'retry' ? failedEdit.value : '');
        await expect.element(independentInput).toHaveValue(independentEdit.value);
        await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
      }

      // Act
      await nextButton().click();

      // Assert
      await expect.element(page.getByTestId('email-preview')).toBeVisible();
      expect(onSaveCustomization).toHaveBeenCalledTimes(recovery === 'retry' ? 3 : 2);
      expect(store.getCustomization('booking-1')).toEqual({});
      expect(localStorage.getItem(key)).toBeNull();
      expect(unloadPrevented()).toBe(false);
      expect(onPreviewEmail).toHaveBeenCalledExactlyOnceWith(
        'booking-1',
        {},
        mailTimeZone,
        expect.any(AbortSignal),
      );
      await expect
        .element(page.getByTestId('email-preview-subject'))
        .toHaveTextContent(previewContent.subject);
      await expect.element(nextButton()).toBeEnabled();
      expect(onSendEmails).not.toHaveBeenCalled();
    },
  );

  it('Autosave_RetryAppointmentAfterAuthoritativeUnassignment_Expect_CurrentCandidateRejectedAndFieldOnlyRestore', async () => {
    // Arrange
    autosaveClock();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onSaveCustomization = vi
      .fn()
      .mockRejectedValueOnce(new Error('Appointment write failed'))
      .mockResolvedValueOnce({
        ...customizationAck({ additional_hint_text: 'Authoritative saved hint' }),
        assigned_time_slot: null,
        confirmationSent: true,
      });
    const { store } = renderWizard({ onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();
    const appointmentInput = page.getByTestId('timeslot-overwrite-input-booking-1');
    const hintInput = page.getByTestId('additional-hint-textarea-booking-1');
    await completeInput(appointmentInput, '2024-12-07T20:15');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    const key = draftKey(1, 'booking-1');
    const failedFields = JSON.parse(localStorage.getItem(key)!).fields;
    await completeInput(hintInput, 'Completed independent hint');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await expect.element(hintInput).toHaveValue('Authoritative saved hint');

    // Act
    await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledTimes(2);
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect
      .element(page.getByTestId('autosave-error'))
      .toHaveTextContent('Ein Termin benötigt einen zugewiesenen Zeitslot und ein gültiges Datum.');
    await expect.element(appointmentInput).toBeDisabled();
    await expect.element(appointmentInput).toHaveValue('2024-12-07T20:15');
    expect(JSON.parse(localStorage.getItem(key)!).fields).toEqual(failedFields);
    expect(store.getCustomization('booking-1')).toEqual({
      assigned_time_slot_overwrite: newerAppointment,
    });
    expect(unloadPrevented()).toBe(true);

    // Act
    await page
      .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
      .click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization.mock.calls).toEqual([
      ['booking-1', { assigned_time_slot_overwrite: newerAppointment }],
      ['booking-1', { additional_hint_text: 'Completed independent hint' }],
    ]);
    await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
    await expect.element(appointmentInput).toBeDisabled();
    await expect.element(appointmentInput).toHaveValue('');
    await expect.element(hintInput).toHaveValue('Authoritative saved hint');
    expect(store.getCustomization('booking-1')).toEqual({});
    expect(localStorage.getItem(key)).toBeNull();
    expect(unloadPrevented()).toBe(false);
  });

  it.each([null, ''])(
    'Autosave_RetryClearedHintAlreadySaved(%s)_Expect_IdentityCleanupWithoutWriteOrSentApproval',
    async (savedHint) => {
      // Arrange
      autosaveClock();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.additional_hint_text = 'Previously saved hint';
      const onSaveCustomization = vi
        .fn()
        .mockRejectedValueOnce(new Error('Hint clear failed'))
        .mockResolvedValueOnce({
          ...customizationAck({ assigned_time_slot_overwrite: newerAppointment }),
          additional_hint_text: savedHint,
          confirmationSent: true,
        });
      const { store } = renderWizard({
        allBookings: [booking],
        onSaveCustomization,
      });
      await selectBookings([0]);
      await nextButton().click();
      const hintInput = page.getByTestId('additional-hint-textarea-booking-1');
      const appointmentInput = page.getByTestId('timeslot-overwrite-input-booking-1');
      await completeInput(hintInput, '');
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      const key = draftKey(1, 'booking-1');
      const failedHint = JSON.parse(localStorage.getItem(key)!).fields.additional_hint_text;
      await completeInput(appointmentInput, '2024-12-07T20:15');
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      expect(JSON.parse(localStorage.getItem(key)!).fields).toEqual({
        additional_hint_text: failedHint,
      });
      expect(unloadPrevented()).toBe(true);

      // Act
      await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization.mock.calls).toEqual([
        ['booking-1', { additional_hint_text: '' }],
        ['booking-1', { assigned_time_slot_overwrite: newerAppointment }],
      ]);
      await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
      await expect.element(hintInput).toBeEnabled();
      await expect.element(hintInput).toHaveValue('');
      await expect.element(appointmentInput).toHaveValue('2024-12-07T20:15');
      expect(store.getCustomization('booking-1')).toEqual({});
      expect(localStorage.getItem(key)).toBeNull();
      expect(unloadPrevented()).toBe(false);
    },
  );

  it('Autosave_IndependentFailures_Expect_PerFieldErrorsAndRecoveryWithoutAcknowledgingSibling', async () => {
    // Arrange
    autosaveClock();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onSaveCustomization = vi
      .fn()
      .mockRejectedValueOnce(new Error('Hint write failed'))
      .mockRejectedValueOnce(new Error('Appointment write failed'))
      .mockResolvedValueOnce(customizationAck({ additional_hint_text: 'Retried hint' }));
    renderWizard({ onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();
    await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Retried hint');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Act
    await completeInput(page.getByTestId('timeslot-overwrite-input-booking-1'), '2024-12-07T20:15');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent('Hint write failed');
    await expect
      .element(page.getByTestId('autosave-error'))
      .toHaveTextContent('Appointment write failed');
    expect(
      page.getByRole('button', { name: 'Erneut versuchen', exact: true }).elements(),
    ).toHaveLength(2);
    expect(onSaveCustomization).toHaveBeenNthCalledWith(2, 'booking-1', {
      assigned_time_slot_overwrite: newerAppointment,
    });

    // Act
    await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).last().click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).toHaveBeenNthCalledWith(3, 'booking-1', {
      additional_hint_text: 'Retried hint',
    });
    await expect
      .element(page.getByTestId('autosave-error'))
      .toHaveTextContent('Appointment write failed');
    await expect
      .element(page.getByTestId('autosave-error'))
      .not.toHaveTextContent('Hint write failed');
    await expect.element(page.getByTestId('timeslot-overwrite-input-booking-1')).toBeDisabled();
    await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toBeEnabled();
    expect(unloadPrevented()).toBe(true);

    // Act
    await page
      .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
      .click();

    // Assert
    await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
    expect(onSaveCustomization).toHaveBeenCalledTimes(3);
    expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
    expect(unloadPrevented()).toBe(false);
  });

  it.each([
    { firstEdit: customizationCases[0], secondEdit: customizationCases[1] },
    { firstEdit: customizationCases[1], secondEdit: customizationCases[0] },
  ])(
    'Autosave_SecondFieldEditedDuringWrite($firstEdit.field)_Expect_OnlyUnacknowledgedPatchAndLatestDisplay',
    async ({ firstEdit, secondEdit }) => {
      // Arrange
      autosaveClock();
      const first = deferred<SavedCustomization>();
      const second = deferred<SavedCustomization>();
      const onSaveCustomization = vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
      const { store } = renderWizard({ onSaveCustomization, onPreviewEmail });
      await selectBookings([0]);
      await nextButton().click();
      const firstInput = page.getByTestId(firstEdit.testId);
      const secondInput = page.getByTestId(secondEdit.testId);
      await completeInput(firstInput, firstEdit.value);
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      await expect.element(firstInput).toBeDisabled();
      await expect.element(secondInput).toBeEnabled();
      await expect.element(page.getByTestId('autosave-loading')).toBeVisible();

      // Act
      if (secondEdit.field === 'additional_hint_text') {
        await secondInput.fill('First hint');
        const unfinishedWait_ms = 2000;
        await vi.advanceTimersByTimeAsync(unfinishedWait_ms);
        await expect.element(secondInput).toBeEnabled();
      }
      await completeInput(secondInput, secondEdit.value);
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenCalledTimes(1);
      expect(onSaveCustomization).toHaveBeenLastCalledWith('booking-1', {
        [firstEdit.field]: firstEdit.saved,
      });
      await expect.element(secondInput).toBeDisabled();
      expect(unloadPrevented()).toBe(true);

      // Act
      first.resolve(customizationAck({ [firstEdit.field]: firstEdit.saved }));
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenNthCalledWith(2, 'booking-1', {
        [secondEdit.field]: secondEdit.saved,
      });
      expect(store.getCustomization('booking-1')).toEqual({ [secondEdit.field]: secondEdit.saved });
      await expect.element(firstInput).toBeEnabled();
      await expect.element(secondInput).toBeDisabled();
      await expect.element(secondInput).toHaveValue(secondEdit.value);
      await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
      await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();

      // Act
      await nextButton().click();

      // Assert
      await expect.element(nextButton()).toBeDisabled();
      await expect
        .element(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' }))
        .toBeVisible();
      expect(onPreviewEmail).not.toHaveBeenCalled();

      // Act
      second.resolve(
        customizationAck({
          [firstEdit.field]: firstEdit.saved,
          [secondEdit.field]: secondEdit.saved,
        }),
      );

      // Assert
      await expect.element(page.getByTestId('email-preview')).toBeVisible();
      expect(onPreviewEmail).toHaveBeenCalledExactlyOnceWith(
        'booking-1',
        {},
        mailTimeZone,
        expect.any(AbortSignal),
      );
      expect(unloadPrevented()).toBe(false);
      expect(store.getCustomization('booking-1')).toEqual({});
      await progressStep('Anpassungen').click();
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expect.element(firstInput).toHaveValue(firstEdit.value);
      await expect.element(secondInput).toHaveValue(secondEdit.value);
    },
  );

  it.each(['First hint', 'Newer hint'])(
    'Autosave_NewerStoredFieldIdentity(%s)_Expect_OlderAcknowledgmentCannotClearItsIdentity',
    async (latestValue) => {
      // Arrange
      autosaveClock();
      const first = deferred<SavedCustomization>();
      const second = deferred<SavedCustomization>();
      const onSaveCustomization = vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
      const firstView = renderWizard({ onSaveCustomization, onPreviewEmail });
      await selectBookings([0]);
      await nextButton().click();
      const input = page.getByTestId('additional-hint-textarea-booking-1');
      await completeInput(input, 'First hint');
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      await expect.element(input).toBeDisabled();

      // Act
      const latestField = { value: latestValue, version: 'newer-stored-identity' };
      const key = seedDraft(1, 'booking-1', { additional_hint_text: latestField });
      first.resolve(
        customizationAck({
          additional_hint_text: 'First hint',
          assigned_time_slot_overwrite: newerAppointment,
        }),
      );
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      await expect.element(input).toHaveValue('First hint');
      await expect
        .element(page.getByTestId('timeslot-overwrite-input-booking-1'))
        .toHaveValue('2024-12-07T20:15');
      expect(onSaveCustomization).toHaveBeenCalledTimes(1);
      expect(JSON.parse(localStorage.getItem(key)!).fields.additional_hint_text).toEqual(
        latestField,
      );
      expect(latestField.value).toBe(latestValue);
      expect(unloadPrevented()).toBe(false);
      expect(onPreviewEmail).not.toHaveBeenCalled();

      // Act
      await firstView.unmount();
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.additional_hint_text = 'First hint';
      booking.confirmation!.assigned_time_slot_overwrite = newerAppointment;
      renderWizard({
        allBookings: [booking],
        onSaveCustomization,
        onPreviewEmail,
      });
      await selectBookings([0]);
      await nextButton().click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(onSaveCustomization).toHaveBeenNthCalledWith(2, 'booking-1', {
        additional_hint_text: latestValue,
      });
      await expect.element(input).toHaveValue(latestValue);
      expect(unloadPrevented()).toBe(true);
      expect(onPreviewEmail).not.toHaveBeenCalled();

      // Act
      await nextButton().click();
      second.resolve(
        customizationAck({
          additional_hint_text: latestValue,
          assigned_time_slot_overwrite: newerAppointment,
        }),
      );

      // Assert
      await expect.element(page.getByTestId('email-preview')).toBeVisible();
      expect(onPreviewEmail).toHaveBeenCalledWith(
        'booking-1',
        {},
        expect.any(String),
        expect.any(AbortSignal),
      );
      await expect
        .element(page.getByTestId('email-preview-slot-warning'))
        .toHaveTextContent('07.12.2024 20:15 Uhr');
      await expect
        .element(page.getByTestId('email-preview-hint-warning'))
        .toHaveTextContent(latestValue);
      expect(unloadPrevented()).toBe(false);
      expect(localStorage.getItem(key)).toBeNull();
    },
  );

  it('Navigate_InFlightFailureThenIndependentEdit_Expect_NoPreviewUntilExplicitFieldRetry', async () => {
    // Arrange
    autosaveClock();
    const first = deferred<SavedCustomization>();
    const onSaveCustomization = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(customizationAck({ additional_hint_text: 'Newest' }))
      .mockResolvedValueOnce(
        customizationAck({
          assigned_time_slot_overwrite: appointment,
          additional_hint_text: 'Newest',
        }),
      );
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    renderWizard({ onSaveCustomization, onPreviewEmail });
    await selectBookings([0]);
    await nextButton().click();
    const input = page.getByTestId('timeslot-overwrite-input-booking-1');
    const hint = page.getByTestId('additional-hint-textarea-booking-1');
    await completeInput(input, '2024-12-06T19:30');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await completeInput(hint, 'Newest');

    // Act
    await progressStep('Vorschau').click();
    await nextButton().click();

    // Assert
    expect(onPreviewEmail).not.toHaveBeenCalled();
    await expect.element(nextButton()).toBeDisabled();

    // Act
    first.reject(new Error('Offline'));

    // Assert
    await expect.element(nextButton()).toBeEnabled();
    await expect.element(input).toHaveValue('2024-12-06T19:30');
    await expect.element(input).toBeDisabled();
    await expect.element(hint).toHaveValue('Newest');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    expect(onSaveCustomization).toHaveBeenNthCalledWith(2, 'booking-1', {
      additional_hint_text: 'Newest',
    });
    expect(onPreviewEmail).not.toHaveBeenCalled();

    // Act
    await nextButton().click();

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledTimes(2);
    expect(onPreviewEmail).not.toHaveBeenCalled();

    // Act
    await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await nextButton().click();

    // Assert
    expect(onSaveCustomization).toHaveBeenNthCalledWith(3, 'booking-1', {
      assigned_time_slot_overwrite: appointment,
    });
    await expect.element(page.getByTestId('email-preview')).toBeVisible();
  });

  it('Customize_ClosedDeadline(2026-11-16T00:00:00Z)_Expect_DisabledFieldsAndNoWrite', async () => {
    // Arrange
    const routePlanningDeadline = '2026-11-16T00:00:00Z';
    autosaveClock();
    const onSaveCustomization = vi.fn();
    renderWizard({ routePlanningDeadline, onSaveCustomization });
    await selectBookings([0]);

    // Act
    await nextButton().click();

    // Assert
    await expect.element(page.getByTestId('timeslot-overwrite-input-booking-1')).toBeDisabled();
    await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toBeDisabled();
    expect(onSaveCustomization).not.toHaveBeenCalled();
  });

  it('Customize_DeadlineCrossed_Expect_EditingEnabledFromInstanceClock', async () => {
    // Arrange
    autosaveClock();
    renderWizard({ routePlanningDeadline: '2026-11-16T00:00:00Z' });
    await selectBookings([0]);
    await nextButton().click();
    const input = page.getByTestId('additional-hint-textarea-booking-1');
    await expect.element(input).toBeDisabled();

    // Act
    await vi.advanceTimersByTimeAsync(1000);

    // Assert
    await expect.element(input).toBeEnabled();
  });

  it.each([
    { input: '2024-12-07T20:15', timestamp: newerAppointment },
    { input: '', timestamp: null },
  ])(
    'Customize_SentAppointment($input)_Expect_RestoredPickerUntilApprovalThenExactPatch',
    async ({ input: localInput, timestamp }) => {
      // Arrange
      autosaveClock();
      const onSaveCustomization = vi
        .fn()
        .mockResolvedValue(customizationAck({ assigned_time_slot_overwrite: timestamp }));
      const view = renderWizard({ onSaveCustomization });
      await selectBookings([0]);
      await nextButton().click();
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.confirmation_sent = true;
      booking.confirmation!.assigned_time_slot_overwrite = appointment;
      await view.rerender({ allBookings: [booking] });
      const picker = page.getByTestId('timeslot-overwrite-input-booking-1');
      // Act
      await completeInput(picker, localInput);
      // Assert
      await expect.element(page.getByRole('dialog')).toBeVisible();
      await expect.element(picker).toHaveValue('2024-12-06T19:30');
      expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
      expect(unloadPrevented()).toBe(false);
      // Act
      await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      // Assert
      await expect.element(picker).toHaveValue('2024-12-06T19:30');
      expect(onSaveCustomization).not.toHaveBeenCalled();
      expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
      // Act
      await completeInput(picker, localInput);
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      // Assert
      expect(
        JSON.parse(localStorage.getItem(draftKey(1, 'booking-1'))!).fields
          .assigned_time_slot_overwrite.value,
      ).toBe(timestamp);
      // Act
      await vi.advanceTimersByTimeAsync(immediateSave_ms);
      // Assert
      expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
        assigned_time_slot_overwrite: timestamp,
      });
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      expect(booking.confirmation!.confirmation_sent).toBe(true);
    },
  );

  it.each(['cancel', 'failed', 'saved'] as const)(
    'Customize_SentConfirmation(%s)_Expect_ApprovalBeforeStagingAndAtomicSentFlag',
    async (outcome) => {
      // Arrange
      autosaveClock();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const onSaveCustomization =
        outcome === 'failed'
          ? vi.fn().mockRejectedValue(new Error('Offline'))
          : vi.fn().mockResolvedValue(customizationAck({ additional_hint_text: 'Approved hint' }));
      const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
      const view = renderWizard({ onSaveCustomization, onPreviewEmail });
      await selectBookings([0]);
      await nextButton().click();
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.confirmation_sent = true;
      await view.rerender({ allBookings: [booking] });
      const input = page.getByTestId('additional-hint-textarea-booking-1');

      // Act
      await input.fill('Approved hint');
      expect(document.activeElement).toBe(input.element());
      await nextButton().click();

      // Assert
      await expect.element(page.getByRole('dialog')).toBeVisible();
      await expect
        .element(page.getByRole('heading', { name: 'Schritt 2: Anpassungen', exact: true }))
        .toBeVisible();
      await expect.element(page.getByText(/Name: Max Mustermann/)).toBeVisible();
      await expect.element(input).toHaveValue('');
      expect(unloadPrevented()).toBe(false);
      await vi.advanceTimersByTimeAsync(2000);
      expect(onSaveCustomization).not.toHaveBeenCalled();
      expect(onPreviewEmail).not.toHaveBeenCalled();

      // Act
      await page
        .getByRole('button', {
          name: outcome === 'cancel' ? 'Abbrechen' : 'Ja, fortfahren',
          exact: true,
        })
        .click();
      if (outcome !== 'cancel') {
        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
        expect(unloadPrevented()).toBe(true);
      }
      await vi.advanceTimersByTimeAsync(immediateSave_ms);

      // Assert
      expect(booking.confirmation!.confirmation_sent).toBe(true);
      if (outcome === 'cancel') {
        expect(onSaveCustomization).not.toHaveBeenCalled();
        await expect.element(input).toHaveValue('');
        expect(unloadPrevented()).toBe(false);
      } else {
        expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
          additional_hint_text: 'Approved hint',
        });
        await expect.element(input).toHaveValue('Approved hint');

        // Act
        if (outcome === 'saved') {
          await input.fill('Another edit');

          // Assert
          await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
          await expect.element(input).toHaveValue('Another edit');
        } else {
          // Assert
          await expect.element(input).toBeDisabled();
          await expect.element(input).toHaveValue('Approved hint');
          await expect
            .element(page.getByRole('button', { name: 'Erneut versuchen', exact: true }))
            .toBeVisible();
          expect(onSaveCustomization).toHaveBeenCalledTimes(1);
        }
      }
    },
  );

  it('Autosave_UnmountWithUnfinishedEdit_Expect_NoWriteAndWarningListenerRemoved', async () => {
    // Arrange
    autosaveClock();
    const onSaveCustomization = vi.fn();
    const view = renderWizard({ onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();
    await page.getByTestId('additional-hint-textarea-booking-1').fill('Unsaved');
    expect(unloadPrevented()).toBe(true);
    expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();

    // Act
    await view.unmount();
    await vi.advanceTimersByTimeAsync(2000);

    // Assert
    expect(onSaveCustomization).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);
    expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
  });

  it('Autosave_UnmountDuringWrite_Expect_NewInstanceRecoversLatestWithoutOldAcknowledgmentClearingIt', async () => {
    // Arrange
    autosaveClock();
    const write = deferred<SavedCustomization>();
    const recoveredWrite = deferred<SavedCustomization>();
    const saveRecovered = vi.fn().mockReturnValue(recoveredWrite.promise);
    const onSaveCustomization = vi.fn().mockReturnValue(write.promise);
    const first = renderWizard({ onSaveCustomization });
    await selectBookings([0]);
    await nextButton().click();
    await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Running');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await completeInput(page.getByTestId('timeslot-overwrite-input-booking-1'), '2024-12-07T20:15');
    const storedLatest = localStorage.getItem(draftKey(1, 'booking-1'));

    // Act
    await first.unmount();
    renderWizard({ onSaveCustomization: saveRecovered });
    await selectBookings([0]);
    await nextButton().click();
    write.resolve(customizationAck({ additional_hint_text: 'Running' }));
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      additional_hint_text: 'Running',
    });
    await expect
      .element(page.getByTestId('additional-hint-textarea-booking-1'))
      .toHaveValue('Running');
    expect(saveRecovered).toHaveBeenCalledExactlyOnceWith('booking-1', {
      additional_hint_text: 'Running',
      assigned_time_slot_overwrite: newerAppointment,
    });
    await expect
      .element(page.getByTestId('timeslot-overwrite-input-booking-1'))
      .toHaveValue('2024-12-07T20:15');
    expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBe(storedLatest);
    await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
    expect(unloadPrevented()).toBe(true);

    // Act
    recoveredWrite.resolve(
      customizationAck({
        additional_hint_text: 'Running',
        assigned_time_slot_overwrite: newerAppointment,
      }),
    );

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    expect(localStorage.getItem(draftKey(1, 'booking-1'))).toBeNull();
    expect(unloadPrevented()).toBe(false);
  });

  it('Autosave_IndependentWizards_Expect_IsolatedFailuresSuccessAndRetry', async () => {
    // Arrange
    autosaveClock();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const retry = deferred<SavedCustomization>();
    const firstSave = vi
      .fn()
      .mockRejectedValueOnce(new Error('First editor offline'))
      .mockReturnValueOnce(retry.promise);
    const secondSave = vi
      .fn()
      .mockResolvedValue(customizationAck({ additional_hint_text: 'Second editor' }));
    const first = renderWizard({ onSaveCustomization: firstSave }).locator;
    const second = renderWizard({ onSaveCustomization: secondSave }).locator;
    for (const [root, value] of [
      [first, 'First editor'],
      [second, 'Second editor'],
    ] as const) {
      await root.getByRole('checkbox', recipientCheckbox).first().click();
      await root.getByRole('button', { name: 'Weiter', exact: true }).click();
      await completeInput(root.getByTestId('additional-hint-textarea-booking-1'), value);
    }

    // Act
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(firstSave).toHaveBeenCalledExactlyOnceWith('booking-1', {
      additional_hint_text: 'First editor',
    });
    expect(secondSave).toHaveBeenCalledExactlyOnceWith('booking-1', {
      additional_hint_text: 'Second editor',
    });
    await expect.element(first.getByText('First editor offline', { exact: true })).toBeVisible();
    await expect
      .element(first.getByTestId('additional-hint-textarea-booking-1'))
      .toHaveValue('First editor');
    await expect.element(first.getByTestId('autosave-success')).not.toBeInTheDocument();
    await expect.element(second.getByTestId('autosave-success')).toBeVisible();
    await expect
      .element(second.getByText('First editor offline', { exact: true }))
      .not.toBeInTheDocument();
    expect(unloadPrevented()).toBe(true);

    // Act
    await first.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

    // Assert
    await expect.element(first.getByTestId('autosave-loading')).toBeVisible();
    await expect.element(second.getByTestId('autosave-success')).toBeVisible();
    expect(unloadPrevented()).toBe(true);

    // Act
    retry.resolve(customizationAck({ additional_hint_text: 'First editor' }));

    // Assert
    await expect.element(first.getByTestId('autosave-success')).toBeVisible();
    expect(firstSave).toHaveBeenCalledTimes(2);
    expect(secondSave).toHaveBeenCalledTimes(1);
    expect(unloadPrevented()).toBe(false);
  });
  it('EmailWizard_CustomizationEdit_Expect_ImmediatePatchAndFlushBeforePreview', async () => {
    // Arrange
    autosaveClock();
    const write = deferred<SavedCustomization>();
    const acknowledgment = {
      bookingId: 'booking-1',
      documentId: 'conf-1',
      confirmationSent: false,
      assigned_time_slot: mockBookings[0].confirmation!.assigned_time_slot!,
      assigned_team: null,
      assigned_time_slot_overwrite: appointment,
      additional_hint_text: 'Saved hint',
    };
    const onSaveCustomization = vi.fn().mockReturnValue(write.promise);
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    renderWizard({ onSaveCustomization, onPreviewEmail });
    await selectBookings([0]);
    await nextButton().click();

    // Act
    await completeInput(page.getByTestId('timeslot-overwrite-input-booking-1'), '2024-12-06T19:30');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      assigned_time_slot_overwrite: appointment,
    });
    await expect.element(page.getByTestId('autosave-loading')).toBeVisible();

    // Act
    await nextButton().click();
    expect(onPreviewEmail).not.toHaveBeenCalled();
    await expect.element(nextButton()).toBeDisabled();
    write.resolve(acknowledgment);

    // Assert
    await expect.element(page.getByTestId('email-preview')).toBeVisible();
    expect(onSaveCustomization).toHaveBeenCalledExactlyOnceWith('booking-1', {
      assigned_time_slot_overwrite: appointment,
    });
    expect(onPreviewEmail).toHaveBeenCalledWith(
      'booking-1',
      {},
      expect.any(String),
      expect.any(AbortSignal),
    );
    await expect
      .element(page.getByTestId('email-preview-slot-warning'))
      .toHaveTextContent('06.12.2024 19:30 Uhr');
    await expect
      .element(page.getByTestId('email-preview-hint-warning'))
      .toHaveTextContent('Saved hint');

    // Act
    await progressStep('Anpassungen').click();

    // Assert
    await expect
      .element(page.getByTestId('timeslot-overwrite-input-booking-1'))
      .toHaveValue('2024-12-06T19:30');
    await expect
      .element(page.getByTestId('additional-hint-textarea-booking-1'))
      .toHaveValue('Saved hint');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.mocked(useEmailSelectionStore).mockClear();
    navigation.beforeNavigate.mockClear();
  });

  it('Render_InitialState_Expect_FiveStepsAndEmptySelectionWithLockedNavigation', async () => {
    // Arrange
    const labels = ['Auswahl', 'Anpassungen', 'Vorschau', 'Bestätigung', 'Ergebnisse'];
    const progress = page.getByTestId('email-wizard-progress');
    const back = page.getByRole('button', { name: 'Zurück', exact: true });
    const next = nextButton();

    // Act
    renderWizard();

    // Assert
    await expect.element(progress).toBeVisible();
    expect(progress.getByRole('button').elements()).toHaveLength(labels.length);
    for (const label of labels) {
      await expect.element(progressStep(label)).toBeVisible();
    }
    await expect.element(progressStep('Auswahl')).toHaveClass('font-semibold');
    await expect.element(progressStep('Auswahl')).toHaveClass('text-blue-600');
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }))
      .toBeVisible();
    await expect
      .element(page.getByRole('button', { name: 'Alle sichtbaren auswählen' }))
      .toBeVisible();
    await expect.element(page.getByText('Max Mustermann', { exact: true })).toBeVisible();
    await expect.element(page.getByText(/^In der Tabelle:/)).toHaveTextContent(/0 ausgewählt/);
    await expect.element(back).toBeVisible();
    await expect.element(back).toBeDisabled();
    await expect.element(next).toBeVisible();
    await expect.element(next).toBeDisabled();
  });

  it('Render_FilteredBookings_Expect_OnlyVisibleBookings', async () => {
    // Arrange
    const sent = {
      ...mockBookings[1],
      confirmation: { ...mockBookings[1].confirmation!, confirmation_sent: true },
    };

    // Act
    renderWizard({ allBookings: [mockBookings[0], sent] });

    // Assert
    await expect.element(page.getByText('Max Mustermann', { exact: true })).toBeVisible();
    await expect.element(page.getByText('Lisa Müller', { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByRole('checkbox', recipientCheckbox)).toBeVisible();
  });

  it('Render_SendCallback_Expect_NoPrematureDispatch', async () => {
    // Arrange
    const onSendEmails = vi.fn().mockResolvedValue(successfulResults);

    // Act
    renderWizard({ onSendEmails });

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }))
      .toBeVisible();
    expect(onSendEmails).not.toHaveBeenCalled();
  });

  it('Render_IndependentWizards_Expect_IsolatedSelectionsAndCustomizations', async () => {
    // Arrange
    const first = renderWizard().locator;
    await first.getByRole('checkbox', recipientCheckbox).first().click();
    await first.getByRole('button', { name: 'Weiter', exact: true }).click();
    await first.getByTestId('additional-hint-textarea-booking-1').fill('First wizard only');

    // Act
    const second = renderWizard().locator;

    // Assert
    await expect.element(second.getByRole('checkbox', recipientCheckbox).first()).not.toBeChecked();
    await expect
      .element(second.getByRole('button', { name: 'Weiter', exact: true }))
      .toBeDisabled();
    await expect
      .element(first.getByTestId('additional-hint-textarea-booking-1'))
      .toHaveValue('First wizard only');

    // Act
    await second.getByRole('checkbox', recipientCheckbox).first().click();
    await second.getByRole('button', { name: 'Weiter', exact: true }).click();
    await second.getByTestId('additional-hint-textarea-booking-1').fill('Second wizard only');
    await first.getByRole('button', { name: 'Zurück', exact: true }).click();
    await first.getByRole('checkbox', recipientCheckbox).first().click();

    // Assert
    await expect.element(first.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
    await expect
      .element(second.getByTestId('additional-hint-textarea-booking-1'))
      .toHaveValue('Second wizard only');
    await second.getByRole('button', { name: 'Zurück', exact: true }).click();
    await expect.element(second.getByRole('checkbox', recipientCheckbox).first()).toBeChecked();
  });

  it('Render_EmptyBookings_Expect_EmptyTable', async () => {
    // Arrange
    const emptyState = page.getByText('Keine Buchungen gefunden');

    // Act
    renderWizard({ allBookings: [] });

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }))
      .toBeVisible();
    await expect.element(emptyState).toBeVisible();
    await expect.element(nextButton()).toBeDisabled();
  });

  it('Navigate_SelectedBooking_Expect_CustomizationStep', async () => {
    // Arrange
    renderWizard();
    await selectBookings([0]);
    await expect.element(page.getByRole('checkbox', recipientCheckbox).first()).toBeChecked();
    await expect.element(nextButton()).toBeEnabled();

    // Act
    await nextButton().click();

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 2: Anpassungen' }))
      .toBeVisible();
    await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toBeVisible();
    await expect.element(progressStep('Auswahl').getByText('✓', { exact: true })).toBeVisible();
    await expect.element(progressStep('Anpassungen')).toHaveClass('font-semibold');
  });

  it('Navigate_CustomizationStep_Expect_CanonicalPreview', async () => {
    // Arrange
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    renderWizard({ onPreviewEmail });
    const timeZone = mailTimeZone;

    // Act
    await openPreview([0]);

    // Assert
    await expect.element(page.getByRole('heading', { name: 'Schritt 3: Vorschau' })).toBeVisible();
    await expect
      .element(page.getByTestId('email-preview-subject'))
      .toHaveTextContent(previewContent.subject);
    await expect
      .element(page.getByTestId('email-preview-text'))
      .toHaveTextContent(previewContent.text);
    expect(onPreviewEmail).toHaveBeenCalledExactlyOnceWith(
      'booking-1',
      undefined,
      timeZone,
      expect.any(AbortSignal),
    );
  });

  it('Navigate_ReviewedPreview_Expect_ConfirmationStep', async () => {
    // Arrange
    renderWizard();
    await openPreview([0]);

    // Act
    await finishPreview();

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' }))
      .toBeVisible();
  });

  it('Render_ConfirmationStep_Expect_SelectedCount', async () => {
    // Arrange
    renderWizard();

    // Act
    await openConfirmation([0, 1]);

    // Assert
    await expect.element(page.getByRole('heading', { name: 'Bereit zum Versand' })).toBeVisible();
    await expect.element(page.getByText(/Du wirst 2 Bestätigungs-E-Mails versenden/)).toBeVisible();
  });

  it('Navigate_Back_Expect_PreviousStep', async () => {
    // Arrange
    renderWizard();
    await selectBookings([0]);
    await nextButton().click();

    // Act
    await page.getByRole('button', { name: 'Zurück', exact: true }).click();

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }))
      .toBeVisible();
    await expect.element(page.getByRole('checkbox', recipientCheckbox).first()).toBeChecked();
  });

  it('Navigate_CompletedProgressStep_Expect_DirectNavigation', async () => {
    // Arrange
    renderWizard();
    await openPreview([0]);

    // Act
    await progressStep('Auswahl').click();

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }))
      .toBeVisible();
  });

  it('Navigate_FutureProgressStep_Expect_CurrentStepUnchanged', async () => {
    // Arrange
    renderWizard();
    await selectBookings([0]);

    // Act
    await progressStep('Ergebnisse').click();

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }))
      .toBeVisible();
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
      .not.toBeInTheDocument();
  });

  it('Send_ConfirmationStep_Expect_ConfirmationDialogBeforeDispatch', async () => {
    // Arrange
    const onSendEmails = vi.fn().mockResolvedValue(successfulResults);
    renderWizard({ onSendEmails });
    await openConfirmation([0]);
    await expect.element(initialSendButton()).toBeEnabled();
    await expect
      .element(page.getByRole('button', { name: 'Jetzt versenden', exact: true }))
      .not.toBeInTheDocument();

    // Act
    await initialSendButton().click();

    // Assert
    const dialog = sendConfirmationDialog();
    await expect.element(dialog).toBeVisible();
    expect(onSendEmails).not.toHaveBeenCalled();

    // Act
    await dialog.getByRole('button', { name: 'E-Mails versenden', exact: true }).click();

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
      .toBeVisible();
    expect(onSendEmails).toHaveBeenCalledExactlyOnceWith(['booking-1'], {}, mailTimeZone);
  });

  it('Send_CustomizedBooking_Expect_SavedCustomizationAndReviewedZone', async () => {
    // Arrange
    const customization = {
      assigned_time_slot_overwrite: appointment,
      additional_hint_text: 'Ring the bell',
    };
    const onSaveCustomization = vi
      .fn()
      .mockResolvedValueOnce(customizationAck({ assigned_time_slot_overwrite: appointment }))
      .mockResolvedValueOnce(customizationAck(customization));
    const onSendEmails = vi.fn().mockResolvedValue(successfulResults);
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    renderWizard({ onSaveCustomization, onSendEmails, onPreviewEmail });
    const timeZone = mailTimeZone;
    await selectBookings([0]);
    await page.getByRole('searchbox', { name: 'Nach Name suchen' }).fill('Lisa');
    await expect
      .element(page.getByRole('checkbox', { name: 'Auswählen: Max Mustermann' }))
      .not.toBeInTheDocument();
    await nextButton().click();
    await completeInput(page.getByTestId('timeslot-overwrite-input-booking-1'), '2024-12-06T19:30');
    await expect.poll(() => onSaveCustomization.mock.calls.length).toBe(1);
    await completeInput(
      page.getByTestId('additional-hint-textarea-booking-1'),
      customization.additional_hint_text,
    );
    await nextButton().click();
    await finishPreview();

    // Act
    await confirmSend();

    // Assert
    expect(onSaveCustomization.mock.calls).toEqual([
      ['booking-1', { assigned_time_slot_overwrite: appointment }],
      ['booking-1', { additional_hint_text: customization.additional_hint_text }],
    ]);
    expect(onPreviewEmail).toHaveBeenCalledExactlyOnceWith(
      'booking-1',
      {},
      timeZone,
      expect.any(AbortSignal),
    );
    expect(onSendEmails).toHaveBeenCalledExactlyOnceWith(
      ['booking-1'],
      { 'booking-1': {} },
      timeZone,
    );

    // Act
    await progressStep('Auswahl').click();
    await showAllBookings();

    // Assert
    await expect.element(page.getByRole('checkbox', recipientCheckbox).first()).toBeDisabled();
    await expect.element(page.getByTestId('confirmed-sent')).toBeVisible();
  });

  it('Send_CancelDialog_Expect_NoDispatchAndConfirmationStep', async () => {
    // Arrange
    const onSendEmails = vi.fn().mockResolvedValue(successfulResults);
    renderWizard({ onSendEmails });
    await openConfirmation([0]);
    await initialSendButton().click();

    // Act
    await sendConfirmationDialog().getByRole('button', { name: 'Abbrechen', exact: true }).click();

    // Assert
    await expect.element(sendConfirmationDialog()).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' }))
      .toBeVisible();
    expect(onSendEmails).not.toHaveBeenCalled();
  });

  it('Send_Success_Expect_ResultsStep', async () => {
    // Arrange
    renderWizard({ onSendEmails: vi.fn().mockResolvedValue(successfulResults) });
    await openConfirmation([0]);

    // Act
    await confirmSend();

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
      .toBeVisible();
    await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
  });

  it.each(['post-dispatch-write', 'partial-response'])(
    'Recovery_%s_Expect_SeparateRiskApprovalAndReadOnlyStatusChecks',
    async (responseKind) => {
      // Arrange
      const onSendEmails = vi
        .fn()
        .mockResolvedValueOnce(
          new Map<string, EmailSendResult>([
            ['booking-1', { success: true }],
            ...(responseKind === 'post-dispatch-write'
              ? [
                  [
                    'booking-2',
                    { success: false, error: UNCERTAIN_DELIVERY_MESSAGE, deliveryUncertain: true },
                  ] as [string, EmailSendResult],
                ]
              : []),
          ]),
        )
        .mockResolvedValueOnce(recoveredResults);
      const onReconcileSentStatus = vi
        .fn()
        .mockResolvedValue({ 'booking-2': { confirmationSent: false } });
      renderWizard({ onSendEmails, onReconcileSentStatus });
      await openConfirmation([0, 1]);
      await confirmSend();

      // Act
      await page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }).click();

      // Assert
      expect(onReconcileSentStatus).toHaveBeenCalledExactlyOnceWith(['booking-2']);
      expect(onSendEmails).toHaveBeenCalledTimes(1);
      await expect
        .element(page.getByText('Zustellung ungewiss', { exact: true }).first())
        .toBeVisible();
      await expect
        .element(page.getByRole('button', { name: /Fehlgeschlagene E-Mails/ }))
        .not.toBeInTheDocument();

      // Act
      await page
        .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true })
        .click();
      await expect
        .element(page.getByRole('heading', { name: 'Risiko doppelter Zustellung', exact: true }))
        .toBeVisible();
      await expect
        .element(page.getByRole('dialog'))
        .toHaveTextContent(
          'Die Zustellung kann bereits erfolgt sein. Der Versandstatus kann nicht belegen, welcher Zustellversuch erfolgreich war. Ein erneuter Versand ungeklärter E-Mails kann zu doppelten Zustellungen führen. Möchtest du nur die Buchungen erneut versenden, deren Zustellung weiterhin ungeklärt ist?',
        );
      await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();

      // Assert
      expect(onSendEmails).toHaveBeenCalledTimes(1);

      // Act
      await page
        .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true })
        .click();
      await page
        .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
        .click();

      // Assert
      expect(onSendEmails).toHaveBeenNthCalledWith(2, ['booking-2'], {}, mailTimeZone);
      expect(page.getByText('E-Mail versendet', { exact: true }).elements()).toHaveLength(2);
    },
  );

  it('Recovery_OnlineWhileRiskDialogOpen_Expect_CurrentConfirmedSentTargetNeverResent', async () => {
    // Arrange
    const onSendEmails = vi
      .fn()
      .mockResolvedValue(new Map([['booking-1', { success: false, deliveryUncertain: true }]]));
    const onReconcileSentStatus = vi.fn().mockResolvedValue({
      'booking-1': { confirmationSent: true, confirmationDocumentId: 'conf-1' },
      unrelated: { confirmationSent: true, confirmationDocumentId: 'unrelated-conf' },
    });
    renderWizard({ onSendEmails, onReconcileSentStatus });
    await openConfirmation([0]);
    await confirmSend();
    await page
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true })
      .click();

    // Act
    window.dispatchEvent(new Event('online'));
    await expect
      .element(
        page.getByText(
          /Versandstatus bestätigt; daraus lässt sich kein bestimmter Zustellversuch ableiten/,
        ),
      )
      .toBeVisible();
    await page
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
      .click();

    // Assert
    expect(onReconcileSentStatus).toHaveBeenCalledExactlyOnceWith(['booking-1']);
    expect(onSendEmails).toHaveBeenCalledTimes(1);
  });

  it('Recovery_ApprovedResendRejectedBeforeDispatch_Expect_StickyUncertaintyAndAnotherRiskApproval', async () => {
    // Arrange
    const onSendEmails = vi
      .fn()
      .mockResolvedValueOnce(
        new Map<string, EmailSendResult>([
          ['booking-1', { success: true }],
          ['booking-2', { success: false, deliveryUncertain: true, error: 'Response lost' }],
        ]),
      )
      .mockResolvedValueOnce(
        new Map<string, EmailSendResult>([
          ['booking-2', { success: false, error: 'Assignment removed before transport' }],
        ]),
      )
      .mockResolvedValueOnce(recoveredResults);
    renderWizard({ onSendEmails });
    await openConfirmation([0, 1]);
    await confirmSend();

    // Act
    await page
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
      .click();

    // Assert
    const [alreadySent, unresolved] = await Promise.all(mockBookings.map(resultFor));
    const rejection = 'Fehler: Assignment removed before transport';
    await expect.element(unresolved).toHaveTextContent(rejection);
    await expect.element(unresolved).toHaveTextContent('Zustellung ungewiss');
    await expect.element(alreadySent).not.toHaveTextContent(rejection);
    await expect.element(alreadySent).not.toHaveTextContent('Zustellung ungewiss');
    await expect
      .element(page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }))
      .not.toBeInTheDocument();
    await expect.element(alreadySent).toHaveTextContent('E-Mail versendet');
    await expect
      .element(page.getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)' }))
      .toBeEnabled();
    expect(onSendEmails).toHaveBeenCalledTimes(2);

    // Act
    await page
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true })
      .click();
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();

    // Assert
    expect(onSendEmails).toHaveBeenCalledTimes(2);

    // Act
    await page
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
      .click();

    // Assert
    expect(onSendEmails).toHaveBeenCalledTimes(3);
    for (const call of onSendEmails.mock.calls.slice(1)) expect(call[0]).toEqual(['booking-2']);
    await expect.element(unresolved).toHaveTextContent('E-Mail versendet');
    await expect.element(unresolved).not.toHaveTextContent('Zustellung ungewiss');
    await expect.element(unresolved).not.toHaveTextContent(rejection);
    await expect.element(alreadySent).toHaveTextContent('E-Mail versendet');
  });

  it.each(['throws', 'empty', 'partial'])(
    'Recovery_SuccessWithoutLocalIdentityAnd%sRead_Expect_NoReplayUntilVerifiedStatusMaterializes',
    async (failure) => {
      // Arrange
      const allBookings = mockBookings.map((booking) => ({ ...booking, confirmation: undefined }));
      const onSendEmails = vi.fn().mockResolvedValue(
        new Map<string, EmailSendResult>([
          ['booking-1', { success: true }],
          ['booking-2', { success: true }],
        ]),
      );
      const confirmedStatuses = {
        'booking-1': {
          confirmationSent: true,
          confirmationDocumentId: 'verified-first-confirmation',
        },
        'booking-2': {
          confirmationSent: true,
          confirmationDocumentId: 'verified-second-confirmation',
        },
      };
      const onReconcileSentStatus = vi.fn();
      if (failure === 'throws') onReconcileSentStatus.mockRejectedValueOnce(new Error('Offline'));
      else
        onReconcileSentStatus.mockResolvedValueOnce(
          failure === 'partial' ? { 'booking-1': confirmedStatuses['booking-1'] } : {},
        );
      onReconcileSentStatus.mockResolvedValue(confirmedStatuses);
      renderWizard({
        allBookings,
        onSendEmails,
        onReconcileSentStatus,
      });
      await showAllBookings();
      await openConfirmation([0, 1]);
      await confirmSend();

      // Assert
      await expect
        .element(
          page.getByText(
            /Die E-Mail wurde versendet, aber der aktuelle Bestätigungsstatus ist nicht verfügbar/,
          ),
        )
        .toBeVisible();
      expect(onSendEmails).toHaveBeenCalledTimes(1);

      // Act
      await page.getByRole('button', { name: 'Neue E-Mails versenden', exact: true }).click();
      await selectBookings(failure === 'partial' ? [1] : [0, 1]);
      await nextButton().click();
      await nextButton().click();
      const resultsButton = page.getByRole('button', {
        name: 'Zurück zu Ergebnissen',
        exact: true,
      });
      await expect.element(resultsButton).toBeEnabled();
      await resultsButton.click();
      await progressStep('Bestätigung').click();

      // Assert
      await expect.element(initialSendButton()).toBeDisabled();
      await expect
        .element(page.getByRole('button', { name: /Ungeklärte E-Mails erneut versenden/ }))
        .not.toBeInTheDocument();
      expect(onSendEmails).toHaveBeenCalledTimes(1);

      // Act
      await page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }).click();
      await page.getByRole('button', { name: 'Zurück', exact: true }).click();
      await progressStep('Auswahl').click();
      await expect.element(page.getByRole('checkbox', recipientCheckbox).first()).toBeVisible();

      // Assert
      expect(onReconcileSentStatus).toHaveBeenCalledTimes(2);
      expect(onReconcileSentStatus).toHaveBeenLastCalledWith(
        failure === 'partial' ? ['booking-2'] : ['booking-1', 'booking-2'],
      );
      for (const checkbox of page.getByRole('checkbox', recipientCheckbox).all())
        await expect.element(checkbox).toBeDisabled();
      expect(onSendEmails).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['deselect', 'reset', 'customize'])(
    'Recovery_%sUnresolvedBooking_Expect_RetainedOutcomeAndSeparateResendApproval',
    async (change) => {
      // Arrange
      const onSendEmails = vi
        .fn()
        .mockResolvedValueOnce(
          new Map<string, EmailSendResult>([
            ['booking-1', { success: false, deliveryUncertain: true }],
          ]),
        )
        .mockResolvedValueOnce(successfulResults);
      renderWizard({ onSendEmails });
      await openConfirmation([0]);
      await confirmSend();

      // Act
      if (change === 'reset') {
        await page.getByRole('button', { name: 'Neue E-Mails versenden', exact: true }).click();
        await selectBookings([0]);
        await nextButton().click();
      } else if (change === 'deselect') {
        await progressStep('Auswahl').click();
        await page.getByRole('button', { name: 'Auswahl aufheben', exact: true }).click();
        await selectBookings([0]);
        await nextButton().click();
      } else {
        await progressStep('Anpassungen').click();
        await completeInput(
          page.getByTestId('additional-hint-textarea-booking-1'),
          'Current saved hint',
        );
      }
      await nextButton().click();
      const returnToResults = page.getByRole('button', {
        name: 'Zurück zu Ergebnissen',
        exact: true,
      });
      await expect.element(returnToResults).toBeEnabled();
      await returnToResults.click();
      await progressStep('Bestätigung').click();

      // Assert
      expect(onSendEmails).toHaveBeenCalledTimes(1);
      await expect.element(initialSendButton()).toBeDisabled();
      await expect
        .element(page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }))
        .toBeVisible();
      await expect
        .element(page.getByText('Zustellung ungewiss', { exact: true }).last())
        .toBeVisible();

      // Act
      await page
        .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true })
        .click();
      await page
        .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
        .click();

      // Assert
      expect(onSendEmails).toHaveBeenCalledTimes(2);
      expect(onSendEmails).toHaveBeenLastCalledWith(
        ['booking-1'],
        change === 'customize' ? { 'booking-1': {} } : {},
        mailTimeZone,
      );
      await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
    },
  );

  it('Recovery_MixedReselectedBatch_Expect_OrdinaryApprovalExcludesRetainedUnknown', async () => {
    // Arrange
    const onSendEmails = vi
      .fn()
      .mockResolvedValueOnce(
        new Map<string, EmailSendResult>([
          ['booking-1', { success: false, deliveryUncertain: true }],
        ]),
      )
      .mockResolvedValueOnce(recoveredResults)
      .mockResolvedValueOnce(successfulResults);
    renderWizard({ onSendEmails });
    await openConfirmation([0]);
    await confirmSend();

    // Act
    await page.getByRole('button', { name: 'Neue E-Mails versenden', exact: true }).click();
    await openConfirmation([0, 1]);
    await expect
      .element(page.getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)' }))
      .toBeEnabled();
    await confirmSend();

    // Assert
    expect(onSendEmails).toHaveBeenNthCalledWith(2, ['booking-2'], {}, mailTimeZone);
    const [unresolved, alreadySent] = await Promise.all(mockBookings.map(resultFor));
    await expect.element(unresolved).toHaveTextContent('Zustellung ungewiss');
    await expect.element(alreadySent).toHaveTextContent('E-Mail versendet');
    await expect.element(alreadySent).not.toHaveTextContent('Zustellung ungewiss');

    // Act
    await page
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden', exact: true })
      .click();

    // Assert
    expect(onSendEmails).toHaveBeenNthCalledWith(3, ['booking-1'], {}, mailTimeZone);
    await expect.element(unresolved).toHaveTextContent('E-Mail versendet');
    await expect.element(unresolved).not.toHaveTextContent('Zustellung ungewiss');
    await expect.element(alreadySent).toHaveTextContent('E-Mail versendet');
  });

  it.each(['send-success', 'uncertain'])(
    'Recovery_%sWithExistingIdentity_Expect_MissingLocalConfirmationMaterializedAndSelectionDisabled',
    async (outcome) => {
      // Arrange
      const allBookings = [{ ...mockBookings[0], confirmation: undefined }];
      const onSendEmails = vi
        .fn()
        .mockResolvedValue(
          new Map<string, EmailSendResult>([
            [
              'booking-1',
              outcome === 'uncertain'
                ? { success: false, deliveryUncertain: true }
                : { success: true },
            ],
          ]),
        );
      const onReconcileSentStatus = vi.fn().mockResolvedValue({
        'booking-1': {
          confirmationSent: true,
          confirmationDocumentId: 'verified-confirmation-document',
        },
      });
      renderWizard({
        allBookings,
        onSendEmails,
        onReconcileSentStatus,
      });
      await showAllBookings();
      await openConfirmation([0]);
      await confirmSend();

      // Act
      if (outcome === 'uncertain') {
        await page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }).click();
        await expect
          .element(
            page.getByText(
              /Versandstatus bestätigt; daraus lässt sich kein bestimmter Zustellversuch ableiten/,
            ),
          )
          .toBeVisible();
      } else {
        await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
      }
      await page.getByRole('button', { name: 'Neue E-Mails versenden', exact: true }).click();

      // Assert
      await showAllBookings();
      await expect.element(page.getByTestId('confirmed-sent')).toBeVisible();
      await expect.element(page.getByRole('checkbox', recipientCheckbox).first()).toBeDisabled();
      expect(onSendEmails).toHaveBeenCalledTimes(1);
      expect(onReconcileSentStatus).toHaveBeenCalledExactlyOnceWith(['booking-1']);
    },
  );

  it('Recovery_MalformedIdentity(7)_Expect_NoConfirmedClaimOrSentSelection', async () => {
    // Arrange
    const identity = 7;
    const allBookings = [{ ...mockBookings[0], confirmation: undefined }];
    const onSendEmails = vi
      .fn()
      .mockResolvedValue(
        new Map<string, EmailSendResult>([
          ['booking-1', { success: false, deliveryUncertain: true }],
        ]),
      );
    const onReconcileSentStatus = vi.fn().mockResolvedValue({
      'booking-1': { confirmationSent: true, confirmationDocumentId: identity },
    });
    renderWizard({
      allBookings,
      onSendEmails,
      onReconcileSentStatus,
    });
    await showAllBookings();
    await openConfirmation([0]);
    await confirmSend();

    // Act
    await page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }).click();

    // Assert
    await expect
      .element(
        page.getByText(
          /Versandstatus bestätigt; daraus lässt sich kein bestimmter Zustellversuch ableiten/,
        ),
      )
      .not.toBeInTheDocument();
    await expect
      .element(
        page.getByRole('button', {
          name: 'Ungeklärte E-Mails erneut versenden (1)',
          exact: true,
        }),
      )
      .toBeVisible();
    expect(onSendEmails).toHaveBeenCalledTimes(1);

    // Act
    await page.getByRole('button', { name: 'Neue E-Mails versenden', exact: true }).click();

    // Assert
    await expect.element(page.getByRole('checkbox', recipientCheckbox).first()).toBeEnabled();
    await expect.element(page.getByTestId('confirmed-sent')).not.toBeInTheDocument();
  });

  it('Recovery_PendingCustomizationAck_Expect_ReadAfterSavedLatestEditsAndAuthoritativeSentStatus', async () => {
    // Arrange
    const firstSave = deferred<SavedCustomization>();
    const onSaveCustomization = vi
      .fn()
      .mockReturnValueOnce(firstSave.promise)
      .mockResolvedValueOnce(
        customizationAck({
          additional_hint_text: 'First hint',
          assigned_time_slot_overwrite: newerAppointment,
        }),
      );
    const onSendEmails = vi
      .fn()
      .mockResolvedValue(
        new Map<string, EmailSendResult>([
          ['booking-1', { success: false, deliveryUncertain: true }],
        ]),
      );
    const onReconcileSentStatus = vi.fn().mockResolvedValue({
      'booking-1': { confirmationSent: true, confirmationDocumentId: 'conf-1' },
    });
    renderWizard({ onSendEmails, onSaveCustomization, onReconcileSentStatus });
    await openConfirmation([0]);
    await confirmSend();
    autosaveClock();
    await progressStep('Anpassungen').click();
    await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'First hint');
    await vi.advanceTimersByTimeAsync(immediateSave_ms);
    await expect.poll(() => onSaveCustomization.mock.calls.length).toBe(1);

    // Act
    window.dispatchEvent(new Event('online'));
    await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toBeDisabled();
    await completeInput(page.getByTestId('timeslot-overwrite-input-booking-1'), '2024-12-07T20:15');

    // Assert
    expect(onReconcileSentStatus).not.toHaveBeenCalled();
    await expect
      .element(
        page.getByText(
          'Speichere zuerst die Anpassungen, bevor du den Versandstatus prüfst. Durch diese Prüfung wurde keine E-Mail versendet.',
          { exact: true },
        ),
      )
      .toBeVisible();

    // Act
    firstSave.resolve(customizationAck({ additional_hint_text: 'First hint' }));
    await nextButton().click();
    const resultsButton = page.getByRole('button', { name: 'Zurück zu Ergebnissen', exact: true });
    await expect.element(resultsButton).toBeEnabled();
    await resultsButton.click();
    await page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }).click();

    // Assert
    expect(onSaveCustomization).toHaveBeenCalledTimes(2);
    expect(onSaveCustomization).toHaveBeenLastCalledWith('booking-1', {
      assigned_time_slot_overwrite: newerAppointment,
    });
    expect(onReconcileSentStatus).toHaveBeenCalledExactlyOnceWith(['booking-1']);
    await expect
      .element(
        page.getByText(
          /Versandstatus bestätigt; daraus lässt sich kein bestimmter Zustellversuch ableiten/,
        ),
      )
      .toBeVisible();
    expect(onSendEmails).toHaveBeenCalledTimes(1);

    // Act
    await page.getByRole('button', { name: 'Neue E-Mails versenden', exact: true }).click();

    // Assert
    await showAllBookings();
    await expect.element(page.getByRole('checkbox', recipientCheckbox).first()).toBeDisabled();
    await expect.element(page.getByTestId('confirmed-sent')).toBeVisible();
  });

  it('Recovery_StatusReadInCustomizationStep_Expect_EditingWaitsThenRequiresSentApproval', async () => {
    // Arrange
    const read = deferred<Record<string, ReconciledSentStatus>>();
    const onReconcileSentStatus = vi.fn().mockReturnValue(read.promise);
    const onSaveCustomization = vi.fn();
    const onSendEmails = vi
      .fn()
      .mockResolvedValue(
        new Map<string, EmailSendResult>([
          ['booking-1', { success: false, deliveryUncertain: true }],
        ]),
      );
    renderWizard({ onSendEmails, onReconcileSentStatus, onSaveCustomization });
    await openConfirmation([0]);
    await confirmSend();
    await progressStep('Anpassungen').click();
    const hint = page.getByTestId('additional-hint-textarea-booking-1');
    const overwrite = page.getByTestId('timeslot-overwrite-input-booking-1');

    // Act
    window.dispatchEvent(new Event('online'));

    // Assert
    await expect.element(hint).toBeDisabled();
    await expect.element(overwrite).toBeDisabled();
    expect(onSaveCustomization).not.toHaveBeenCalled();
    expect(onReconcileSentStatus).toHaveBeenCalledExactlyOnceWith(['booking-1']);

    // Act
    read.resolve({ 'booking-1': { confirmationSent: true, confirmationDocumentId: 'conf-1' } });
    await expect.element(hint).toBeEnabled();
    await expect.element(overwrite).toBeEnabled();
    await completeInput(hint, 'Requires sent approval');

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Bestätigung erforderlich', exact: true }))
      .toBeVisible();
    expect(onSaveCustomization).not.toHaveBeenCalled();
    expect(onSendEmails).toHaveBeenCalledTimes(1);

    // Act
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();

    // Assert
    await expect.element(hint).toHaveValue('');
    expect(onSaveCustomization).not.toHaveBeenCalled();
  });

  it.each([
    ['False', { 'booking-1': { confirmationSent: false } }],
    ['Missing', {}],
    ['Unavailable', null],
  ] as const)('Recovery_Status%s_Expect_UncertaintyRetainedWithoutDispatch', async (_, flags) => {
    // Arrange
    const onSendEmails = vi
      .fn()
      .mockResolvedValue(new Map([['booking-1', { success: false, deliveryUncertain: true }]]));
    const onReconcileSentStatus =
      flags === null
        ? vi.fn().mockRejectedValue(new Error('Offline'))
        : vi.fn().mockResolvedValue(flags);
    renderWizard({ onSendEmails, onReconcileSentStatus });
    await openConfirmation([0]);
    await confirmSend();

    // Act
    await page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }).click();

    // Assert
    expect(onReconcileSentStatus).toHaveBeenCalledExactlyOnceWith(['booking-1']);
    expect(onSendEmails).toHaveBeenCalledTimes(1);
    await expect
      .element(page.getByText('Zustellung ungewiss', { exact: true }).first())
      .toBeVisible();
    await expect
      .element(page.getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)' }))
      .toBeEnabled();
    await expect
      .element(page.getByRole('button', { name: /Fehlgeschlagene E-Mails/ }))
      .not.toBeInTheDocument();
    if (flags === null)
      await expect
        .element(
          page.getByText(
            'Der Versandstatus ist nicht verfügbar. Prüfe deine Verbindung und Admin-Sitzung und prüfe dann den Versandstatus erneut. Durch diese Prüfung wurde keine E-Mail versendet.',
            { exact: true },
          ),
        )
        .toBeVisible();
  });

  it.each([
    { error: new Error('Network error'), message: 'Network error', state: 'ErrorException' },
    {
      error: 'String error',
      message: 'Fehler beim Versand der E-Mails',
      state: 'NonErrorException',
    },
  ])('Send_$state_Expect_VisibleErrorAndUncertainResults', async ({ error, message }) => {
    // Arrange
    renderWizard({ onSendEmails: vi.fn().mockRejectedValue(error) });
    await openConfirmation([0]);

    // Act
    await confirmSend();

    // Assert
    await expect.element(page.getByText(message, { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
      .toBeVisible();
    await expect
      .element(page.getByText('Zustellung ungewiss', { exact: true }).first())
      .toBeVisible();
  });

  it('Reset_ResultsStep_Expect_SelectionAndDraftsClearedButSavedCustomizationRetained', async () => {
    // Arrange
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    renderWizard({ onSendEmails: vi.fn().mockResolvedValue(failedResults), onPreviewEmail });
    await selectBookings([0]);
    await nextButton().click();
    await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Temporary hint');
    await nextButton().click();
    await finishPreview();
    await confirmSend();

    // Act
    await page.getByRole('button', { name: 'Neue E-Mails versenden' }).click();

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 1: Buchungen auswählen' }))
      .toBeVisible();
    await showAllBookings();
    await expect.element(page.getByRole('checkbox', recipientCheckbox).first()).not.toBeChecked();
    await expect.element(nextButton()).toBeDisabled();

    // Act
    await selectBookings([0]);
    await nextButton().click();

    // Assert
    await expect
      .element(page.getByTestId('additional-hint-textarea-booking-1'))
      .toHaveValue('Temporary hint');

    // Act
    await nextButton().click();

    // Assert
    await expect.element(page.getByTestId('email-preview')).toBeVisible();
    expect(onPreviewEmail).toHaveBeenLastCalledWith(
      'booking-1',
      undefined,
      expect.any(String),
      expect.any(AbortSignal),
    );
  });

  it.each([{ success: true }, { success: false, error: 'Old batch' }])(
    'Send_SelectionChangedAfterResult($success)_Expect_CleanNewBatchWithoutOldRetryTargets',
    async (previousOutcome) => {
      // Arrange
      const onSendEmails = vi
        .fn()
        .mockResolvedValueOnce(new Map<string, EmailSendResult>([['booking-1', previousOutcome]]))
        .mockResolvedValueOnce(recoveredResults);
      const { store } = renderWizard({ onSendEmails });
      await openConfirmation([0]);
      await confirmSend();
      await expect
        .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
        .toBeVisible();
      expect(onSendEmails).toHaveBeenCalledExactlyOnceWith(['booking-1'], {}, mailTimeZone);

      // Act
      await progressStep('Auswahl').click();
      store.clearSelection();
      await page.getByRole('checkbox', { name: 'Auswählen: Lisa Müller', exact: true }).click();
      await nextButton().click();
      await completeInput(page.getByTestId('additional-hint-textarea-booking-2'), 'New batch hint');
      await nextButton().click();

      // Assert
      await expect.element(nextButton()).toBeEnabled();
      await expect
        .element(page.getByRole('button', { name: 'Zurück zu Ergebnissen' }))
        .not.toBeInTheDocument();

      // Act
      await nextButton().click();

      // Assert
      await expect
        .element(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' }))
        .toBeVisible();
      await expect
        .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
        .not.toBeInTheDocument();
      await expect
        .element(page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }))
        .not.toBeInTheDocument();
      expect(onSendEmails).toHaveBeenCalledTimes(1);

      // Act
      await confirmSend();

      // Assert
      await expect
        .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
        .toBeVisible();
      expect(onSendEmails).toHaveBeenNthCalledWith(
        2,
        ['booking-2'],
        { 'booking-2': {} },
        mailTimeZone,
      );
      await expect.element(page.getByText('Old batch', { exact: false })).not.toBeInTheDocument();
      await expect
        .element(page.getByText('Max Mustermann', { exact: true }))
        .not.toBeInTheDocument();
      await expect.element(page.getByText('Lisa Müller', { exact: true })).toBeVisible();
      expect(onSendEmails).toHaveBeenCalledTimes(2);
    },
  );

  it('Retry_FailedEmail_Expect_OnlyFailedBookingResent', async () => {
    // Arrange
    const onSendEmails = vi
      .fn()
      .mockResolvedValueOnce(failedResults)
      .mockResolvedValueOnce(successfulResults);
    renderWizard({ onSendEmails });
    const timeZone = mailTimeZone;
    await openConfirmation([0]);
    await confirmSend();

    // Act
    await page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }).click();

    // Assert
    expect(onSendEmails).toHaveBeenNthCalledWith(2, ['booking-1'], {}, timeZone);
    await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }))
      .not.toBeInTheDocument();
  });

  it.each([
    { error: new Error('Retry failed'), message: 'Retry failed', state: 'ErrorException' },
    {
      error: 'String error',
      message: 'Fehler beim Versand der E-Mails',
      state: 'NonErrorException',
    },
  ])('Retry_$state_Expect_VisibleErrorAndUncertainDelivery', async ({ error, message }) => {
    // Arrange
    const onSendEmails = vi.fn().mockResolvedValueOnce(failedResults).mockRejectedValueOnce(error);
    renderWizard({ onSendEmails });
    await openConfirmation([0]);
    await confirmSend();

    // Act
    await page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }).click();

    // Assert
    await expect.element(page.getByText(message, { exact: true })).toBeVisible();
    await expect
      .element(page.getByText('Zustellung ungewiss', { exact: true }).first())
      .toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Zurück', exact: true })).toBeEnabled();
  });

  it('Send_PendingRequest_Expect_LoadingAndNavigationLockedUntilResults', async () => {
    // Arrange
    const send = deferred<Map<string, EmailSendResult>>();
    const onSendEmails = vi.fn().mockReturnValue(send.promise);
    renderWizard({ onSendEmails });
    const timeZone = mailTimeZone;
    await openConfirmation([0]);

    // Act
    await confirmSend();

    // Assert
    await expect.element(page.getByRole('button', { name: 'Zurück', exact: true })).toBeDisabled();
    for (const button of page.getByTestId('email-wizard-progress').getByRole('button').all()) {
      await expect.element(button).toBeDisabled();
    }
    expect(onSendEmails).toHaveBeenCalledExactlyOnceWith(['booking-1'], {}, timeZone);
    const pendingAction = page.getByRole('button', { name: 'Wird versendet...', exact: true });
    await expect.element(pendingAction).toBeVisible();
    await expect.element(pendingAction).toBeDisabled();

    // Act
    send.resolve(successfulResults);

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
      .toBeVisible();
    await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
    expect(onSendEmails).toHaveBeenCalledExactlyOnceWith(['booking-1'], {}, timeZone);
  });

  it('Navigate_AfterSendError_Expect_ErrorCleared', async () => {
    // Arrange
    renderWizard({ onSendEmails: vi.fn().mockRejectedValue(new Error('Network error')) });
    await openConfirmation([0]);
    await confirmSend();
    await expect.element(page.getByText('Network error', { exact: true })).toBeVisible();

    // Act
    await page.getByRole('button', { name: 'Zurück', exact: true }).click();

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' }))
      .toBeVisible();
    await expect.element(page.getByText('Network error', { exact: true })).not.toBeInTheDocument();
  });

  it('Send_NoCallback_Expect_ConfirmationWithoutDispatch', async () => {
    // Arrange
    renderWizard();
    await openConfirmation([0]);

    // Act
    await confirmSend();

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' }))
      .toBeVisible();
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
      .not.toBeInTheDocument();
    await page.getByRole('button', { name: 'Abbrechen' }).click();
  });

  it('Retry_MixedResults_Expect_PriorSuccessPreserved', async () => {
    // Arrange
    const onSendEmails = vi
      .fn()
      .mockResolvedValueOnce(mixedResults)
      .mockResolvedValueOnce(recoveredResults);
    const { locator } = renderWizard({ onSendEmails });
    const timeZone = mailTimeZone;
    await openConfirmation([0, 1]);
    await confirmSend();
    await expect.element(locator.getByText('E-Mail versendet', { exact: true })).toBeVisible();

    // Act
    await page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }).click();

    // Assert
    expect(onSendEmails).toHaveBeenNthCalledWith(1, ['booking-1', 'booking-2'], {}, timeZone);
    expect(onSendEmails).toHaveBeenNthCalledWith(2, ['booking-2'], {}, timeZone);
    await expect.element(page.getByText('Max Mustermann', { exact: true })).toBeVisible();
    await expect.element(page.getByText('Lisa Müller', { exact: true })).toBeVisible();
    expect(locator.getByText('E-Mail versendet', { exact: true }).elements()).toHaveLength(2);
    await expect.element(page.getByText('Fehler: Failed', { exact: true })).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }))
      .not.toBeInTheDocument();
  });

  it('Retry_RemovedCallback_Expect_ExistingFailureUnchanged', async () => {
    // Arrange
    const onSendEmails = vi.fn().mockResolvedValue(failedResults);
    const { rerender } = renderWizard({ onSendEmails });
    await openConfirmation([0]);
    await confirmSend();
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
      .toBeVisible();
    await rerender({ onSendEmails: undefined });

    // Act
    await page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }).click();

    // Assert
    expect(onSendEmails).toHaveBeenCalledTimes(1);
    await expect.element(page.getByText('Fehler: Failed', { exact: true })).toBeVisible();
  });

  it('Preview_PendingResponse_Expect_NoForwardNavigationUntilLoaded', async () => {
    // Arrange
    const preview = deferred<typeof previewContent>();
    const { container } = renderWizard({
      onPreviewEmail: vi.fn().mockReturnValue(preview.promise),
    });
    const iframeLoaded = deferred<void>();
    let disabledBeforeLoad: boolean | undefined;
    const observer = new MutationObserver(() => {
      const iframe = container.querySelector<HTMLIFrameElement>(
        'iframe[title="HTML-E-Mail-Vorschau"]',
      );
      if (!iframe) return;
      // Mutation observers run before the browser's real srcdoc load event.
      disabledBeforeLoad = (nextButton().element() as HTMLButtonElement).disabled;
      iframe.addEventListener('load', () => iframeLoaded.resolve(), { once: true });
      observer.disconnect();
    });

    // Act
    await openPreview([0]);

    // Assert
    await expect.element(nextButton()).toBeDisabled();
    await expect
      .element(page.getByTestId('email-preview').getByRole('status'))
      .toHaveTextContent('Vorschau wird geladen...');

    // Act
    observer.observe(container, { childList: true, subtree: true });
    preview.resolve(previewContent);
    await iframeLoaded.promise;

    // Assert
    expect(disabledBeforeLoad).toBe(true);
    await expect.element(page.getByTestId('email-preview-body')).toBeVisible();
    await expect.element(nextButton()).toBeEnabled();
  });

  it('Preview_MissingConfiguredZone_Expect_VisibleErrorAndNoRequest', async () => {
    // Arrange
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    renderWizard({ onPreviewEmail, mailTimeZone: '' });

    // Act
    await openPreview([0]);

    // Assert
    await expect.element(page.getByRole('alert')).toHaveTextContent('E-Mail-Zeitzone fehlt');
    await expect.element(nextButton()).toBeDisabled();
    expect(onPreviewEmail).not.toHaveBeenCalled();
  });

  it.each(['Asia/Tokyo', ''])(
    'Send_BrowserZone%s_Expect_ConfiguredZonePreviewDispatchAndRetry',
    async (browserZone) => {
      // Arrange
      setBrowserTimeZone(browserZone);
      const onSendEmails = vi
        .fn()
        .mockResolvedValueOnce(failedResults)
        .mockResolvedValueOnce(successfulResults);
      const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
      renderWizard({ onSendEmails, onPreviewEmail });

      // Act
      await openConfirmation([0]);
      setBrowserTimeZone('America/New_York');
      await confirmSend();
      await page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }).click();

      // Assert
      expect(onPreviewEmail.mock.calls[0][2]).toBe(mailTimeZone);
      expect(onSendEmails.mock.calls.map(([, , zone]) => zone)).toEqual([
        mailTimeZone,
        mailTimeZone,
      ]);
      await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
    },
  );

  it.each([
    { timeZone: '', state: 'MissingZone' },
    { timeZone: 'Pacific/Honolulu', state: 'ChangedZone' },
  ])('Send_Config$state_Expect_ExplicitPreviewRefreshBeforeDispatch', async ({ timeZone }) => {
    // Arrange
    setBrowserTimeZone('Europe/Berlin');
    const onSendEmails = vi.fn().mockResolvedValue(successfulResults);
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    const { rerender } = renderWizard({ onSendEmails, onPreviewEmail });
    await openConfirmation([0]);

    // Act
    await rerender({ mailTimeZone: timeZone });
    await confirmSend();

    // Assert
    expect(onSendEmails).not.toHaveBeenCalled();
    await expect.element(page.getByText(/Die E-Mail-Zeitzone hat sich geändert/)).toBeVisible();
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 4: Bestätigung' }))
      .toBeVisible();

    // Act
    await rerender({ mailTimeZone: 'Europe/Berlin' });
    await confirmSend();

    // Assert
    expect(onSendEmails).not.toHaveBeenCalled();

    // Act
    await rerender({ mailTimeZone: 'America/New_York' });
    await page.getByRole('button', { name: 'Zurück', exact: true }).click();
    await page.getByRole('button', { name: 'Vorschau aktualisieren' }).click();
    await finishPreview();
    await confirmSend();

    // Assert
    expect(onSendEmails).toHaveBeenCalledExactlyOnceWith(['booking-1'], {}, 'America/New_York');
    expect(onPreviewEmail).toHaveBeenLastCalledWith(
      'booking-1',
      undefined,
      'America/New_York',
      expect.any(AbortSignal),
    );
    expect(onPreviewEmail.mock.calls.length).toBeGreaterThan(1);
  });

  it.each([
    { timeZone: '', state: 'MissingZone' },
    { timeZone: 'Pacific/Honolulu', state: 'ChangedZone' },
  ])('Retry_Config$state_Expect_NoDispatchAndVisibleZoneError', async ({ timeZone }) => {
    // Arrange
    setBrowserTimeZone('Europe/Berlin');
    const onSendEmails = vi
      .fn()
      .mockResolvedValueOnce(mixedResults)
      .mockResolvedValueOnce(recoveredResults);
    const onPreviewEmail = vi.fn().mockResolvedValue(previewContent);
    const { rerender } = renderWizard({ onSendEmails, onPreviewEmail });
    await openConfirmation([0, 1]);
    await confirmSend();

    // Act
    await rerender({ mailTimeZone: timeZone });
    await page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }).click();

    // Assert
    expect(onSendEmails).toHaveBeenCalledTimes(1);
    await expect.element(page.getByText(/Die E-Mail-Zeitzone hat sich geändert/)).toBeVisible();
    await expect.element(page.getByText('Fehler: Failed', { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
      .toBeVisible();
    await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();

    // Act
    await rerender({ mailTimeZone: 'Europe/Berlin' });
    await page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }).click();

    // Assert
    expect(onSendEmails).toHaveBeenCalledTimes(1);

    // Act
    await rerender({ mailTimeZone: 'America/New_York' });
    await progressStep('Vorschau').click();
    await page.getByRole('button', { name: 'Vorschau aktualisieren' }).click();
    const returnToResults = page.getByRole('button', {
      name: 'Zurück zu Ergebnissen',
      exact: true,
    });
    await expect.element(page.getByTestId('email-preview-body')).toBeVisible();
    await expect.element(returnToResults).toBeEnabled();
    await returnToResults.click();

    // Assert
    await expect
      .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse' }))
      .toBeVisible();
    await expect.element(page.getByText('Fehler: Failed', { exact: true })).toBeVisible();
    await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
    expect(onSendEmails).toHaveBeenCalledTimes(1);
    expect(onPreviewEmail).toHaveBeenLastCalledWith(
      'booking-1',
      undefined,
      'America/New_York',
      expect.any(AbortSignal),
    );

    // Act
    await page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }).click();

    // Assert
    expect(onSendEmails).toHaveBeenNthCalledWith(2, ['booking-2'], {}, 'America/New_York');
    await expect
      .element(page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }))
      .not.toBeInTheDocument();
    expect(page.getByText('E-Mail versendet', { exact: true }).elements()).toHaveLength(2);
  });

  it.each(['before-dispatch', 'after-results'])(
    'Preview_ChangedCustomization(%s)_Expect_PreviousReviewAndResultsInvalidatedWithoutSelectionChange',
    async (phase) => {
      // Arrange
      const refreshedPreview = deferred<typeof previewContent>();
      const onPreviewEmail = vi
        .fn()
        .mockResolvedValueOnce(previewContent)
        .mockReturnValueOnce(refreshedPreview.promise);
      const onSendEmails = vi.fn().mockResolvedValue(successfulResults);
      renderWizard({ onPreviewEmail, onSendEmails });
      await openConfirmation([0]);
      const previousDispatchCount = phase === 'after-results' ? 1 : 0;
      if (phase === 'after-results') {
        await confirmSend();
        await expect
          .element(page.getByRole('heading', { name: 'Schritt 5: Ergebnisse', exact: true }))
          .toBeVisible();
      }
      await progressStep('Anpassungen').click();

      // Act
      await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Updated hint');
      if (phase === 'after-results') {
        await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      }
      await nextButton().click();

      // Assert
      await expect
        .element(page.getByRole('button', { name: 'Zurück zu Ergebnissen', exact: true }))
        .not.toBeInTheDocument();
      await expect.element(nextButton()).toBeDisabled();
      await expect.element(page.getByTestId('email-preview-body')).not.toBeInTheDocument();
      expect(onPreviewEmail).toHaveBeenLastCalledWith(
        'booking-1',
        {},
        expect.any(String),
        expect.any(AbortSignal),
      );
      await expect
        .element(page.getByTestId('email-preview-hint-warning'))
        .toHaveTextContent('Updated hint');
      expect(onSendEmails).toHaveBeenCalledTimes(previousDispatchCount);

      // Act
      refreshedPreview.resolve(previewContent);
      await finishPreview();

      // Assert
      await expect
        .element(page.getByRole('heading', { name: 'Schritt 4: Bestätigung', exact: true }))
        .toBeVisible();
      await expect
        .element(page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }))
        .not.toBeInTheDocument();
      expect(onSendEmails).toHaveBeenCalledTimes(previousDispatchCount);

      // Act
      await confirmSend();

      // Assert
      expect(onSendEmails).toHaveBeenCalledTimes(previousDispatchCount + 1);
      expect(onSendEmails).toHaveBeenLastCalledWith(
        ['booking-1'],
        { 'booking-1': {} },
        mailTimeZone,
      );
    },
  );

  it('Preview_AbandonedRequest_Expect_StaleResponseCannotAuthorizeSend', async () => {
    // Arrange
    const stale = deferred<typeof previewContent>();
    const current = deferred<typeof previewContent>();
    const onPreviewEmail = vi
      .fn()
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(current.promise);
    renderWizard({ onPreviewEmail });
    await openPreview([0]);
    await expect.poll(() => onPreviewEmail.mock.calls.length).toBe(1);
    const signal = onPreviewEmail.mock.calls[0][3] as AbortSignal;
    await page.getByRole('button', { name: 'Zurück', exact: true }).click();
    await completeInput(page.getByTestId('additional-hint-textarea-booking-1'), 'Current hint');
    await nextButton().click();
    await expect.poll(() => onPreviewEmail.mock.calls.length).toBe(2);

    // Act
    stale.resolve(previewContent);

    // Assert
    expect(signal.aborted).toBe(true);
    await expect.element(nextButton()).toBeDisabled();
    await expect.element(page.getByTestId('email-preview-body')).not.toBeInTheDocument();

    // Act
    current.resolve(previewContent);

    // Assert
    await expect.element(nextButton()).toBeEnabled();
  });

  it('Preview_SwitchBookingWhilePending_Expect_LateResponseCannotReplaceReviewedPreview', async () => {
    // Arrange
    const stale = deferred<typeof previewContent>();
    const currentPreview = {
      subject: 'Lisa subject',
      html: previewContent.html.replace('Canonical email', 'Lisa HTML'),
      text: 'Lisa plain text',
    };
    const onPreviewEmail = vi
      .fn()
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(currentPreview);
    const onSendEmails = vi.fn();
    renderWizard({ onPreviewEmail, onSendEmails });
    await openPreview([0, 1]);
    await expect
      .element(page.getByTestId('email-preview').getByRole('status'))
      .toHaveTextContent('Vorschau wird geladen');
    await expect.element(nextButton()).toBeDisabled();
    const picker = page.getByRole('combobox', { name: 'Vorschau für:' });

    // Act
    await picker.selectOptions('booking-2');

    // Assert
    await expect
      .element(page.getByTestId('email-preview-subject'))
      .toHaveTextContent(currentPreview.subject);
    await expect.element(nextButton()).toBeEnabled();
    expect(onPreviewEmail.mock.calls).toEqual([
      ['booking-1', undefined, mailTimeZone, expect.any(AbortSignal)],
      ['booking-2', undefined, mailTimeZone, expect.any(AbortSignal)],
    ]);

    // Act
    // The dependency ignores cancellation: its old result arrives after the new iframe has loaded.
    stale.resolve(previewContent);
    await stale.promise;

    // Assert
    await expect.element(picker).toHaveValue('booking-2');
    await expect
      .element(page.getByTestId('email-preview-subject'))
      .toHaveTextContent(currentPreview.subject);
    await expect
      .element(page.getByTestId('email-preview-text'))
      .toHaveTextContent(currentPreview.text);
    const srcdoc = page.getByTestId('email-preview-body').element().getAttribute('srcdoc');
    expect(srcdoc).toContain('Lisa HTML');
    expect(srcdoc).not.toContain('Canonical email');
    await expect.element(nextButton()).toBeEnabled();
    expect(onPreviewEmail).toHaveBeenCalledTimes(2);
    expect(onSendEmails).not.toHaveBeenCalled();
  });

  it('Retry_PendingRequest_Expect_DuplicateRetryIgnored', async () => {
    // Arrange
    const retry = deferred<Map<string, EmailSendResult>>();
    const onSendEmails = vi
      .fn()
      .mockResolvedValueOnce(failedResults)
      .mockReturnValueOnce(retry.promise);
    renderWizard({ onSendEmails });
    await openConfirmation([0]);
    await confirmSend();
    const retryButton = page.getByRole('button', {
      name: /Fehlgeschlagene E-Mails erneut versenden/,
    });

    // Act
    await retryButton.click();
    retryButton.element().dispatchEvent(new MouseEvent('click', { bubbles: true }));

    // Assert
    expect(onSendEmails).toHaveBeenCalledTimes(2);
    await expect.element(retryButton).toBeDisabled();
    await expect.element(page.getByRole('button', { name: 'Zurück', exact: true })).toBeDisabled();

    // Act
    retry.resolve(successfulResults);

    // Assert
    await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
  });

  it.each(['initial', 'retry', 'uncertain'] as const)(
    'Dispatch_%sAwaitingFlush_Expect_RepeatedApprovalCannotDispatchTwice',
    async (kind) => {
      // Arrange
      const initialOutcome = new Map<string, EmailSendResult>([
        [
          'booking-1',
          { success: false, ...(kind === 'uncertain' ? { deliveryUncertain: true as const } : {}) },
        ],
      ]);
      const onSendEmails = vi
        .fn()
        .mockResolvedValueOnce(kind === 'initial' ? successfulResults : initialOutcome)
        .mockResolvedValue(successfulResults);
      renderWizard({ onSendEmails });
      await openConfirmation([0]);
      if (kind !== 'initial') await confirmSend();
      let approvalButton;
      if (kind === 'initial') {
        await initialSendButton().click();
        approvalButton = sendConfirmationDialog().getByRole('button', {
          name: 'E-Mails versenden',
          exact: true,
        });
      } else if (kind === 'uncertain') {
        await page
          .getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true })
          .click();
        approvalButton = page.getByRole('button', {
          name: 'Ungeklärte E-Mails erneut versenden',
          exact: true,
        });
      } else {
        approvalButton = page.getByRole('button', {
          name: /Fehlgeschlagene E-Mails erneut versenden/,
        });
      }
      const { gate, scheduler } = holdCustomizationFlush();
      const priorDispatchCount = kind === 'initial' ? 0 : 1;
      const button = approvalButton.element();

      // Act
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      // Assert
      expect(onSendEmails).toHaveBeenCalledTimes(priorDispatchCount);
      expect(scheduler.flush).toHaveBeenCalledExactlyOnceWith(['booking-1']);
      await expect
        .element(page.getByRole('button', { name: 'Zurück', exact: true }))
        .toBeDisabled();

      // Act
      gate.resolve(undefined);

      // Assert
      await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
      expect(onSendEmails).toHaveBeenCalledTimes(priorDispatchCount + 1);
    },
  );

  it('Dispatch_SentFlagChangesDuringFlush_Expect_OnlyCurrentUnsentSiblingDispatched', async () => {
    // Arrange
    const onSendEmails = vi.fn().mockResolvedValue(recoveredResults);
    const { rerender } = renderWizard({ onSendEmails });
    await openConfirmation([0, 1]);
    await initialSendButton().click();
    const { gate } = holdCustomizationFlush();

    // Act
    await sendConfirmationDialog()
      .getByRole('button', { name: 'E-Mails versenden', exact: true })
      .click();
    await rerender({
      allBookings: mockBookings.map((booking, index) =>
        index === 0
          ? { ...booking, confirmation: { ...booking.confirmation!, confirmation_sent: true } }
          : booking,
      ),
    });
    gate.resolve(undefined);

    // Assert
    await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
    expect(onSendEmails).toHaveBeenCalledExactlyOnceWith(['booking-2'], {}, mailTimeZone);
  });
});
