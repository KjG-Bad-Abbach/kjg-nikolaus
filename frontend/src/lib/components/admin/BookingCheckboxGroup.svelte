<script lang="ts">
  /**
   * Booking checkbox group component
   * Displays planning rows with shared slot controls; supplementary rows have no slot checkbox
   *
   * @example
   * ```svelte
   * <BookingCheckboxGroup
   *   bookings={bookingsForSlot}
   *   timeSlot={slot}
   *   {assignments}
   *   {schedulingInputs}
   *   {loadingBookings}
   *   {allowCapacityOverride}
   *   {onCapacityOverride}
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

  import type {
    AdminBooking,
    AssignmentInput,
    DailyTeam,
    PlanningTimeSlot,
  } from '$lib/types/admin';
  import { SvelteSet } from 'svelte/reactivity';
  import { getBookingName } from '$lib/utils/bookingName';
  import {
    canAssignToSlot,
    compareTeamNames,
    countSlotAssignments,
    describeTeamRemoval,
    formatBookingAddress,
    isOutsidePreferences,
    isSlotAtCapacity,
    localPlanningTime,
  } from '$lib/utils/bookingPlanning';
  import { isFilled } from '$lib/utils/string';

  interface Props {
    /** Bookings visible in this slot or in the supplementary section */
    bookings: AdminBooking[];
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
    /** Open the page-owned booking details */
    onShowDetails: (bookingId: string) => void;
    /** Callback when hover state changes */
    onHoverChange: (bookingId: string | null) => void;
  }

  let {
    bookings,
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
    hoveredBookingId = null,
    onAssign,
    onAssignTeam,
    onTimeEdit,
    onShowDetails,
    onHoverChange,
  }: Props = $props();

  const expandedBookings = new SvelteSet<string>();
  const timeSlotId = $derived(timeSlot?.documentId ?? null);
  const teamDays = $derived([...new Set((teams ?? []).map((team) => team.date))].sort());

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
    if (!canEdit || schedulingInputs.has(bookingId)) return true;
    return !canAssignToSlot(bookingId, timeSlot, assignments, allowCapacityOverride);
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

  function teamSelectValue(booking: AdminBooking): string {
    return timeSlotId === null || isAssignedToThisSlot(booking.documentId)
      ? (booking.confirmation?.assigned_team?.documentId ?? '')
      : '';
  }

  function isTeamSelectDisabled(booking: AdminBooking): boolean {
    if (!canEdit || schedulingInputs.has(booking.documentId)) return true;
    return (
      !booking.confirmation?.assigned_team &&
      (isCheckboxDisabled(booking.documentId) || teams === null || teams.length === 0)
    );
  }

  function isTeamOccupiedInSlot(teamId: string, bookingId: string): boolean {
    return bookings.some(
      (booking) =>
        booking.documentId !== bookingId &&
        booking.confirmation?.assigned_time_slot?.documentId === timeSlotId &&
        booking.confirmation?.assigned_team?.documentId === teamId,
    );
  }

  function formatTeamName(team: DailyTeam): string {
    return `${slotDate && team.date !== slotDate ? 'Anderer Tag: ' : ''}${team.name}`;
  }

  function handleTeamChange(booking: AdminBooking, select: HTMLSelectElement): void {
    const removing = select.selectedOptions[0]?.hasAttribute('data-remove-team') === true;
    const teamId = select.value;
    // Like the slot chooser, the native control shows saved state until acknowledgment.
    select.value = teamSelectValue(booking);
    if (isTeamSelectDisabled(booking)) return;
    if (removing) {
      if (booking.confirmation?.assigned_team) onAssignTeam(booking.documentId, timeSlotId, null);
      return;
    }
    if (!timeSlotId || !teamId || isCheckboxDisabled(booking.documentId) || teams === null) return;
    onAssignTeam(booking.documentId, timeSlotId, teamId);
  }

  function handleCapacityOverride(input: HTMLInputElement): void {
    const checked = input.checked;
    input.checked = allowCapacityOverride;
    if (!canEdit || timeSlotId === null) return;
    onCapacityOverride(timeSlotId, checked);
  }
</script>

{#snippet bookingIdentity(booking: AdminBooking, isElsewhere: boolean, isLoading: boolean)}
  <span class="flex min-w-0 flex-1 items-center gap-2">
    <span
      class="min-w-0 flex-1 truncate"
      class:line-through={isElsewhere}
      title={getBookingName(booking)}
    >
      {getBookingName(booking)}
    </span>
    <span
      class="min-w-0 flex-1 truncate text-right text-xs"
      title={formatBookingAddress(booking.location)}
      data-testid="booking-address"
    >
      {formatBookingAddress(booking.location)}
    </span>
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
      {@const isHovered = hoveredBookingId === bookingId}
      {@const isDisabled = isCheckboxDisabled(bookingId)}
      {@const input = schedulingInputs.get(bookingId)}
      {@const confirmation = booking.confirmation}
      {@const original = confirmation?.assigned_time_slot}

      {#if timeSlotId !== null && index > 0}
        <hr class="mx-auto w-3/4 border-gray-200" />
      {/if}
      <div
        role="group"
        tabindex="-1"
        aria-label={getBookingName(booking)}
        class="min-w-0 rounded px-2 py-1 text-sm transition-colors focus:ring-2 focus:ring-amber-500"
        class:bg-blue-50={isHovered}
        class:text-gray-400={isElsewhere && !isAssigned}
        class:opacity-50={isLoading}
        data-testid={timeSlotId === null ? 'optional-booking-item' : 'booking-checkbox-item'}
        data-booking-id={bookingId}
        onmouseenter={() => onHoverChange(bookingId)}
        onmouseleave={() => onHoverChange(null)}
      >
        <div class="flex min-w-0 items-center gap-2">
          {#if timeSlotId !== null && !isCollapsed}
            <label class="flex min-w-0 flex-1 items-center gap-2">
              <input
                type="checkbox"
                aria-label={getBookingName(booking)}
                checked={isAssigned}
                disabled={isDisabled}
                onchange={(e) => handleChange(bookingId, e.currentTarget)}
                class="h-4 w-4 shrink-0 rounded border-gray-300 text-blue-600 focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                data-testid="booking-checkbox"
              />

              {@render bookingIdentity(booking, isElsewhere, isLoading)}
            </label>
          {:else}
            {@render bookingIdentity(booking, isElsewhere, isLoading && !isCollapsed)}
          {/if}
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
          <div class="mt-1 grid min-w-0 grid-cols-2 gap-2">
            <label class="block min-w-0 text-xs text-gray-700">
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
                oninput={(event) =>
                  onTimeEdit(bookingId, event.currentTarget.value, timeSlotId, false)}
                onchange={(event) =>
                  onTimeEdit(bookingId, event.currentTarget.value, timeSlotId, true)}
              />
            </label>
            {#if timeSlotId !== null || confirmation?.assigned_team}
              <label class="block min-w-0 text-xs text-gray-700">
                Team
                <select
                  aria-label={`Team: ${getBookingName(booking)}`}
                  class="mt-1 block w-full min-w-0 rounded border-gray-300 text-sm disabled:opacity-50"
                  value={teamSelectValue(booking)}
                  disabled={isTeamSelectDisabled(booking)}
                  onchange={(event) => handleTeamChange(booking, event.currentTarget)}
                >
                  {#if timeSlotId !== null}
                    <option value=""
                      >{teams === null ? 'Teams nicht geladen' : 'Team zuweisen …'}</option
                    >
                  {/if}
                  {#if confirmation?.assigned_team}
                    {#if timeSlotId === null || !teams?.some((team) => team.documentId === confirmation.assigned_team!.documentId)}
                      <option value={confirmation.assigned_team.documentId} disabled>
                        {formatTeamName(confirmation.assigned_team)} · Aktuelles Team
                      </option>
                    {/if}
                    <option value={null} data-remove-team>{describeTeamRemoval(booking)}</option>
                  {/if}
                  {#each timeSlotId === null ? [] : teamDays as date (date)}
                    <optgroup label={date}>
                      {#each (teams ?? [])
                        .filter((team) => team.date === date)
                        .sort(compareTeamNames) as team (team.documentId)}
                        <option value={team.documentId} disabled={isDisabled}>
                          {`${formatTeamName(team)} · Besuche: ${teamCounts.get(team.documentId) ?? 0} · ${confirmation?.assigned_team?.documentId === team.documentId ? 'Aktuelles Team' : isTeamOccupiedInSlot(team.documentId, bookingId) ? 'Belegt in diesem Zeitslot' : 'Frei in diesem Zeitslot'}`}
                        </option>
                      {/each}
                    </optgroup>
                  {/each}
                </select>
              </label>
            {/if}
          </div>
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
