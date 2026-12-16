/**
 * Step Navigation Utilities
 * Pure functions for determining step completion and navigation
 */

import {
  areChildrenComplete,
  areTimeSlotsComplete,
  isAddressComplete,
  isContactComplete,
} from '@kjg/booking-completion';
import { isFilled } from './string';
import type { Booking } from '$lib/types/booking';
import type { Step } from '$lib/stores/uiStore.svelte';

export {
  areChildrenComplete,
  areTimeSlotsComplete,
  isAddressComplete,
  isContactComplete,
  isRoutePlanningComplete,
  isStreetAddressComplete,
} from '@kjg/booking-completion';

type CompletionBooking = {
  contact_person?: Partial<Booking['contact_person']>;
  location?: Booking['location'];
  present_location?: string;
  time_slots?: readonly unknown[];
  children?: Partial<Booking['children'][number]>[];
  additional_notes?: string;
};

/**
 * Check if any contact field is filled
 */
export function isContactAnyFilled(contact?: CompletionBooking['contact_person']): boolean {
  return !!(
    contact &&
    (isFilled(contact.first_name) ||
      isFilled(contact.last_name) ||
      isFilled(contact.email) ||
      isFilled(contact.phone_number))
  );
}

/**
 * Check if any address field is filled
 */
export function isStreetAddressAnyFilled(location?: Booking['location']): boolean {
  return !!(
    location &&
    (isFilled(location.street) ||
      isFilled(location.house_number) ||
      isFilled(location.zip_code) ||
      isFilled(location.place))
  );
}

export function isAddressAnyFilled(
  location?: Booking['location'],
  presentLocation?: string,
): boolean {
  const isLocationAnyFilled = isStreetAddressAnyFilled(location);
  const isPresentLocationFilled = isFilled(presentLocation);

  return isLocationAnyFilled || isPresentLocationFilled;
}

/**
 * Check if any time slot is selected
 */
export function areTimeSlotsAnyFilled(timeSlots?: readonly unknown[]): boolean {
  return (timeSlots || []).length > 0;
}

/**
 * Check if any children field is filled
 */
export function areChildrenAnyFilled(
  children?: readonly unknown[],
  additionalNotes?: string,
): boolean {
  return (children || []).length > 0 || isFilled(additionalNotes);
}

/**
 * Get the first incomplete step number (0-4)
 */
export function getFirstIncompleteStep(booking: CompletionBooking, maxTimeSlots = 3): number {
  const contactComplete = isContactComplete(booking.contact_person);
  const addressComplete = isAddressComplete(booking.location, booking.present_location);
  const timeSlotsComplete = areTimeSlotsComplete(booking.time_slots, maxTimeSlots);
  const childrenComplete = areChildrenComplete(booking.children);

  if (!contactComplete) return 0;
  if (!addressComplete) return 1;
  if (!timeSlotsComplete) return 2;
  if (!childrenComplete) return 3;
  return 4; // Summary step
}

/**
 * Calculate step completion status for all steps
 * Returns array of step objects with allFilled and anyFilled flags
 */
export function calculateStepCompletionStatus(
  booking: CompletionBooking,
  maxTimeSlots: number,
): Partial<Step>[] {
  return [
    {
      // Step 0: Contact
      allFilled: isContactComplete(booking.contact_person),
      anyFilled: isContactAnyFilled(booking.contact_person),
    },
    {
      // Step 1: Address
      allFilled: isAddressComplete(booking.location, booking.present_location),
      anyFilled: isAddressAnyFilled(booking.location, booking.present_location),
    },
    {
      // Step 2: Time Slots
      allFilled: areTimeSlotsComplete(booking.time_slots, maxTimeSlots),
      anyFilled: areTimeSlotsAnyFilled(booking.time_slots),
    },
    {
      // Step 3: Children
      allFilled: areChildrenComplete(booking.children),
      anyFilled: areChildrenAnyFilled(booking.children, booking.additional_notes),
    },
    {
      // Step 4: Summary
      allFilled: getFirstIncompleteStep(booking, maxTimeSlots) === 4,
      anyFilled: false,
    },
  ];
}
