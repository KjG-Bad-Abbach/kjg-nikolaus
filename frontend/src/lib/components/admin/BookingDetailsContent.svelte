<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte';
  import { isAppointmentTimestamp } from '@kjg/booking-completion/appointment';
  import { buildBookingUrl } from '@kjg/booking-completion/booking-link';
  import { resolve } from '$app/paths';
  import { isReadyForConfirmation } from '$lib/stores/derivedBookingStores.svelte';
  import type { AdminBooking, DailyTeam } from '$lib/types/admin';
  import {
    useVisitDrafts,
    visitEditor,
    visitPatchField,
    type VisitField,
  } from './EmailCustomizer.svelte';
  import { getBookingName } from '$lib/utils/bookingName';
  import {
    formatBookingAddress,
    formatPlanningAppointment,
    formatPlanningInterval,
    formatPlanningSlot,
    getPlanningAppointment,
    getPlanningConflictCheck,
    getPlanningInterval,
    incompletePlanningConflictCheck,
    planningConflictExplanation,
  } from '$lib/utils/bookingPlanning';
  import { formatAdminCalendarDate } from '$lib/utils/dateFormat';
  import { isFilled } from '$lib/utils/string';

  interface Props {
    booking: AdminBooking | undefined;
    bookings: AdminBooking[];
    publicBookingBaseUrl: string | null;
    titleId: string;
    onClose: () => void;
    showConfirmationLink: boolean;
    planningInventory?: { teams: DailyTeam[] | null; blocked: boolean };
    controls?: Snippet<[booking: AdminBooking, timeZone: string]>;
  }

  let {
    booking,
    bookings,
    publicBookingBaseUrl,
    titleId,
    onClose,
    showConfirmationLink,
    planningInventory,
    controls,
  }: Props = $props();

  const emptyDetail = '—';
  const draft = useVisitDrafts();
  const fieldNames: Record<VisitField, string> = {
    appointment: 'Besuchstermin bearbeiten',
    team: 'Team bearbeiten',
    hint: 'Nachricht an die Familie bearbeiten',
  };
  let panel: HTMLElement;
  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });

  type CopyOutcome = 'pending' | 'copied' | 'manual';
  const bookingId = $derived(booking?.documentId);
  const editOpening = $derived(bookingId === undefined ? null : Symbol());
  let activeEdit = $state.raw<{ opening: symbol; field: VisitField } | null>(null);
  const editing = $derived(activeEdit?.opening === editOpening ? activeEdit : null);
  const visitWork = $derived(bookingId === undefined ? undefined : draft?.work.get(bookingId));
  const teams = $derived(
    planningInventory ? planningInventory.teams : (draft?.inventory() ?? null),
  );
  const canEdit = $derived(mounted && !!draft?.canEdit() && !planningInventory?.blocked);

  $effect(() => {
    const id = bookingId;
    return () => {
      if (id !== undefined && !draft?.work.get(id)?.patch) draft?.work.delete(id);
    };
  });

  function canOpenEditor(field: VisitField): boolean {
    if (!canEditField(field) || (visitWork && visitPatchField(visitWork.patch) !== field))
      return false;
    return (
      field !== 'team' ||
      visitPatchField(visitWork?.patch) === field ||
      (!!booking && teams !== null && !!getPlanningAppointment(booking))
    );
  }

  function canEditField(field: VisitField): boolean {
    return (
      canEdit &&
      (field !== 'hint' || bookingId === undefined || !draft?.hintWriteBlocked(bookingId))
    );
  }

  async function openEditor(field: VisitField): Promise<void> {
    if (!editOpening || !canOpenEditor(field)) return;
    const selection = { field, opening: editOpening };
    activeEdit = selection;
    await tick();
    if (editing !== selection) return;
    panel
      .querySelector<HTMLElement>(
        `[data-visit-field="${field}"] :is(input, select, textarea, button):enabled`,
      )
      ?.focus();
  }

  async function finishEditor(selection: NonNullable<typeof editing>): Promise<void> {
    if (editing !== selection) return;
    const row = panel.querySelector(`[data-visit-field="${selection.field}"]`);
    const returnFocus =
      document.activeElement === document.body || row?.contains(document.activeElement);
    activeEdit = null;
    await tick();
    if (returnFocus && editOpening === selection.opening && !editing) {
      (
        row?.querySelector('button') ??
        panel.querySelector<HTMLButtonElement>('[data-close-details]')
      )?.focus();
    }
  }

  async function settleEditor(selection: NonNullable<typeof editing>): Promise<void> {
    await tick();
    if (editing !== selection) return;
    if (!visitWork) {
      void finishEditor(selection);
    } else if (document.activeElement === document.body) {
      panel
        .querySelector<HTMLElement>(`[data-visit-field="${selection.field}"] button:enabled`)
        ?.focus();
    }
  }

  function cancelEditor(event: KeyboardEvent, selection: NonNullable<typeof editing>): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (visitWork?.saving) return;
    if (bookingId && !visitWork?.patch) draft?.work.delete(bookingId);
    void finishEditor(selection);
  }

  const bookingUrl = $derived(
    bookingId === undefined ? null : buildBookingUrl(publicBookingBaseUrl, bookingId),
  );
  // The dialog stays mounted. A close or a changed URL invalidates the opening's copy result.
  const copyOpening = $derived(bookingUrl === null ? null : Symbol());
  let copyStatus = $state.raw<{ opening: symbol; outcome: CopyOutcome } | null>(null);
  const copyOutcome = $derived(copyStatus?.opening === copyOpening ? copyStatus.outcome : null);
  const manualLinkId = $props.id();

  async function copyBookingLink(): Promise<void> {
    const url = bookingUrl;
    const opening = copyOpening;
    if (url === null || opening === null || copyOutcome === 'pending') return;

    copyStatus = { opening, outcome: 'pending' };
    let outcome: CopyOutcome = 'manual';
    try {
      const clipboard = navigator.clipboard;
      if (typeof clipboard?.writeText === 'function') {
        await clipboard.writeText(url);
        outcome = 'copied';
      }
    } catch {
      // An unavailable or denied clipboard still allows manual copying.
    }

    if (copyOpening === opening) copyStatus = { opening, outcome };
  }
</script>

{#snippet detailField(label: string, value: string | Snippet | null | undefined)}
  <div>
    <dt class="font-semibold">{label}</dt>
    <dd class="wrap-anywhere whitespace-pre-wrap">
      {#if typeof value === 'function'}
        {@render value()}
      {:else}
        {value != null && isFilled(value) ? value : emptyDetail}
      {/if}
    </dd>
  </div>
{/snippet}

{#snippet visitField(
  field: VisitField,
  label: string,
  value: string | Snippet | null | undefined,
  visit: AdminBooking,
)}
  <div data-visit-field={field}>
    <dt class="font-semibold">{label}</dt>
    <!-- Keep the value and pencil branches adjacent: the read-only row preserves literal whitespace. -->
    <dd class="wrap-anywhere" class:whitespace-pre-wrap={editing?.field !== field}>
      {#if editing?.field === field && draft}
        {@const selection = editing}
        {@render visitEditor(visit, draft, teams, canEditField(field), mounted, bookings, {
          field,
          active: () => editing === selection,
          settled: () => void settleEditor(selection),
          finish: () => void finishEditor(selection),
          cancel: (event) => cancelEditor(event, selection),
        })}
      {:else}
        {#if typeof value === 'function'}
          {@render value()}
        {:else}
          {value != null && isFilled(value) ? value : emptyDetail}
        {/if}{#if canOpenEditor(field)}
          <button
            type="button"
            class="ml-1 inline-flex rounded p-1 align-middle text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2"
            aria-label={fieldNames[field]}
            onclick={() => openEditor(field)}
          >
            <svg
              class="size-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="m16 3 5 5M3 21l5-1L21 7a2.1 2.1 0 0 0-4-4L4 16l-1 5Z" />
            </svg>
          </button>
        {/if}
      {/if}
    </dd>
  </div>
{/snippet}

<!-- During native focus selection, Chromium would otherwise focus the scroll container before its controls. -->
<!-- Keep text wrapping stable while overflow is hidden so the focused control stays in view. -->
<section
  bind:this={panel}
  class="max-h-[90dvh] w-full max-w-xl min-w-0 scrollbar-gutter-stable overflow-y-auto rounded-lg bg-white p-6 break-words shadow-xl in-data-[selecting-initial-focus]:overflow-y-hidden"
  data-testid="booking-details"
>
  {#if booking}
    {@const visit = booking}
    {@const confirmation = visit.confirmation}
    {@const planned = confirmation}
    {@const original = planned?.assigned_time_slot}
    {@const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone}
    {@const { overlaps: conflicts, incomplete } = getPlanningConflictCheck(booking, bookings)}
    <h2 id={titleId} class="mb-4 text-xl font-semibold text-gray-900">
      Buchungsdetails: {getBookingName(booking)}
    </h2>
    {#snippet appointmentValue()}
      <span data-testid="effective-appointment">{formatPlanningAppointment(visit, timeZone)}</span>
      {#if original && planned?.assigned_time_slot_overwrite && Date.parse(planned.assigned_time_slot_overwrite) !== Date.parse(original.start)}
        <span class="ml-1 text-gray-600" data-testid="original-slot-reference">
          <span class="sr-only">Ursprünglicher Zeitslot: </span>
          <s>{formatPlanningSlot(original, timeZone)}</s>
        </span>
      {/if}
    {/snippet}
    {#snippet confirmationStatusValue()}
      {@const pending = isReadyForConfirmation(visit)}
      <span data-testid="confirmation-status">
        {#if pending || confirmation?.confirmation_sent === true}
          <span
            class={[
              'inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium',
              pending ? 'bg-amber-100 text-amber-800' : 'bg-green-100 text-green-800',
            ]}
          >
            {pending ? 'Bestätigung ausstehend' : 'Als gesendet markiert'}
          </span>
        {:else if isAppointmentTimestamp(getPlanningAppointment(visit))}
          Besuchstermin ohne Team – nicht in der Standardauswahl für Bestätigungen
        {:else}
          Vor einer Bestätigung ist ein gültiger Besuchstermin nötig
        {/if}
      </span>
    {/snippet}
    <dl class="space-y-3 text-sm text-gray-700">
      {@render visitField(
        'appointment',
        'Termin',
        getPlanningAppointment(visit) !== undefined ? appointmentValue : null,
        visit,
      )}
      {@render visitField(
        'team',
        'Team',
        planned?.assigned_team
          ? `${planned.assigned_team.name} (${formatAdminCalendarDate(planned.assigned_team.date)})`
          : null,
        visit,
      )}
      {@render visitField('hint', 'Bestätigungshinweis', confirmation?.additional_hint_text, visit)}
      {@render detailField('Versandstatus', confirmationStatusValue)}
    </dl>
    {#if showConfirmationLink && isReadyForConfirmation(visit)}
      <a
        href={resolve(`/admin/send-emails?bookingId=${encodeURIComponent(booking.documentId)}`)}
        class="mt-1 inline-block text-sm text-blue-700 underline hover:text-blue-900"
        >Bestätigung vorbereiten</a
      >
    {/if}
    {#if conflicts.length > 0}
      <section
        class="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm"
        data-testid="booking-conflicts"
        aria-label="Zeitkonflikte"
      >
        <h3 class="font-semibold">{`Zeitkonflikte (${conflicts.length})`}</h3>
        <p>
          {getBookingName(booking)}: {formatPlanningInterval(
            getPlanningInterval(booking)!,
            timeZone,
          )}
        </p>
        <ul class="mt-2 space-y-1">
          {#each conflicts as conflict (conflict.documentId)}
            <li>
              {getBookingName(conflict)}: {formatPlanningInterval(
                getPlanningInterval(conflict)!,
                timeZone,
              )}
            </li>
          {/each}
        </ul>
        <p class="mt-2 text-xs">{planningConflictExplanation}</p>
      </section>
    {/if}
    {#if incomplete}
      <p class="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm">
        {incompletePlanningConflictCheck}
      </p>
    {/if}
    {@render controls?.(booking, timeZone)}
    <!-- Preserve a keyboard scrolling target without making it eligible for initial focus. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users can focus the details to scroll the panel) -->
    <div
      role="region"
      aria-label="Buchungsangaben"
      tabindex="0"
      class="in-data-[selecting-initial-focus]:invisible"
    >
      <dl class="mt-4 space-y-3 text-sm break-words text-gray-700">
        <div>
          <dt class="font-semibold">Gewählte Zeitfenster</dt>
          <dd>
            {#each booking.time_slots as slot (slot.documentId)}
              <p>
                {formatPlanningSlot(slot, timeZone)}
              </p>
            {:else}
              {emptyDetail}
            {/each}
          </dd>
        </div>
        {@render detailField('Kontakt', getBookingName(booking))}
        {@render detailField('E-Mail', booking.contact_person?.email)}
        {@render detailField('Telefon', booking.contact_person?.phone_number)}
        {@render detailField('Adresse', formatBookingAddress(booking.location, ''))}
        {@render detailField('Geschenkablage', booking.present_location)}
      </dl>
      <h3 class="mt-4 font-semibold text-gray-900">Kinder</h3>
      {#each booking.children as child, index (index)}
        <dl
          class="mt-2 space-y-1 border-l-2 border-gray-200 pl-3 text-sm break-words text-gray-700"
        >
          {@render detailField('Name', child.name)}
          {@render detailField('Erkennungsmerkmal', child.identification_trait)}
          {@render detailField('Ansprache', child.speech)}
        </dl>
      {:else}
        <p class="text-sm text-gray-700">{emptyDetail}</p>
      {/each}
      <dl class="mt-4 text-sm break-words text-gray-700">
        {@render detailField('Weitere Hinweise', booking.additional_notes)}
      </dl>
    </div>
  {/if}
  <div class="mt-6 flex flex-wrap gap-2">
    <button
      type="button"
      data-close-details
      class="rounded-lg border border-gray-300 px-4 py-2 text-gray-700 hover:bg-gray-50"
      onclick={onClose}
    >
      Schließen
    </button>
    {#if booking}
      <button
        type="button"
        class="rounded-lg border border-gray-300 px-4 py-2 text-gray-700 hover:bg-gray-50 disabled:opacity-50 aria-disabled:opacity-50"
        disabled={bookingUrl === null}
        aria-disabled={copyOutcome === 'pending' || undefined}
        onclick={copyBookingLink}
      >
        Buchungslink kopieren
      </button>
    {/if}
  </div>
  {#if booking}
    {#if bookingUrl === null}
      <p class="mt-2 text-sm text-gray-700">
        Setze EXTERNAL_FRONTEND_URL in der Backend-Umgebung auf eine gültige öffentliche
        HTTP(S)-URL. Danach das Backend neu starten und diese Seite neu laden.
      </p>
    {:else}
      <p class="mt-2 text-sm text-gray-700">Teile den Link nur mit der vorgesehenen Familie.</p>
    {/if}
  {/if}
  <p role="status" class="text-sm text-gray-700">
    {#if copyOutcome === 'copied'}
      Link kopiert.
    {:else if copyOutcome === 'manual'}
      Markiere den Buchungslink und kopiere ihn manuell.
    {/if}
  </p>
  {#if copyOutcome === 'manual' && bookingUrl !== null}
    <label for={manualLinkId} class="mt-2 block text-sm font-semibold">Buchungslink</label>
    <textarea
      id={manualLinkId}
      class="block w-full min-w-0 resize-none rounded-lg border border-gray-300 px-3 py-2 wrap-anywhere"
      value={bookingUrl}
      rows="3"
      wrap="soft"
      readonly
    ></textarea>
  {/if}
  {#if booking}
    <a
      href={resolve(`/admin/history?bookingId=${encodeURIComponent(booking.documentId)}`)}
      class="mt-3 inline-block text-sm text-blue-700 underline">Buchungsverlauf anzeigen</a
    >
  {/if}
</section>
