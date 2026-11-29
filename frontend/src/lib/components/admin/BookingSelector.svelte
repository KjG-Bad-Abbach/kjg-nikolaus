<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    formatAppointmentTimestamp,
    isAppointmentTimestamp,
  } from '@kjg/booking-completion/appointment';
  import type { AdminBooking } from '$lib/types/admin';
  import { useEmailSelectionStore } from '$lib/stores/emailSelectionStore.svelte';
  import { getBookingName } from '$lib/utils/bookingName';
  import StatusBadge from './StatusBadge.svelte';

  interface Props {
    bookings?: AdminBooking[];
    visibleBookings?: AdminBooking[];
    focusBookingId: string | null;
    totalBookings: number;
    maxTimeSlots: number;
  }

  let {
    bookings = [],
    visibleBookings = [],
    focusBookingId = $bindable(),
    totalBookings,
    maxTimeSlots,
  }: Props = $props();

  const emailSelectionStore = useEmailSelectionStore();
  let bookingList: HTMLDivElement;

  // Query intent only: saved acknowledgments and subsequent filtering must not move focus.
  $effect(() => {
    const bookingId = focusBookingId;
    if (!bookingId) return;
    untrack(() => {
      const row = bookingList.querySelector<HTMLElement>(
        `[data-booking-id="${CSS.escape(bookingId)}"]`,
      )!;
      row.focus();
      row.scrollIntoView({ block: 'nearest' });
      focusBookingId = null;
    });
  });

  // SSR cannot know the browser's zone; wait for mounting instead of guessing.
  let timeZone = $state<string | undefined>();
  onMount(() => {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });

  let selectionState = $derived($emailSelectionStore);

  // Counter calculations
  let selectedCount = $derived(selectionState.selectedIds.size);
  let selectedWithAssignedSlot = $derived(
    Array.from(selectionState.selectedIds).filter((id) => {
      const booking = bookings.find((b) => b.documentId === id);
      return booking?.confirmation?.assigned_time_slot != null;
    }).length,
  );
  let visibleWithTimeSlots = $derived(
    visibleBookings.filter((b) => b.time_slots && b.time_slots.length > 0).length,
  );

  function toggleBooking(bookingId: string): void {
    emailSelectionStore.toggleSelection(bookingId);
  }

  function selectAllVisible(): void {
    const visibleIds = visibleBookings.filter(canSelectBooking).map((b) => b.documentId);
    emailSelectionStore.selectAll(visibleIds);
  }

  function clearAll(): void {
    emailSelectionStore.clearSelection();
  }

  function isBookingSelected(bookingId: string): boolean {
    return selectionState.selectedIds.has(bookingId);
  }

  // Check if booking can be selected (not already sent)
  function canSelectBooking(booking: AdminBooking): boolean {
    return booking.confirmation?.confirmation_sent !== true;
  }

  function getStatusText(booking: AdminBooking): string {
    if (booking.confirmation?.confirmation_sent) {
      return 'Bereits gesendet';
    }
    if (!booking.confirmation?.assigned_time_slot) {
      return 'Kein Zeitslot zugewiesen';
    }
    return 'Bereit zum Senden';
  }
</script>

<div class="rounded-lg border border-gray-200 bg-white p-4">
  <!-- Selection counter -->
  <div class="mb-4 flex items-center justify-between rounded-lg bg-gray-50 p-4">
    <div class="text-sm text-gray-700">
      <span class="font-semibold">{selectedCount}</span>
      ausgewählt (<span class="text-green-600">{selectedWithAssignedSlot + ' zugewiesen'}</span>
      /
      <span class="text-blue-600">{visibleWithTimeSlots} mit Zeitslots</span>
      /
      <span class="text-gray-600">{totalBookings + ' gesamt'}</span>)
    </div>

    <div class="flex gap-2">
      <button
        onclick={selectAllVisible}
        class="rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-300"
        disabled={visibleBookings.length === 0}
      >
        Alle sichtbaren auswählen
      </button>
      <button
        onclick={clearAll}
        class="rounded bg-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-300 disabled:cursor-not-allowed disabled:bg-gray-100"
        disabled={selectedCount === 0}
      >
        Auswahl aufheben
      </button>
    </div>
  </div>

  <!-- Booking list -->
  <div
    bind:this={bookingList}
    class="booking-list admin-scrollbar max-h-96 space-y-2 overflow-y-auto"
  >
    {#each visibleBookings as booking (booking.documentId)}
      {@const isSelected = isBookingSelected(booking.documentId)}
      {@const canSelect = canSelectBooking(booking)}
      {@const statusText = getStatusText(booking)}
      {@const overwrite = booking.confirmation?.assigned_time_slot_overwrite}

      <div
        role="group"
        tabindex="-1"
        aria-label={getBookingName(booking)}
        data-booking-id={booking.documentId}
        class="flex items-center gap-3 rounded-lg border p-3 focus:ring-2 focus:ring-amber-500 {isSelected
          ? 'border-blue-300 bg-blue-50'
          : 'border-gray-200 bg-white'} {!canSelect ? 'opacity-60' : ''}"
      >
        <input
          type="checkbox"
          checked={isSelected}
          disabled={!canSelect}
          onchange={() => toggleBooking(booking.documentId)}
          class="h-4 w-4 rounded text-blue-600 focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed"
        />

        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="truncate font-medium text-gray-900">
              {getBookingName(booking)}
            </span>
            <StatusBadge {booking} {maxTimeSlots} />
          </div>
          <div class="truncate text-sm text-gray-600">{booking.contact_person.email}</div>
          <div class="mt-1 text-xs text-gray-500">{statusText}</div>
        </div>

        {#if overwrite != null && !isAppointmentTimestamp(overwrite)}
          <p role="alert" class="text-sm text-red-800">
            Ungültiger Besuchstermin. Bitte unter Anpassungen neu auswählen oder löschen.
          </p>
        {:else if booking.confirmation?.assigned_time_slot}
          <div class="text-right text-sm text-gray-600">
            <div class="font-medium">
              {#if overwrite != null && timeZone}
                {formatAppointmentTimestamp(overwrite, timeZone)}
              {:else if timeZone}
                {new Date(booking.confirmation.assigned_time_slot.start).toLocaleString('de-DE', {
                  timeZone,
                  weekday: 'short',
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              {/if}
            </div>
          </div>
        {/if}
      </div>
    {/each}

    {#if visibleBookings.length === 0}
      <div class="py-8 text-center text-gray-500">Keine Buchungen gefunden</div>
    {/if}
  </div>
</div>
