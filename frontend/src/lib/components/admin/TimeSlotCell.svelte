<script lang="ts">
  /**
   * Time slot cell component
   * Displays a single time slot with bookings
   *
   * @example
   * ```svelte
   * <TimeSlotCell
   *   timeSlot={slot}
   *   timeZone={browserTimeZone}
   *   bookings={bookingsForSlot}
   *   assignments={$assignmentStore.assignments}
   *   {loadingBookings}
   *   maxBookings={3}
   *   hoveredBookingId={hoveredId}
   *   onAssign={handleAssign}
   *   onHoverChange={handleHover}
   * />
   * ```
   */

  import type { AdminBooking, TimeSlot } from '$lib/types/admin';
  import BookingCheckboxGroup from './BookingCheckboxGroup.svelte';

  interface Props {
    /** Time slot data */
    timeSlot: TimeSlot;
    /** Browser IANA time zone, resolved by the grid after mounting */
    timeZone: string;
    /** Bookings that selected this time slot */
    bookings: AdminBooking[];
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
    timeSlot,
    timeZone,
    bookings,
    assignments,
    loadingBookings,
    maxBookings,
    hoveredBookingId = null,
    onAssign,
    onHoverChange,
  }: Props = $props();

  // Format time slot label
  function formatTimeSlot(slot: TimeSlot): string {
    if (slot.label) {
      return slot.label;
    }

    const start = new Date(slot.start);
    const end = new Date(slot.end);

    const formatter = new Intl.DateTimeFormat('de-DE', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${formatter.format(start)} - ${formatter.format(end)}`;
  }
</script>

<div
  class="rounded-lg border border-gray-200 bg-white p-4"
  data-testid="time-slot-cell"
  data-slot-id={timeSlot.documentId}
>
  <h3 class="mb-3 font-medium text-gray-900" data-testid="time-slot-label">
    {formatTimeSlot(timeSlot)}
  </h3>

  <BookingCheckboxGroup
    {bookings}
    timeSlotId={timeSlot.documentId}
    {assignments}
    {loadingBookings}
    {maxBookings}
    {hoveredBookingId}
    {onAssign}
    {onHoverChange}
  />
</div>
