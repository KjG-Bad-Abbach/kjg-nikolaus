import type { AdminBooking } from '$lib/types/admin';

// Get display name for booking
export function getBookingName(booking: AdminBooking): string {
  const firstName = booking.contact_person?.first_name || '';
  const lastName = booking.contact_person?.last_name || '';
  return `${firstName} ${lastName}`.trim() || 'Unbenannt';
}
