<script lang="ts">
  /**
   * Time slot grid component
   * Main grid layout showing all time slots organized by day
   *
   * @example
   * ```svelte
   * <TimeSlotGrid
   *   timeSlots={allTimeSlots}
   *   bookings={allBookings}
   *   {assignments}
   *   {schedulingInputs}
   *   {loadingBookings}
   *   maxBookings={config.max_time_slots}
   *   {canEdit}
   *   onAssign={handleAssign}
   *   {onTimeEdit}
   *   onShowDetails={handleShowDetails}
   * />
   * ```
   */

  import { onMount, tick } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import type { AdminBooking, AssignmentInput, TimeSlot } from '$lib/types/admin';
  import { isReadyForConfirmation } from '$lib/stores/derivedBookingStores.svelte';
  import { compareTimeSlotStarts } from '$lib/utils/bookingInventory';
  import {
    compareBookingLocations,
    getPlanningWork,
    isPreferredSlot,
  } from '$lib/utils/bookingPlanning';
  import TimeSlotCell from './TimeSlotCell.svelte';
  import BookingCheckboxGroup from './BookingCheckboxGroup.svelte';

  interface Props {
    /** All available time slots */
    timeSlots: TimeSlot[];
    /** All bookings */
    bookings: AdminBooking[];
    /** Current assignments (booking ID -> time slot ID) */
    assignments: Map<string, string>;
    schedulingInputs: Map<string, AssignmentInput>;
    /** Set of booking IDs currently being saved */
    loadingBookings: Set<string>;
    /** Maximum bookings per slot */
    maxBookings: number;
    /** Whether assignment controls are enabled */
    canEdit: boolean;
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
  }

  let {
    timeSlots,
    bookings,
    assignments,
    schedulingInputs,
    loadingBookings,
    maxBookings,
    canEdit,
    onAssign,
    onTimeEdit,
    onShowDetails,
  }: Props = $props();

  // Hovered booking ID for highlighting across slots
  let hoveredBookingId = $state<string | null>(null);
  let planningGrid: HTMLDivElement;
  let optionalSection = $state<HTMLDetailsElement>();
  const work = $derived(getPlanningWork(bookings, assignments));
  const pendingConfirmations = $derived(bookings.filter(isReadyForConfirmation));
  let assignmentFocus = $state<{
    bookingId: string;
    control: HTMLInputElement | HTMLSelectElement;
  } | null>(null);

  // Approval and disabled saving controls can outlive focus; restore only if no other control took it.
  $effect.pre(() => {
    const origin = assignmentFocus;
    if (!origin || schedulingInputs.has(origin.bookingId)) return;
    assignmentFocus = null;
    const active = document.activeElement;
    const dialog =
      active instanceof HTMLElement ? active.closest<HTMLDialogElement>('dialog[open]') : null;
    if (active !== origin.control && active !== document.body && !dialog) return;
    void tick().then(() => {
      if (!planningGrid.isConnected || dialog?.open) return;
      if (document.activeElement !== document.body && document.activeElement !== active) return;
      const target = origin.control.isConnected
        ? origin.control
        : revealBooking(origin.bookingId).querySelector<HTMLSelectElement>('select')!;
      target.focus();
    });
  });

  // SSR cannot know the browser's zone; wait for mounting instead of guessing.
  let timeZone = $state<string | null>(null);
  onMount(() => {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });

  // Group time slots by day
  interface DayGroup {
    date: string;
    dateLabel: string;
    slots: TimeSlot[];
  }

  let dayGroups = $derived.by(() => {
    if (timeZone === null) return [];
    const groups = new SvelteMap<string, DayGroup>();
    const dayFormatter = new Intl.DateTimeFormat('en', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const labelFormatter = new Intl.DateTimeFormat('de-DE', {
      timeZone,
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });

    for (const slot of timeSlots) {
      const date = new Date(slot.start);
      const parts = Object.fromEntries(
        dayFormatter.formatToParts(date).map(({ type, value }) => [type, value]),
      );
      const dateKey = `${parts.year}-${parts.month}-${parts.day}`; // YYYY-MM-DD

      if (!groups.has(dateKey)) {
        const dateLabel = labelFormatter.format(date);

        groups.set(dateKey, {
          date: dateKey,
          dateLabel,
          slots: [],
        });
      }

      groups.get(dateKey)!.slots.push(slot);
    }

    // Sort slots within each day by start time
    for (const group of groups.values()) {
      group.slots.sort(compareTimeSlotStarts);
    }

    // Return sorted by date
    return Array.from(groups.values()).sort((a, b) => a.date.localeCompare(b.date));
  });

  // Keep the current assignment visible alongside the family's preferences, once per slot.
  function getBookingsForSlot(slotId: string): AdminBooking[] {
    return bookings
      .filter(
        (booking) =>
          isPreferredSlot(booking, slotId) || assignments.get(booking.documentId) === slotId,
      )
      .sort(compareBookingLocations);
  }

  function handleHoverChange(bookingId: string | null): void {
    hoveredBookingId = bookingId;
  }

  function revealBooking(bookingId: string): HTMLElement {
    const row = planningGrid.querySelector<HTMLElement>(
      `[data-booking-id="${CSS.escape(bookingId)}"]`,
    )!;
    if (optionalSection?.contains(row) && !optionalSection.open) revealOptional();
    row.scrollIntoView({ block: 'center' });
    return row;
  }

  function revealOptional(): void {
    const section = optionalSection!;
    section.open = true;
    section.querySelector('summary')!.focus();
    section.scrollIntoView({ block: 'start' });
  }

  function recordAssignmentFocus(bookingId: string, control: Element | null): void {
    assignmentFocus =
      (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) &&
      planningGrid.contains(control) &&
      control.closest<HTMLElement>('[data-booking-id]')?.dataset.bookingId === bookingId
        ? { bookingId, control }
        : null;
  }

  function handleAssign(bookingId: string, timeSlotId: string | null): void {
    recordAssignmentFocus(
      bookingId,
      (assignments.get(bookingId) ?? null) !== timeSlotId ? document.activeElement : null,
    );
    onAssign(bookingId, timeSlotId);
  }

  function handleTimeEdit(
    bookingId: string,
    value: string,
    sourceSlotId: string | null,
    complete: boolean,
  ): void {
    const control = document.activeElement;
    onTimeEdit(bookingId, value, sourceSlotId, complete);
    const input = schedulingInputs.get(bookingId);
    if (!complete || !input || input.phase === 'input') return;
    if (
      control instanceof HTMLInputElement &&
      control.type === 'time' &&
      (control.closest<HTMLElement>('[data-slot-id]')?.dataset.slotId ?? null) === sourceSlotId
    ) {
      recordAssignmentFocus(bookingId, control);
    }
  }

  function handleFocusOut(event: FocusEvent): void {
    // A native change can complete while the user leaves; only disabling should preserve the origin.
    const origin = assignmentFocus;
    if (origin?.control === event.target && !origin.control.disabled) assignmentFocus = null;
  }
</script>

<div bind:this={planningGrid} onfocusout={handleFocusOut}>
  {#if timeZone !== null}
    <nav aria-label="Planungsstand" class="mb-4 flex flex-wrap gap-2 text-sm">
      <button
        type="button"
        class="rounded border border-gray-300 px-3 py-2 text-left disabled:text-gray-500"
        disabled={work.remaining.length === 0}
        onclick={() => revealBooking(work.remaining[0].documentId).focus()}
      >
        {`Noch mit Wunschzeit zuzuweisen: ${work.remaining.length} · Erste anzeigen`}
      </button>
      <button
        type="button"
        class="rounded border border-gray-300 px-3 py-2 text-left disabled:text-gray-500"
        disabled={work.optional.length === 0}
        onclick={revealOptional}
      >
        {`Ohne Wunschzeit (optional): ${work.optional.length} · davon unzugewiesen: ${work.optionalUnassignedCount} · Anzeigen`}
      </button>
      <button
        type="button"
        class="rounded border border-gray-300 px-3 py-2 text-left disabled:text-gray-500"
        disabled={work.flagged.length === 0}
        onclick={() => revealBooking(work.flagged[0].documentId).focus()}
      >
        {`Außerhalb der Wunschzeiten: ${work.flagged.length} · Erste anzeigen`}
      </button>
      <button
        type="button"
        class="rounded border border-gray-300 px-3 py-2 text-left disabled:text-gray-500"
        disabled={pendingConfirmations.length === 0}
        onclick={() => revealBooking(pendingConfirmations[0].documentId).focus()}
      >
        {`Bestätigung ausstehend: ${pendingConfirmations.length} · Erste anzeigen`}
      </button>
    </nav>
    <p class="mb-4 text-xs text-gray-600">
      Bestätigungsstatus laut gespeichertem Versandkennzeichen, kein Nachweis des E-Mail-Empfangs.
    </p>
  {/if}
  <div
    class="grid gap-8 xl:grid-cols-[repeat(var(--day-count),minmax(0,1fr))] xl:gap-4"
    style:--day-count={dayGroups.length}
    data-testid="time-slot-grid"
  >
    {#if timeZone === null}
      <p role="status">Zeitslots werden geladen …</p>
    {:else if dayGroups.length === 0}
      <div class="rounded-lg border-2 border-dashed border-gray-300 p-8 text-center">
        <p class="text-gray-500">Keine Zeitslots verfügbar</p>
      </div>
    {:else}
      {#each dayGroups as dayGroup, dayIndex (dayGroup.date)}
        <div
          class="xl:contents"
          style:--day-column={dayIndex + 1}
          data-testid="day-group"
          data-date={dayGroup.date}
        >
          <h2
            class="mb-4 text-lg font-semibold text-gray-900 xl:col-start-[var(--day-column)] xl:row-start-1 xl:mb-0"
            data-testid="day-label"
          >
            {dayGroup.dateLabel}
          </h2>

          <div class="grid gap-4 xl:contents" data-testid="slots-grid">
            {#each dayGroup.slots as slot, slotIndex (slot.documentId)}
              <div
                class="xl:col-start-[var(--day-column)] xl:row-start-[var(--slot-row)]"
                style:--slot-row={slotIndex + 2}
              >
                <TimeSlotCell
                  timeSlot={slot}
                  {timeSlots}
                  {timeZone}
                  bookings={getBookingsForSlot(slot.documentId)}
                  {assignments}
                  {schedulingInputs}
                  {loadingBookings}
                  {maxBookings}
                  {canEdit}
                  {hoveredBookingId}
                  onAssign={handleAssign}
                  onTimeEdit={handleTimeEdit}
                  {onShowDetails}
                  onHoverChange={handleHoverChange}
                />
              </div>
            {/each}
          </div>
        </div>
      {/each}
    {/if}
  </div>

  {#if timeZone !== null && work.optional.length > 0}
    <details
      bind:this={optionalSection}
      class="mt-6 rounded-lg border border-gray-200 p-4"
      data-testid="optional-bookings"
    >
      <summary class="cursor-pointer font-semibold text-gray-900">
        {`Ohne Wunschzeit – optionale Buchungen (${work.optional.length})`}
      </summary>
      <p class="my-3 text-sm text-gray-700">
        Für diese Buchungen wurden keine Wunschzeiten gewählt. Sie können unzugewiesen bleiben.
      </p>
      <BookingCheckboxGroup
        bookings={[...work.optional].sort(compareBookingLocations)}
        timeSlotId={null}
        {timeSlots}
        {timeZone}
        {assignments}
        {schedulingInputs}
        {loadingBookings}
        {maxBookings}
        {canEdit}
        {hoveredBookingId}
        onAssign={handleAssign}
        onTimeEdit={handleTimeEdit}
        {onShowDetails}
        onHoverChange={handleHoverChange}
      />
    </details>
  {/if}
</div>
