import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { tick } from 'svelte';
import type { AdminBooking } from '$lib/types/admin';
import { formatAdminDateTime } from '$lib/utils/dateFormat';
import BookingDetailsContent from './BookingDetailsContent.svelte';

const booking: AdminBooking = {
  id: '42',
  documentId: 'Kind /?%&ä',
  contact_person: { first_name: 'Alex', last_name: 'Example', email: 'alex@example.test' },
};
const otherBooking: AdminBooking = { ...booking, documentId: 'other-booking' };
const bookingProps = {
  booking,
  bookings: [booking, otherBooking],
  publicBookingBaseUrl: ' https://booking.example.test/visits/// ',
  titleId: 'booking-details-title',
  onClose: vi.fn(),
  showConfirmationLink: true,
};
const exactLink = 'https://booking.example.test/visits/?id=Kind%20%2F%3F%25%26%C3%A4';
const copy = page.getByRole('button', { name: 'Buchungslink kopieren', exact: true });
const status = page.getByRole('status');
const manualLink = page.getByRole('textbox', { name: 'Buchungslink', exact: true });
const copiedMessage = 'Link kopiert.';
const manualInstructions = 'Markiere den Buchungslink und kopiere ihn manuell.';

afterEach(() => vi.restoreAllMocks());

describe('BookingDetailsContent', () => {
  it('BookingDetailsContent_OverrideWithoutAssignedSlot_Expect_EffectiveAppointmentWithoutOriginalReference', async () => {
    // Arrange
    const appointment = '2099-12-01T18:15:00.000Z';
    const bookingWithOverride: AdminBooking = {
      ...booking,
      confirmation: {
        id: 'confirmation',
        assigned_time_slot: null,
        assigned_time_slot_overwrite: appointment,
        confirmation_sent: false,
      },
    };
    const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;

    // Act
    render(BookingDetailsContent, {
      ...bookingProps,
      booking: bookingWithOverride,
      bookings: [bookingWithOverride],
    });

    // Assert
    await expect.element(page.getByTestId('effective-appointment')).toBeVisible();
    await expect
      .element(page.getByTestId('effective-appointment'))
      .toHaveTextContent(formatAdminDateTime(appointment, timeZone));
    await expect.element(page.getByTestId('original-slot-reference')).not.toBeInTheDocument();
    await expect
      .element(page.getByTestId('confirmation-status'))
      .toHaveTextContent('Besuchstermin ohne Team');
    await expect
      .element(page.getByRole('link', { name: 'Bestätigung vorbereiten' }))
      .not.toBeInTheDocument();
  });

  it('BookingDetailsContent_DirectVisitWithoutSavedDuration_Expect_ExplicitIncompleteConflictCheck', async () => {
    // Arrange
    const direct: AdminBooking = {
      ...booking,
      confirmation: {
        id: 'confirmation',
        assigned_time_slot: null,
        assigned_time_slot_overwrite: '2099-12-01T18:15:00Z',
        assigned_team: { documentId: 'team-a', name: 'Team A', date: '2099-12-01' },
        assigned_visit_duration_ms: null,
        confirmation_sent: false,
      },
    };

    // Act
    render(BookingDetailsContent, { ...bookingProps, booking: direct, bookings: [direct] });

    // Assert
    await expect
      .element(page.getByText('Konfliktprüfung unvollständig', { exact: false }))
      .toBeVisible();
    await expect.element(page.getByTestId('booking-conflicts')).not.toBeInTheDocument();
  });

  it('BookingDetailsContent_DocumentIdWithSpecialCharacters_Expect_EncodedKeyboardAccessibleHistoryLink', async () => {
    // Arrange
    const history = page.getByRole('link', { name: 'Buchungsverlauf anzeigen' });

    // Act
    render(BookingDetailsContent, bookingProps);
    (copy.element() as HTMLButtonElement).focus();
    await userEvent.keyboard('{Tab}');

    // Assert
    await expect
      .element(history)
      .toHaveAttribute('href', '/admin/history?bookingId=Kind%20%2F%3F%25%26%C3%A4');
    await expect.element(history).toHaveFocus();
  });

  it('BookingDetailsContent_ExplicitKeyboardActivation_Expect_ExactLinkAndFeedbackOnlyOnSuccess', async () => {
    // Arrange
    const write = Promise.withResolvers<void>();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockReturnValue(write.promise);
    render(BookingDetailsContent, {
      ...bookingProps,
      booking: { ...booking, confirmation: { id: 'confirmation', confirmation_sent: true } },
    });
    (copy.element() as HTMLButtonElement).focus();
    expect(writeText).not.toHaveBeenCalled();
    await expect
      .element(page.getByText('Teile den Link nur mit der vorgesehenen Familie.'))
      .toBeVisible();

    // Act
    await userEvent.keyboard('{Enter}');

    // Assert
    expect(writeText.mock.calls).toEqual([[exactLink]]);
    await expect.element(status).not.toHaveTextContent(copiedMessage);
    await expect.element(manualLink).not.toBeInTheDocument();

    // Act
    write.resolve();

    // Assert
    await expect.element(status).toHaveTextContent(copiedMessage);
    await expect.element(copy).toHaveFocus();
    await expect.element(manualLink).not.toBeInTheDocument();
  });

  it.each([null, 'ftp://booking.example.test'] as const)(
    'BookingDetailsContent_PublicBase%s_Expect_CopyDisabledAndBookingDetailsRetained',
    async (publicBookingBaseUrl) => {
      // Arrange
      const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

      // Act
      render(BookingDetailsContent, { ...bookingProps, publicBookingBaseUrl });

      // Assert
      await expect.element(copy).toBeDisabled();
      await expect.element(copy).not.toHaveAttribute('aria-disabled');
      await expect
        .element(page.getByText(/EXTERNAL_FRONTEND_URL.*Backend.*neu starten.*neu laden/s))
        .toBeVisible();
      await expect.element(page.getByRole('heading', { name: 'Kinder' })).toBeVisible();
      expect(writeText).not.toHaveBeenCalled();
    },
  );

  it.each(['rejected', 'unavailable'] as const)(
    'BookingDetailsContent_Clipboard%s_Expect_SelectableExactLinkAndSuccessfulRetry',
    async (availability) => {
      // Arrange
      const clipboard = navigator.clipboard;
      const writeText = vi.spyOn(clipboard, 'writeText').mockResolvedValue(undefined);
      const clipboardGetter = vi.spyOn(navigator, 'clipboard', 'get');
      if (availability === 'rejected') {
        writeText.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
      } else {
        clipboardGetter.mockReturnValueOnce(undefined!);
      }
      render(BookingDetailsContent, bookingProps);

      // Act
      await copy.click();

      // Assert
      await expect.element(status).toHaveTextContent(manualInstructions);
      await expect.element(copy).toHaveFocus();
      await expect.element(manualLink).toHaveValue(exactLink);
      const field = manualLink.element() as HTMLTextAreaElement;
      expect(field.readOnly).toBe(true);

      // Act
      await manualLink.click();
      await userEvent.keyboard('{ControlOrMeta>}a{/ControlOrMeta}');

      // Assert
      expect(field.selectionStart).toBe(0);
      expect(field.selectionEnd).toBe(exactLink.length);

      // Act
      await copy.click();

      // Assert
      expect(writeText.mock.calls).toEqual(
        availability === 'rejected' ? [[exactLink], [exactLink]] : [[exactLink]],
      );
      await expect.element(status).toHaveTextContent(copiedMessage);
      await expect.element(manualLink).not.toBeInTheDocument();
    },
  );

  it.each([
    ['new booking', otherBooking, 'success', 'failure'],
    ['reopening', undefined, 'failure', 'success'],
  ] as const)(
    'BookingDetailsContent_After%s_Expect_NoPreviousOrLateClipboardFeedback',
    async (_, nextBooking, initialOutcome, lateOutcome) => {
      // Arrange
      const lateWrite = Promise.withResolvers<void>();
      const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
      if (initialOutcome === 'success') writeText.mockResolvedValueOnce(undefined);
      else writeText.mockRejectedValueOnce(new Error('Denied'));
      writeText.mockReturnValueOnce(lateWrite.promise);
      const view = render(BookingDetailsContent, bookingProps);
      async function changeOpening(): Promise<void> {
        await view.rerender({ ...bookingProps, booking: nextBooking });
        if (!nextBooking) await view.rerender(bookingProps);
      }

      await copy.click();
      await expect
        .element(status)
        .toHaveTextContent(initialOutcome === 'success' ? copiedMessage : manualInstructions);

      // Act
      await changeOpening();

      // Assert
      await expect.element(status).toBeEmptyDOMElement();
      await expect.element(manualLink).not.toBeInTheDocument();

      // Act
      await view.rerender(bookingProps);
      await copy.click();
      await changeOpening();
      const expectedWrites = [[exactLink], [exactLink]];
      if (nextBooking) {
        await copy.click();
        await expect.element(status).toHaveTextContent(copiedMessage);
        expectedWrites.push(['https://booking.example.test/visits/?id=other-booking']);
      }
      if (lateOutcome === 'success') lateWrite.resolve();
      else lateWrite.reject(new Error('Denied'));
      await tick();

      // Assert
      expect(writeText.mock.calls).toEqual(expectedWrites);
      await expect.element(copy).toBeEnabled();
      if (nextBooking) await expect.element(status).toHaveTextContent(copiedMessage);
      else await expect.element(status).toBeEmptyDOMElement();
      await expect.element(manualLink).not.toBeInTheDocument();
    },
  );
});
