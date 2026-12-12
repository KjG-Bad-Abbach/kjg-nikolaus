import { page, userEvent } from 'vitest/browser';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import EmailCustomizer, { type CustomizationInputs } from './EmailCustomizer.svelte';
import ResultsSummary from './ResultsSummary.svelte';
import type { AdminBooking } from '$lib/types/admin';
import type { ComponentProps } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type { BookingCustomization } from '$lib/stores/emailSelectionStore.svelte';
import type { CustomizationFieldEdits } from '$lib/utils/customizationDrafts';

function localSlotStart(): string {
  const start = new Date('2024-12-05T19:30:00+01:00');
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}T${pad(start.getHours())}:${pad(start.getMinutes())}`;
}

async function completeEdit(input: ReturnType<typeof page.getByTestId>): Promise<void> {
  input.element().dispatchEvent(new Event('change', { bubbles: true }));
  input.element().dispatchEvent(new FocusEvent('blur'));
  await Promise.resolve();
}

async function editAndComplete(
  input: ReturnType<typeof page.getByTestId>,
  value: string,
): Promise<void> {
  await input.fill(value);
  await completeEdit(input);
}

function renderCustomizer(props: Partial<ComponentProps<typeof EmailCustomizer>>) {
  const customizations = new SvelteMap<string, BookingCustomization>();
  const inputs = new SvelteMap<string, CustomizationInputs>();
  return render(EmailCustomizer, {
    selectedBookings: [],
    customizations,
    inputs,
    failedFields: new SvelteMap<string, CustomizationFieldEdits>(),
    onInput: (bookingId, field, value) => {
      const latest = { ...inputs.get(bookingId) };
      if (value === undefined) delete latest[field];
      else latest[field] = value;
      inputs.set(bookingId, latest);
    },
    onRetry: vi.fn(),
    onRestore: (bookingId, field) =>
      inputs.set(bookingId, { ...inputs.get(bookingId), [field]: undefined }),
    canEdit: () => true,
    onCustomizationChange: (bookingId, field, value) => {
      customizations.set(bookingId, { ...customizations.get(bookingId), [field]: value });
    },
    ...props,
  });
}

describe('EmailCustomizer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const mockBookings: AdminBooking[] = [
    {
      id: '1',
      documentId: 'booking-1',
      contact_person: {
        first_name: 'John',
        last_name: 'Doe',
        email: 'john@example.com',
      },
      confirmation: {
        id: 'conf-1',
        assigned_time_slot: {
          id: 'slot-1',
          documentId: 'slot-1',
          start: '2024-12-05T19:30:00+01:00',
          end: '2024-12-05T20:00:00+01:00',
        },
        confirmation_sent: false,
      },
    },
    {
      id: '2',
      documentId: 'booking-2',
      contact_person: {
        first_name: 'Jane',
        last_name: 'Smith',
        email: 'jane@example.com',
      },
      confirmation: {
        id: 'conf-2',
        assigned_time_slot: {
          id: 'slot-2',
          documentId: 'slot-2',
          start: '2024-12-06T18:00:00+01:00',
          end: '2024-12-06T18:30:00+01:00',
        },
        confirmation_sent: false,
      },
    },
  ];

  describe('shared admin scrollbars', () => {
    it.each(['customization', 'results'] as const)(
      'AdminScrollbar_%s_Expect_ThemeDrivenScrollableListOnlyInsideApp',
      async (list) => {
        // Arrange
        const manyBookings = Array.from({ length: 10 }, (_, index) => ({
          ...mockBookings[0],
          documentId: `booking-${index}`,
        }));
        const { container } =
          list === 'customization'
            ? renderCustomizer({ selectedBookings: manyBookings })
            : render(ResultsSummary, {
                selectedBookings: manyBookings,
                results: new Map(
                  manyBookings.map((booking) => [booking.documentId, { success: true }]),
                ),
                isBusy: false,
                onCheckSentStatus: vi.fn(),
                onResendUnresolved: vi.fn(),
              });
        container.classList.add('app');
        const scrollContainer = container.querySelector<HTMLElement>('.overflow-y-auto')!;
        const themeProbe = document.createElement('div');
        container.append(themeProbe);

        // Act
        await expect
          .poll(() => scrollContainer.scrollHeight)
          .toBeGreaterThan(scrollContainer.clientHeight);
        scrollContainer.scrollTop = scrollContainer.scrollHeight;

        // Assert
        expect(scrollContainer.scrollTop).toBeGreaterThan(0);
        expect(getComputedStyle(scrollContainer).maxHeight).toBe('384px');
        expect(getComputedStyle(scrollContainer, '::-webkit-scrollbar').width).toBe('8px');
        for (const [part, color] of [
          ['track', '100'],
          ['thumb', '300'],
        ] as const) {
          themeProbe.style.backgroundColor = `var(--color-gray-${color})`;
          const scrollbarStyle = getComputedStyle(scrollContainer, `::-webkit-scrollbar-${part}`);
          expect(scrollbarStyle.backgroundColor).toBe(getComputedStyle(themeProbe).backgroundColor);
          expect(scrollbarStyle.borderRadius).toBe('4px');
        }

        // Act
        container.style.setProperty('--color-gray-300', 'rgb(1 2 3)');

        // Assert
        expect(getComputedStyle(scrollContainer, '::-webkit-scrollbar-thumb').backgroundColor).toBe(
          'rgb(1, 2, 3)',
        );

        // Act
        container.classList.remove('app');

        // Assert
        expect(getComputedStyle(scrollContainer, '::-webkit-scrollbar').width).toBe('auto');
        expect(getComputedStyle(scrollContainer, '::-webkit-scrollbar-thumb').backgroundColor).toBe(
          'rgba(0, 0, 0, 0)',
        );
      },
    );
  });

  describe('rendering', () => {
    it('EmailCustomizer_NoSelection_Expect_EmptyState', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [],
      });

      // Assert
      await expect
        .element(page.getByText('Wähle zuerst Buchungen aus, um sie anzupassen'))
        .toBeInTheDocument();
    });

    it('EmailCustomizer_SelectedBookings_Expect_CustomizationCards', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: mockBookings,
      });

      // Assert
      await expect.element(page.getByText('John Doe')).toBeInTheDocument();
      await expect.element(page.getByText('Jane Smith')).toBeInTheDocument();
    });

    it('EmailCustomizer_SelectedBookings_Expect_EmailAddresses', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: mockBookings,
      });

      // Assert
      await expect.element(page.getByText('john@example.com')).toBeInTheDocument();
      await expect.element(page.getByText('jane@example.com')).toBeInTheDocument();
    });

    it('EmailCustomizer_AssignedSlot_Expect_StandardizedDateAndTimeRange', async () => {
      // Arrange
      const options = Intl.DateTimeFormat().resolvedOptions();
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
        ...options,
        timeZone: 'Europe/Berlin',
      });

      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Assert
      await expect
        .element(page.getByTestId('booking-timeslot-booking-1'))
        .toHaveTextContent('Zugewiesener Zeitslot: 05.12.2024 19:30 - 20:00 Uhr');
    });

    it.each([
      { scenario: 'missing-confirmation', confirmation: undefined },
      {
        scenario: 'slotless-saved-override',
        confirmation: {
          ...mockBookings[0].confirmation!,
          assigned_time_slot: null,
          assigned_time_slot_overwrite: new Date(2024, 11, 6, 19, 30).toISOString(),
        },
      },
    ])(
      'EmailCustomizer_UnassignedBooking($scenario)_Expect_NoSlotMessageAndDisabledAppointment',
      async ({ confirmation }) => {
        // Arrange
        const bookingWithoutSlot = {
          ...mockBookings[0],
          confirmation,
        };
        const onCustomizationChange = vi.fn();

        // Act
        renderCustomizer({
          selectedBookings: [bookingWithoutSlot],
          onCustomizationChange,
        });

        // Assert
        const card = page.getByTestId('booking-card-booking-1');
        await expect
          .element(card.getByTestId('booking-timeslot-booking-1'))
          .toHaveTextContent('Kein Zeitslot zugewiesen');
        const helper = card.getByTestId('timeslot-overwrite-helper');
        const input = card.getByTestId('timeslot-overwrite-input-booking-1');
        const helperText = (await helper.element()).textContent?.replace(/\s+/g, ' ').trim();
        expect(helperText).toBe(
          'Bitte zuerst auf der Seite „Zeitslot-Zuweisung“ einen Zeitslot zuweisen. Erst danach kann der Termin hier überschrieben werden.',
        );
        await expect.element(input).toBeDisabled();
        const helperId = input.element().getAttribute('aria-describedby');
        expect(document.getElementById(helperId ?? '')).toBe(helper.element());
        const hint = page.getByTestId('additional-hint-textarea-booking-1');
        await expect.element(hint).toBeEnabled();
        expect((hint.element() as HTMLTextAreaElement).readOnly).toBe(false);
        expect(onCustomizationChange).not.toHaveBeenCalled();
      },
    );
  });

  describe('customization fields', () => {
    it.each([
      { timestamp: new Date(2024, 11, 6, 19, 30).toISOString(), input: '2024-12-06T19:30' },
      { timestamp: new Date(2024, 11, 6, 19, 30, 5).toISOString(), input: '2024-12-06T19:30' },
      {
        timestamp: new Date(2024, 11, 6, 19, 30, 5, 123).toISOString(),
        input: '2024-12-06T19:30',
      },
    ])(
      'EmailCustomizer_SavedFields($timestamp)_Expect_MinuteDisplayAndExplicitClearing',
      async ({ timestamp, input: localInput }) => {
        // Arrange
        const booking = structuredClone(mockBookings[0]);
        booking.confirmation!.assigned_time_slot_overwrite = timestamp;
        booking.confirmation!.additional_hint_text = 'Saved hint';
        renderCustomizer({ selectedBookings: [booking] });
        const input = page.getByTestId('timeslot-overwrite-input-booking-1');
        const hint = page.getByTestId('additional-hint-textarea-booking-1');

        // Act / Assert
        await expect.element(input).toHaveValue(localInput);
        await expect.element(hint).toHaveValue('Saved hint');
        await editAndComplete(input, '');
        await expect.element(input).toHaveValue(localSlotStart());
        await expect.element(hint).toHaveValue('Saved hint');
      },
    );
    it('EmailCustomizer_SelectedBooking_Expect_NativeDatetimeInput', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Assert
      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      await expect.element(input).toBeInTheDocument();
      await expect.element(input).toHaveAttribute('type', 'datetime-local');
    });

    it('EmailCustomizer_SelectedBooking_Expect_HintTextarea', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Assert
      const textarea = page.getByTestId('additional-hint-textarea-booking-1');
      await expect.element(textarea).toBeInTheDocument();
      await expect.element(textarea).toHaveAccessibleName('Nachricht an die Familie (optional)');
      await expect
        .element(textarea)
        .toHaveAttribute(
          'placeholder',
          'z. B. Bitte halten Sie die Geschenke vor unserem Besuch bereit.',
        );
      const element = await textarea.element();
      expect(element.tagName).toBe('TEXTAREA');
    });

    it('EmailCustomizer_MultipleBookings_Expect_UniqueFieldIdentifiers', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: mockBookings,
      });

      // Assert
      const overwriteInput1 = page.getByTestId('timeslot-overwrite-input-booking-1');
      await expect.element(overwriteInput1).toBeInTheDocument();

      const hintTextarea1 = page.getByTestId('additional-hint-textarea-booking-1');
      await expect.element(hintTextarea1).toBeInTheDocument();

      const overwriteInput2 = page.getByTestId('timeslot-overwrite-input-booking-2');
      await expect.element(overwriteInput2).toBeInTheDocument();

      const hintTextarea2 = page.getByTestId('additional-hint-textarea-booking-2');
      await expect.element(hintTextarea2).toBeInTheDocument();
      for (const bookingId of ['booking-1', 'booking-2']) {
        const card = page.getByTestId(`booking-card-${bookingId}`);
        const input = card.getByTestId(`timeslot-overwrite-input-${bookingId}`).element();
        const helperId = input.getAttribute('aria-describedby');
        expect(document.getElementById(helperId ?? '')).toBe(
          card.getByTestId('timeslot-overwrite-helper').element(),
        );
      }
    });
  });

  describe('customization interaction', () => {
    describe.each(['change', 'blur'])('%s completion', (completion) => {
      it.each([
        {
          field: 'assigned_time_slot_overwrite',
          testId: 'timeslot-overwrite-input-booking-1',
          value: '2024-12-07T20:15',
          saved: new Date(2024, 11, 7, 20, 15).toISOString(),
        },
        {
          field: 'additional_hint_text',
          testId: 'additional-hint-textarea-booking-1',
          value: 'First line\nSecond line',
          saved: 'First line\nSecond line',
        },
      ])(
        'EmailCustomizer_UnfinishedInput($field)_Expect_LocalValueUntilSingleCompletedSubmission',
        async ({ field, testId, value, saved }) => {
          // Arrange
          const onCustomizationChange = vi.fn();
          renderCustomizer({ selectedBookings: [mockBookings[0]], onCustomizationChange });
          const input = page.getByTestId(testId);
          const element = input.element() as HTMLInputElement | HTMLTextAreaElement;

          // Act
          element.value = value;
          element.dispatchEvent(new Event('input', { bubbles: true }));

          // Assert
          await expect.element(input).toHaveValue(value);
          await expect.element(page.getByText('Nicht gespeichert', { exact: true })).toBeVisible();
          expect(onCustomizationChange).not.toHaveBeenCalled();

          // Act
          element.dispatchEvent(new Event(completion, { bubbles: true }));
          await Promise.resolve();

          // Assert
          expect(onCustomizationChange).toHaveBeenCalledExactlyOnceWith('booking-1', field, saved);

          // Act
          await completeEdit(input);

          // Assert
          expect(onCustomizationChange).toHaveBeenCalledTimes(1);
        },
      );
    });

    it.each([
      {
        field: 'assigned_time_slot_overwrite',
        testId: 'timeslot-overwrite-input-booking-1',
        value: '2024-12-07T20:15',
        savedDisplay: localSlotStart(),
      },
      {
        field: 'additional_hint_text',
        testId: 'additional-hint-textarea-booking-1',
        value: 'Unfinished hint',
        savedDisplay: 'Saved hint',
      },
    ])(
      'EmailCustomizer_RestoreUnfinishedInput($field)_Expect_SavedDisplayWithoutSubmittingOnBlur',
      async ({ testId, value, savedDisplay }) => {
        // Arrange
        const booking = structuredClone(mockBookings[0]);
        booking.confirmation!.additional_hint_text = 'Saved hint';
        const onCustomizationChange = vi.fn();
        renderCustomizer({ selectedBookings: [booking], onCustomizationChange });
        const input = page.getByTestId(testId);
        await expect.element(input).toHaveValue(savedDisplay);

        // Act
        await input.click();
        const element = input.element();
        if (element instanceof HTMLInputElement) {
          element.value = value;
          element.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          await input.fill(value);
        }

        // Assert
        await expect.element(input).toHaveValue(value);
        await expect.element(page.getByText('Nicht gespeichert', { exact: true })).toBeVisible();
        expect(onCustomizationChange).not.toHaveBeenCalled();

        // Act
        await page
          .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
          .click();

        // Assert
        await expect.element(input).toHaveValue(savedDisplay);
        await expect
          .element(page.getByText('Nicht gespeichert', { exact: true }))
          .not.toBeInTheDocument();
        expect(onCustomizationChange).not.toHaveBeenCalled();
      },
    );

    it.each([
      { input: '2024-12-05T19:30', expected: null },
      {
        input: '2024-12-06T19:30',
        expected: new Date(2024, 11, 6, 19, 30).toISOString(),
      },
    ])(
      'EmailCustomizer_OriginalSlotMinute($input)_Expect_ClearOnlyOnMatchingLocalDateAndMinute',
      async ({ input: localInput, expected }) => {
        // Arrange
        const booking = structuredClone(mockBookings[0]);
        booking.confirmation!.assigned_time_slot!.start = new Date(
          2024,
          11,
          5,
          19,
          30,
          5,
          123,
        ).toISOString();
        booking.confirmation!.assigned_time_slot_overwrite = new Date(
          2024,
          11,
          7,
          20,
          15,
        ).toISOString();
        const onCustomizationChange = vi.fn();
        renderCustomizer({ selectedBookings: [booking], onCustomizationChange });

        // Act
        await editAndComplete(page.getByTestId('timeslot-overwrite-input-booking-1'), localInput);

        // Assert
        expect(onCustomizationChange).toHaveBeenCalledExactlyOnceWith(
          'booking-1',
          'assigned_time_slot_overwrite',
          expected,
        );
      },
    );

    it.each([
      { timestamp: new Date(2024, 11, 6, 19, 30).toISOString() },
      { timestamp: new Date(2024, 11, 6, 19, 30, 5, 123).toISOString() },
    ])(
      'EmailCustomizer_LocalEditAndClear($timestamp)_Expect_MinuteUtcTimestampAndExplicitNull',
      async ({ timestamp }) => {
        // Arrange
        const booking = structuredClone(mockBookings[0]);
        booking.confirmation!.assigned_time_slot_overwrite = timestamp;
        const onCustomizationChange = vi.fn();
        renderCustomizer({ selectedBookings: [booking], onCustomizationChange });
        const input = page.getByTestId('timeslot-overwrite-input-booking-1');
        // Act
        await editAndComplete(input, '2024-12-07T20:15');
        await editAndComplete(input, '');
        // Assert
        expect(onCustomizationChange.mock.calls).toEqual([
          [
            'booking-1',
            'assigned_time_slot_overwrite',
            new Date(2024, 11, 7, 20, 15).toISOString(),
          ],
          ['booking-1', 'assigned_time_slot_overwrite', null],
        ]);
      },
    );

    it.each(['', 'Friday evening'])(
      'EmailCustomizer_MalformedLoadedOverride(%s)_Expect_ActionableErrorWithoutFallbackOrWrite',
      async (value) => {
        // Arrange
        const booking = structuredClone(mockBookings[0]);
        booking.confirmation!.assigned_time_slot_overwrite = value;
        const onCustomizationChange = vi.fn();
        // Act
        renderCustomizer({ selectedBookings: [booking], onCustomizationChange });
        // Assert
        await expect
          .element(page.getByRole('alert'))
          .toHaveTextContent(
            /Wähle Datum und Uhrzeit neu oder leere das Feld, um den zugewiesenen Zeitslot zu verwenden\.$/,
          );
        await expect
          .element(page.getByTestId('timeslot-overwrite-input-booking-1'))
          .toHaveValue('');
        expect(onCustomizationChange).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['invalid-calendar', '2024-12-06T19:30', 'Invalid calendar fields'],
      ['invalid-off-grid-calendar', '2024-12-06T19:32', 'Invalid calendar fields'],
      ['unsupported-year', '10000-12-06T19:30', ''],
    ])(
      'EmailCustomizer_InvalidNativeInput(%s)_Expect_ActionableErrorWithoutClearingSavedOverride',
      async (_scenario, value, validationMessage) => {
        // Arrange
        const booking = structuredClone(mockBookings[0]);
        booking.confirmation!.assigned_time_slot_overwrite = new Date(
          '2024-12-06T19:30',
        ).toISOString();
        const onCustomizationChange = vi.fn();
        renderCustomizer({ selectedBookings: [booking], onCustomizationChange });
        const appointment = page.getByTestId('timeslot-overwrite-input-booking-1');
        await expect.element(appointment).toHaveValue('2024-12-06T19:30');
        const input = appointment.element() as HTMLInputElement;

        // Act
        input.value = value;
        input.setCustomValidity(validationMessage);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await completeEdit(appointment);

        // Assert
        await expect.element(page.getByRole('alert')).toHaveTextContent(/gültig.*Datum/i);
        await expect.element(appointment).toHaveValue(value);
        expect(onCustomizationChange).not.toHaveBeenCalled();
      },
    );

    it.each([
      {
        field: 'assigned_time_slot_overwrite',
        testId: 'timeslot-overwrite-input-booking-1',
        initial: new Date(2024, 11, 6, 19, 30).toISOString(),
        selectionStart: 2,
        selectionEnd: 3,
      },
      {
        field: 'additional_hint_text',
        testId: 'additional-hint-textarea-booking-1',
        initial: 'First line\nSecond line',
        selectionStart: 'First line\nSec'.length,
        selectionEnd: 'First line\nSeco'.length,
      },
    ] as const)(
      'EmailCustomizer_KeyboardEdit($field)_Expect_NativeDatetimeOrStableTextCaret',
      async ({ field, testId, initial, selectionStart, selectionEnd }) => {
        // Arrange
        const booking = structuredClone(mockBookings[0]);
        booking.confirmation![field] = initial;
        renderCustomizer({ selectedBookings: [booking] });
        const input = page.getByTestId(testId);
        await input.click();
        const element = input.element() as HTMLInputElement | HTMLTextAreaElement;
        if (field === 'assigned_time_slot_overwrite') {
          // Act
          await input.fill('2024-12-07T20:15');
          await userEvent.keyboard('{ArrowUp}');
          // Assert
          expect(element.value).not.toBe('2024-12-07T20:15');
          expect(element.validity.valid).toBe(true);
          return;
        }
        element.setSelectionRange(selectionStart, selectionEnd);

        // Act
        await userEvent.keyboard('x');
        const caretAfterFirst = element.selectionStart;
        await userEvent.keyboard('y');

        // Assert
        await expect
          .element(input)
          .toHaveValue(`${initial.slice(0, selectionStart)}xy${initial.slice(selectionEnd)}`);
        expect(caretAfterFirst).toBe(selectionStart + 1);
        expect(element.selectionStart).toBe(selectionStart + 2);
        expect(element.selectionEnd).toBe(selectionStart + 2);
      },
    );

    it('EmailCustomizer_OverwriteEdited_Expect_CustomizationPersisted', async () => {
      // Arrange
      const { rerender } = renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Act
      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      await editAndComplete(input, '2024-12-06T19:30');
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: [mockBookings[0]] });

      // Assert
      await expect.element(input).toHaveValue('2024-12-06T19:30');
    });

    it('EmailCustomizer_HintEdited_Expect_CustomizationPersisted', async () => {
      // Arrange
      const { rerender } = renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Act
      const textarea = page.getByTestId('additional-hint-textarea-booking-1');
      await userEvent.type(await textarea.element(), 'Bitte klingeln');
      await completeEdit(textarea);
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: [mockBookings[0]] });

      // Assert
      await expect.element(textarea).toHaveValue('Bitte klingeln');
    });

    it('EmailCustomizer_MultipleBookings_Expect_SeparateCustomizations', async () => {
      // Arrange
      const { rerender } = renderCustomizer({
        selectedBookings: mockBookings,
      });

      // Act
      const input1 = page.getByTestId('timeslot-overwrite-input-booking-1');
      const input2 = page.getByTestId('timeslot-overwrite-input-booking-2');
      await editAndComplete(input1, '2024-12-06T19:30');
      await editAndComplete(input2, '2024-12-07T20:15');
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: mockBookings });

      // Assert
      await expect.element(input1).toHaveValue('2024-12-06T19:30');
      await expect.element(input2).toHaveValue('2024-12-07T20:15');
    });

    it('EmailCustomizer_BookingRemovedAndRestored_Expect_CustomizationPreserved', async () => {
      // Arrange
      const { rerender } = renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      // Act
      await editAndComplete(input, '2024-12-06T19:30');
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: [mockBookings[0]] });

      // Assert
      await expect.element(input).toHaveValue('2024-12-06T19:30');
    });

    it('EmailCustomizer_OverwriteCleared_Expect_EmptyCustomizationPersisted', async () => {
      // Arrange
      const { rerender } = renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      await editAndComplete(input, '2024-12-06T19:30');

      // Act
      await editAndComplete(input, '');
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: [mockBookings[0]] });

      // Assert
      await expect.element(input).toHaveValue(localSlotStart());
    });
  });

  describe('helper text', () => {
    it('EmailCustomizer_OverwriteField_Expect_DefaultSlotHelperText', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Assert
      const helper = page.getByTestId('timeslot-overwrite-helper');
      await expect
        .element(helper)
        .toHaveTextContent('Ohne abweichenden Termin gilt der zugewiesene Zeitslot.');
      const input = page.getByTestId('timeslot-overwrite-input-booking-1').element();
      expect(input.getAttribute('aria-describedby')).toBe(
        (await helper.element()).getAttribute('id'),
      );
    });

    it('EmailCustomizer_HintField_Expect_NoTechnicalNewlineHelperText', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Assert
      await expect
        .element(page.getByText(/Zeilenumbrüche werden in der E-Mail als/))
        .not.toBeInTheDocument();
    });
  });

  describe('multiple bookings', () => {
    it('EmailCustomizer_MultipleBookings_Expect_AllSelectedNames', () => {
      // Arrange
      // Act
      const { container } = renderCustomizer({
        selectedBookings: mockBookings,
      });

      const textContent = container.textContent || '';
      // Assert
      expect(textContent).toContain('Doe');
      expect(textContent).toContain('Smith');
    });

    it('EmailCustomizer_ManyBookings_Expect_ScrollableContainer', async () => {
      // Arrange
      const manyBookings = Array.from({ length: 10 }, (_, i) => ({
        ...mockBookings[0],
        id: `${i}`,
        documentId: `booking-${i}`,
        contact_person: {
          ...mockBookings[0].contact_person,
          first_name: `Person ${i}`,
        },
      }));

      // Act
      renderCustomizer({
        selectedBookings: manyBookings,
      });

      const scrollContainer = page.getByTestId('bookings-scroll-container');
      // Assert
      await expect.element(scrollContainer).toBeInTheDocument();
      await expect.element(scrollContainer).toHaveClass('max-h-96');
    });
  });

  describe('edge cases', () => {
    it('EmailCustomizer_IndependentRoots_Expect_CustomizationDoesNotLeakOrMutateBooking', async () => {
      // Arrange
      const booking = structuredClone(mockBookings[0]);
      const original = structuredClone(booking);
      const first = renderCustomizer({ selectedBookings: [booking] });
      const second = renderCustomizer({ selectedBookings: [booking] });
      const firstCard = first.locator.getByTestId('booking-card-booking-1');
      const secondCard = second.locator.getByTestId('booking-card-booking-1');
      const firstInput = firstCard.getByTestId('timeslot-overwrite-input-booking-1');
      const secondInput = secondCard.getByTestId('timeslot-overwrite-input-booking-1');

      // Act
      await editAndComplete(firstInput, '2024-12-06T19:30');
      await first.rerender({ selectedBookings: [] });
      await first.rerender({ selectedBookings: [booking] });

      // Assert
      await expect.element(firstInput).toHaveValue('2024-12-06T19:30');
      await expect.element(secondInput).toHaveValue(localSlotStart());
      expect(booking).toEqual(original);
      for (const [card, input] of [
        [firstCard, firstInput],
        [secondCard, secondInput],
      ]) {
        const helperId = input.element().getAttribute('aria-describedby');
        expect(document.getElementById(helperId ?? '')).toBe(
          card.getByTestId('timeslot-overwrite-helper').element(),
        );
      }
    });

    it('EmailCustomizer_MissingConfirmation_Expect_NoSlotMessage', () => {
      // Arrange
      const bookingWithNullConfirmation = {
        ...mockBookings[0],
        confirmation: undefined,
      };

      // Act
      renderCustomizer({
        selectedBookings: [bookingWithNullConfirmation],
      });

      // Assert
      expect(page.getByText(/Kein Zeitslot zugewiesen/)).toBeInTheDocument();
    });

    it.each([
      { scenario: 'assigned-start', timestamp: undefined, expected: localSlotStart() },
      {
        scenario: 'saved-subminute-override',
        timestamp: new Date(2024, 11, 6, 19, 30, 5, 123).toISOString(),
        expected: '2024-12-06T19:30',
      },
    ])(
      'EmailCustomizer_UntouchedFields($scenario)_Expect_NoWriteOnMountFocusOrCompletion',
      async ({ timestamp, expected }) => {
        // Arrange
        const booking = structuredClone(mockBookings[0]);
        booking.confirmation!.assigned_time_slot_overwrite = timestamp;
        booking.confirmation!.additional_hint_text = 'Saved hint';
        const original = structuredClone(booking);
        const onCustomizationChange = vi.fn();
        // Act
        renderCustomizer({
          selectedBookings: [booking],
          onCustomizationChange,
        });

        const input = page.getByTestId('timeslot-overwrite-input-booking-1');
        const inputElement = (await input.element()) as HTMLInputElement;

        // Assert
        await input.click();
        await completeEdit(input);
        const hint = page.getByTestId('additional-hint-textarea-booking-1');
        await hint.click();
        await completeEdit(hint);
        expect(inputElement.value).toBe(expected);
        await expect.element(hint).toHaveValue('Saved hint');
        expect(onCustomizationChange).not.toHaveBeenCalled();
        expect(booking).toEqual(original);
      },
    );

    it('EmailCustomizer_AdditionalHintEdit_Expect_ExistingOverwritePreserved', async () => {
      // Arrange
      const { rerender } = renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      await editAndComplete(input, '2024-12-06T19:30');

      // Act
      const textarea = page.getByTestId('additional-hint-textarea-booking-1');
      await userEvent.type(await textarea.element(), 'Additional hint');
      await completeEdit(textarea);
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: [mockBookings[0]] });

      // Assert
      await expect.element(input).toHaveValue('2024-12-06T19:30');
      await expect.element(textarea).toHaveValue('Additional hint');
    });

    it('EmailCustomizer_NoCustomization_Expect_AssignedStartAndEmptyHint', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Assert
      await expect
        .element(page.getByTestId('timeslot-overwrite-input-booking-1'))
        .toHaveValue(localSlotStart());
      await expect.element(page.getByTestId('additional-hint-textarea-booking-1')).toHaveValue('');
    });

    it('EmailCustomizer_BothFieldsEdited_Expect_BothCustomizationsPersisted', async () => {
      // Arrange
      const { rerender } = renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      const textarea = page.getByTestId('additional-hint-textarea-booking-1');

      // Act
      await editAndComplete(input, '2024-12-06T19:30');
      await userEvent.type(await textarea.element(), 'Hint');
      await completeEdit(textarea);
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: [mockBookings[0]] });

      // Assert
      await expect.element(input).toHaveValue('2024-12-06T19:30');
      await expect.element(textarea).toHaveValue('Hint');
    });

    it('EmailCustomizer_AssignedSlot_Expect_AllDateComponentsInBrowserTimeZone', async () => {
      // Arrange
      const bookingWithDetailedSlot = {
        ...mockBookings[0],
        confirmation: {
          id: 'conf-1',
          assigned_time_slot: {
            id: 'slot-1',
            documentId: 'slot-1',
            start: '2024-12-25T18:30:00+01:00',
            end: '2024-12-25T19:00:00+01:00',
          },
          confirmation_sent: false,
        },
      };

      const timeZone = 'Asia/Tokyo';
      const dateTimeFormatter = Intl.DateTimeFormat;
      vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
        return new dateTimeFormatter(locales, { timeZone, ...options });
      });
      // Act
      renderCustomizer({
        selectedBookings: [bookingWithDetailedSlot],
      });

      // Assert
      await expect
        .element(page.getByTestId('booking-timeslot-booking-1'))
        .toHaveTextContent('Zugewiesener Zeitslot: 26.12.2024 02:30 - 03:00 Uhr');
    });
  });
});
