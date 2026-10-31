import { page, userEvent } from 'vitest/browser';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import EmailCustomizer from './EmailCustomizer.svelte';
import BookingSelector from './BookingSelector.svelte';
import ResultsSummary from './ResultsSummary.svelte';
import type { AdminBooking } from '$lib/types/admin';
import type { ComponentProps } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type { BookingCustomization } from '$lib/stores/emailSelectionStore.svelte';

function renderCustomizer(props: Partial<ComponentProps<typeof EmailCustomizer>>) {
  const customizations = new SvelteMap<string, BookingCustomization>();
  return render(EmailCustomizer, {
    selectedBookings: [],
    customizations,
    canEdit: () => true,
    onCustomizationChange: (bookingId, field, value) => {
      customizations.set(bookingId, { ...customizations.get(bookingId), [field]: value });
      return true;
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
    it.each(['selection', 'customization', 'results'] as const)(
      'AdminScrollbar_%s_Expect_ThemeDrivenScrollableListOnlyInsideApp',
      async (list) => {
        // Arrange
        const manyBookings = Array.from({ length: 10 }, (_, index) => ({
          ...mockBookings[0],
          documentId: `booking-${index}`,
        }));
        const { container } =
          list === 'selection'
            ? render(BookingSelector, {
                bookings: manyBookings,
                visibleBookings: manyBookings,
                totalBookings: manyBookings.length,
                maxTimeSlots: 3,
              })
            : list === 'customization'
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

    it('EmailCustomizer_AssignedSlot_Expect_GermanWeekday', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Assert
      await expect.element(page.getByText(/Standard-Zeitslot:/)).toBeInTheDocument();
      await expect
        .element(page.getByText(/Donnerstag|Freitag|Samstag|Sonntag|Montag|Dienstag|Mittwoch/))
        .toBeInTheDocument();
    });

    it('EmailCustomizer_UnassignedBooking_Expect_NoSlotMessage', async () => {
      // Arrange
      const bookingWithoutSlot = {
        ...mockBookings[0],
        confirmation: undefined,
      };

      // Act
      renderCustomizer({
        selectedBookings: [bookingWithoutSlot],
      });

      // Assert
      await expect.element(page.getByText(/Kein Zeitslot zugewiesen/)).toBeInTheDocument();
    });
  });

  describe('customization fields', () => {
    it('EmailCustomizer_SavedFields_Expect_InitialValuesAndExplicitClearing', async () => {
      // Arrange
      const booking = structuredClone(mockBookings[0]);
      booking.confirmation!.assigned_time_slot_overwrite = 'Saved time';
      booking.confirmation!.additional_hint_text = 'Saved hint';
      renderCustomizer({ selectedBookings: [booking] });
      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      const hint = page.getByTestId('additional-hint-textarea-booking-1');

      // Act / Assert
      await expect.element(input).toHaveValue('Saved time');
      await expect.element(hint).toHaveValue('Saved hint');
      await input.fill('');
      await expect.element(input).toHaveValue('');
      await expect.element(hint).toHaveValue('Saved hint');
    });
    it('EmailCustomizer_SelectedBooking_Expect_OverwriteTextInput', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Assert
      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      await expect.element(input).toBeInTheDocument();
      await expect.element(input).toHaveAttribute('type', 'text');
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
    });
  });

  describe('customization interaction', () => {
    it.each([
      {
        field: 'assigned_time_slot_overwrite',
        testId: 'timeslot-overwrite-input-booking-1',
        initial: 'ABCD',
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
      'EmailCustomizer_MiddleSelection($field)_Expect_TwoKeyboardCharactersAndStableCaret',
      async ({ field, testId, initial, selectionStart, selectionEnd }) => {
        // Arrange
        const booking = structuredClone(mockBookings[0]);
        booking.confirmation![field] = initial;
        renderCustomizer({ selectedBookings: [booking] });
        const input = page.getByTestId(testId);
        await input.click();
        const element = input.element() as HTMLInputElement | HTMLTextAreaElement;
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
      await userEvent.type(await input.element(), 'Freitag 19:30 Uhr');
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: [mockBookings[0]] });

      // Assert
      await expect.element(input).toHaveValue('Freitag 19:30 Uhr');
    });

    it('EmailCustomizer_HintEdited_Expect_CustomizationPersisted', async () => {
      // Arrange
      const { rerender } = renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Act
      const textarea = page.getByTestId('additional-hint-textarea-booking-1');
      await userEvent.type(await textarea.element(), 'Bitte klingeln');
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
      await userEvent.type(await input1.element(), 'Custom 1');
      await userEvent.type(await input2.element(), 'Custom 2');
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: mockBookings });

      // Assert
      await expect.element(input1).toHaveValue('Custom 1');
      await expect.element(input2).toHaveValue('Custom 2');
    });

    it('EmailCustomizer_BookingRemovedAndRestored_Expect_CustomizationPreserved', async () => {
      // Arrange
      const { rerender } = renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      // Act
      await input.fill('Existing value');
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: [mockBookings[0]] });

      // Assert
      await expect.element(input).toHaveValue('Existing value');
    });

    it('EmailCustomizer_OverwriteCleared_Expect_EmptyCustomizationPersisted', async () => {
      // Arrange
      const { rerender } = renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      await input.fill('Old value');

      // Act
      await userEvent.clear(await input.element());
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: [mockBookings[0]] });

      // Assert
      await expect.element(input).toHaveValue('');
    });
  });

  describe('helper text', () => {
    it('EmailCustomizer_OverwriteField_Expect_DefaultSlotHelperText', () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Assert
      expect(
        page.getByText('Falls leer, wird der Standard-Zeitslot verwendet'),
      ).toBeInTheDocument();
    });

    it('EmailCustomizer_HintField_Expect_NewlineHelperText', () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Assert
      expect(page.getByText(/Zeilenumbrüche werden in der E-Mail als/)).toBeInTheDocument();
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
      const firstInput = first.locator.getByTestId('timeslot-overwrite-input-booking-1');
      const secondInput = second.locator.getByTestId('timeslot-overwrite-input-booking-1');

      // Act
      await firstInput.fill('Only the first editor');
      await first.rerender({ selectedBookings: [] });
      await first.rerender({ selectedBookings: [booking] });

      // Assert
      await expect.element(firstInput).toHaveValue('Only the first editor');
      await expect.element(secondInput).toHaveValue('');
      expect(booking).toEqual(original);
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

    it('EmailCustomizer_NoCustomization_Expect_EmptyOverwriteField', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      const inputElement = (await input.element()) as HTMLInputElement;

      // Assert
      expect(inputElement.value).toBe('');
    });

    it('EmailCustomizer_AdditionalHintEdit_Expect_ExistingOverwritePreserved', async () => {
      // Arrange
      const { rerender } = renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      const input = page.getByTestId('timeslot-overwrite-input-booking-1');
      await input.fill('Initial time');

      // Act
      const textarea = page.getByTestId('additional-hint-textarea-booking-1');
      await userEvent.type(await textarea.element(), 'Additional hint');
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: [mockBookings[0]] });

      // Assert
      await expect.element(input).toHaveValue('Initial time');
      await expect.element(textarea).toHaveValue('Additional hint');
    });

    it('EmailCustomizer_NoCustomization_Expect_BothFieldsEmpty', async () => {
      // Arrange
      // Act
      renderCustomizer({
        selectedBookings: [mockBookings[0]],
      });

      // Assert
      await expect.element(page.getByTestId('timeslot-overwrite-input-booking-1')).toHaveValue('');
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
      await userEvent.type(await input.element(), 'Time');
      await userEvent.type(await textarea.element(), 'Hint');
      await rerender({ selectedBookings: [] });
      await rerender({ selectedBookings: [mockBookings[0]] });

      // Assert
      await expect.element(input).toHaveValue('Time');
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
      const expected = new Date(
        bookingWithDetailedSlot.confirmation.assigned_time_slot.start,
      ).toLocaleString('de-DE', {
        timeZone,
        weekday: 'long',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

      // Act
      renderCustomizer({
        selectedBookings: [bookingWithDetailedSlot],
      });

      // Assert
      await expect
        .element(page.getByTestId('booking-timeslot-booking-1'))
        .toHaveTextContent('Standard-Zeitslot: ' + expected);
    });
  });
});
