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
   *   onAssign={handleAssign}
   * />
   * ```
   */

  import { onMount } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import type { AdminBooking, TimeSlot } from '$lib/types/admin';
  import { compareTimeSlotStarts } from '$lib/utils/bookingInventory';
  import TimeSlotCell from './TimeSlotCell.svelte';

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
    /** Callback when assignment changes */
    onAssign: (bookingId: string, timeSlotId: string | null) => void;
  }

  let { timeSlots, bookings, assignments, loadingBookings, maxBookings, onAssign }: Props =
    $props();

  // Hovered booking ID for highlighting across slots
  let hoveredBookingId = $state<string | null>(null);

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

  // Get bookings that selected a specific time slot
  function getBookingsForSlot(slotId: string): AdminBooking[] {
    return bookings.filter((booking) =>
      booking.time_slots?.some((slot) => slot.documentId === slotId),
    );
  }

  function handleHoverChange(bookingId: string | null): void {
    hoveredBookingId = bookingId;
  }
</script>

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
                {timeZone}
                bookings={getBookingsForSlot(slot.documentId)}
                {assignments}
                {loadingBookings}
                {maxBookings}
                {hoveredBookingId}
                {onAssign}
                onHoverChange={handleHoverChange}
              />
            </div>
          {/each}
        </div>
      </div>
    {/each}
  {/if}
</div>
