<script lang="ts">
  /**
   * Time slot cell component
   * Displays a single time slot with bookings
   *
   * @example
   * ```svelte
   * <TimeSlotCell
   *   timeSlot={slot}
   *   timeSlots={allTimeSlots}
   *   timeZone={browserTimeZone}
   *   bookings={bookingsForSlot}
   *   {assignments}
   *   {schedulingInputs}
   *   {loadingBookings}
   *   maxBookings={3}
   *   {canEdit}
   *   hoveredBookingId={hoveredId}
   *   onAssign={handleAssign}
   *   {onTimeEdit}
   *   {teams}
   *   {teamCounts}
   *   {onAssignTeam}
   *   onShowDetails={handleShowDetails}
   *   onHoverChange={handleHover}
   * />
   * ```
   */

  import type { AdminBooking, AssignmentInput, DailyTeam, TimeSlot } from '$lib/types/admin';
  import BookingCheckboxGroup from './BookingCheckboxGroup.svelte';

  interface Props {
    /** Time slot data */
    timeSlot: TimeSlot;
    /** All slots offered by the explicit booking chooser */
    timeSlots: TimeSlot[];
    teams: DailyTeam[] | null;
    teamCounts: Map<string, number>;
    /** Browser IANA time zone, resolved by the grid after mounting */
    timeZone: string;
    /** Bookings preferring or currently assigned to this slot */
    bookings: AdminBooking[];
    /** Current assignments (booking ID -> time slot ID) */
    assignments: Map<string, string>;
    schedulingInputs: Map<string, AssignmentInput>;
    /** Set of booking IDs currently being saved */
    loadingBookings: Set<string>;
    /** Maximum bookings allowed for this slot */
    maxBookings: number;
    /** Whether assignment controls are enabled */
    canEdit: boolean;
    /** Currently hovered booking ID */
    hoveredBookingId?: string | null;
    /** Callback when assignment changes */
    onAssign: (bookingId: string, timeSlotId: string | null) => void;
    onAssignTeam: (bookingId: string, timeSlotId: string | null, teamId: string | null) => void;
    onTimeEdit: (
      bookingId: string,
      value: string,
      sourceSlotId: string | null,
      complete: boolean,
    ) => void;
    /** Open the page-owned read-only booking details */
    onShowDetails: (bookingId: string) => void;
    /** Callback when hover state changes */
    onHoverChange: (bookingId: string | null) => void;
  }

  let {
    timeSlot,
    timeSlots,
    teams,
    teamCounts,
    timeZone,
    bookings,
    assignments,
    schedulingInputs,
    loadingBookings,
    maxBookings,
    canEdit,
    hoveredBookingId = null,
    onAssign,
    onAssignTeam,
    onTimeEdit,
    onShowDetails,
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
    {timeSlots}
    {teams}
    {teamCounts}
    {timeZone}
    {assignments}
    {schedulingInputs}
    {loadingBookings}
    {maxBookings}
    {canEdit}
    {hoveredBookingId}
    {onAssign}
    {onAssignTeam}
    {onTimeEdit}
    {onShowDetails}
    {onHoverChange}
  />
</div>
