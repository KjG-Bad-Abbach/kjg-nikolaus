export function isCalendarDate(value: unknown): value is string;
export function isAppointmentTimestamp(value: unknown): value is string;
export function normalizeAppointmentTimestamp(value: unknown): string | null;
export function resolveAppointmentPatch<
  T extends {
    assigned_time_slot?: unknown;
    assigned_team?: unknown;
    assigned_time_slot_overwrite?: string | null;
  },
>(
  patch: T,
): Omit<T, 'assigned_time_slot_overwrite' | 'assigned_team'> & {
  assigned_team?: T['assigned_team'] | null;
  assigned_time_slot_overwrite?: string | null;
};
export function medianSlotDuration_ms(
  slots: readonly { start?: unknown; end?: unknown }[],
): number | null;
export function formatAppointmentTimestamp(value: string | null, timeZone: string): string;
