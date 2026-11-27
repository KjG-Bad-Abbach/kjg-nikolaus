export function isAppointmentTimestamp(value: unknown): value is string;
export function normalizeAppointmentTimestamp(value: unknown): string | null;
export function formatAppointmentTimestamp(value: string | null, timeZone: string): string;
