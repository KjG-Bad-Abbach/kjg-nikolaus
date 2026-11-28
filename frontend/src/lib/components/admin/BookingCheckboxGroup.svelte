<script lang="ts">
  /**
   * Booking checkbox group component
   * Displays planning rows with shared slot controls; supplementary rows have no slot checkbox
   *
   * @example
   * ```svelte
   * <BookingCheckboxGroup
   *   bookings={bookingsForSlot}
   *   timeSlotId="slot-1"
   *   timeSlots={allTimeSlots}
   *   timeZone={browserTimeZone}
   *   {assignments}
   *   {schedulingInputs}
   *   {loadingBookings}
   *   maxBookings={3}
   *   {canEdit}
   *   hoveredBookingId={hoveredId}
   *   onAssign={handleAssign}
   *   {onTimeEdit}
   *   onShowDetails={handleShowDetails}
   *   onHoverChange={handleHover}
   * />
   * ```
   */

  import type { AdminBooking, AssignmentInput, TimeSlot } from '$lib/types/admin';
  import { resolve } from '$app/paths';
  import { getBookingName } from '$lib/utils/bookingName';
  import { isReadyForConfirmation } from '$lib/stores/derivedBookingStores.svelte';
  import {
    canAssignToSlot,
    countSlotAssignments,
    formatBookingAddress,
    formatPlanningAppointment,
    formatPlanningSlot,
    isOutsidePreferences,
    isSlotAtCapacity,
    localPlanningTime,
  } from '$lib/utils/bookingPlanning';
  import { isFilled } from '$lib/utils/string';
  import BookingSlotChooser from './BookingSlotChooser.svelte';

  interface Props {
    /** Bookings visible in this slot or in the supplementary section */
    bookings: AdminBooking[];
    /** Row slot, or null for supplementary bookings without preferences */
    timeSlotId: string | null;
    /** All slots offered by the explicit booking chooser */
    timeSlots: TimeSlot[];
    /** Browser IANA time zone, resolved by the grid after mounting */
    timeZone: string;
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
    bookings,
    timeSlotId,
    timeSlots,
    timeZone,
    assignments,
    schedulingInputs,
    loadingBookings,
    maxBookings,
    canEdit,
    hoveredBookingId = null,
    onAssign,
    onTimeEdit,
    onShowDetails,
    onHoverChange,
  }: Props = $props();

  // Count how many bookings are assigned to this slot
  let assignedCount = $derived(
    timeSlotId === null ? 0 : countSlotAssignments(assignments, timeSlotId),
  );

  // Check if this slot is at capacity
  let isAtCapacity = $derived(
    timeSlotId !== null && isSlotAtCapacity(assignments, timeSlotId, maxBookings),
  );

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
    if (!canEdit || schedulingInputs.has(bookingId)) return true;
    return !canAssignToSlot(bookingId, timeSlotId, assignments, maxBookings);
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
</script>

{#snippet bookingIdentity(booking: AdminBooking, isElsewhere: boolean, isLoading: boolean)}
  <span class="flex-1" class:line-through={isElsewhere}>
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
{/snippet}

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
      {@const input = schedulingInputs.get(bookingId)}
      {@const confirmation = booking.confirmation}
      {@const original = confirmation?.assigned_time_slot}

      <div
        role="group"
        tabindex="-1"
        aria-label={getBookingName(booking)}
        class="rounded px-2 py-1 text-sm transition-colors focus:ring-2 focus:ring-amber-500"
        class:bg-blue-50={isHovered}
        class:text-gray-400={isElsewhere && !isAssigned}
        class:opacity-50={isLoading}
        data-testid={timeSlotId === null ? 'optional-booking-item' : 'booking-checkbox-item'}
        data-booking-id={bookingId}
        onmouseenter={() => onHoverChange(bookingId)}
        onmouseleave={() => onHoverChange(null)}
      >
        {#if timeSlotId !== null}
          <label class="flex items-center gap-2">
            <input
              type="checkbox"
              checked={isAssigned}
              disabled={isDisabled}
              onchange={(e) => handleChange(bookingId, e.currentTarget)}
              class="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              data-testid="booking-checkbox"
            />

            {@render bookingIdentity(booking, isElsewhere, isLoading)}
          </label>
        {:else}
          <div class="flex items-center gap-2">
            {@render bookingIdentity(booking, false, isLoading)}
          </div>
        {/if}
        <p class="mt-1 text-xs break-words" data-testid="booking-address">
          {formatBookingAddress(booking.location)}
        </p>
        <p class="mt-1 text-xs text-gray-800" data-testid="effective-appointment">
          Termin: {formatPlanningAppointment(booking, timeZone)}
        </p>
        <p class="mt-1 text-xs font-medium text-gray-800" data-testid="confirmation-status">
          {#if isReadyForConfirmation(booking)}
            Bestätigung ausstehend
          {:else if confirmation?.confirmation_sent === true}
            Als gesendet markiert
          {:else}
            Vor einer Bestätigung ist ein Zeitslot nötig
          {/if}
        </p>
        {#if isReadyForConfirmation(booking)}
          <a
            href={resolve(`/admin/send-emails?bookingId=${encodeURIComponent(bookingId)}`)}
            class="mt-1 inline-block text-xs text-blue-700 underline hover:text-blue-900"
            >Bestätigung vorbereiten</a
          >
        {/if}
        {#if original && confirmation?.assigned_time_slot_overwrite && Date.parse(confirmation.assigned_time_slot_overwrite) !== Date.parse(original.start)}
          <p class="mt-1 text-xs" data-testid="original-slot-reference">
            Ursprünglicher Zeitslot: {formatPlanningSlot(original, timeZone)}
          </p>
        {/if}
        {#if input && input.phase !== 'approval'}
          <p class="mt-1 text-xs font-medium text-amber-800">Nicht gespeichert</p>
        {/if}
        {#if isOutsidePreferences(booking, assignments.get(bookingId))}
          <p class="mt-1 text-xs font-medium text-amber-800">Außerhalb der Wunschzeiten</p>
        {/if}
        <BookingSlotChooser
          {booking}
          {timeSlots}
          {timeZone}
          {assignments}
          {maxBookings}
          canEdit={canEdit && !input}
          {onAssign}
        />
        <label class="mt-2 block text-xs text-gray-700">
          Geplante Uhrzeit
          <input
            type="time"
            step="60"
            aria-label={`Geplante Uhrzeit: ${getBookingName(booking)}`}
            class="mt-1 block w-full min-w-0 rounded border-gray-300 text-sm disabled:opacity-50"
            value={input?.timeValue ?? localPlanningTime(booking)}
            disabled={!canEdit ||
              !original ||
              (!!input && (input.phase !== 'input' || input.sourceSlotId !== timeSlotId))}
            oninput={(event) => onTimeEdit(bookingId, event.currentTarget.value, timeSlotId, false)}
            onchange={(event) => onTimeEdit(bookingId, event.currentTarget.value, timeSlotId, true)}
          />
        </label>
        <div class="mt-1 flex flex-wrap items-center justify-between gap-2">
          {#if isFilled(booking.additional_notes)}
            <span class="text-xs font-medium text-amber-800" data-testid="booking-notes-cue">
              Hinweise vorhanden
            </span>
          {/if}
          <button
            type="button"
            class="text-blue-700 underline hover:text-blue-900"
            aria-label={`Details: ${getBookingName(booking)}`}
            onclick={() => onShowDetails(bookingId)}
          >
            Details
          </button>
        </div>
      </div>
    {/each}
  {/if}

  {#if isAtCapacity && bookings.length > 0}
    <p class="mt-2 text-xs text-orange-600" data-testid="capacity-warning">
      Maximale Kapazität erreicht ({assignedCount}/{maxBookings})
    </p>
  {/if}
</div>
