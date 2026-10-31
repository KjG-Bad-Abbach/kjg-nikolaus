<script lang="ts">
  import { resolve } from '$app/paths';
  import { onMount } from 'svelte';
  import { groupTimeSlotsByDay, isTimeSlotFull } from '$lib/utils/bookingInventory';
  import { formatDateTimeRange } from '$lib/utils/dateFormat';
  import BookingTable from '$lib/components/admin/BookingTable.svelte';
  import { useDebouncedSearchQuery } from '$lib/utils/debouncedSearchQuery.svelte';
  import { useAdminDeadlineClock } from '$lib/utils/adminDeadlineClock.svelte';
  import { getAdminWorkFocus } from '$lib/utils/adminWorkFocus';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  let searchQuery = $state('');
  const appliedSearchQuery = useDebouncedSearchQuery(() => searchQuery);
  let statusFilter = $state('all');

  const clock = useAdminDeadlineClock();
  const focus = $derived(getAdminWorkFocus(data, clock.timestamp_ms));

  // SSR cannot know the browser's zone; wait for mounting instead of guessing.
  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });
  const groupedSlots = $derived(mounted ? groupTimeSlotsByDay(data.timeSlots) : {});
</script>

{#snippet workHint(hint: ReturnType<typeof getAdminWorkFocus>['bookings'], testId: string)}
  <div
    data-testid={testId}
    class="mb-4 rounded border-l-4 p-3 text-sm"
    class:border-gray-300={hint.tone === 'neutral'}
    class:bg-gray-50={hint.tone === 'neutral'}
    class:text-gray-700={hint.tone === 'neutral'}
    class:border-green-600={hint.tone === 'complete'}
    class:bg-green-50={hint.tone === 'complete'}
    class:text-green-900={hint.tone === 'complete'}
    class:border-blue-600={hint.tone === 'recommended'}
    class:bg-blue-50={hint.tone === 'recommended'}
    class:text-blue-900={hint.tone === 'recommended'}
    class:border-amber-600={hint.tone === 'warning'}
    class:bg-amber-50={hint.tone === 'warning'}
    class:text-amber-900={hint.tone === 'warning'}
  >
    {#if hint.tone === 'recommended'}<p class="font-semibold">Empfohlen</p>{/if}
    {#if hint.tone === 'warning'}<p class="font-semibold">Angaben nachfassen</p>{/if}
    {#each hint.messages as message (message)}<p>{message}</p>{/each}
  </div>
{/snippet}

<div class="space-y-6">
  <div class="rounded-lg bg-white p-6 shadow-sm">
    <h2 class="mb-4 text-2xl font-bold text-gray-900">Übersicht</h2>
    <p class="text-gray-600">
      {`Willkommen im KjG-Nikolaus-Verwaltungsbereich, ${data.user!.username}!`}
    </p>
  </div>

  <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
    <div class="rounded-lg bg-white p-6 shadow-sm">
      <h3 class="mb-2 font-semibold text-gray-900">Buchungen verwalten</h3>
      <p class="mb-4 text-sm text-gray-600">Alle Buchungen anzeigen und verwalten</p>
      {@render workHint(focus.bookings, 'booking-work-focus')}
      <a
        href={resolve('/admin#bookings')}
        class="inline-block rounded-md bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700"
      >
        Zu den Buchungen
      </a>
    </div>

    <div class="rounded-lg bg-white p-6 shadow-sm">
      <h3 class="mb-2 font-semibold text-gray-900">Zeitslots zuweisen</h3>
      <p class="mb-4 text-sm text-gray-600">Endgültige Zeitslots zu Buchungen zuweisen</p>
      {@render workHint(focus.assignment, 'assignment-work-focus')}
      <a
        href={resolve('/admin/assign-slots')}
        class="inline-block rounded-md bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700"
      >
        Zeitslots zuweisen
      </a>
    </div>

    <div class="rounded-lg bg-white p-6 shadow-sm">
      <h3 class="mb-2 font-semibold text-gray-900">Bestätigungs-E-Mails</h3>
      <p class="mb-4 text-sm text-gray-600">
        Bestätigungs-E-Mails für Buchungen prüfen und versenden
      </p>
      {@render workHint(focus.email, 'email-work-focus')}
      <a
        href={resolve('/admin/send-emails')}
        class="inline-block rounded-md bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700"
      >
        E-Mails versenden
      </a>
    </div>
  </div>

  <section aria-labelledby="time-slot-overview-heading" class="rounded-lg bg-white p-6 shadow-sm">
    <h2 id="time-slot-overview-heading" class="mb-4 text-2xl font-bold text-gray-900">
      Zeitslot-Übersicht
    </h2>
    {#if data.inventoryError}
      <p role="alert" class="text-red-700">{data.inventoryError}</p>
    {:else if data.timeSlots.length === 0}
      <p class="text-gray-600">Keine Zeitslots vorhanden.</p>
    {:else if !mounted}
      <p role="status" class="text-gray-600">Zeitslots werden geladen …</p>
    {:else}
      <div class="space-y-6">
        {#each Object.entries(groupedSlots) as [day, slots] (day)}
          <div>
            <h3 class="mb-2 text-lg font-medium text-surfie-green">{day}</h3>
            <ul class="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {#each slots as slot (slot.documentId)}
                <li class="flex items-center rounded-lg border border-gray-200 p-3 shadow-xs">
                  <span class="text-gray-800">
                    {formatDateTimeRange(new Date(slot.start), new Date(slot.end))}
                  </span>
                  {#if isTimeSlotFull(slot)}
                    <span class="ml-2 text-sm text-sun-700">ausgebucht</span>
                  {/if}
                </li>
              {/each}
            </ul>
          </div>
        {/each}
      </div>
    {/if}
  </section>

  <section id="bookings" aria-labelledby="bookings-heading" class="space-y-6">
    <div>
      <h2 id="bookings-heading" class="mb-6 text-3xl font-bold text-gray-900">Buchungsübersicht</h2>

      <!-- Search and Filter -->
      <div class="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:gap-6">
        <div class="flex-1">
          <label for="search" class="mb-2 block text-sm font-medium text-gray-700">
            Nach Name oder E-Mail suchen
          </label>
          <input
            id="search"
            type="search"
            placeholder="Nach Name oder E-Mail suchen …"
            bind:value={searchQuery}
            class="w-full rounded-lg border border-gray-300 px-4 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
            data-testid="search-input"
          />
        </div>

        <div>
          <label for="status-filter" class="mb-2 block text-sm font-medium text-gray-700">
            Nach Status filtern
          </label>
          <select
            id="status-filter"
            bind:value={statusFilter}
            class="rounded-lg border border-gray-300 px-4 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
            data-testid="status-filter"
          >
            <option value="all">Alle Status</option>
            <option value="complete">Vollständig</option>
            <option value="route-planning">Planungsangaben vollständig</option>
            <option value="incomplete">Unvollständig</option>
            <option value="confirmed">Versendet</option>
          </select>
        </div>
      </div>

      {#if data.bookingsError || data.configError}
        <div
          class="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-red-800"
          data-testid="error-message"
        >
          <p>Buchungsübersicht nicht verfügbar. Bitte Daten neu laden.</p>
        </div>
      {:else if data.config}
        <!-- Booking Table -->
        <!-- Determine max_time_slots from config -->
        <BookingTable
          bookings={data.bookings}
          searchQuery={appliedSearchQuery.value}
          {statusFilter}
          maxTimeSlots={data.config.max_time_slots}
          routePlanningDeadline={data.config.route_planning_deadline}
          finalDeadline={data.config.final_deadline}
        />
      {/if}
    </div>
  </section>
</div>
