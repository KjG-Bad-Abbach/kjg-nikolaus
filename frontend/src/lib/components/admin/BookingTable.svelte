<script lang="ts">
  import { onMount } from 'svelte';
  import type { Snippet } from 'svelte';
  import BookingFilterGroup from './BookingFilterGroup.svelte';
  import BookingSelectionSummary from './BookingSelectionSummary.svelte';
  import StatusBadge from './StatusBadge.svelte';
  import { getBookingStatus } from '$lib/stores/derivedBookingStores.svelte';
  import type { AdminBooking } from '$lib/types/admin';
  import { useAdminDeadlineClock } from '$lib/utils/adminDeadlineClock.svelte';
  import { getBookingName } from '$lib/utils/bookingName';
  import {
    formatPlanningAppointment,
    formatPlanningSlot,
    getPlanningAppointment,
  } from '$lib/utils/bookingPlanning';
  import {
    ASSIGNMENT_CHOICES,
    COMPLETION_CHOICES,
    DELIVERY_CHOICES,
    DELIVERY_LABELS,
    EMAIL_DELIVERY_CHOICES,
    GIFT_CHOICES,
    HINT_PRESENCE_CHOICES,
    flattenHintLineBreaks,
    getBookingColumns,
    getDeadlineState,
    getEmailDelivery,
    getOverviewBookingName,
    matchesBookingFilters,
    normalizeBookingSearch,
    type BookingFilters,
    type BookingSearches,
    type BookingSortColumn,
    type BookingSortOrder,
    type Completion,
    type EmailDelivery,
  } from '$lib/utils/adminOverview';

  interface Selection {
    ids: ReadonlySet<string>;
    onToggle: (documentId: string) => void;
    onSelectVisible: (documentIds: string[]) => void;
    onClear: () => void;
  }

  interface Props {
    bookings: AdminBooking[];
    routePlanningDeadline: string | null;
    finalDeadline: string | null;
    filters: BookingFilters;
    searches: BookingSearches;
    sortOrder: BookingSortOrder;
    resetFilters: () => void;
    onOpenDetails: (documentId: string, origin: HTMLButtonElement) => void;
    maxTimeSlots?: number;
    emailDelivery?: EmailDelivery[];
    selection?: Selection;
    focusBookingId?: string | null;
  }

  let {
    bookings = [],
    routePlanningDeadline,
    finalDeadline,
    filters = $bindable(),
    searches,
    sortOrder = $bindable(),
    resetFilters,
    onOpenDetails,
    maxTimeSlots = 3,
    emailDelivery = $bindable(),
    selection,
    focusBookingId = $bindable(),
  }: Props = $props();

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

  const primarySort = $derived(sortOrder[0]);
  const pinnedName = 'sticky left-(--selection-width) max-w-(--name-width) wrap-anywhere';
  // A null ID means entry focus was consumed or has no target; undefined omits the capability.
  const entryFocusEnabled = $derived(focusBookingId !== undefined);

  // SSR cannot know the browser's zone; wait for mounting instead of guessing.
  let timeZone = $state<string | null>(null);
  let tableBody: HTMLTableSectionElement;
  onMount(() => {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    if (!focusBookingId) return;
    const row = tableBody.querySelector<HTMLElement>(
      `[data-booking-id="${CSS.escape(focusBookingId)}"]`,
    );
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    focusBookingId = null;
  });

  const bookingRows = $derived(
    bookings.map((booking) => ({ booking, columns: getBookingColumns(booking, maxTimeSlots) })),
  );
  type BookingRow = (typeof bookingRows)[number];
  const hintCollator = new Intl.Collator('de', { sensitivity: 'accent' });

  function getStatusSortValue(booking: AdminBooking): number {
    const status = getBookingStatus(booking, maxTimeSlots);
    return status.isEverythingFilled ? 2 : status.isRoutePlanningFilled ? 1 : 0;
  }

  function getSortValue(
    { booking, columns }: BookingRow,
    column: Exclude<BookingSortColumn, 'hint'>,
  ): string | number {
    switch (column) {
      case 'name':
        return `${booking.contact_person?.last_name ?? ''} ${booking.contact_person?.first_name ?? ''}`.toLowerCase();
      case 'email':
        return (booking.contact_person?.email ?? '').toLowerCase();
      case 'status':
        return getStatusSortValue(booking);
      case 'timeSlots':
        return booking.time_slots?.length ?? 0;
      case 'address':
      case 'contact':
      case 'children':
        return COMPLETION_CHOICES.indexOf(columns[column]);
      case 'gift':
        return GIFT_CHOICES.indexOf(columns.gift);
      case 'assignment': {
        const start = emailDelivery
          ? getPlanningAppointment(booking)
          : booking.confirmation?.assigned_time_slot?.start;
        return start ? Date.parse(start) : Number.NEGATIVE_INFINITY;
      }
      case 'delivery':
        return emailDelivery
          ? EMAIL_DELIVERY_CHOICES.indexOf(getEmailDelivery(booking))
          : DELIVERY_CHOICES.indexOf(columns.delivery);
    }
  }

  function compareRows(a: BookingRow, b: BookingRow, column: BookingSortColumn): number {
    if (column === 'hint') return hintCollator.compare(a.columns.hint, b.columns.hint);
    const aVal = getSortValue(a, column);
    const bVal = getSortValue(b, column);
    return aVal < bVal ? -1 : aVal > bVal ? 1 : 0;
  }

  /**
   * Sort the filtered bookings
   */
  const sortedRows = $derived.by(() => {
    const items = bookingRows.filter(({ booking, columns }) =>
      matchesBookingFilters(booking, columns, filters, searches, emailDelivery),
    );

    items.sort((a, b) => {
      for (const { column, direction } of sortOrder) {
        const comparison = compareRows(a, b, column);
        if (comparison !== 0) return direction === 'asc' ? comparison : -comparison;
      }
      return 0;
    });

    return items;
  });

  const visibleBookings = $derived(sortedRows.map(({ booking }) => booking));
  const visibleSelectedCount = $derived(
    selection
      ? visibleBookings.filter(({ documentId }) => selection.ids.has(documentId)).length
      : 0,
  );
  const visibleIdsToSelect = $derived.by(() => {
    const selectedIds = selection?.ids;
    return selectedIds
      ? visibleBookings
          .filter((booking) => canSelect(booking) && !selectedIds.has(booking.documentId))
          .map(({ documentId }) => documentId)
      : [];
  });

  function canSelect(booking: AdminBooking): boolean {
    return getEmailDelivery(booking) !== 'sent';
  }

  function updateFilter<Field extends keyof BookingFilters>(
    field: Field,
    value: BookingFilters[Field],
  ): void {
    // Replace the object so the owning page can save the raw edit in this event.
    filters = { ...filters, [field]: value };
  }

  /**
   * Handle column header click to toggle sort
   */
  function toggleSort(column: BookingSortColumn): void {
    if (primarySort.column === column) {
      sortOrder = [
        { column, direction: primarySort.direction === 'asc' ? 'desc' : 'asc' },
        ...sortOrder.slice(1),
      ];
      return;
    }
    const previous = sortOrder.find((rule) => rule.column === column);
    sortOrder = [
      previous ?? { column, direction: 'asc' },
      ...sortOrder.filter((rule) => rule.column !== column),
    ];
  }

  function handleRowClick(
    event: MouseEvent & { currentTarget: HTMLTableRowElement },
    documentId: string,
  ): void {
    const row = event.currentTarget;
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const interactive = event.target.closest(
      'a, button, input, select, textarea, label, summary, [contenteditable], [tabindex], [role="button"], [role="link"], [data-selectable-value]',
    );
    // The row itself can be focusable for entry links; only interactive children block row clicks.
    if (interactive && interactive !== row) return;

    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.containsNode(row, true)) return;

    const origin = row.querySelector<HTMLButtonElement>('[data-details-trigger]');
    if (origin) onOpenDetails(documentId, origin);
  }
</script>

{#snippet columnHeader(
  label: string,
  phase: ColumnPhase,
  column: BookingSortColumn,
  filter: Snippet,
)}
  <th
    class={[
      'h-full p-0 text-left align-top text-xs font-medium tracking-wider uppercase',
      phaseClasses[phase],
      column === 'name' && [pinnedName, 'z-20'],
      column === 'name' && (phase === 'normal' || phase === 'unavailable') && 'bg-gray-50',
    ]}
    scope="col"
    aria-label={label}
    data-phase={phase}
    aria-sort={primarySort.column === column
      ? primarySort.direction === 'asc'
        ? 'ascending'
        : 'descending'
      : undefined}
  >
    <!-- Inner layout rows keep both controls in the cell's intrinsic height and preserve tab order. -->
    <div class="table h-full w-full" role="none">
      <div class="table-row h-full">
        <div class="table-cell align-top">
          <button
            type="button"
            class="flex w-full cursor-pointer flex-col items-start gap-1 px-6 py-3 text-left hover:brightness-95 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current"
            onclick={() => toggleSort(column)}
            data-testid="sort-{column}"
          >
            <span class="flex items-start gap-1">
              <span>{label}</span>
              {#if primarySort.column === column}
                <span aria-hidden="true">{primarySort.direction === 'asc' ? '↑' : '↓'}</span>
              {:else}
                <span aria-hidden="true">↕</span>
              {/if}
            </span>
            {#if phaseCues[phase]}
              <span class="text-xs font-normal tracking-normal normal-case">{phaseCues[phase]}</span
              >
            {/if}
          </button>
        </div>
      </div>
      <div class="table-row">
        <div class="table-cell align-bottom">
          <div
            class={[
              'mx-3 mb-3 rounded-md text-sm font-normal tracking-normal text-gray-800 normal-case',
              column !== 'name' && column !== 'email' && 'border border-gray-200 bg-white/60 p-2',
            ]}
          >
            {@render filter()}
          </div>
        </div>
      </div>
    </div>
  </th>
{/snippet}

{#snippet textFilter(field: keyof BookingSearches, label: string)}
  {#if normalizeBookingSearch(filters[field])}
    <span class="my-1 inline-block rounded bg-blue-100 px-1.5 py-0.5 font-semibold text-blue-900">
      Suche aktiv
    </span>
  {/if}
  <label class="block">
    <span class="sr-only">Nach {label} suchen</span>
    <input
      type="search"
      placeholder="Suchen …"
      bind:value={() => filters[field], (value) => updateFilter(field, value)}
      class="w-full min-w-0 rounded border-0 bg-white px-2 py-1.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-700"
    />
  </label>
{/snippet}

{#snippet stepBadge(status: Completion, selectionCount: number | null)}
  {#if status !== 'empty'}
    <span
      class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
      class:bg-green-100={status === 'complete'}
      class:text-green-800={status === 'complete'}
      class:bg-orange-100={status === 'partial'}
      class:text-orange-800={status === 'partial'}
      data-testid={selectionCount === null ? undefined : 'time-slot-selection-badge'}
    >
      {#if selectionCount === null}
        {status === 'complete' ? 'Vollständig' : 'Teilweise'}
      {:else}
        {selectionCount} / {maxTimeSlots} gewählt
      {/if}
    </span>
  {/if}
{/snippet}

<div class="rounded-lg bg-white shadow" data-testid="booking-table">
  <p class="px-6 py-3 text-sm text-gray-700">
    Blau: aktuelle Familienfrist. Dunkelgrau: Familienbearbeitung geschlossen. Grün/Orange:
    Vollständigkeit der Angaben. Keine Einschränkung für Admin-Aktionen.
  </p>
  <div
    class="flex flex-wrap items-center justify-between gap-3 border-y border-gray-200 bg-gray-50 px-6 py-3"
  >
    <div class="text-sm text-gray-700">
      <p class="font-semibold" aria-live="polite" data-testid="booking-count">
        {sortedRows.length} von {bookings.length} Buchungen
      </p>
      <p>Alle oder keine Häkchen in einer Gruppe zeigen alle Werte dieser Gruppe.</p>
      {#if selection}
        <p aria-live="polite">
          In der Tabelle:
          <BookingSelectionSummary
            bookings={visibleBookings}
            selectedCount={visibleSelectedCount}
          />
        </p>
      {/if}
    </div>
    <div class="flex flex-wrap gap-2">
      {#if selection}
        <button
          type="button"
          onclick={() => selection?.onSelectVisible(visibleIdsToSelect)}
          disabled={visibleIdsToSelect.length === 0}
          class="rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:bg-gray-300"
        >
          Alle sichtbaren auswählen
        </button>
        <button
          type="button"
          onclick={selection.onClear}
          disabled={selection.ids.size === 0}
          class="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:text-gray-500"
        >
          Auswahl aufheben
        </button>
      {/if}
      <button
        type="button"
        onclick={resetFilters}
        class="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
      >
        Alle Filter zurücksetzen
      </button>
    </div>
  </div>
  <!-- Contain the absolutely positioned screen-reader labels in the table scroller. -->
  <div class="@container relative overflow-x-auto">
    <!-- A definite table height lets the inner layout tables fill their cells without capping row heights. -->
    <table
      class="h-px min-w-full divide-y divide-gray-200"
      style:--selection-width={selection ? '6rem' : '0rem'}
      style:--name-width="max(8rem, (100cqi - var(--selection-width)) * 0.4)"
    >
      <thead class="bg-gray-50">
        <tr>
          {#snippet addressFilter()}
            <BookingFilterGroup
              label="Adresse"
              choices={COMPLETION_CHOICES}
              bind:selected={() => filters.address, (value) => updateFilter('address', value)}
            />
          {/snippet}
          {#snippet timeSlotsFilter()}
            <BookingFilterGroup
              label="Gewählte Zeitfenster"
              choices={COMPLETION_CHOICES}
              bind:selected={() => filters.timeSlots, (value) => updateFilter('timeSlots', value)}
            />
          {/snippet}
          {#snippet nameFilter()}{@render textFilter('name', 'Name')}{/snippet}
          {#snippet emailFilter()}{@render textFilter('email', 'E-Mail')}{/snippet}
          {#snippet contactFilter()}
            <BookingFilterGroup
              label="Kontakt"
              choices={COMPLETION_CHOICES}
              bind:selected={() => filters.contact, (value) => updateFilter('contact', value)}
            />
          {/snippet}
          {#snippet giftFilter()}
            <BookingFilterGroup
              label="Geschenkablage"
              choices={GIFT_CHOICES}
              bind:selected={() => filters.gift, (value) => updateFilter('gift', value)}
            />
          {/snippet}
          {#snippet childrenFilter()}
            <BookingFilterGroup
              label="Kinder"
              choices={COMPLETION_CHOICES}
              bind:selected={() => filters.children, (value) => updateFilter('children', value)}
            />
          {/snippet}
          {#snippet overallFilter()}
            <div class="flex gap-4">
              <BookingFilterGroup
                label="Planung"
                showLabel
                choices={COMPLETION_CHOICES}
                bind:selected={() => filters.planning, (value) => updateFilter('planning', value)}
              />
              <BookingFilterGroup
                label="Details"
                showLabel
                choices={COMPLETION_CHOICES}
                bind:selected={() => filters.details, (value) => updateFilter('details', value)}
              />
            </div>
          {/snippet}
          {#snippet assignmentFilter()}
            <BookingFilterGroup
              label={emailDelivery ? 'Besuchstermin' : 'Zugewiesener Zeitslot'}
              choices={ASSIGNMENT_CHOICES}
              bind:selected={() => filters.assignment, (value) => updateFilter('assignment', value)}
            />
          {/snippet}
          {#snippet deliveryFilter()}
            {#if emailDelivery}
              <BookingFilterGroup
                label="Versandstatus"
                choices={EMAIL_DELIVERY_CHOICES}
                bind:selected={() => emailDelivery!, (selected) => (emailDelivery = selected)}
              />
            {:else}
              <BookingFilterGroup
                label="Versandstatus"
                choices={DELIVERY_CHOICES}
                bind:selected={() => filters.delivery, (value) => updateFilter('delivery', value)}
              />
            {/if}
          {/snippet}
          {#snippet hintFilter()}
            <div class="space-y-2">
              {@render textFilter('hint', 'Bestätigungshinweis')}
              <BookingFilterGroup
                label="Bestätigungshinweis"
                choices={HINT_PRESENCE_CHOICES}
                bind:selected={
                  () => filters.hintPresence, (value) => updateFilter('hintPresence', value)
                }
              />
            </div>
          {/snippet}
          {#if selection}
            <th
              scope="col"
              class="sticky left-0 z-20 w-(--selection-width) min-w-(--selection-width) border-r border-gray-200 bg-gray-50 px-3 py-3 align-top text-xs font-medium tracking-wider text-gray-700 normal-case"
            >
              Auswahl
            </th>
          {/if}
          {@render columnHeader('Adresse', planningPhase, 'address', addressFilter)}
          {@render columnHeader(
            'Gewählte Zeitfenster',
            planningPhase,
            'timeSlots',
            timeSlotsFilter,
          )}
          {@render columnHeader('Name', finalPhase, 'name', nameFilter)}
          {@render columnHeader('E-Mail', finalPhase, 'email', emailFilter)}
          {@render columnHeader('Kontakt', finalPhase, 'contact', contactFilter)}
          {@render columnHeader('Geschenkablage', finalPhase, 'gift', giftFilter)}
          {@render columnHeader('Kinder', finalPhase, 'children', childrenFilter)}
          {@render columnHeader('Gesamtstatus', 'normal', 'status', overallFilter)}
          {@render columnHeader(
            emailDelivery ? 'Besuchstermin' : 'Zugewiesener Zeitslot',
            'normal',
            'assignment',
            assignmentFilter,
          )}
          {@render columnHeader('Versandstatus', 'normal', 'delivery', deliveryFilter)}
          {@render columnHeader('Bestätigungshinweis', 'normal', 'hint', hintFilter)}
        </tr>
      </thead>
      <tbody bind:this={tableBody} class="divide-y divide-gray-200 bg-white">
        {#each sortedRows as { booking, columns } (booking.documentId)}
          {@const selectedTimeSlotCount = booking.time_slots?.length ?? 0}
          {@const delivery = emailDelivery ? getEmailDelivery(booking) : columns.delivery}
          <tr
            class="group cursor-pointer hover:bg-gray-50"
            class:focus-within:bg-blue-50={selection !== undefined}
            tabindex={entryFocusEnabled ? -1 : undefined}
            data-booking-id={entryFocusEnabled ? booking.documentId : undefined}
            data-testid="booking-row"
            onclick={(event) => handleRowClick(event, booking.documentId)}
          >
            {#if selection}
              <td
                class="sticky left-0 z-10 border-r border-gray-200 bg-white px-3 py-4 text-center group-focus-within:bg-blue-50 group-hover:bg-gray-50"
              >
                <input
                  type="checkbox"
                  aria-label={`Auswählen: ${getBookingName(booking)}`}
                  checked={selection.ids.has(booking.documentId)}
                  disabled={!canSelect(booking)}
                  onchange={() => selection?.onToggle(booking.documentId)}
                  class="h-4 w-4 rounded text-blue-600 focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed"
                />
              </td>
            {/if}
            <td
              class={['px-6 py-4 whitespace-nowrap', phaseClasses[planningPhase]]}
              data-phase={planningPhase}
            >
              {@render stepBadge(columns.address, null)}
            </td>
            <td
              class={['px-6 py-4 whitespace-nowrap', phaseClasses[planningPhase]]}
              data-phase={planningPhase}
            >
              {@render stepBadge(columns.timeSlots, selectedTimeSlotCount)}
            </td>
            <td
              class={[
                'py-4',
                phaseClasses[finalPhase],
                pinnedName,
                'z-10',
                (finalPhase === 'normal' || finalPhase === 'unavailable') &&
                  'bg-white group-focus-within:bg-blue-50 group-hover:bg-gray-50',
              ]}
              data-phase={finalPhase}
            >
              <div class="w-max max-w-(--name-width) px-6">
                <span class="cursor-text" data-selectable-value data-testid="booking-name">
                  {getOverviewBookingName(booking)}
                </span>
                <button
                  type="button"
                  aria-label={`Details: ${getBookingName(booking)}`}
                  aria-haspopup="dialog"
                  class="ml-2 rounded px-2 py-1 text-sm font-medium underline hover:bg-black/10 focus:outline-2 focus:outline-current"
                  data-details-trigger
                  onclick={(event) => onOpenDetails(booking.documentId, event.currentTarget)}
                >
                  Details
                </button>
              </div>
            </td>
            <td
              class={['px-6 py-4 whitespace-nowrap', phaseClasses[finalPhase]]}
              data-phase={finalPhase}
            >
              <span class="cursor-text" data-selectable-value data-testid="booking-email">
                {booking.contact_person?.email || ''}
              </span>
            </td>
            <td
              class={['px-6 py-4 whitespace-nowrap', phaseClasses[finalPhase]]}
              data-phase={finalPhase}
            >
              {@render stepBadge(columns.contact, null)}
            </td>
            <td
              class={['px-6 py-4 whitespace-nowrap', phaseClasses[finalPhase]]}
              data-phase={finalPhase}
            >
              {@render stepBadge(columns.gift === 'filled' ? 'complete' : 'empty', null)}
            </td>
            <td
              class={['px-6 py-4 whitespace-nowrap', phaseClasses[finalPhase]]}
              data-phase={finalPhase}
            >
              {@render stepBadge(columns.children, null)}
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-gray-700" data-phase="normal">
              <StatusBadge {booking} {maxTimeSlots} />
            </td>
            <td class="px-6 py-4 text-sm whitespace-nowrap text-gray-700" data-phase="normal">
              {#if emailDelivery && booking.confirmation?.assigned_time_slot_overwrite}
                <span class="cursor-text" data-selectable-value data-testid="assigned-slot">
                  {timeZone ? formatPlanningAppointment(booking, timeZone) : ''}
                </span>
              {:else if booking.confirmation?.assigned_time_slot?.start}
                <span class="cursor-text" data-selectable-value data-testid="assigned-slot">
                  {timeZone === null
                    ? ''
                    : formatPlanningSlot(booking.confirmation.assigned_time_slot, timeZone)}
                </span>
              {:else}
                <span class="text-gray-400" data-testid="no-assigned-slot">Nicht zugewiesen</span>
              {/if}
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-gray-700" data-phase="normal">
              {#if delivery === 'sent'}
                <span class="text-green-600" data-testid="confirmed-sent">
                  ✓ {DELIVERY_LABELS.sent}
                </span>
              {:else if delivery === 'notSent'}
                <span class="text-gray-400" data-testid="not-confirmed"
                  >{DELIVERY_LABELS.notSent}</span
                >
              {:else}
                <span class={delivery === 'ready' ? 'text-blue-600' : 'text-gray-700'}>
                  {#if delivery === 'ready'}
                    <span aria-hidden="true">➤</span>
                  {/if}
                  {DELIVERY_LABELS[delivery]}
                </span>
              {/if}
            </td>
            <td class="min-w-48 px-6 py-4 text-sm text-gray-700" data-phase="normal">
              {#if columns.hint}
                <span
                  class="inline-block max-w-xs cursor-text truncate align-top"
                  data-selectable-value
                >
                  {flattenHintLineBreaks(columns.hint)}
                </span>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>

  {#if sortedRows.length === 0}
    <div class="space-y-3 px-6 py-8 text-center text-gray-600" data-testid="no-bookings-message">
      <p>Keine Buchungen gefunden</p>
      {#if bookings.length > 0}
        <p>
          Wähle „Alle Filter zurücksetzen“ neben der Buchungsanzahl, um alle Buchungen zu sehen.
        </p>
      {/if}
    </div>
  {/if}
</div>
