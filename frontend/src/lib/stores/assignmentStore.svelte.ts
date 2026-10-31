/**
 * Instance-owned optimistic assignments. The autosave scheduler owns dirty work;
 * acknowledgments must never replace a newer selection in this store.
 */
import { writable, type Readable } from 'svelte/store';
import { SvelteMap } from 'svelte/reactivity';

interface AssignmentStore extends Readable<{ assignments: SvelteMap<string, string> }> {
  assignBookingToSlot: (bookingId: string, timeSlotId: string) => void;
  unassignBooking: (bookingId: string) => void;
  initializeAssignments: (bookingAssignments: Map<string, string>) => void;
}

/** Create assignment values for one page instance, never a shared SSR singleton. */
export function createAssignmentStore(): AssignmentStore {
  const { subscribe, update } = writable({ assignments: new SvelteMap<string, string>() });

  return {
    subscribe,

    /** Assign a booking to a time slot, replacing its previous assignment. */
    assignBookingToSlot: (bookingId: string, timeSlotId: string): void => {
      update((state) => ({
        assignments: new SvelteMap(state.assignments).set(bookingId, timeSlotId),
      }));
    },

    /** Remove a booking's optimistic assignment. */
    unassignBooking: (bookingId: string): void => {
      update((state) => {
        const assignments = new SvelteMap(state.assignments);
        assignments.delete(bookingId);
        return { assignments };
      });
    },

    /** Initialize values from request data without queuing writes. */
    initializeAssignments: (bookingAssignments: Map<string, string>): void => {
      update(() => ({ assignments: new SvelteMap(bookingAssignments) }));
    },
  };
}
