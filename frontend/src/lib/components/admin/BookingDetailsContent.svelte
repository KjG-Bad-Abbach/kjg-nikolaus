<script lang="ts">
  import type { Snippet } from 'svelte';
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
  import { trim } from '$lib/utils/string';

  interface Props {
    booking: AdminBooking | undefined;
    bookings: AdminBooking[];
    titleId: string;
    onClose: () => void;
    controls?: Snippet<[booking: AdminBooking, timeZone: string]>;
  }

  let { booking, bookings, titleId, onClose, controls }: Props = $props();
</script>

{#snippet detailField(label: string, value: string | undefined)}
  <div>
    <dt class="font-semibold">{label}</dt>
    <dd class="whitespace-pre-line">{trim(value) || 'Nicht angegeben'}</dd>
  </div>
{/snippet}

<section
  class="max-h-[90dvh] w-full max-w-xl min-w-0 overflow-y-auto rounded-lg bg-white p-6 break-words shadow-xl"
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
        {`· Team: ${confirmation.assigned_team.name} (${confirmation.assigned_team.date})`}
      {/if}
    </p>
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
    {@render controls?.(booking, timeZone)}
    <dl class="mt-4 space-y-3 text-sm break-words text-gray-700">
      <div>
        <dt class="font-semibold">Gewählte Zeitfenster</dt>
        <dd>
          {#each booking.time_slots as slot (slot.documentId)}
            <p>
              {new Date(slot.start).toLocaleString('de-DE')} – {new Date(
                slot.end,
              ).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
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
    </dl>
    <h3 class="mt-4 font-semibold text-gray-900">Kinder</h3>
    {#each booking.children as child, index (index)}
      <dl class="mt-2 space-y-1 border-l-2 border-gray-200 pl-3 text-sm break-words text-gray-700">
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
  {/if}
  <button
    type="button"
    class="mt-6 rounded-lg border border-gray-300 px-4 py-2 text-gray-700 hover:bg-gray-50"
    onclick={onClose}
  >
    Schließen
  </button>
</section>
