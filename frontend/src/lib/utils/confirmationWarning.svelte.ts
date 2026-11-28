import type { AdminBooking } from '$lib/types/admin';

export const confirmationChangeWarning =
  'Für diese Buchung ist die Bestätigung als gesendet markiert. Die Änderung betrifft die Angaben für die Familie.\n\nWenn die Änderung erfolgreich gespeichert wird, wird der Versandstatus zurückgesetzt. Die Familie benötigt eine aktualisierte Bestätigung. Bereite diese anschließend im E-Mail-Bereich vor; es wird nichts automatisch versendet.';

/** Check whether editing requires approval; only a committed write resets the sent flag. */
export function needsConfirmationWarning(booking: AdminBooking): boolean {
  return booking.confirmation?.confirmation_sent === true;
}
