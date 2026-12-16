<script lang="ts">
  import { onMount } from 'svelte';
  import type { AdminBusinessConfig } from '$lib/server/adminBookingReads';
  import type { AdminBooking } from '$lib/types/admin';
  import { useAdminDeadlineClock } from '$lib/utils/adminDeadlineClock.svelte';
  import { getBookingCompletionCounts, getDeadlineState } from '$lib/utils/adminOverview';
  import { formatAdminDateTime } from '$lib/utils/dateFormat';

  interface Props {
    config: AdminBusinessConfig | null;
    bookings: AdminBooking[];
    bookingsError: string | null;
  }

  const { config, bookings, bookingsError }: Props = $props();
  const clock = useAdminDeadlineClock();
  let timeZone = $state<string | null>(null);

  /**
   * Calculate and format the time remaining until the deadline
   */
  function getDeadlinePresentation(deadline: string | null | undefined): {
    state: ReturnType<typeof getDeadlineState>;
    date: string;
    countdown: string;
  } {
    const state = getDeadlineState(deadline, clock.timestamp_ms);
    const deadline_ms = Date.parse(deadline ?? '');
    if (!Number.isFinite(deadline_ms)) {
      return { state, date: 'Frist nicht verfügbar', countdown: 'Frist nicht verfügbar' };
    }
    const date =
      timeZone === null
        ? 'Datum wird geladen'
        : !timeZone
          ? 'Browser-Zeitzone nicht verfügbar. Bitte lade die Seite neu.'
          : formatAdminDateTime(deadline_ms, timeZone);
    if (clock.timestamp_ms === undefined) {
      return { state, date, countdown: 'Zeit wird geladen' };
    }
    if (state === 'elapsed') {
      return { state, date, countdown: 'abgelaufen' };
    }

    const minute_ms = 60_000;
    const hour_ms = 60 * minute_ms;
    const day_ms = 24 * hour_ms;
    const difference_ms = deadline_ms - clock.timestamp_ms;
    const days_d = Math.floor(difference_ms / day_ms);
    const hours_h = Math.floor((difference_ms % day_ms) / hour_ms);
    const minutes_min = Math.floor((difference_ms % hour_ms) / minute_ms);

    return { state, date, countdown: `${days_d} T ${hours_h} Std ${minutes_min} Min` };
  }

  const counts = $derived(
    config === null || bookingsError !== null
      ? null
      : getBookingCompletionCounts(bookings, config.max_time_slots),
  );
  const cards = $derived(
    [
      {
        key: 'start',
        label: 'Anmeldestart',
        description: 'Beginn der Anmeldephase',
        deadline: config?.registration_start,
        counts: undefined,
      },
      {
        key: 'planning',
        label: 'Routenplanungsfrist',
        description: 'Adresse und gewählte Zeitfenster',
        deadline: config?.route_planning_deadline,
        counts: counts?.planning,
      },
      {
        key: 'final',
        label: 'Endgültige Änderungsfrist',
        description: 'Alle erforderlichen Buchungsangaben',
        deadline: config?.final_deadline,
        counts: counts?.final,
      },
    ]
      .filter((card) => card.key !== 'start' || card.deadline)
      .map((card) => ({ ...card, ...getDeadlinePresentation(card.deadline) })),
  );

  onMount(() => {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });
</script>

<div
  class="mb-6 grid gap-3 {config?.registration_start ? 'md:grid-cols-3' : 'md:grid-cols-2'}"
  data-testid="deadline-summary"
>
  {#each cards as card (card.key)}
    <article
      class="rounded-lg border p-4"
      class:bg-blue-50={card.state === 'upcoming'}
      class:border-blue-200={card.state === 'upcoming'}
      class:bg-gray-50={card.state !== 'upcoming'}
      class:border-gray-200={card.state !== 'upcoming'}
      aria-label={card.label}
      data-testid={`${card.key}-deadline-card`}
    >
      <h3 class="font-semibold">{card.label}</h3>
      <p class="text-sm text-gray-600">{card.description}</p>
      <p class="mt-2 text-sm text-gray-600">{card.date}</p>
      <p
        class="font-semibold"
        class:text-blue-600={card.state === 'upcoming'}
        class:text-gray-600={card.state !== 'upcoming'}
        data-testid="countdown-timer"
      >
        {card.key === 'start' && card.state === 'elapsed'
          ? 'Anmeldephase begonnen'
          : card.countdown}
      </p>
      {#if card.key !== 'start'}
        <div class="mt-2 text-sm text-gray-600" data-testid="completion-counts">
          {#if card.counts}
            <div class="flex flex-wrap gap-x-3">
              <span>{`Vollständig: ${card.counts.complete}`}</span>
              <span>{`Teilweise: ${card.counts.partial}`}</span>
              <span>{`Leer: ${card.counts.empty}`}</span>
            </div>
            {#if bookings.length === 0}
              <p>Keine Buchungen vorhanden</p>
            {/if}
          {:else}
            <p>Buchungsstand unbekannt</p>
          {/if}
        </div>
      {/if}
    </article>
  {/each}
</div>
