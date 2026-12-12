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
   *   {capacityOverrides}
   *   {onCapacityOverride}
   *   {canEdit}
   *   {teams}
   *   {teamInputs}
   *   {canEditTeams}
   *   {onCreateTeam}
   *   {onTeamName}
   *   {onDeleteTeam}
   *   {onRetryTeam}
   *   {onRestoreTeam}
   *   onAssign={handleAssign}
   *   {onTimeEdit}
   *   {onAssignTeam}
   *   onShowDetails={handleShowDetails}
   * />
   * ```
   */

  import { onMount, setContext, tick, type Snippet } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import type {
    AdminBooking,
    AssignmentInput,
    DailyTeam,
    TeamInput,
    PlanningTimeSlot,
  } from '$lib/types/admin';
  import { isReadyForConfirmation } from '$lib/stores/derivedBookingStores.svelte';
  import { compareTimeSlotStarts } from '$lib/utils/bookingInventory';
  import { getBookingName } from '$lib/utils/bookingName';
  import { formatAdminCalendarDate } from '$lib/utils/dateFormat';
  import {
    compareBookingLocations,
    compareTeamNames,
    formatBookingAddress,
    formatPlanningAppointment,
    formatPlanningInterval,
    getPlanningInterval,
    getPlanningWork,
    getSavedSlotAssignments,
    getSavedTeamRoutes,
    getTeamRouteCounts,
    isPreferredSlot,
    incompletePlanningConflictCheck,
    teamDayWarning,
  } from '$lib/utils/bookingPlanning';
  import TimeSlotCell from './TimeSlotCell.svelte';
  import BookingCheckboxGroup from './BookingCheckboxGroup.svelte';
  import { gridTimeRestoreContext } from './BookingSchedulingControls.svelte';

  interface Props {
    /** All available time slots */
    timeSlots: PlanningTimeSlot[];
    /** All bookings */
    bookings: AdminBooking[];
    /** Current assignments (booking ID -> time slot ID) */
    assignments: Map<string, string>;
    schedulingInputs: Map<string, AssignmentInput>;
    /** Set of booking IDs currently being saved */
    loadingBookings: Set<string>;
    capacityOverrides: Set<string>;
    onCapacityOverride: (slotId: string, enabled: boolean) => void;
    /** Whether assignment controls are enabled */
    canEdit: boolean;
    teams: DailyTeam[] | null;
    teamInputs: Map<string, TeamInput>;
    canEditTeams: boolean;
    onCreateTeam: (date: string) => void;
    onTeamName: (
      key: string,
      name: string,
      complete: boolean,
    ) => Promise<DailyTeam | undefined> | undefined;
    onDeleteTeam: (teamId: string) => void;
    onRetryTeam: (key: string) => void;
    onRestoreTeam: (key: string) => void;
    /** Callback when assignment changes */
    onAssign: (bookingId: string, timeSlotId: string | null) => void;
    onAssignTeam: (bookingId: string, timeSlotId: string | null, teamId: string | null) => void;
    onTimeEdit: (
      bookingId: string,
      value: string,
      sourceSlotId: string | null,
      complete: boolean,
      roundedDayOffset_d: number | null,
    ) => void;
    gridTimeRestore: Snippet<[string, boolean]> | undefined;
    /** Open the page-owned booking details */
    onShowDetails: (bookingId: string) => void;
  }

  let {
    timeSlots,
    bookings,
    assignments,
    schedulingInputs,
    loadingBookings,
    capacityOverrides,
    onCapacityOverride,
    canEdit,
    teams,
    teamInputs,
    canEditTeams,
    onCreateTeam,
    onTeamName,
    onDeleteTeam,
    onRetryTeam,
    onRestoreTeam,
    onAssign,
    onAssignTeam,
    onTimeEdit,
    gridTimeRestore,
    onShowDetails,
  }: Props = $props();

  // Active booking ID for persistent highlighting across slots
  let activeBookingId = $state<string | null>(null);
  let planningGrid: HTMLDivElement;
  let optionalSection = $state<HTMLDetailsElement>();
  let optionalOpen = $state(false);
  setContext(gridTimeRestoreContext, (inOptionalSection: boolean) =>
    inOptionalSection && !optionalOpen ? undefined : gridTimeRestore,
  );
  const work = $derived(getPlanningWork(bookings, getSavedSlotAssignments(bookings)));
  const pendingConfirmations = $derived(bookings.filter(isReadyForConfirmation));
  const teamRoutes = $derived(getSavedTeamRoutes(bookings));
  const teamCounts = $derived(getTeamRouteCounts(teamRoutes));
  let assignmentFocus = $state<{
    bookingId: string;
    control: HTMLInputElement | HTMLSelectElement;
    row: HTMLElement;
  } | null>(null);
  let teamFocus: HTMLInputElement | null = null;

  function restoreControlFocus(control: HTMLElement, target: () => HTMLElement | null): void {
    const active = document.activeElement;
    // Native close can briefly leave a hidden dialog button as the active element.
    const dialog =
      active instanceof HTMLElement ? active.closest<HTMLDialogElement>('dialog') : null;
    if (active !== control && active !== document.body && !dialog) return;
    void tick().then(() => {
      if (!planningGrid?.isConnected || dialog?.open) return;
      if (document.activeElement !== document.body && document.activeElement !== active) return;
      target()?.focus();
    });
  }

  // Approval and disabled saving controls can outlive focus; restore only if no other control took it.
  $effect.pre(() => {
    const origin = assignmentFocus;
    if (!origin || schedulingInputs.has(origin.bookingId)) return;
    assignmentFocus = null;
    restoreControlFocus(origin.control, () =>
      origin.control.isConnected && !origin.control.disabled
        ? origin.control
        : ((origin.row.isConnected
            ? origin.row
            : revealBooking(origin.bookingId, null)
          )?.querySelector<HTMLElement>(
            'input:not(:disabled), select:not(:disabled), button:not(:disabled)',
          ) ?? null),
    );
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
    slots: PlanningTimeSlot[];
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
    for (const slot of timeSlots) {
      const date = new Date(slot.start);
      const parts = Object.fromEntries(
        dayFormatter.formatToParts(date).map(({ type, value }) => [type, value]),
      );
      const dateKey = `${parts.year}-${parts.month}-${parts.day}`; // YYYY-MM-DD

      if (!groups.has(dateKey)) {
        groups.set(dateKey, {
          date: dateKey,
          dateLabel: formatAdminCalendarDate(dateKey),
          slots: [],
        });
      }

      groups.get(dateKey)!.slots.push(slot);
    }

    for (const team of [...(teams ?? []), ...teamInputs.values()]) {
      if (groups.has(team.date)) continue;
      // Team days are calendar labels, never instants interpreted in the device or mail zone.
      groups.set(team.date, {
        date: team.date,
        dateLabel: formatAdminCalendarDate(team.date),
        slots: [],
      });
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

  function activateBooking(bookingId: string): void {
    activeBookingId = bookingId;
  }

  function revealBooking(
    bookingId: string,
    workGroup: 'remaining' | 'teamless' | null,
  ): HTMLElement | null {
    const escapedId = CSS.escape(bookingId);
    const row = planningGrid.querySelector<HTMLElement>(
      `${workGroup ? `[data-work-group="${workGroup}"] ` : ''}[data-booking-id="${escapedId}"]`,
    );
    if (!row) {
      if (workGroup) return null;
      const visit = planningGrid.querySelector<HTMLElement>(
        `[data-route-booking-id="${escapedId}"]`,
      );
      const route = visit?.closest('details');
      if (!route) return null;
      route.open = true;
      visit?.scrollIntoView({ block: 'center' });
      return visit?.querySelector('button') ?? null;
    }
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

  function expandTeamVisits(date: string): void {
    for (const route of planningGrid.querySelectorAll<HTMLDetailsElement>(
      `[data-date="${CSS.escape(date)}"] [data-team-id] details`,
    )) {
      route.open = true;
    }
  }

  function recordAssignmentFocus(bookingId: string, control: Element | null): void {
    const row = control?.closest<HTMLElement>('[data-booking-id]');
    assignmentFocus =
      (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) &&
      planningGrid.contains(control) &&
      row?.dataset.bookingId === bookingId
        ? { bookingId, control, row }
        : null;
  }

  function handleAssign(bookingId: string, timeSlotId: string | null): void {
    recordAssignmentFocus(
      bookingId,
      (assignments.get(bookingId) ?? null) !== timeSlotId ? document.activeElement : null,
    );
    onAssign(bookingId, timeSlotId);
  }

  function handleAssignTeam(
    bookingId: string,
    timeSlotId: string | null,
    teamId: string | null,
  ): void {
    recordAssignmentFocus(bookingId, document.activeElement);
    onAssignTeam(bookingId, timeSlotId, teamId);
  }

  function handleTimeEdit(
    bookingId: string,
    value: string,
    sourceSlotId: string | null,
    complete: boolean,
    roundedDayOffset_d: number | null,
  ): void {
    const control = document.activeElement;
    onTimeEdit(bookingId, value, sourceSlotId, complete, roundedDayOffset_d);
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
    // Modal focus can move before the origin's disabled attribute is applied.
    const origin = assignmentFocus;
    if (origin?.control === event.target && !origin.control.disabled) {
      const phase = schedulingInputs.get(origin.bookingId)?.phase;
      const next = event.relatedTarget;
      const movingToApproval =
        (phase === 'approval' || phase === 'retry-approval') &&
        (next === null || (next instanceof Element && next.closest('dialog[open]') !== null));
      // A native change can also complete while the user deliberately leaves the control.
      if (!movingToApproval) assignmentFocus = null;
    }
    if (teamFocus && teamFocus === event.target && !teamFocus.disabled) teamFocus = null;
  }

  function handleTeamName(key: string, name: string, complete: boolean): void {
    const control = document.activeElement;
    const pending = onTeamName(key, name, complete);
    if (
      !complete ||
      !pending ||
      teamInputs.get(key)?.phase !== 'saving' ||
      !(control instanceof HTMLInputElement) ||
      !planningGrid.contains(control) ||
      control.dataset.teamKey !== key
    )
      return;
    teamFocus = control;
    void pending.then((saved) => {
      if (teamFocus !== control) return;
      teamFocus = null;
      if (!saved) return;
      restoreControlFocus(control, () =>
        planningGrid.querySelector<HTMLInputElement>(
          `[data-team-id="${CSS.escape(saved.documentId)}"] input`,
        ),
      );
    });
  }

  function handleRestoreTeam(key: string): void {
    const input = teamInputs.get(key);
    const control = document.activeElement;
    onRestoreTeam(key);
    if (input?.operation !== 'create' || teamInputs.has(key) || !(control instanceof HTMLElement))
      return;
    restoreControlFocus(control, () =>
      planningGrid.querySelector<HTMLButtonElement>(
        `[data-date="${CSS.escape(input.date)}"] [data-create-team]`,
      ),
    );
  }

  function focusCreation(input: HTMLInputElement, creating: boolean): void {
    if (creating) input.focus();
  }
</script>

{#snippet workGroup(group: 'remaining' | 'teamless', title: string, entries: AdminBooking[])}
  <section
    class="mt-6 min-w-0 rounded-lg border border-gray-200 p-4"
    data-work-group={group}
    data-testid={`${group}-bookings`}
    aria-label={title}
  >
    <h2 class="font-semibold text-gray-900">{title} ({entries.length})</h2>
    <ul class="mt-3 space-y-2">
      {#each entries as booking (booking.documentId)}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (Row activation is also provided by descendant focus and programmatic row focus; retain native child controls.) -->
        <li
          tabindex="-1"
          class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded px-2 py-1 text-sm focus:ring-2 focus:ring-amber-500"
          class:bg-blue-50={activeBookingId === booking.documentId}
          class:inset-ring-3={activeBookingId === booking.documentId}
          class:inset-ring-blue-500={activeBookingId === booking.documentId}
          data-booking-id={booking.documentId}
          data-testid="planning-work-item"
          onclick={() => activateBooking(booking.documentId)}
          onfocusin={() => activateBooking(booking.documentId)}
        >
          <span class="min-w-0 font-medium break-words">{getBookingName(booking)}</span>
          <span class="min-w-0 break-words">{formatBookingAddress(booking.location)}</span>
          <button
            type="button"
            class="text-blue-700 underline hover:text-blue-900"
            aria-label={`Details: ${getBookingName(booking)}`}
            onclick={() => onShowDetails(booking.documentId)}>Details</button
          >
        </li>
      {/each}
    </ul>
  </section>
{/snippet}

{#snippet teamEditor(key: string, saved: DailyTeam | null)}
  {@const input = teamInputs.get(key)}
  {@const creating = saved === null}
  {@const locked = !canEditTeams || (input !== undefined && input.phase !== 'input')}
  {@const hasVisits = saved !== null && (teamCounts.get(saved.documentId) ?? 0) > 0}
  <form
    class="space-y-2"
    onsubmit={(event) => {
      event.preventDefault();
      handleTeamName(key, input?.name ?? saved!.name, true);
    }}
  >
    <label class="block text-sm font-medium">
      {creating ? 'Neuer Teamname' : 'Teamname'}
      <input
        use:focusCreation={creating}
        data-team-key={key}
        aria-label={creating
          ? `Neuer Teamname: ${formatAdminCalendarDate(input!.date)}`
          : `Teamname: ${saved.name}`}
        class="mt-1 w-full min-w-0 rounded border border-gray-300 px-2 py-1 disabled:bg-gray-100"
        value={input?.name ?? saved?.name ?? ''}
        disabled={locked}
        oninput={(event) => handleTeamName(key, event.currentTarget.value, false)}
        onchange={(event) => {
          if (!creating) handleTeamName(key, event.currentTarget.value, true);
        }}
        onblur={(event) => {
          if (!creating) handleTeamName(key, event.currentTarget.value, true);
        }}
        onkeydown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.currentTarget.value = saved?.name ?? '';
          handleRestoreTeam(key);
        }}
      />
    </label>
    {#if input}
      <p class="text-xs text-amber-900" role="status">
        Nicht gespeichert{input.phase === 'saving'
          ? ' · Wird gespeichert …'
          : input.operation === 'delete'
            ? ' · Löschung ausstehend'
            : ''}
      </p>
      {#if input.error}<p role="alert" class="text-sm text-red-800">{input.error}</p>{/if}
    {/if}
    <div class="flex flex-wrap gap-3 text-sm">
      {#if creating && input?.phase === 'input'}
        <button type="submit" class="underline" disabled={locked}>Team erstellen</button>
      {/if}
      {#if input?.phase === 'failed'}
        <button
          type="button"
          class="underline"
          disabled={!canEditTeams || (input.operation === 'delete' && hasVisits)}
          onclick={() => onRetryTeam(key)}>Erneut versuchen</button
        >
      {/if}
      {#if input && input.phase !== 'saving'}
        <!-- Restoring by pointer must not complete the dirty name through blur first. -->
        <button
          type="button"
          class="underline"
          disabled={!canEditTeams}
          onpointerdown={(event) => event.preventDefault()}
          onclick={() => handleRestoreTeam(key)}
          >{creating ? 'Abbrechen' : 'Gespeicherten Wert wiederherstellen'}</button
        >
      {/if}
      {#if saved}
        <button
          type="button"
          class="text-red-800 underline"
          aria-label={`Team löschen: ${saved.name}`}
          disabled={!canEditTeams || input !== undefined || hasVisits}
          onclick={() => onDeleteTeam(saved.documentId)}>Team löschen</button
        >
      {/if}
    </div>
    {#if hasVisits}
      <p class="text-xs text-gray-600">Nur leere Teams können gelöscht werden.</p>
    {/if}
  </form>
{/snippet}

<div bind:this={planningGrid} onfocusout={handleFocusOut}>
  {#if timeZone !== null}
    <nav aria-label="Planungsstand" class="mb-4 flex flex-wrap gap-2 text-sm">
      <button
        type="button"
        class="rounded border border-gray-300 px-3 py-2 text-left disabled:text-gray-500"
        disabled={work.remaining.length === 0}
        onclick={() => revealBooking(work.remaining[0].documentId, 'remaining')?.focus()}
      >
        {`Noch mit Wunschzeit zuzuweisen: ${work.remaining.length} · Erste anzeigen`}
      </button>
      <button
        type="button"
        class="rounded border border-gray-300 px-3 py-2 text-left disabled:text-gray-500"
        disabled={work.teamless.length === 0}
        onclick={() => revealBooking(work.teamless[0].documentId, 'teamless')?.focus()}
      >
        {`Mit Wunschzeit ohne Team: ${work.teamless.length} · Erste anzeigen`}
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
        onclick={() => revealBooking(work.flagged[0].documentId, null)?.focus()}
      >
        {`Auffällige Zuweisungen: ${work.flagged.length} · Erste anzeigen`}
      </button>
      <button
        type="button"
        class="rounded border border-gray-300 px-3 py-2 text-left disabled:text-gray-500"
        disabled={pendingConfirmations.length === 0}
        onclick={() => revealBooking(pendingConfirmations[0].documentId, null)?.focus()}
      >
        {`Bestätigung ausstehend: ${pendingConfirmations.length} · Erste anzeigen`}
      </button>
    </nav>
    <p class="mb-4 text-xs text-gray-600">
      Bestätigungsstatus laut gespeichertem Versandkennzeichen, kein Nachweis des E-Mail-Empfangs.
    </p>
  {/if}
  <div
    class="grid grid-cols-1 gap-8 xl:grid-cols-[repeat(var(--day-count),minmax(0,1fr))] xl:gap-4"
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
          <div class="mb-4 space-y-2 xl:col-start-[var(--day-column)] xl:row-start-1 xl:mb-0">
            <h2 class="text-lg font-semibold text-gray-900" data-testid="day-label">
              {dayGroup.dateLabel}
            </h2>
            {#if teams !== null}
              <div class="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  class="rounded border border-gray-300 px-3 py-1 text-sm disabled:text-gray-500"
                  aria-label={`Team erstellen: ${dayGroup.dateLabel}`}
                  data-create-team
                  disabled={!canEditTeams || teamInputs.has(`create:${dayGroup.date}`)}
                  onclick={() => onCreateTeam(dayGroup.date)}>Team erstellen</button
                >
                <button
                  type="button"
                  class="text-sm text-blue-700 underline hover:text-blue-900"
                  aria-label={`Alle Besuche aufklappen: ${dayGroup.dateLabel}`}
                  onclick={() => expandTeamVisits(dayGroup.date)}>Alle Besuche aufklappen</button
                >
              </div>
            {/if}
          </div>

          <div
            class="mb-4 space-y-2 xl:col-start-[var(--day-column)] xl:row-start-2 xl:mb-0"
            data-testid="daily-teams"
          >
            {#each (teams ?? [])
              .filter((team) => team.date === dayGroup.date)
              .sort(compareTeamNames) as team (team.documentId)}
              {@const visits = teamRoutes.get(team.documentId) ?? []}
              {@const conflictCount = visits.filter((booking) =>
                work.conflicts.has(booking.documentId),
              ).length}
              <section
                class="min-w-0 rounded border border-gray-200 bg-gray-50 p-3"
                data-testid="team-card"
                data-team-id={team.documentId}
              >
                {@render teamEditor(team.documentId, team)}
                {#if conflictCount > 0}
                  <p class="mt-2 text-xs font-medium text-amber-800">
                    Besuche mit Zeitkonflikt: {conflictCount}
                  </p>
                {/if}
                <details class="mt-3" data-testid="team-route" aria-label={`Route: ${team.name}`}>
                  <summary class="cursor-pointer text-sm font-medium">
                    {`Besuche: ${visits.length}`}
                  </summary>
                  <ol class="mt-2 space-y-3">
                    {#each visits as booking (booking.documentId)}
                      {@const interval = getPlanningInterval(booking)}
                      <li
                        class="text-sm"
                        data-testid="team-route-visit"
                        data-route-booking-id={booking.documentId}
                      >
                        <p class="font-medium">{getBookingName(booking)}</p>
                        {#if work.conflicts.has(booking.documentId)}
                          <p class="text-xs font-medium text-amber-800">
                            Zeitkonflikte: {work.conflicts
                              .get(booking.documentId)!
                              .map(getBookingName)
                              .join(', ')}
                          </p>
                        {/if}
                        {#if work.incompleteConflictChecks.has(booking.documentId)}
                          <p class="text-xs font-medium text-amber-800">
                            {incompletePlanningConflictCheck}
                          </p>
                        {/if}
                        <p data-testid="route-appointment">
                          {interval
                            ? formatPlanningInterval(interval, timeZone)
                            : formatPlanningAppointment(booking, timeZone)}
                        </p>
                        {#if teamDayWarning(booking)}
                          <p class="text-xs font-medium text-amber-800">
                            Abweichung vom Teamtag {formatAdminCalendarDate(team.date)}
                          </p>
                        {/if}
                        <p class="break-words" data-testid="route-address">
                          {formatBookingAddress(booking.location)}
                        </p>
                        <button
                          type="button"
                          class="text-blue-700 underline hover:text-blue-900"
                          aria-label={`Details: ${getBookingName(booking)}`}
                          onclick={() => onShowDetails(booking.documentId)}>Details</button
                        >
                      </li>
                    {/each}
                  </ol>
                </details>
              </section>
            {/each}
            {#if teamInputs.has(`create:${dayGroup.date}`)}
              <section class="rounded border border-amber-300 bg-amber-50 p-3">
                {@render teamEditor(`create:${dayGroup.date}`, null)}
              </section>
            {/if}
          </div>

          <div class="grid grid-cols-1 gap-4 xl:contents" data-testid="slots-grid">
            {#each dayGroup.slots as slot, slotIndex (slot.documentId)}
              <div
                class="xl:col-start-[var(--day-column)] xl:row-start-[var(--slot-row)]"
                style:--slot-row={slotIndex + 3}
              >
                <TimeSlotCell
                  timeSlot={slot}
                  slotDate={dayGroup.date}
                  {teams}
                  {teamCounts}
                  {timeZone}
                  bookings={getBookingsForSlot(slot.documentId)}
                  allBookings={bookings}
                  {assignments}
                  {schedulingInputs}
                  {loadingBookings}
                  allowCapacityOverride={capacityOverrides.has(slot.documentId)}
                  {onCapacityOverride}
                  {canEdit}
                  {activeBookingId}
                  onAssign={handleAssign}
                  onAssignTeam={handleAssignTeam}
                  onTimeEdit={handleTimeEdit}
                  {onShowDetails}
                  onActivateBooking={activateBooking}
                />
              </div>
            {/each}
          </div>
        </div>
      {/each}
    {/if}
  </div>

  {#if timeZone !== null}
    {@render workGroup('remaining', 'Ohne zugewiesenen Zeitslot', work.remaining)}
    {@render workGroup('teamless', 'Mit Termin, ohne Team', work.teamless)}
  {/if}

  {#if timeZone !== null && work.optional.length > 0}
    <details
      bind:this={optionalSection}
      bind:open={optionalOpen}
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
        allBookings={bookings}
        timeSlot={null}
        {teams}
        {teamCounts}
        {assignments}
        {schedulingInputs}
        {loadingBookings}
        allowCapacityOverride={false}
        {onCapacityOverride}
        {canEdit}
        {activeBookingId}
        onAssign={handleAssign}
        onAssignTeam={handleAssignTeam}
        onTimeEdit={handleTimeEdit}
        {onShowDetails}
        onActivateBooking={activateBooking}
      />
    </details>
  {/if}
</div>
