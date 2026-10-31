<script lang="ts">
  /**
   * Booking checkbox group component
   * Displays checkboxes for bookings in a time slot with max limit enforcement
   *
   * @example
   * ```svelte
   * <BookingCheckboxGroup
   *   bookings={bookingsForSlot}
   *   timeSlotId="slot-1"
   *   assignments={$assignmentStore.assignments}
   *   {loadingBookings}
   *   maxBookings={3}
   *   hoveredBookingId={hoveredId}
   *   onAssign={handleAssign}
   *   onHoverChange={handleHover}
   * />
   * ```
   */

  import type { AdminBooking } from '$lib/types/admin';
  import { getBookingName } from '$lib/utils/bookingName';

  interface Props {
    /** Bookings that selected this time slot */
    bookings: AdminBooking[];
    /** Time slot ID */
    timeSlotId: string;
    /** Current assignments (booking ID -> time slot ID) */
    assignments: Map<string, string>;
    /** Set of booking IDs currently being saved */
    loadingBookings: Set<string>;
    /** Maximum bookings allowed for this slot */
    maxBookings: number;
    /** Currently hovered booking ID */
    hoveredBookingId?: string | null;
    /** Callback when assignment changes */
    onAssign: (bookingId: string, timeSlotId: string | null) => void;
    /** Callback when hover state changes */
    onHoverChange: (bookingId: string | null) => void;
  }

  let {
    bookings,
    timeSlotId,
    assignments,
    loadingBookings,
    maxBookings,
    hoveredBookingId = null,
    onAssign,
    onHoverChange,
  }: Props = $props();

  // Count how many bookings are assigned to this slot
  let assignedCount = $derived(
    Array.from(assignments.values()).filter((slotId) => slotId === timeSlotId).length,
  );

  // Check if this slot is at capacity
  let isAtCapacity = $derived(assignedCount >= maxBookings);

  // Check if a booking is assigned to this slot
  function isAssignedToThisSlot(bookingId: string): boolean {
    return assignments.get(bookingId) === timeSlotId;
  }

  // Check if a booking is assigned to a different slot
  function isAssignedElsewhere(bookingId: string): boolean {
    const assignedSlot = assignments.get(bookingId);
    return assignedSlot !== undefined && assignedSlot !== timeSlotId;
  }

  // Check if checkbox should be disabled
  function isCheckboxDisabled(bookingId: string): boolean {
    // Can always uncheck
    if (isAssignedToThisSlot(bookingId)) {
      return false;
    }

    // Cannot check if at capacity
    if (isAtCapacity) {
      return true;
    }

    // Can check otherwise
    return false;
  }

  // Handle checkbox change
  function handleChange(bookingId: string, input: HTMLInputElement): void {
    const checked = input.checked;
    // The parent owns selection; cancelled approval must restore the native checkbox too.
    input.checked = isAssignedToThisSlot(bookingId);
    if (checked) {
      onAssign(bookingId, timeSlotId);
    } else {
      onAssign(bookingId, null);
    }
  }
</script>

<div class="space-y-1" data-testid="booking-checkbox-group">
  {#if bookings.length === 0}
    <p class="text-sm text-gray-400" data-testid="no-bookings">Keine Buchungen</p>
  {:else}
    {#each bookings as booking (booking.documentId)}
      {@const bookingId = booking.documentId}
      {@const isAssigned = isAssignedToThisSlot(bookingId)}
      {@const isElsewhere = isAssignedElsewhere(bookingId)}
      {@const isLoading = loadingBookings.has(bookingId)}
      {@const isHovered = hoveredBookingId === bookingId}
      {@const isDisabled = isCheckboxDisabled(bookingId)}

      <label
        class="flex items-center gap-2 rounded px-2 py-1 text-sm transition-colors"
        class:bg-blue-50={isHovered}
        class:text-gray-400={isElsewhere && !isAssigned}
        class:opacity-50={isLoading}
        data-testid="booking-checkbox-item"
        data-booking-id={bookingId}
        onmouseenter={() => onHoverChange(bookingId)}
        onmouseleave={() => onHoverChange(null)}
      >
        <input
          type="checkbox"
          checked={isAssigned}
          disabled={isDisabled}
          onchange={(e) => handleChange(bookingId, e.currentTarget)}
          class="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          data-testid="booking-checkbox"
        />

        <span class="flex-1" class:line-through={isElsewhere && !isAssigned}>
          {getBookingName(booking)}
        </span>

        {#if isLoading}
          <svg
            class="h-3 w-3 animate-spin text-gray-400"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"
            ></circle>
            <path
              class="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            ></path>
          </svg>
        {/if}
      </label>
    {/each}
  {/if}

  {#if isAtCapacity && bookings.length > 0}
    <p class="mt-2 text-xs text-orange-600" data-testid="capacity-warning">
      Maximale Kapazität erreicht ({assignedCount}/{maxBookings})
    </p>
  {/if}
</div>
