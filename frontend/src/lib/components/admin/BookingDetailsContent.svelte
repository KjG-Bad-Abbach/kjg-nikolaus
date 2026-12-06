<script lang="ts">
  import type { Snippet } from 'svelte';
  import { buildBookingUrl } from '@kjg/booking-completion/booking-link';
  import { resolve } from '$app/paths';
  import { isReadyForConfirmation } from '$lib/stores/derivedBookingStores.svelte';
  import type { AdminBooking } from '$lib/types/admin';
  import { getBookingName } from '$lib/utils/bookingName';
  import {
    formatBookingAddress,
    formatPlanningAppointment,
    formatPlanningInterval,
    formatPlanningSlot,
    getPlanningConflicts,
    getPlanningInterval,
    planningConflictExplanation,
  } from '$lib/utils/bookingPlanning';
  import { formatAdminCalendarDate } from '$lib/utils/dateFormat';
  import { trim } from '$lib/utils/string';
  import { formatConfirmationHint } from './confirmationHint';

  interface Props {
    booking: AdminBooking | undefined;
    bookings: AdminBooking[];
    publicBookingBaseUrl: string | null;
    titleId: string;
    onClose: () => void;
    controls?: Snippet<[booking: AdminBooking, timeZone: string]>;
  }

  let { booking, bookings, publicBookingBaseUrl, titleId, onClose, controls }: Props = $props();

  type CopyOutcome = 'pending' | 'copied' | 'manual';
  const bookingId = $derived(booking?.documentId);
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

{#snippet detailField(label: string, value: string | undefined)}
  <div>
    <dt class="font-semibold">{label}</dt>
    <dd class="whitespace-pre-line">{trim(value) || 'Nicht angegeben'}</dd>
  </div>
{/snippet}

<!-- During native focus selection, Chromium would otherwise focus the scroll container before its controls. -->
<!-- Keep text wrapping stable while overflow is hidden so the focused control stays in view. -->
<section
  class="max-h-[90dvh] w-full max-w-xl min-w-0 scrollbar-gutter-stable overflow-y-auto rounded-lg bg-white p-6 break-words shadow-xl in-data-[selecting-initial-focus]:overflow-y-hidden"
  data-testid="booking-details"
>
  {#if booking}
    {@const confirmation = booking.confirmation}
    {@const original = confirmation?.assigned_time_slot}
    {@const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone}
    {@const conflicts = getPlanningConflicts(booking, bookings)}
    <h2 id={titleId} class="mb-4 text-xl font-semibold text-gray-900">
      Buchungsdetails: {getBookingName(booking)}
    </h2>
    <p class="text-sm text-gray-800" data-testid="effective-appointment">
      Termin: {formatPlanningAppointment(booking, timeZone)}
      {#if confirmation?.assigned_team}
        {`· Team: ${confirmation.assigned_team.name} (${formatAdminCalendarDate(confirmation.assigned_team.date)})`}
      {/if}
    </p>
    <p class="mt-1 text-sm font-medium text-gray-800" data-testid="confirmation-status">
      {#if isReadyForConfirmation(booking)}
        Bestätigung ausstehend
      {:else if confirmation?.confirmation_sent === true}
        Als gesendet markiert
      {:else}
        Vor einer Bestätigung ist ein Zeitslot nötig
      {/if}
    </p>
    {#if isReadyForConfirmation(booking)}
      <a
        href={resolve(`/admin/send-emails?bookingId=${encodeURIComponent(booking.documentId)}`)}
        class="mt-1 inline-block text-sm text-blue-700 underline hover:text-blue-900"
        >Bestätigung vorbereiten</a
      >
    {/if}
    {#if original && confirmation?.assigned_time_slot_overwrite && Date.parse(confirmation.assigned_time_slot_overwrite) !== Date.parse(original.start)}
      <p class="mt-1 text-sm" data-testid="original-slot-reference">
        {`Ursprünglicher Zeitslot: ${formatPlanningSlot(original, timeZone)}`}
      </p>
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
              Keine Zeitfenster gewählt
            {/each}
          </dd>
        </div>
        {@render detailField('Kontakt', getBookingName(booking))}
        {@render detailField('E-Mail', booking.contact_person?.email)}
        {@render detailField('Telefon', booking.contact_person?.phone_number)}
        {@render detailField('Adresse', formatBookingAddress(booking.location))}
        {@render detailField('Geschenkablage', booking.present_location)}
        <div>
          <dt class="font-semibold">Bestätigungshinweis</dt>
          <dd class="wrap-anywhere whitespace-pre-wrap">
            {formatConfirmationHint(confirmation?.additional_hint_text)}
          </dd>
        </div>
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
        <p class="text-sm text-gray-700">Keine Kinder angegeben</p>
      {/each}
      <dl class="mt-4 text-sm break-words text-gray-700">
        {@render detailField('Weitere Hinweise', booking.additional_notes)}
      </dl>
    </div>
  {/if}
  <div class="mt-6 flex flex-wrap gap-2">
    <button
      type="button"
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
