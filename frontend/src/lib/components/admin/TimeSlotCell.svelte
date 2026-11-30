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
   *   {allBookings}
   *   {assignments}
   *   {schedulingInputs}
   *   {loadingBookings}
   *   {allowCapacityOverride}
   *   {onCapacityOverride}
   *   {canEdit}
   *   activeBookingId={activeId}
   *   onAssign={handleAssign}
   *   {onTimeEdit}
   *   {teams}
   *   {teamCounts}
   *   {onAssignTeam}
   *   onShowDetails={handleShowDetails}
   *   onActivateBooking={activateBooking}
   * />
   * ```
   */

  import type {
    AdminBooking,
    AssignmentInput,
    DailyTeam,
    PlanningTimeSlot,
  } from '$lib/types/admin';
  import BookingCheckboxGroup from './BookingCheckboxGroup.svelte';

  interface Props {
    /** Time slot data */
    timeSlot: PlanningTimeSlot;
    slotDate?: string;
    teams: DailyTeam[] | null;
    teamCounts: Map<string, number>;
    /** Browser IANA time zone, resolved by the grid after mounting */
    timeZone: string;
    /** Bookings preferring or currently assigned to this slot */
    bookings: AdminBooking[];
    allBookings: AdminBooking[];
    /** Current assignments (booking ID -> time slot ID) */
    assignments: Map<string, string>;
    schedulingInputs: Map<string, AssignmentInput>;
    /** Set of booking IDs currently being saved */
    loadingBookings: Set<string>;
    allowCapacityOverride: boolean;
    onCapacityOverride: (slotId: string, enabled: boolean) => void;
    /** Whether assignment controls are enabled */
    canEdit: boolean;
    /** Currently active booking ID */
    activeBookingId?: string | null;
    /** Callback when assignment changes */
    onAssign: (bookingId: string, timeSlotId: string | null) => void;
    onAssignTeam: (bookingId: string, timeSlotId: string | null, teamId: string | null) => void;
    onTimeEdit: (
      bookingId: string,
      value: string,
      sourceSlotId: string | null,
      complete: boolean,
    ) => void;
    /** Open the page-owned booking details */
    onShowDetails: (bookingId: string) => void;
    /** Callback when a booking activates */
    onActivateBooking: (bookingId: string) => void;
  }

  let {
    timeSlot,
    slotDate,
    teams,
    teamCounts,
    timeZone,
    bookings,
    allBookings,
    assignments,
    schedulingInputs,
    loadingBookings,
    allowCapacityOverride,
    onCapacityOverride,
    canEdit,
    activeBookingId = null,
    onAssign,
    onAssignTeam,
    onTimeEdit,
    onShowDetails,
    onActivateBooking,
  }: Props = $props();

  // Format time slot label
  function formatTimeSlot(slot: PlanningTimeSlot): string {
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
    {allBookings}
    {timeSlot}
    {slotDate}
    {teams}
    {teamCounts}
    {assignments}
    {schedulingInputs}
    {loadingBookings}
    {allowCapacityOverride}
    {onCapacityOverride}
    {canEdit}
    {activeBookingId}
    {onAssign}
    {onAssignTeam}
    {onTimeEdit}
    {onShowDetails}
    {onActivateBooking}
  />
</div>
