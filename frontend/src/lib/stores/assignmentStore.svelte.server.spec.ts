import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { createAssignmentStore } from './assignmentStore.svelte';

describe('createAssignmentStore', () => {
  it('AssignmentStore_AssignReassignUnassign_Expect_OneSlotPerBookingAndIndependentBookings', () => {
    // Arrange
    const store = createAssignmentStore();
    expect(get(store).assignments.size).toBe(0);

    // Act
    store.assignBookingToSlot('booking-a', 'slot-a');
    store.assignBookingToSlot('booking-b', 'slot-a');
    store.assignBookingToSlot('booking-a', 'slot-b');

    // Assert
    expect([...get(store).assignments]).toEqual([
      ['booking-a', 'slot-b'],
      ['booking-b', 'slot-a'],
    ]);

    // Act
    store.unassignBooking('booking-a');
    store.unassignBooking('missing-booking');

    // Assert
    expect([...get(store).assignments]).toEqual([['booking-b', 'slot-a']]);
  });

  it('AssignmentStore_IndependentRequests_Expect_InitializationAndEditsCannotMutateOtherInstancesOrInput', () => {
    // Arrange
    const first = createAssignmentStore();
    const second = createAssignmentStore();
    const input = new Map([['booking-a', 'slot-a']]);

    // Act
    first.initializeAssignments(input);
    second.initializeAssignments(input);
    first.assignBookingToSlot('booking-a', 'slot-b');

    // Assert
    expect(get(first).assignments.get('booking-a')).toBe('slot-b');
    expect(get(second).assignments.get('booking-a')).toBe('slot-a');
    expect(input.get('booking-a')).toBe('slot-a');

    // Act
    first.initializeAssignments(new Map([['booking-b', 'slot-c']]));

    // Assert
    expect([...get(first).assignments]).toEqual([['booking-b', 'slot-c']]);
    expect([...get(second).assignments]).toEqual([['booking-a', 'slot-a']]);
  });
});
