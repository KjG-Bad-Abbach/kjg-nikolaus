export function isCalendarDate(value: unknown): value is string;
export function isAppointmentTimestamp(value: unknown): value is string;
export function normalizeAppointmentTimestamp(value: unknown): string | null;
export function resolveAppointmentPatch<
  T extends { assigned_time_slot?: unknown; assigned_time_slot_overwrite?: string | null },
>(
  patch: T,
): Omit<T, 'assigned_time_slot_overwrite'> & {
  assigned_time_slot_overwrite?: string | null;
};
export function formatAppointmentTimestamp(value: string | null, timeZone: string): string;
