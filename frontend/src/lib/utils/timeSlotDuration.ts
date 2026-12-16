const recoveryMessage =
  'Ungültige Zeitslot-Dauer: Das Ende muss nach dem Beginn liegen. Lass den Zeitslot in der Verwaltung korrigieren und lade die Seite neu, bevor du weiter planst oder speicherst.';

// Timestamp grammar belongs to each boundary; only compare their validated instants here.
export function requirePositiveTimeSlotDuration(start: string, end: string): void {
  if (!(Date.parse(end) > Date.parse(start))) {
    throw new Error(recoveryMessage);
  }
}

export function timeSlotDurationErrorMessage(error: unknown): string | null {
  // Parent load data carries the fixed diagnostic as text rather than an Error instance.
  const message = error instanceof Error ? error.message : error;
  return message === recoveryMessage ? recoveryMessage : null;
}
