<script lang="ts">
  import { onMount } from 'svelte';
  import StatusBadge from './StatusBadge.svelte';
  import { getBookingStatus } from '$lib/stores/derivedBookingStores.svelte';
  import type { AdminBooking } from '$lib/types/admin';
  import type { Step } from '$lib/types/booking';
  import {
    calculateStepCompletionStatus,
    isStreetAddressAnyFilled,
    isStreetAddressComplete,
  } from '$lib/utils/stepNavigation';
  import { isFilled, trim } from '$lib/utils/string';
  import { useAdminDeadlineClock } from '$lib/utils/adminDeadlineClock.svelte';
  import { getDeadlineState } from '$lib/utils/adminOverview';

  interface Props {
    bookings: AdminBooking[];
    routePlanningDeadline: string | null;
    finalDeadline: string | null;
    searchQuery?: string;
    statusFilter?: string;
    maxTimeSlots?: number;
  }

  const {
    bookings = [],
    routePlanningDeadline,
    finalDeadline,
    searchQuery = '',
    statusFilter = 'all',
    maxTimeSlots = 3,
  }: Props = $props();

  type SortColumn = 'name' | 'email' | 'status';
  type ColumnPhase = 'active' | 'closed' | 'normal' | 'unavailable';
  const phaseClasses: Record<ColumnPhase, string> = {
    active: 'bg-blue-50 text-blue-900',
    closed: 'bg-gray-700 text-white',
    normal: 'text-gray-700',
    unavailable: 'text-gray-700',
  };
  const phaseCues: Record<ColumnPhase, string> = {
    active: 'Aktuelle Familienfrist',
    closed: 'Familienbearbeitung geschlossen',
    normal: '',
    unavailable: 'Familienbearbeitungsphase unbekannt',
  };
  const clock = useAdminDeadlineClock();
  const planningState = $derived(getDeadlineState(routePlanningDeadline, clock.timestamp_ms));
  const finalState = $derived(getDeadlineState(finalDeadline, clock.timestamp_ms));
  const planningPhase: ColumnPhase = $derived(
    finalState === 'elapsed' || planningState === 'elapsed'
      ? 'closed'
      : planningState === 'upcoming'
        ? 'active'
        : 'unavailable',
  );
  const finalPhase: ColumnPhase = $derived(
    finalState === 'elapsed'
      ? 'closed'
      : finalState === 'unavailable' || planningState === 'unavailable'
        ? 'unavailable'
        : planningState === 'elapsed'
          ? 'active'
          : 'normal',
  );

  let sortColumn = $state<SortColumn>('name');
  let sortDirection = $state<'asc' | 'desc'>('asc');

  // SSR cannot know the browser's zone; wait for mounting instead of guessing.
  let timeZone = $state<string | null>(null);
  onMount(() => {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });

  /**
   * Filter bookings based on search query and status filter
   */
  const filteredBookings = $derived.by(() => {
    const searchLower = trim(searchQuery).toLowerCase();
    return bookings.filter((booking) => {
      // Search filter - match name or email
      const fullName = `${booking.contact_person?.first_name ?? ''} ${booking.contact_person?.last_name ?? ''}`;
      const matchesSearch =
        searchLower === '' ||
        fullName.toLowerCase().includes(searchLower) ||
        booking.contact_person?.email?.toLowerCase().includes(searchLower);

      if (!matchesSearch) return false;

      // Status filter
      if (statusFilter === 'all') return true;

      const status = getBookingStatus(booking, maxTimeSlots);

      if (statusFilter === 'complete') return status.isEverythingFilled;
      if (statusFilter === 'route-planning') {
        return status.isRoutePlanningFilled && !status.isEverythingFilled;
      }
      if (statusFilter === 'incomplete') return !status.isRoutePlanningFilled;
      if (statusFilter === 'confirmed') return booking.confirmation?.confirmation_sent ?? false;

      return true;
    });
  });

  function getStatusSortValue(booking: AdminBooking): number {
    const status = getBookingStatus(booking, maxTimeSlots);
    return status.isEverythingFilled ? 2 : status.isRoutePlanningFilled ? 1 : 0;
  }

  /**
   * Sort the filtered bookings
   */
  const sortedBookings = $derived.by(() => {
    const items = [...filteredBookings];

    items.sort((a, b) => {
      let aVal: string | number;
      let bVal: string | number;

      if (sortColumn === 'name') {
        aVal =
          `${a.contact_person?.last_name ?? ''} ${a.contact_person?.first_name ?? ''}`.toLowerCase();
        bVal =
          `${b.contact_person?.last_name ?? ''} ${b.contact_person?.first_name ?? ''}`.toLowerCase();
      } else if (sortColumn === 'email') {
        aVal = (a.contact_person?.email ?? '').toLowerCase();
        bVal = (b.contact_person?.email ?? '').toLowerCase();
      } else {
        // Status sort - numeric comparison (2=complete, 1=route planning, 0=incomplete)
        aVal = getStatusSortValue(a);
        bVal = getStatusSortValue(b);
      }

      const comparison = aVal < bVal ? -1 : aVal > bVal ? 1 : 0;
      return sortDirection === 'asc' ? comparison : -comparison;
    });

    return items;
  });

  /**
   * Handle column header click to toggle sort
   */
  function toggleSort(column: SortColumn): void {
    if (sortColumn === column) {
      sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      sortColumn = column;
      sortDirection = 'asc';
    }
  }

  /**
   * Format a time slot for display
   */
  function formatTimeSlot(slot: { start: string }): string {
    if (timeZone === null) return '';
    return new Date(slot.start).toLocaleString('de-DE', { timeZone });
  }
</script>

{#snippet columnHeader(label: string, phase: ColumnPhase, column: SortColumn | null)}
  <th
    class={['p-0 text-left text-xs font-medium tracking-wider uppercase', phaseClasses[phase]]}
    scope="col"
    data-phase={phase}
    aria-sort={column !== null && sortColumn === column
      ? sortDirection === 'asc'
        ? 'ascending'
        : 'descending'
      : undefined}
  >
    {#if column !== null}
      <button
        type="button"
        class="flex w-full cursor-pointer flex-col items-start gap-1 px-6 py-3 text-left hover:brightness-95 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current"
        onclick={() => toggleSort(column)}
        data-testid="sort-{column}"
      >
        <span>
          {label}
          {#if sortColumn === column}
            <span aria-hidden="true">{sortDirection === 'asc' ? '↑' : '↓'}</span>
          {/if}
        </span>
        {#if phaseCues[phase]}
          <span class="text-xs font-normal tracking-normal normal-case">{phaseCues[phase]}</span>
        {/if}
      </button>
    {:else}
      <div class="px-6 py-3">
        <span>{label}</span>
        {#if phaseCues[phase]}
          <span class="mt-1 block text-xs font-normal tracking-normal normal-case">
            {phaseCues[phase]}
          </span>
        {/if}
      </div>
    {/if}
  </th>
{/snippet}

{#snippet stepBadge(status: Partial<Step>, selectionCount: number | null)}
  {#if status.anyFilled}
    <span
      class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
      class:bg-green-100={status.allFilled}
      class:text-green-800={status.allFilled}
      class:bg-orange-100={!status.allFilled}
      class:text-orange-800={!status.allFilled}
      data-testid={selectionCount === null ? undefined : 'time-slot-selection-badge'}
    >
      {#if selectionCount === null}
        {status.allFilled ? 'Vollständig' : 'Teilweise'}
      {:else}
        {selectionCount} / {maxTimeSlots} gewählt
      {/if}
    </span>
  {/if}
{/snippet}

<div class="overflow-x-auto rounded-lg bg-white shadow" data-testid="booking-table">
  <p class="px-6 py-3 text-sm text-gray-700">
    Blau: aktuelle Familienfrist. Dunkelgrau: Familienbearbeitung geschlossen. Grün/Orange:
    Vollständigkeit der Angaben. Keine Einschränkung für Admin-Aktionen.
  </p>
  <table class="min-w-full divide-y divide-gray-200">
    <thead class="bg-gray-50">
      <tr>
        {@render columnHeader('Adresse', planningPhase, null)}
        {@render columnHeader('Gewählte Zeitfenster', planningPhase, null)}
        {@render columnHeader('Name', finalPhase, 'name')}
        {@render columnHeader('E-Mail', finalPhase, 'email')}
        {@render columnHeader('Kontakt', finalPhase, null)}
        {@render columnHeader('Geschenkablage', finalPhase, null)}
        {@render columnHeader('Kinder', finalPhase, null)}
        {@render columnHeader('Gesamtstatus', 'normal', 'status')}
        {@render columnHeader('Zugewiesener Zeitslot', 'normal', null)}
        {@render columnHeader('Versandstatus', 'normal', null)}
      </tr>
    </thead>
    <tbody class="divide-y divide-gray-200 bg-white">
      {#each sortedBookings as booking (booking.id)}
        {@const selectedTimeSlotCount = booking.time_slots?.length ?? 0}
        {@const steps = calculateStepCompletionStatus(booking, maxTimeSlots)}
        {@const giftLocationFilled = isFilled(booking.present_location)}
        <tr class="hover:bg-gray-50" data-testid="booking-row">
          <td
            class={['px-6 py-4 whitespace-nowrap', phaseClasses[planningPhase]]}
            data-phase={planningPhase}
          >
            {@render stepBadge(
              {
                allFilled: isStreetAddressComplete(booking.location),
                anyFilled: isStreetAddressAnyFilled(booking.location),
              },
              null,
            )}
          </td>
          <td
            class={['px-6 py-4 whitespace-nowrap', phaseClasses[planningPhase]]}
            data-phase={planningPhase}
          >
            {@render stepBadge(steps[2], selectedTimeSlotCount)}
          </td>
          <td
            class={['px-6 py-4 whitespace-nowrap', phaseClasses[finalPhase]]}
            data-phase={finalPhase}
          >
            <span data-testid="booking-name">
              {booking.contact_person?.first_name || ''}
              {booking.contact_person?.last_name || ''}
            </span>
          </td>
          <td
            class={['px-6 py-4 whitespace-nowrap', phaseClasses[finalPhase]]}
            data-phase={finalPhase}
          >
            <span data-testid="booking-email">
              {booking.contact_person?.email || ''}
            </span>
          </td>
          <td
            class={['px-6 py-4 whitespace-nowrap', phaseClasses[finalPhase]]}
            data-phase={finalPhase}
          >
            {@render stepBadge(steps[0], null)}
          </td>
          <td
            class={['px-6 py-4 whitespace-nowrap', phaseClasses[finalPhase]]}
            data-phase={finalPhase}
          >
            {@render stepBadge(
              { allFilled: giftLocationFilled, anyFilled: giftLocationFilled },
              null,
            )}
          </td>
          <td
            class={['px-6 py-4 whitespace-nowrap', phaseClasses[finalPhase]]}
            data-phase={finalPhase}
          >
            {@render stepBadge(steps[3], null)}
          </td>
          <td class="px-6 py-4 whitespace-nowrap text-gray-700" data-phase="normal">
            <StatusBadge {booking} {maxTimeSlots} />
          </td>
          <td class="px-6 py-4 text-sm whitespace-nowrap text-gray-700" data-phase="normal">
            {#if booking.confirmation?.assigned_time_slot?.start}
              <span data-testid="assigned-slot">
                {formatTimeSlot(booking.confirmation.assigned_time_slot)}
              </span>
            {:else}
              <span class="text-gray-400" data-testid="no-assigned-slot">Nicht zugewiesen</span>
            {/if}
          </td>
          <td class="px-6 py-4 whitespace-nowrap text-gray-700" data-phase="normal">
            {#if booking.confirmation?.confirmation_sent}
              <span class="text-green-600" data-testid="confirmed-sent">✓ Versendet</span>
            {:else}
              <span class="text-gray-400" data-testid="not-confirmed">Nicht versendet</span>
            {/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>

  {#if sortedBookings.length === 0}
    <div class="py-8 text-center text-gray-500" data-testid="no-bookings-message">
      Keine Buchungen gefunden
    </div>
  {/if}

  <div class="border-t border-gray-200 bg-gray-50 px-6 py-4">
    <p class="text-sm text-gray-600" data-testid="booking-count">
      {sortedBookings.length} von {bookings.length} Buchungen
    </p>
  </div>
</div>
