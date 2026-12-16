import { page } from 'vitest/browser';
import { describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ResultsSummary from './ResultsSummary.svelte';
import type { AdminBooking } from '$lib/types/admin';
import type { EmailSendResult } from '$lib/stores/emailSelectionStore.svelte';

const recoveryProps = {
  isBusy: false,
  onCheckSentStatus: vi.fn(),
  onResendUnresolved: vi.fn(),
};

const mockBookings: AdminBooking[] = [
  {
    documentId: 'booking-1',
    contact_person: {
      first_name: 'Max',
      last_name: 'Mustermann',
      email: 'max@example.com',
      phone_number: '0123456789',
    },
  } as AdminBooking,
  {
    documentId: 'booking-2',
    contact_person: {
      first_name: 'Lisa',
      last_name: 'Müller',
      email: 'lisa@example.com',
      phone_number: '0987654321',
    },
  } as AdminBooking,
  {
    documentId: 'booking-3',
    contact_person: {
      first_name: 'John',
      last_name: 'Doe',
      email: 'john@example.com',
      phone_number: '1234567890',
    },
  } as AdminBooking,
];

describe('ResultsSummary.svelte', () => {
  it.each([undefined, 'Dispatch response lost'])(
    'ResultsSummary_UncertainDeliveryWithError%s_Expect_SeparateCountsAndRecoveryActions',
    async (error) => {
      // Arrange
      const onRetry = vi.fn();
      const onCheckSentStatus = vi.fn();
      const onResendUnresolved = vi.fn();
      const results = new Map<string, EmailSendResult>([
        ['booking-1', { success: true }],
        ['booking-2', { success: false, error: 'Invalid booking' }],
        ['booking-3', { success: false, deliveryUncertain: true, error }],
      ]);

      // Act
      const { rerender } = render(ResultsSummary, {
        ...recoveryProps,
        results,
        selectedBookings: mockBookings,
        onRetry,
        onCheckSentStatus,
        onResendUnresolved,
      });

      // Assert
      for (const label of ['Erfolgreich versendet', 'Fehler beim Versand', 'Zustellung ungewiss']) {
        await expect
          .element(page.getByText(label, { exact: true }).first().element().parentElement)
          .toHaveTextContent(new RegExp(`^1\\s*${label}$`));
      }
      const uncertainRow = page.getByText('john@example.com', { exact: true }).element()
        .parentElement!.parentElement!;
      await expect.element(uncertainRow).toHaveClass('border-amber-200');
      await expect.element(uncertainRow).not.toHaveClass('border-red-200');
      await expect.element(uncertainRow).toHaveTextContent('Zustellung ungewiss');
      if (error) {
        await expect.element(uncertainRow).toHaveTextContent(`Fehler: ${error}`);
      } else {
        await expect.element(uncertainRow).not.toHaveTextContent('Fehler:');
      }
      const retry = page.getByRole('button', {
        name: 'Fehlgeschlagene E-Mails erneut versenden (1)',
        exact: true,
      });
      const checkStatus = page.getByRole('button', { name: 'Versandstatus prüfen', exact: true });
      const resend = page.getByRole('button', {
        name: 'Ungeklärte E-Mails erneut versenden (1)',
        exact: true,
      });
      await expect.element(checkStatus).toBeVisible();
      await expect.element(resend).toBeVisible();

      // Act
      await retry.click();
      await checkStatus.click();
      await resend.click();

      // Assert
      expect(onRetry).toHaveBeenCalledExactlyOnceWith(['booking-2']);
      expect(onCheckSentStatus).toHaveBeenCalledTimes(1);
      expect(onResendUnresolved).toHaveBeenCalledTimes(1);

      // Act
      const reconciliationNote =
        'Sent status confirmed; this does not identify a specific delivery attempt.';
      await rerender({
        results: new Map([...results, ['booking-3', { success: true, error: reconciliationNote }]]),
      });

      // Assert
      await expect.element(checkStatus).not.toBeInTheDocument();
      await expect.element(resend).not.toBeInTheDocument();
      await expect
        .element(page.getByText('Zustellung ungewiss', { exact: true }))
        .not.toBeInTheDocument();
      await expect.element(page.getByText(reconciliationNote, { exact: true })).toBeVisible();
      await expect
        .element(page.getByText(`Fehler: ${reconciliationNote}`, { exact: true }))
        .not.toBeInTheDocument();
      await expect
        .element(page.getByText('Erfolgreich versendet', { exact: true }).element().parentElement)
        .toHaveTextContent(/^2\s*Erfolgreich versendet$/);
      await expect.element(retry).toBeVisible();
    },
  );

  it('ResultsSummary_OnlyUncertainDeliveries_Expect_NoOrdinaryRetry', async () => {
    // Arrange
    const onRetry = vi.fn();
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, deliveryUncertain: true }],
      ['booking-2', { success: false, deliveryUncertain: true }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
      onRetry,
    });

    // Assert
    for (const label of ['Erfolgreich versendet', 'Fehler beim Versand']) {
      await expect
        .element(page.getByText(label, { exact: true }).element().parentElement)
        .toHaveTextContent(new RegExp(`^0\\s*${label}$`));
    }
    await expect
      .element(
        page.getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (2)', exact: true }),
      )
      .toBeVisible();
    await expect
      .element(page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }))
      .not.toBeInTheDocument();
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('ResultsSummary_BusyRecovery_Expect_AllDispatchAndStatusControlsDisabledUntilIdle', async () => {
    // Arrange
    const onRetry = vi.fn();
    const onCheckSentStatus = vi.fn();
    const onResendUnresolved = vi.fn();

    // Act
    const { rerender } = render(ResultsSummary, {
      results: new Map<string, EmailSendResult>([
        ['booking-1', { success: false }],
        ['booking-2', { success: false, deliveryUncertain: true }],
      ]),
      selectedBookings: mockBookings,
      isBusy: true,
      onRetry,
      onCheckSentStatus,
      onResendUnresolved,
    });
    const controls = [
      page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ }),
      page.getByRole('button', { name: 'Versandstatus prüfen', exact: true }),
      page.getByRole('button', { name: 'Ungeklärte E-Mails erneut versenden (1)', exact: true }),
    ];

    // Assert
    for (const control of controls) {
      await expect.element(control).toBeDisabled();
      (control.element() as HTMLButtonElement).click();
    }
    expect(onRetry).not.toHaveBeenCalled();
    expect(onCheckSentStatus).not.toHaveBeenCalled();
    expect(onResendUnresolved).not.toHaveBeenCalled();

    // Act
    await rerender({ isBusy: false });
    for (const control of controls) {
      await expect.element(control).toBeEnabled();
      await control.click();
    }

    // Assert
    expect(onRetry).toHaveBeenCalledExactlyOnceWith(['booking-1']);
    expect(onCheckSentStatus).toHaveBeenCalledTimes(1);
    expect(onResendUnresolved).toHaveBeenCalledTimes(1);
  });

  it.each([
    { names: {}, expectedName: '' },
    { names: { first_name: null, last_name: null }, expectedName: '' },
    { names: { first_name: 'Alex', last_name: null }, expectedName: 'Alex' },
    { names: { first_name: null, last_name: 'Family' }, expectedName: 'Family' },
  ])(
    'ResultsSummary_ContactNames$names_Expect_AvailableNameWithoutNullText',
    async ({ names, expectedName }) => {
      // Arrange
      // The inventory reader preserves missing and nullable names.
      const booking: AdminBooking = {
        ...mockBookings[0],
        contact_person: {
          email: 'partial@example.com',
          ...names,
        } as unknown as AdminBooking['contact_person'],
      };

      // Act
      render(ResultsSummary, {
        ...recoveryProps,
        results: new Map([[booking.documentId, { success: true }]]),
        selectedBookings: [booking],
      });

      // Assert
      const email = page.getByText('partial@example.com', { exact: true });
      await expect.element(email).toBeVisible();
      await expect
        .element(email.element().parentElement!.querySelector<HTMLDivElement>('.font-medium'))
        .toHaveTextContent(new RegExp(`^\\s*${expectedName}\\s*$`));
      await expect.element(page.getByText('E-Mail versendet', { exact: true })).toBeVisible();
    },
  );

  it.each([
    { success: false },
    { success: false, error: '' },
    { success: false, error: 'SMTP connection failed' },
    { success: true },
    { success: true, error: '' },
    { success: true, error: 'Delivery warning' },
    {
      success: true,
      error: 'Sent status confirmed; this does not identify a specific delivery attempt.',
    },
  ] satisfies EmailSendResult[])(
    'ResultsSummary_Outcome%s_Expect_ErrorOrSuccessMessageAndMatchingStyle',
    async (outcome) => {
      // Arrange
      // Act
      render(ResultsSummary, {
        ...recoveryProps,
        results: new Map([['booking-1', outcome]]),
        selectedBookings: mockBookings,
      });

      // Assert
      await expect.element(page.getByText('max@example.com', { exact: true })).toBeVisible();
      const error = page.getByText(/^Fehler:/);
      const sent = page.getByText('E-Mail versendet', { exact: true });
      if (outcome.error) {
        const message = page.getByText(
          outcome.success ? outcome.error : `Fehler: ${outcome.error}`,
          { exact: true },
        );
        await expect.element(message).toBeVisible();
        await expect
          .element(message)
          .toHaveClass(outcome.success ? 'text-green-600' : 'text-red-600');
        if (outcome.success) {
          await expect.element(error).not.toBeInTheDocument();
        }
        await expect.element(sent).not.toBeInTheDocument();
      } else {
        await expect.element(error).not.toBeInTheDocument();
        if (outcome.success) {
          await expect.element(sent).toBeVisible();
        } else {
          await expect.element(sent).not.toBeInTheDocument();
        }
      }
    },
  );

  it('ResultsSummary_RetryAvailabilityAndUpdatedOutcomes_Expect_OnlyCurrentFailuresRetried', async () => {
    // Arrange
    const onRetry = vi.fn();
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: true }],
      ['booking-2', { success: false }],
      ['booking-3', { success: false, error: 'SMTP unavailable' }],
    ]);
    const { rerender } = render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });
    const retry = page.getByRole('button', { name: /Fehlgeschlagene E-Mails erneut versenden/ });
    await expect.element(retry).not.toBeInTheDocument();
    const successSummary = page.getByText('Erfolgreich versendet', { exact: true });
    const failureSummary = page.getByText('Fehler beim Versand', { exact: true });
    await expect
      .element(successSummary.element().parentElement)
      .toHaveTextContent(/^1\s*Erfolgreich versendet$/);
    await expect
      .element(failureSummary.element().parentElement)
      .toHaveTextContent(/^2\s*Fehler beim Versand$/);

    // Act
    await rerender({ onRetry });
    await expect.element(retry).toHaveTextContent('Fehlgeschlagene E-Mails erneut versenden (2)');
    await retry.click();

    // Assert
    expect(onRetry).toHaveBeenCalledExactlyOnceWith(['booking-2', 'booking-3']);
    await expect.element(page.getByText(/2 E-Mails konnten nicht versendet werden/)).toBeVisible();

    // Act
    await rerender({ results: new Map([...results, ['booking-2', { success: true }]]) });
    await expect.element(retry).toHaveTextContent('Fehlgeschlagene E-Mails erneut versenden (1)');
    await retry.click();

    // Assert
    expect(onRetry).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenLastCalledWith(['booking-3']);
    await expect.element(page.getByText(/1 E-Mail konnte nicht versendet werden/)).toBeVisible();
    expect(page.getByText('E-Mail versendet', { exact: true }).elements()).toHaveLength(2);
    await expect
      .element(successSummary.element().parentElement)
      .toHaveTextContent(/^2\s*Erfolgreich versendet$/);
    await expect
      .element(failureSummary.element().parentElement)
      .toHaveTextContent(/^1\s*Fehler beim Versand$/);

    // Act
    await rerender({ onRetry: undefined });

    // Assert
    await expect.element(retry).not.toBeInTheDocument();
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('ResultsSummary_EmptyResults_Expect_EmptyMessageWithoutSuccessSummary', async () => {
    // Arrange
    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results: new Map<string, EmailSendResult>(),
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText(/Keine Ergebnisse vorhanden/i)).toBeVisible();
    await expect
      .element(page.getByText('Keine Ergebnisse vorhanden', { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByText('Erfolgreich versendet', { exact: true }))
      .not.toBeInTheDocument();
  });

  it('ResultsSummary_ResultsProvided_Expect_ResultHeading', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([['booking-1', { success: true }]]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText(/Versand-Ergebnisse/i)).toBeVisible();
  });

  it('ResultsSummary_TwoSuccessfulResults_Expect_SuccessCount', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: true }],
      ['booking-2', { success: true }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText('2')).toBeVisible();
    await expect.element(page.getByText(/Erfolgreich versendet/i)).toBeVisible();
  });

  it('ResultsSummary_FailedResults_Expect_FailureSummaryLabel', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, error: 'Network error' }],
      ['booking-2', { success: false, error: 'Invalid email' }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText(/Fehler beim Versand/i)).toBeVisible();
  });

  it('ResultsSummary_SuccessfulResult_Expect_BookingName', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([['booking-1', { success: true }]]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText('Max Mustermann')).toBeVisible();
  });

  it('ResultsSummary_SuccessfulResult_Expect_BookingEmail', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([['booking-1', { success: true }]]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText('max@example.com')).toBeVisible();
  });

  it('ResultsSummary_SuccessfulResult_Expect_SentMessage', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([['booking-1', { success: true }]]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText(/E-Mail versendet/i)).toBeVisible();
  });

  it('ResultsSummary_FailedResultWithError_Expect_ErrorMessage', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, error: 'No time slot assigned' }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText(/Fehler: No time slot assigned/i)).toBeVisible();
  });

  it('ResultsSummary_MultipleBookingResults_Expect_AllBookingNames', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: true }],
      ['booking-2', { success: false, error: 'Failed' }],
      ['booking-3', { success: true }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText('Max Mustermann')).toBeVisible();
    await expect.element(page.getByText('Lisa Müller')).toBeVisible();
    await expect.element(page.getByText('John Doe')).toBeVisible();
  });

  it('ResultsSummary_SingleFailureWithRetry_Expect_SingularRetryMessage', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, error: 'Network error' }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
      onRetry: vi.fn(),
    });

    // Assert
    await expect.element(page.getByText(/1 E-Mail konnte nicht versendet werden/i)).toBeVisible();
  });

  it('ResultsSummary_MultipleFailuresWithRetry_Expect_PluralRetryMessage', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, error: 'Error 1' }],
      ['booking-2', { success: false, error: 'Error 2' }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
      onRetry: vi.fn(),
    });

    // Assert
    await expect.element(page.getByText(/2 E-Mails konnten nicht versendet werden/i)).toBeVisible();
  });

  it('ResultsSummary_FailureWithRetryCallback_Expect_RetryButton', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, error: 'Error' }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
      onRetry: vi.fn(),
    });

    // Assert
    await expect.element(page.getByText(/Fehlgeschlagene E-Mails erneut versenden/i)).toBeVisible();
  });

  it('ResultsSummary_RetryClickedWithMixedResults_Expect_OnlyFailedBookingIdsPassedToCallback', async () => {
    // Arrange
    const onRetry = vi.fn();

    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, error: 'Error' }],
      ['booking-2', { success: true }],
      ['booking-3', { success: false, error: 'Error' }],
    ]);

    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
      onRetry,
    });

    const retryButton = page.getByText(/Fehlgeschlagene E-Mails erneut versenden/i);
    // Act
    await retryButton.click();

    // Assert
    expect(onRetry).toHaveBeenCalledWith(['booking-1', 'booking-3']);
  });

  it('ResultsSummary_NoFailuresOrRetryCallback_Expect_NoRetryButton', () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([['booking-1', { success: true }]]);

    // Act
    const { container } = render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    const buttons = Array.from(container.querySelectorAll('button'));
    const retryButton = buttons.find((btn) =>
      btn.textContent?.includes('Fehlgeschlagene E-Mails erneut versenden'),
    );
    expect(retryButton).toBeFalsy();
  });

  it('ResultsSummary_NoFailures_Expect_ZeroFailureCount', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: true }],
      ['booking-2', { success: true }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Should show 0 failures, we can verify by checking for the text "0" in failure count
    // Assert
    await expect.element(page.getByText('0')).toBeVisible();
  });

  it('ResultsSummary_MixedResults_Expect_Icons', () => {
    // Arrange
    // Act
    const { container } = render(ResultsSummary, {
      ...recoveryProps,
      results: new Map<string, EmailSendResult>([
        ['booking-1', { success: true }],
        ['booking-2', { success: false, error: 'Error' }],
      ]),
      selectedBookings: mockBookings,
    });

    // Assert
    const svgs = container.querySelectorAll('svg');
    expect(svgs.length).toBeGreaterThan(0);
    for (const svg of svgs) {
      const icon = svg.parentElement!.parentElement!;
      expect(getComputedStyle(icon).flexShrink).toBe('0');
      expect(icon.getBoundingClientRect().width).toBe(20);
    }
  });

  it('ResultsSummary_MixedResults_Expect_SentMessagesAndFailureError', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: true }],
      ['booking-2', { success: false, error: 'Network timeout' }],
      ['booking-3', { success: true }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    expect(page.getByText('E-Mail versendet', { exact: true }).elements()).toHaveLength(2);
    await expect.element(page.getByText(/Fehler: Network timeout/i)).toBeVisible();
  });

  it('ResultsSummary_ThreeFailuresWithRetry_Expect_RetryButtonWithFailureCount', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, error: 'Error 1' }],
      ['booking-2', { success: false, error: 'Error 2' }],
      ['booking-3', { success: false, error: 'Error 3' }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
      onRetry: vi.fn(),
    });

    // Assert
    await expect
      .element(page.getByText(/Fehlgeschlagene E-Mails erneut versenden \(3\)/i))
      .toBeVisible();
  });

  it('ResultsSummary_FailureWithoutRetryCallback_Expect_NoRetryButton', () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, error: 'Error' }],
    ]);

    // Act
    const { container } = render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    const buttons = Array.from(container.querySelectorAll('button'));
    const retryButton = buttons.find((btn) =>
      btn.textContent?.includes('Fehlgeschlagene E-Mails erneut versenden'),
    );
    expect(retryButton).toBeFalsy();
  });

  it('ResultsSummary_FailedBookingWithSmtpError_Expect_BookingNameAndError', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, error: 'SMTP connection failed' }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText('Max Mustermann')).toBeVisible();
    await expect.element(page.getByText(/Fehler: SMTP connection failed/i)).toBeVisible();
  });

  it('ResultsSummary_NoFailuresWithRetry_Expect_NoRetrySection', () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: true }],
      ['booking-2', { success: true }],
    ]);

    // Act
    const { container } = render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
      onRetry: vi.fn(),
    });

    // Assert
    const retrySection = Array.from(container.querySelectorAll('[class*="amber"]'));
    expect(retrySection.length).toBe(0);
  });

  it('ResultsSummary_FailureWithRetry_Expect_RetryGuidance', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, error: 'Error' }],
    ]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
      onRetry: vi.fn(),
    });

    // Assert
    await expect.element(page.getByText(/Du kannst es erneut versuchen/i)).toBeVisible();
  });

  it('ResultsSummary_NoFailures_Expect_GrayFailureCard', () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: true }],
      ['booking-2', { success: true }],
    ]);

    // Act
    const { container } = render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    const failureCards = Array.from(container.querySelectorAll('[class*="gray-50"]'));
    expect(failureCards.length).toBeGreaterThan(0);
  });

  it('ResultsSummary_FailureWithoutError_Expect_BookingNameWithoutErrorText', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([['booking-1', { success: false }]]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText('Max Mustermann')).toBeVisible();
    const errorText = Array.from(document.querySelectorAll('[class*="text"]')).find((el) =>
      el.textContent?.includes('Fehler:'),
    );
    expect(errorText).toBeFalsy();
  });

  it('ResultsSummary_SuccessWithoutError_Expect_SentMessage', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([['booking-1', { success: true }]]);

    // Act
    render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    await expect.element(page.getByText(/E-Mail versendet/i)).toBeVisible();
  });

  it('ResultsSummary_BookingMissingFromResults_Expect_OnlyResultBookingsDisplayed', async () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([['booking-1', { success: true }]]);

    const differentBookings: AdminBooking[] = [
      {
        documentId: 'booking-999',
        contact_person: {
          first_name: 'Jane',
          last_name: 'Doe',
          email: 'jane@example.com',
          phone_number: '1111111111',
        },
      } as AdminBooking,
      ...mockBookings,
    ];

    // Act
    const { container } = render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: differentBookings,
    });

    // Assert
    const greenBorders = container.querySelectorAll('[class*="border-green-200"]');
    expect(greenBorders.length).toBeGreaterThan(0);
    await expect
      .element(page.getByText('jane@example.com', { exact: true }))
      .not.toBeInTheDocument();
    await expect.element(page.getByText('max@example.com', { exact: true })).toBeVisible();
  });

  it('ResultsSummary_FailurePresent_Expect_FailureCard', () => {
    // Arrange
    const results = new Map<string, EmailSendResult>([
      ['booking-1', { success: false, error: 'Error' }],
    ]);

    // Act
    const { container } = render(ResultsSummary, {
      ...recoveryProps,
      results,
      selectedBookings: mockBookings,
    });

    // Assert
    const failureCards = Array.from(container.querySelectorAll('[class*="red-50"]'));
    expect(failureCards.length).toBeGreaterThan(0);
  });
});
