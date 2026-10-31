import type { AdminBooking } from '$lib/types/admin';

/** Check whether editing requires approval; only a committed write resets the sent flag. */
export function needsConfirmationWarning(booking: AdminBooking): boolean {
  return booking.confirmation?.confirmation_sent === true;
}
