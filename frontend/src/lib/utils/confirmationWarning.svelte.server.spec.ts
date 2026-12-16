import { describe, expect, it } from 'vitest';
import { needsConfirmationWarning } from './confirmationWarning.svelte';
import type { AdminBooking } from '$lib/types/admin';

describe('needsConfirmationWarning', () => {
  it.each([
    undefined,
    null,
    { id: 'confirmation-a', confirmation_sent: false },
    { id: 'confirmation-a', confirmation_sent: true },
  ])('ConfirmationWarning_Confirmation%j_Expect_ApprovalOnlyForSentBooking', (confirmation) => {
    // Arrange
    const booking = {
      id: 'numeric-booking',
      documentId: 'booking-a',
      contact_person: { first_name: 'Alex', last_name: 'Family', email: 'alex@example.com' },
      confirmation,
    } as AdminBooking;

    // Act
    const warning = needsConfirmationWarning(booking);

    // Assert
    expect(warning).toBe(confirmation?.confirmation_sent === true);
    expect(booking.confirmation).toBe(confirmation);
  });
});
