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
   *   assignments={$assignmentStore.assignments}
   *   {loadingBookings}
   *   maxBookings={config.max_time_slots}
   *   {canEdit}
   *   onAssign={handleAssign}
   *   onShowDetails={handleShowDetails}
   * />
   * ```
   */

  import { onMount, tick } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import type { AdminBooking, TimeSlot } from '$lib/types/admin';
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
    /** Set of booking IDs currently being saved */
    loadingBookings: Set<string>;
    /** Maximum bookings per slot */
    maxBookings: number;
    /** Whether assignment controls are enabled */
    canEdit: boolean;
    /** Callback when assignment changes */
    onAssign: (bookingId: string, timeSlotId: string | null) => void;
    /** Open the page-owned read-only booking details */
    onShowDetails: (bookingId: string) => void;
  }

  let {
    timeSlots,
    bookings,
    assignments,
    loadingBookings,
    maxBookings,
    canEdit,
    onAssign,
    onShowDetails,
  }: Props = $props();

  // Hovered booking ID for highlighting across slots
  let hoveredBookingId = $state<string | null>(null);
  let planningGrid: HTMLDivElement;
  let optionalSection = $state<HTMLDetailsElement>();
  const work = $derived(getPlanningWork(bookings, assignments));
  let assignmentFocus = $state<{
    bookingId: string;
    timeSlotId: string | null;
    control: HTMLInputElement | HTMLSelectElement;
  } | null>(null);

  // Approval can outlive its native trigger; wait for staging and DOM removal before restoring focus.
  $effect.pre(() => {
    const origin = assignmentFocus;
    if (!origin || (assignments.get(origin.bookingId) ?? null) !== origin.timeSlotId) return;
    assignmentFocus = null;
    const active = document.activeElement;
    const dialog =
      active instanceof HTMLElement ? active.closest<HTMLDialogElement>('dialog[open]') : null;
    if (active !== origin.control && !dialog) return;
    void tick().then(() => {
      if (!planningGrid.isConnected || origin.control.isConnected || dialog?.open) return;
      if (document.activeElement !== document.body && document.activeElement !== active) return;
      revealBooking(origin.bookingId).querySelector<HTMLSelectElement>('select')!.focus();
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

  function handleAssign(bookingId: string, timeSlotId: string | null): void {
    const control = document.activeElement;
    assignmentFocus =
      (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) &&
      planningGrid.contains(control) &&
      control.closest<HTMLElement>('[data-booking-id]')?.dataset.bookingId === bookingId &&
      (assignments.get(bookingId) ?? null) !== timeSlotId
        ? { bookingId, timeSlotId, control }
        : null;
    onAssign(bookingId, timeSlotId);
  }
</script>

<div bind:this={planningGrid}>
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
    </nav>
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
                  {loadingBookings}
                  {maxBookings}
                  {canEdit}
                  {hoveredBookingId}
                  onAssign={handleAssign}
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
        {loadingBookings}
        {maxBookings}
        {canEdit}
        {hoveredBookingId}
        onAssign={handleAssign}
        {onShowDetails}
        onHoverChange={handleHoverChange}
      />
    </details>
  {/if}
</div>
