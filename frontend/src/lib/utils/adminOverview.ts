import type { AdminBooking } from '$lib/types/admin';
import { getBookingStatus } from '$lib/stores/derivedBookingStores.svelte';
import {
  areTimeSlotsAnyFilled,
  calculateStepCompletionStatus,
  isStreetAddressAnyFilled,
} from './stepNavigation';

export interface CompletionCounts {
  complete: number;
  partial: number;
  empty: number;
}

export function getBookingCompletionCounts(
  bookings: AdminBooking[],
  maxTimeSlots: number,
): { planning: CompletionCounts; final: CompletionCounts } {
  const planning: CompletionCounts = { complete: 0, partial: 0, empty: 0 };
  const final: CompletionCounts = { complete: 0, partial: 0, empty: 0 };
  for (const booking of bookings) {
    const status = getBookingStatus(booking, maxTimeSlots);
    const planningAnyFilled =
      isStreetAddressAnyFilled(booking.location) || areTimeSlotsAnyFilled(booking.time_slots);
    const finalAnyFilled = calculateStepCompletionStatus(booking, maxTimeSlots)
      .slice(0, 4)
      .some((step) => step.anyFilled);
    planning[status.isRoutePlanningFilled ? 'complete' : planningAnyFilled ? 'partial' : 'empty']++;
    final[status.isEverythingFilled ? 'complete' : finalAnyFilled ? 'partial' : 'empty']++;
  }
  return { planning, final };
}

export function getDeadlineState(
  deadline: string | null | undefined,
  timestamp_ms: number | undefined,
): 'upcoming' | 'elapsed' | 'unavailable' {
  if (!deadline || timestamp_ms === undefined || !Number.isFinite(timestamp_ms)) {
    return 'unavailable';
  }
  const deadline_ms = Date.parse(deadline);
  if (!Number.isFinite(deadline_ms)) return 'unavailable';
  return timestamp_ms >= deadline_ms ? 'elapsed' : 'upcoming';
}
