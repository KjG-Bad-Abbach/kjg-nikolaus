import { expect, it } from 'vitest';
import type { AdminBooking, ContactPerson } from '$lib/types/admin';
import { getBookingName } from './bookingName';

const email = 'alex@example.com';

it.each([
  [{ email, first_name: null, last_name: null }, 'Unbenannt'],
  [{ email }, 'Unbenannt'],
  [{ email, first_name: 'Alex', last_name: null }, 'Alex'],
  [{ email, last_name: 'Family' }, 'Family'],
  [{ email, first_name: 'Alex', last_name: 'Family' }, 'Alex Family'],
  [{ email, first_name: ' Alex', last_name: 'Family ' }, 'Alex Family'],
  [{ email: '', first_name: '', last_name: '' }, 'Unbenannt'],
] as const)('GetBookingName_Contact%j_Expect_DisplayName', (contact, expectedName) => {
  // Arrange
  const booking: AdminBooking = {
    id: 'booking-a',
    documentId: 'booking-a',
    contact_person: contact as ContactPerson,
  };

  // Act
  const displayName = getBookingName(booking);

  // Assert
  expect(displayName).toBe(expectedName);
});
