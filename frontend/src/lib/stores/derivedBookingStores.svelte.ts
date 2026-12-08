import {
  areChildrenComplete,
  areTimeSlotsComplete,
  getFirstIncompleteStep,
  isContactComplete,
  isRoutePlanningComplete,
  isStreetAddressComplete,
} from '$lib/utils/stepNavigation';
import type { AdminBooking } from '$lib/types/admin';
import { hasPlannedVisit } from '$lib/utils/bookingPlanning';

export interface BookingStatus {
  isContactFilled: boolean;
  isLocationFilled: boolean;
  areTimeSlotsFilled: boolean;
  areChildrenFilled: boolean;
  isRoutePlanningFilled: boolean;
  isEverythingFilled: boolean;
}

/**
 * Compute completion status for a single booking
 * Returns an object with individual field status and composite flags
 *
 * @example
 * ```ts
 * import { getBookingStatus } from '$lib/stores/derivedBookingStores.svelte';
 *
 * const status = getBookingStatus(booking);
 * if (status.isEverythingFilled) {
 *   // Booking is complete
 * }
 * ```
 */
export function getBookingStatus(booking: AdminBooking, maxTimeSlots: number = 3): BookingStatus {
  return {
    // Check contact person fields
    isContactFilled: isContactComplete(booking.contact_person),
    // Check location fields
    isLocationFilled: isStreetAddressComplete(booking.location),
    // Check time slots (need at least max_time_slots selections)
    areTimeSlotsFilled: areTimeSlotsComplete(booking.time_slots, maxTimeSlots),
    // Check children (all required, each must have name, trait, and speech)
    areChildrenFilled: areChildrenComplete(booking.children),
    // Route planning filled = street address + time slots, independent of deferred fields
    isRoutePlanningFilled: isRoutePlanningComplete(booking, maxTimeSlots),
    // Everything filled includes contact, gift location, and all child details
    isEverythingFilled: getFirstIncompleteStep(booking, maxTimeSlots) === 4,
  };
}

export function isReadyForConfirmation(booking: AdminBooking): boolean {
  return hasPlannedVisit(booking) && booking.confirmation?.confirmation_sent !== true;
}

/**
 * Get a human-readable status label for a booking
 *
 * @example
 * ```ts
 * const label = getBookingStatusLabel(booking);
 * // Returns: 'Vollständig', 'Planungsangaben vollständig', or 'Unvollständig'
 * ```
 */
export function getBookingStatusLabel(booking: AdminBooking, maxTimeSlots: number = 3): string {
  const status = getBookingStatus(booking, maxTimeSlots);
  if (status.isEverythingFilled) {
    return 'Vollständig';
  }
  if (status.isRoutePlanningFilled) {
    return 'Planungsangaben vollständig';
  }
  return 'Unvollständig';
}

/**
 * Get color variant for status badge
 *
 * @example
 * ```ts
 * const color = getBookingStatusColor(booking);
 * // Returns: 'green', 'yellow', or 'red'
 * ```
 */
export function getBookingStatusColor(
  booking: AdminBooking,
  maxTimeSlots: number = 3,
): 'green' | 'yellow' | 'red' {
  const status = getBookingStatus(booking, maxTimeSlots);
  if (status.isEverythingFilled) {
    return 'green';
  }
  if (status.isRoutePlanningFilled) {
    return 'yellow';
  }
  return 'red';
}

/**
 * Get icon for status badge
 *
 * @example
 * ```ts
 * const icon = getBookingStatusIcon(booking);
 * // Returns: '✓', '⚠', or '✗'
 * ```
 */
export function getBookingStatusIcon(booking: AdminBooking, maxTimeSlots: number = 3): string {
  const status = getBookingStatus(booking, maxTimeSlots);
  if (status.isEverythingFilled) {
    return '✓';
  }
  if (status.isRoutePlanningFilled) {
    return '⚠';
  }
  return '✗';
}

/**
 * Check if admin can assign time slots based on deadline
 * Returns true if current time is past the route planning deadline
 *
 * @example
 * ```ts
 * const canAssign = canAdminAssignSlots('2024-12-01T23:59:59+01:00', Date.now());
 * if (canAssign) {
 *   // Show editable grid
 * } else {
 *   // Show view-only mode
 * }
 * ```
 */
export function canAdminAssignSlots(
  routePlanningDeadline: string | null | undefined,
  timestamp_ms: number | undefined,
): boolean {
  if (!routePlanningDeadline || timestamp_ms === undefined || !Number.isFinite(timestamp_ms)) {
    return false;
  }

  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const deadline = new Date(routePlanningDeadline);
  return timestamp_ms > deadline.getTime();
}
