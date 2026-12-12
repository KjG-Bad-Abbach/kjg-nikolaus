<script lang="ts">
  /**
   * Booking checkbox group component
   * Displays planning rows with shared slot controls; supplementary rows have no slot checkbox
   *
   * @example
   * ```svelte
   * <BookingCheckboxGroup
   *   bookings={bookingsForSlot}
   *   {allBookings}
   *   timeSlot={slot}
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
  import { SvelteSet } from 'svelte/reactivity';
  import { getBookingName } from '$lib/utils/bookingName';
  import BookingSchedulingControls from './BookingSchedulingControls.svelte';
  import {
    canEditSlotAssignment,
    countSlotAssignments,
    formatBookingAddress,
    isOutsidePreferences,
    isSlotAtCapacity,
  } from '$lib/utils/bookingPlanning';
  import { isFilled } from '$lib/utils/string';

  interface Props {
    /** Bookings visible in this slot or in the supplementary section */
    bookings: AdminBooking[];
    allBookings: AdminBooking[];
    /** Row slot, or null for supplementary bookings without preferences */
    timeSlot: PlanningTimeSlot | null;
    /** Browser-local calendar label from the slot's displayed day group */
    slotDate?: string;
    teams: DailyTeam[] | null;
    teamCounts: Map<string, number>;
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
      roundedDayOffset_d: number | null,
    ) => void;
    /** Open the page-owned booking details */
    onShowDetails: (bookingId: string) => void;
    /** Callback when a booking activates */
    onActivateBooking: (bookingId: string) => void;
  }

  let {
    bookings,
    allBookings,
    timeSlot,
    slotDate,
    teams,
    teamCounts,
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

  const expandedBookings = new SvelteSet<string>();
  const timeSlotId = $derived(timeSlot?.documentId ?? null);

  // Count how many bookings are assigned to this slot
  let assignedCount = $derived(
    timeSlotId === null ? 0 : countSlotAssignments(assignments, timeSlotId),
  );

  // Check if this slot is at capacity
  let isAtCapacity = $derived(timeSlot !== null && isSlotAtCapacity(assignments, timeSlot));

  // Check if a booking is assigned to this slot
  function isAssignedToThisSlot(bookingId: string): boolean {
    return assignments.get(bookingId) === timeSlotId;
  }

  // Check if a booking is assigned to a different slot
  function isAssignedElsewhere(bookingId: string): boolean {
    const assignedSlot = assignments.get(bookingId);
    return timeSlotId !== null && assignedSlot !== undefined && assignedSlot !== timeSlotId;
  }

  // Check if checkbox should be disabled
  function isCheckboxDisabled(bookingId: string): boolean {
    return !canEditSlotAssignment(
      bookingId,
      timeSlot,
      assignments,
      allowCapacityOverride,
      canEdit,
      schedulingInputs.get(bookingId),
    );
  }

  // Handle checkbox change
  function handleChange(bookingId: string, input: HTMLInputElement): void {
    const checked = input.checked;
    // The parent owns selection; cancelled approval must restore the native checkbox too.
    input.checked = isAssignedToThisSlot(bookingId);
    if (isCheckboxDisabled(bookingId)) return;
    if (checked) {
      onAssign(bookingId, timeSlotId);
    } else {
      onAssign(bookingId, null);
    }
  }

  function handleCapacityOverride(input: HTMLInputElement): void {
    const checked = input.checked;
    input.checked = allowCapacityOverride;
    if (!canEdit || timeSlotId === null) return;
    onCapacityOverride(timeSlotId, checked);
  }
</script>

{#snippet bookingName(booking: AdminBooking, isElsewhere: boolean)}
  <span
    class="min-w-0 flex-1 truncate"
    class:line-through={isElsewhere}
    title={getBookingName(booking)}
  >
    {getBookingName(booking)}
  </span>
{/snippet}

{#snippet bookingAddress(booking: AdminBooking, isLoading: boolean)}
  <span
    class="min-w-0 flex-1 truncate text-right text-xs"
    title={formatBookingAddress(booking.location)}
    data-testid="booking-address"
  >
    {formatBookingAddress(booking.location)}
  </span>
  {#if isLoading}
    <svg
      class="h-3 w-3 shrink-0 animate-spin text-gray-400"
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
{/snippet}

<div class="min-w-0 space-y-1" data-testid="booking-checkbox-group">
  {#if bookings.length === 0}
    <p class="text-sm text-gray-400" data-testid="no-bookings">Keine Buchungen</p>
  {:else}
    {#each bookings as booking, index (booking.documentId)}
      {@const bookingId = booking.documentId}
      {@const isAssigned = isAssignedToThisSlot(bookingId)}
      {@const isElsewhere = isAssignedElsewhere(bookingId)}
      {@const isCollapsed = isElsewhere && !expandedBookings.has(bookingId)}
      {@const isLoading = loadingBookings.has(bookingId)}
      {@const isActive = activeBookingId === bookingId}
      {@const isDisabled = isCheckboxDisabled(bookingId)}
      {@const input = schedulingInputs.get(bookingId)}
      {@const confirmation = booking.confirmation}

      {#if timeSlotId !== null && index > 0}
        <hr class="mx-auto w-3/4 border-gray-200" />
      {/if}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (Row activation is also provided by descendant focus and programmatic row focus; retain native child controls.) -->
      <div
        role="group"
        tabindex="-1"
        aria-label={getBookingName(booking)}
        class="min-w-0 rounded px-2 py-1 text-sm transition-colors focus:ring-2 focus:ring-amber-500"
        class:bg-blue-50={isActive}
        class:inset-ring-3={isActive}
        class:inset-ring-blue-500={isActive}
        class:text-gray-400={isElsewhere && !isAssigned}
        class:opacity-50={isLoading}
        data-testid={timeSlotId === null ? 'optional-booking-item' : 'booking-checkbox-item'}
        data-booking-id={bookingId}
        onclick={() => onActivateBooking(bookingId)}
        onfocusin={() => onActivateBooking(bookingId)}
      >
        <div class="flex min-w-0 items-center gap-2">
          {#if timeSlotId !== null && !isCollapsed}
            <div class="min-w-0 flex-1">
              <label class="inline-flex max-w-full items-center gap-2">
                <input
                  type="checkbox"
                  aria-label={getBookingName(booking)}
                  checked={isAssigned}
                  disabled={isDisabled}
                  onchange={(e) => handleChange(bookingId, e.currentTarget)}
                  class="h-4 w-4 shrink-0 rounded border-gray-300 text-blue-600 focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                  data-testid="booking-checkbox"
                />

                {@render bookingName(booking, isElsewhere)}
              </label>
            </div>
          {:else}
            {@render bookingName(booking, isElsewhere)}
          {/if}
          {@render bookingAddress(booking, isLoading && !isCollapsed)}
          {#if isElsewhere}
            <button
              type="button"
              class="shrink-0 text-xs text-blue-700 underline hover:text-blue-900"
              aria-label={`${isCollapsed ? 'Aufklappen' : 'Einklappen'}: ${getBookingName(booking)}`}
              aria-expanded={!isCollapsed}
              onclick={() => {
                if (isCollapsed) expandedBookings.add(bookingId);
                else expandedBookings.delete(bookingId);
              }}
            >
              {isCollapsed ? 'Aufklappen' : 'Einklappen'}
            </button>
          {/if}
        </div>
        {#if !isCollapsed}
          {#if input && input.phase !== 'approval'}
            <p class="mt-1 text-xs font-medium text-amber-800">Nicht gespeichert</p>
          {/if}
          {#if isOutsidePreferences(booking, assignments.get(bookingId))}
            <p class="mt-1 text-xs font-medium text-amber-800">Außerhalb der Wunschzeiten</p>
          {/if}
          <BookingSchedulingControls
            {booking}
            bookings={allBookings}
            {timeSlot}
            {slotDate}
            {teams}
            {teamCounts}
            {assignments}
            {input}
            {allowCapacityOverride}
            {canEdit}
            showTeam={timeSlotId !== null || !!confirmation?.assigned_team}
            {onAssignTeam}
            {onTimeEdit}
          />
          <div class="mt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="text-blue-700 underline hover:text-blue-900"
              aria-label={`Details: ${getBookingName(booking)}`}
              onclick={() => onShowDetails(bookingId)}
            >
              Details
            </button>
            {#if isFilled(booking.additional_notes)}
              <span class="text-xs font-medium text-amber-800" data-testid="booking-notes-cue">
                Hinweise vorhanden
              </span>
            {/if}
          </div>
        {/if}
      </div>
    {/each}
  {/if}

  {#if timeSlot !== null && (isAtCapacity || allowCapacityOverride)}
    <div class="mt-2 flex flex-wrap items-center gap-2 text-xs text-orange-600">
      {#if isAtCapacity}
        <p data-testid="capacity-warning">
          Maximale Kapazität erreicht ({assignedCount}/{timeSlot.max_bookings})
        </p>
      {/if}
      <label class="flex items-center gap-1">
        <input
          type="checkbox"
          checked={allowCapacityOverride}
          disabled={!canEdit}
          onchange={(event) => handleCapacityOverride(event.currentTarget)}
          class="rounded border-gray-300 text-orange-600 focus:ring-orange-500 disabled:opacity-50"
        />
        Zusätzliche Buchungen erlauben
      </label>
    </div>
  {/if}
</div>
