import type { AdminBooking, TimeSlot } from '$lib/types/admin';
import {
  formatAppointmentTimestamp,
  isAppointmentTimestamp,
} from '@kjg/booking-completion/appointment';
import { getBookingName } from './bookingName';
import { trim } from './string';

const textOrder = new Intl.Collator('de', { sensitivity: 'base' });
const houseNumberOrder = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

export function formatBookingAddress(location: AdminBooking['location']): string {
  return `${trim(location?.street) || 'Straße fehlt'} ${trim(location?.house_number) || 'Hausnummer fehlt'}, ${trim(location?.zip_code) || 'PLZ fehlt'} ${trim(location?.place) || 'Ort fehlt'}`;
}

export function compareBookingLocations(a: AdminBooking, b: AdminBooking): number {
  return (
    textOrder.compare(trim(a.location?.place), trim(b.location?.place)) ||
    textOrder.compare(trim(a.location?.street), trim(b.location?.street)) ||
    houseNumberOrder.compare(trim(a.location?.house_number), trim(b.location?.house_number)) ||
    textOrder.compare(getBookingName(a), getBookingName(b)) ||
    a.documentId.localeCompare(b.documentId)
  );
}

export function hasBookingPreferences(booking: AdminBooking): boolean {
  return (booking.time_slots?.length ?? 0) > 0;
}

export function isPreferredSlot(booking: AdminBooking, slotId: string): boolean {
  return booking.time_slots?.some((slot) => slot.documentId === slotId) ?? false;
}

export function isOutsidePreferences(
  booking: AdminBooking,
  slotId: string | null | undefined,
): boolean {
  return !!slotId && hasBookingPreferences(booking) && !isPreferredSlot(booking, slotId);
}

export function countSlotAssignments(assignments: Map<string, string>, slotId: string): number {
  return Array.from(assignments.values()).filter((assignedSlotId) => assignedSlotId === slotId)
    .length;
}

export function isSlotAtCapacity(
  assignments: Map<string, string>,
  slotId: string,
  maxBookings: number,
): boolean {
  return countSlotAssignments(assignments, slotId) >= maxBookings;
}

export function canAssignToSlot(
  bookingId: string,
  slotId: string | null,
  assignments: Map<string, string>,
  maxBookings: number,
): boolean {
  // Can always uncheck
  if (slotId === null || assignments.get(bookingId) === slotId) return true;
  // Cannot check if at capacity
  if (isSlotAtCapacity(assignments, slotId, maxBookings)) return false;
  // Can check otherwise
  return true;
}

export function formatPlanningSlot(slot: TimeSlot, timeZone: string): string {
  const date = new Date(slot.start).toLocaleString('de-DE', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  return slot.label ? `${date} · ${slot.label}` : date;
}

function getPlanningAppointment(booking: AdminBooking): string | undefined {
  return (
    booking.confirmation?.assigned_time_slot_overwrite ??
    booking.confirmation?.assigned_time_slot?.start
  );
}

export function formatPlanningAppointment(booking: AdminBooking, timeZone: string): string {
  const timestamp = getPlanningAppointment(booking);
  if (timestamp === undefined) return 'Kein Termin zugewiesen';
  if (!isAppointmentTimestamp(timestamp)) {
    return 'Gespeicherter Termin ungültig. Bitte im E-Mail-Bereich korrigieren.';
  }
  return formatAppointmentTimestamp(timestamp, timeZone);
}

export function localPlanningTime(booking: AdminBooking): string {
  const timestamp = getPlanningAppointment(booking);
  if (!isAppointmentTimestamp(timestamp)) return '';
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function isSameLocalMinute(date: Date, slotDate: Date): boolean {
  return (
    date.getFullYear() === slotDate.getFullYear() &&
    date.getMonth() === slotDate.getMonth() &&
    date.getDate() === slotDate.getDate() &&
    date.getHours() === slotDate.getHours() &&
    date.getMinutes() === slotDate.getMinutes()
  );
}

export function planningTimeOverride(booking: AdminBooking, time: string): string | null {
  const timestamp = getPlanningAppointment(booking);
  if (!isAppointmentTimestamp(timestamp) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new TypeError('Provide a valid appointment and clock time.');
  }
  const date = new Date(timestamp);
  const [hours_h, minutes_min] = time.split(':').map(Number);
  date.setHours(hours_h, minutes_min, 0, 0);
  const original = booking.confirmation?.assigned_time_slot?.start;
  if (isAppointmentTimestamp(original)) {
    const slotDate = new Date(original);
    if (isSameLocalMinute(date, slotDate)) {
      return null;
    }
  }
  return date.toISOString();
}

export function getSavedSlotAssignments(bookings: AdminBooking[]): Map<string, string> {
  return new Map(
    bookings.flatMap((booking) => {
      const slotId = booking.confirmation?.assigned_time_slot?.documentId;
      return slotId ? [[booking.documentId, slotId] as const] : [];
    }),
  );
}

export function getPlanningWork(
  bookings: AdminBooking[],
  assignments: Map<string, string>,
): {
  remaining: AdminBooking[];
  optional: AdminBooking[];
  optionalUnassignedCount: number;
  flagged: AdminBooking[];
} {
  const remaining: AdminBooking[] = [];
  const optional: AdminBooking[] = [];
  const flagged: AdminBooking[] = [];
  let optionalUnassignedCount = 0;
  for (const booking of bookings) {
    const assignedSlotId = assignments.get(booking.documentId);
    if (!hasBookingPreferences(booking)) {
      optional.push(booking);
      if (!assignedSlotId) optionalUnassignedCount++;
    } else if (!assignedSlotId) {
      remaining.push(booking);
    } else if (isOutsidePreferences(booking, assignedSlotId)) {
      flagged.push(booking);
    }
  }
  return { remaining, optional, optionalUnassignedCount, flagged };
}
