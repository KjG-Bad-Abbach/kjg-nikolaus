<script lang="ts">
  import { resolve } from '$app/paths';
  import { onMount, tick, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { isTimeSlotFull } from '$lib/utils/bookingInventory';
  import { formatPlanningSlot } from '$lib/utils/bookingPlanning';
  import { formatAdminDate } from '$lib/utils/dateFormat';
  import BookingTable from '$lib/components/admin/BookingTable.svelte';
  import BookingDetailsContent from '$lib/components/admin/BookingDetailsContent.svelte';
  import ConfirmDialog from '$lib/components/admin/ConfirmDialog.svelte';
  import type { InventoryTimeSlot } from '$lib/types/admin';
  import { useDebouncedSearchQuery } from '$lib/utils/debouncedSearchQuery.svelte';
  import { useAdminDeadlineClock } from '$lib/utils/adminDeadlineClock.svelte';
  import { getAdminWorkFocus } from '$lib/utils/adminWorkFocus';
  import {
    createBookingFilters,
    createBookingSortOrder,
    normalizeBookingSearch,
    normalizeHintSearch,
    parseStoredBookingFilters,
    parseStoredBookingSortOrder,
    type BookingFilters,
    type BookingSortOrder,
  } from '$lib/utils/adminOverview';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  let filters = $state(createBookingFilters());
  let sortOrder = $state.raw(createBookingSortOrder());
  const nameSearch = useDebouncedSearchQuery(() => normalizeBookingSearch(filters.name));
  const emailSearch = useDebouncedSearchQuery(() => normalizeBookingSearch(filters.email));
  const hintSearch = useDebouncedSearchQuery(() => normalizeHintSearch(filters.hint));
  const searches = $derived({
    name: nameSearch.value,
    email: emailSearch.value,
    hint: hintSearch.value,
  });
  // The parent load requires auth for /admin; only /admin/login has a nullable layout user.
  const accountId = $derived(data.user!.id);
  let restoredAccountId: number | undefined;
  let overviewStorage: Storage | undefined;
  let overviewStorageUnavailable = $state(false);

  let detailsBookingId = $state<string | null>(null);
  let detailsOrigin: HTMLButtonElement | null = null;
  let bookingsHeading: HTMLHeadingElement;
  const detailsBooking = $derived(
    detailsBookingId === null
      ? undefined
      : data.bookings.find((booking) => booking.documentId === detailsBookingId),
  );

  function openDetails(documentId: string, origin: HTMLButtonElement): void {
    // Give native close the same return target for row clicks and button activation.
    origin.focus({ preventScroll: true });
    detailsOrigin = origin;
    detailsBookingId = documentId;
  }

  async function closeDetails(): Promise<void> {
    const origin = detailsOrigin;
    detailsOrigin = null;
    detailsBookingId = null;
    await tick();
    if (detailsBookingId !== null || !bookingsHeading?.isConnected) return;
    if (origin?.isConnected && origin.getClientRects().length > 0) {
      if (document.activeElement !== origin) origin.focus({ preventScroll: true });
      origin.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else {
      bookingsHeading.focus();
    }
  }

  $effect(() => {
    if (detailsBookingId !== null && !detailsBooking) void closeDetails();
  });

  function applyFilters(next: BookingFilters): void {
    filters = next;
    nameSearch.applyImmediately();
    emailSearch.applyImmediately();
    hintSearch.applyImmediately();
  }

  function resetFilters(): void {
    applyFilters(createBookingFilters());
  }

  function overviewStorageKey(kind: 'filters' | 'sort', accountId: number): string {
    if (!Number.isSafeInteger(accountId) || accountId <= 0) throw new Error('Invalid admin ID.');
    return `kjg:admin-overview-${kind}:${accountId}`;
  }

  function restoreOverviewControls(accountId: number): void {
    let restoredFilters: BookingFilters | null = null;
    let restoredSort: BookingSortOrder | null = null;
    overviewStorage = undefined;
    overviewStorageUnavailable = false;
    try {
      const storage = window.sessionStorage;
      restoredFilters = parseStoredBookingFilters(
        storage.getItem(overviewStorageKey('filters', accountId)),
      );
      restoredSort = parseStoredBookingSortOrder(
        storage.getItem(overviewStorageKey('sort', accountId)),
      );
      overviewStorage = storage;
    } catch {
      overviewStorageUnavailable = true;
    }
    applyFilters(restoredFilters ?? createBookingFilters());
    sortOrder = restoredSort ?? createBookingSortOrder();
  }

  function writeOverviewEntry(storage: Storage, key: string, value: string): boolean {
    try {
      storage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  function writeOverviewControls(accountId: number): void {
    if (!overviewStorage) return;
    const filtersSaved = writeOverviewEntry(
      overviewStorage,
      overviewStorageKey('filters', accountId),
      JSON.stringify(filters),
    );
    const sortSaved = writeOverviewEntry(
      overviewStorage,
      overviewStorageKey('sort', accountId),
      JSON.stringify(sortOrder),
    );
    overviewStorageUnavailable = !filtersSaved || !sortSaved;
  }

  const clock = useAdminDeadlineClock();
  const focus = $derived(getAdminWorkFocus(data, clock.timestamp_ms));

  // SSR cannot know the browser's zone; wait for mounting instead of guessing.
  let timeZone = $state<string | null>(null);
  onMount(() => {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });
  const groupedSlots = $derived.by(() => {
    const groups = new SvelteMap<string, InventoryTimeSlot[]>();
    if (timeZone === null) return groups;
    for (const slot of data.timeSlots) {
      const day = formatAdminDate(slot.start, timeZone);
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day)!.push(slot);
    }
    return groups;
  });

  $effect(() => {
    // Restore the current account before tracking raw edits for writes, independently of debounce.
    if (restoredAccountId !== accountId) {
      untrack(() => restoreOverviewControls(accountId));
      restoredAccountId = accountId;
    }
    writeOverviewControls(accountId);
  });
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
      <a
        href={resolve('/admin/history')}
        class="ml-2 inline-block py-2 text-sm text-blue-700 underline"
      >
        Buchungsverlauf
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
    {:else if timeZone === null}
      <p role="status" class="text-gray-600">Zeitslots werden geladen …</p>
    {:else}
      <div class="space-y-6">
        {#each groupedSlots as [day, slots] (day)}
          <div>
            <h3 class="mb-2 text-lg font-medium text-surfie-green">{day}</h3>
            <ul class="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {#each slots as slot (slot.documentId)}
                <li class="flex items-center rounded-lg border border-gray-200 p-3 shadow-xs">
                  <span class="text-gray-800">
                    {formatPlanningSlot(slot, timeZone)}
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
      <h2
        bind:this={bookingsHeading}
        id="bookings-heading"
        tabindex="-1"
        class="mb-6 text-3xl font-bold text-gray-900 focus:outline-2 focus:outline-offset-2 focus:outline-blue-700"
      >
        Buchungsübersicht
      </h2>

      {#if overviewStorageUnavailable}
        <p role="status" class="mb-4 text-sm text-gray-700">
          Filter und Sortierung konnten nicht vollständig gespeichert werden.
        </p>
      {/if}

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
          bind:filters
          {searches}
          bind:sortOrder
          {resetFilters}
          onOpenDetails={openDetails}
          maxTimeSlots={data.config.max_time_slots}
          routePlanningDeadline={data.config.route_planning_deadline}
          finalDeadline={data.config.final_deadline}
        />
      {/if}
    </div>
  </section>
</div>

<div data-sveltekit-preload-data="false">
  <ConfirmDialog
    open={detailsBooking !== undefined}
    title="Buchungsdetails"
    message=""
    onConfirm={closeDetails}
    onCancel={closeDetails}
  >
    {#snippet content(titleId)}
      <BookingDetailsContent
        booking={detailsBooking}
        bookings={data.bookings}
        publicBookingBaseUrl={data.config?.external_frontend_url ?? null}
        {titleId}
        onClose={closeDetails}
      >
        {#snippet controls()}
          <p class="mt-3 text-sm">
            <a
              href={resolve('/admin/assign-slots')}
              class="text-blue-700 underline hover:text-blue-900"
            >
              Zur Zeitslot-Zuweisung
            </a>
          </p>
        {/snippet}
      </BookingDetailsContent>
    {/snippet}
  </ConfirmDialog>
</div>
