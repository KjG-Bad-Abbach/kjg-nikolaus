<script lang="ts">
  /**
   * Time Slot Assignment Page
   * Interactive grid for assigning bookings to final time slots
   */

  import { onMount, onDestroy, untrack } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import { deserialize } from '$app/forms';
  import { beforeNavigate } from '$app/navigation';
  import { createAssignmentStore } from '$lib/stores/assignmentStore.svelte';
  import { canAdminAssignSlots } from '$lib/stores/derivedBookingStores.svelte';
  import { createAutoSave } from '$lib/utils/autoSave.svelte';
  import { useAdminDeadlineClock } from '$lib/utils/adminDeadlineClock.svelte';
  import { registerBeforeUnload } from '$lib/utils/beforeUnloadWarning.svelte';
  import { useAdminPendingWork } from '$lib/utils/adminPendingWork';
  import { needsConfirmationWarning } from '$lib/utils/confirmationWarning.svelte';
  import { getBookingName } from '$lib/utils/bookingName';
  import {
    formatBookingAddress,
    formatPlanningSlot,
    getSavedSlotAssignments,
    isOutsidePreferences,
  } from '$lib/utils/bookingPlanning';
  import { trim } from '$lib/utils/string';
  import TimeSlotGrid from '$lib/components/admin/TimeSlotGrid.svelte';
  import AutoSaveIndicator from '$lib/components/admin/AutoSaveIndicator.svelte';
  import DeadlineGate from '$lib/components/admin/DeadlineGate.svelte';
  import ConfirmDialog from '$lib/components/admin/ConfirmDialog.svelte';
  import type { AdminBooking } from '$lib/types/admin';
  import type { PageData } from './$types';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const assignmentStore = createAssignmentStore();
  const bookings = $state<AdminBooking[]>(untrack(() => structuredClone(data.bookings)));
  const maxBookings = $derived(data.config?.max_time_slots);
  const clock = useAdminDeadlineClock();
  const canEdit = $derived(
    canAdminAssignSlots(data.config?.route_planning_deadline, clock.timestamp_ms),
  );
  const loadingBookings = new SvelteSet<string>();
  const errors = new SvelteMap<string, string>();
  const error = $derived([...errors.values()].join(' ') || null);

  // State
  let showSaveSuccess = $state(false);
  let detailsBookingId = $state<string | null>(null);
  const detailsBooking = $derived(
    bookings.find((booking) => booking.documentId === detailsBookingId),
  );
  let confirmDialogState = $state<{
    open: boolean;
    bookingId: string | null;
    timeSlotId: string | null;
  }>({
    open: false,
    bookingId: null,
    timeSlotId: null,
  });

  // Initialize assignments from existing request data, including distinct numeric/document IDs.
  assignmentStore.initializeAssignments(new SvelteMap(getSavedSlotAssignments(bookings)));

  const saveError =
    'Die Zuweisung konnte nicht gespeichert werden. Prüfe deine Verbindung und versuche es erneut.';

  // Show success briefly; the effect also disposes its timer when the instance unmounts.
  $effect(() => {
    if (!showSaveSuccess) return;
    const successDuration_ms = 2000;
    const timer = setTimeout(() => {
      showSaveSuccess = false;
    }, successDuration_ms);
    return () => clearTimeout(timer);
  });

  // Create auto-save handler
  const autoSave = createAutoSave(async (bookingId: string, timeSlotId: string | null) => {
    loadingBookings.add(bookingId);
    errors.delete(bookingId);
    showSaveSuccess = false;
    let message = saveError;
    try {
      const body = new FormData();
      body.set('bookingId', bookingId);
      body.set('timeSlotId', timeSlotId ?? '');
      const response = await fetch('?/saveAssignment', { method: 'POST', body });
      const result = deserialize<
        {
          assignment: {
            documentId: string;
            bookingId: string;
            timeSlotId: string | null;
            confirmationSent: boolean;
          };
        },
        { error: string }
      >(await response.text());
      if (result.type !== 'success') {
        if (result.type === 'failure') message = result.data!.error;
        throw new Error(message);
      }
      const saved = result.data!.assignment;
      const booking = bookings.find((booking) => booking.documentId === saved.bookingId)!;
      // Saved metadata is authoritative, but the scheduler alone acknowledges edit identities.
      booking.confirmation = {
        ...booking.confirmation,
        id: saved.documentId,
        documentId: saved.documentId,
        confirmation_sent: saved.confirmationSent,
      };

      // Show success indicator briefly
      showSaveSuccess = true;
    } catch (cause) {
      errors.set(bookingId, message);
      throw cause;
    } finally {
      loadingBookings.delete(bookingId);
    }
  }, 2000);

  const hasPending = $derived(autoSave.hasPending());
  const unregisterPendingWork = useAdminPendingWork().register(() => autoSave.hasPending());

  beforeNavigate((navigation) => {
    // Full-document exits retain the existing beforeunload warning; reused pages keep their work.
    if (
      navigation.willUnload ||
      navigation.to?.route.id === navigation.from?.route.id ||
      !autoSave.hasPending()
    )
      return;
    if (
      !window.confirm(
        'Nicht gespeicherte Zuweisungsänderungen können verloren gehen. Möchtest du diese Seite verlassen? Ausstehende Speichervorgänge können noch beginnen oder abgeschlossen werden, bevor der Seitenwechsel abgeschlossen ist.',
      )
    )
      navigation.cancel();
  });

  onMount(() => {
    // Register beforeunload warning
    return registerBeforeUnload(() => autoSave.hasPending());
  });

  onDestroy(() => {
    unregisterPendingWork();
    // Cleanup
    autoSave.cancel();
  });

  // Handle assignment changes
  function handleAssign(bookingId: string, timeSlotId: string | null): void {
    if (!canEdit) return;
    const booking = bookings.find((booking) => booking.documentId === bookingId)!;

    // Check if confirmation has been sent or the selected slot needs exception approval
    if (needsConfirmationWarning(booking) || isOutsidePreferences(booking, timeSlotId)) {
      // Show confirmation dialog
      confirmDialogState = {
        open: true,
        bookingId,
        timeSlotId,
      };
      return;
    }

    // Proceed with assignment
    proceedWithAssignment(bookingId, timeSlotId);
  }

  function proceedWithAssignment(bookingId: string, timeSlotId: string | null): void {
    showSaveSuccess = false;
    if (timeSlotId) {
      assignmentStore.assignBookingToSlot(bookingId, timeSlotId);
    } else {
      assignmentStore.unassignBooking(bookingId);
    }

    // Trigger auto-save
    autoSave.debouncedSave(bookingId, timeSlotId);
  }

  function handleConfirmProceed(): void {
    const { bookingId, timeSlotId } = confirmDialogState;
    if (bookingId && canEdit) {
      // Approval stages the edit; only a successful atomic write resets the sent flag.
      proceedWithAssignment(bookingId, timeSlotId);
    }
    handleConfirmCancel();
  }

  function handleConfirmCancel(): void {
    confirmDialogState = { open: false, bookingId: null, timeSlotId: null };
  }

  // Get confirmation dialog message
  function getConfirmMessage(): string {
    const { bookingId, timeSlotId } = confirmDialogState;
    const booking = bookings.find((booking) => booking.documentId === bookingId);
    if (!booking) return '';

    const name = getBookingName(booking);
    const email = booking.contact_person.email || 'Keine E-Mail';

    const warnings: string[] = [];
    if (isOutsidePreferences(booking, timeSlotId)) {
      const slot = data.timeSlots.find((slot) => slot.documentId === timeSlotId)!;
      warnings.push(
        `Der Zeitslot ${formatPlanningSlot(slot, new Intl.DateTimeFormat().resolvedOptions().timeZone)} liegt außerhalb der gewählten Wunschzeiten. Möchtest du diese Ausnahme zuweisen?`,
      );
    }
    if (needsConfirmationWarning(booking)) {
      warnings.push(
        'Diese Buchung hat bereits eine Bestätigungs-E-Mail erhalten.\n\nWenn die Änderung erfolgreich gespeichert wird, wird das Kennzeichen confirmation_sent zurückgesetzt und die Familie muss gegebenenfalls eine neue Bestätigungs-E-Mail erhalten.',
      );
    }
    return `Name: ${name}\nE-Mail: ${email}\n\n${warnings.join('\n\n')}\n\nMöchtest du fortfahren?`;
  }

  async function retry(): Promise<void> {
    try {
      await autoSave.flush(null);
    } catch {
      // The save handler retains actionable per-booking feedback and scheduler dirty work.
    }
  }

  function closeDetails(): void {
    detailsBookingId = null;
  }
</script>

{#snippet detailField(label: string, value: string | undefined)}
  <div>
    <dt class="font-semibold">{label}</dt>
    <dd class="whitespace-pre-line">{trim(value) || 'Nicht angegeben'}</dd>
  </div>
{/snippet}

<svelte:head>
  <title>Zeitslot-Zuweisung - Admin</title>
</svelte:head>

<div class="container mx-auto px-4 py-8">
  <div class="mb-6">
    <h1 class="text-3xl font-bold text-gray-900">Zeitslot-Zuweisung</h1>
    {#if maxBookings !== undefined}
      <p class="mt-2 text-gray-600">
        Weise Buchungen mit Wunschzeiten einen endgültigen Zeitslot zu. Buchungen ohne Wunschzeit
        sind optional. Maximal {maxBookings} Buchungen pro Zeitslot.
      </p>
    {/if}
  </div>

  {#if data.error}
    <div class="mb-6 rounded-lg border-2 border-red-300 bg-red-50 p-4">
      <p class="text-red-800">{data.error}</p>
    </div>
  {/if}

  <div class="mb-4 flex items-center justify-between">
    <div>
      {#if canEdit}
        <span class="rounded-full bg-green-100 px-3 py-1 text-sm text-green-800">
          Bearbeitung aktiviert
        </span>
      {:else}
        <span class="rounded-full bg-yellow-100 px-3 py-1 text-sm text-yellow-800">
          Nur Ansicht
        </span>
      {/if}
    </div>

    <AutoSaveIndicator
      loading={loadingBookings.size > 0}
      {error}
      success={showSaveSuccess && !hasPending}
    />
    {#if error && hasPending}
      <button type="button" onclick={retry} disabled={loadingBookings.size > 0}>
        Erneut versuchen
      </button>
    {/if}
  </div>

  {#if maxBookings !== undefined && !data.bookingsError && !data.error}
    <DeadlineGate {canEdit} deadlineDate={data.config?.route_planning_deadline}>
      <TimeSlotGrid
        timeSlots={data.timeSlots}
        {bookings}
        assignments={$assignmentStore.assignments}
        {loadingBookings}
        {maxBookings}
        {canEdit}
        onAssign={handleAssign}
        onShowDetails={(bookingId) => (detailsBookingId = bookingId)}
      />
    </DeadlineGate>
  {/if}
</div>

<ConfirmDialog
  open={detailsBooking !== undefined}
  title="Buchungsdetails"
  message=""
  onConfirm={closeDetails}
  onCancel={closeDetails}
>
  {#snippet content(titleId)}
    <section
      class="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-lg bg-white p-6 shadow-xl"
      data-testid="booking-details"
    >
      {#if detailsBooking}
        <h2 id={titleId} class="mb-4 text-xl font-semibold text-gray-900">
          Buchungsdetails: {getBookingName(detailsBooking)}
        </h2>
        <dl class="space-y-3 text-sm break-words text-gray-700">
          <div>
            <dt class="font-semibold">Gewählte Zeitfenster</dt>
            <dd>
              {#each detailsBooking.time_slots ?? [] as slot (slot.documentId)}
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
          {@render detailField('Kontakt', getBookingName(detailsBooking))}
          {@render detailField('E-Mail', detailsBooking.contact_person?.email)}
          {@render detailField('Telefon', detailsBooking.contact_person?.phone_number)}
          {@render detailField('Adresse', formatBookingAddress(detailsBooking.location))}
          {@render detailField('Geschenkablage', detailsBooking.present_location)}
        </dl>
        <h3 class="mt-4 font-semibold text-gray-900">Kinder</h3>
        {#each detailsBooking.children ?? [] as child, index (index)}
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
          {@render detailField('Weitere Hinweise', detailsBooking.additional_notes)}
        </dl>
      {/if}
      <button
        type="button"
        class="mt-6 rounded-lg border border-gray-300 px-4 py-2 text-gray-700 hover:bg-gray-50"
        onclick={closeDetails}
      >
        Schließen
      </button>
    </section>
  {/snippet}
</ConfirmDialog>

<ConfirmDialog
  open={confirmDialogState.open}
  title="Bestätigung erforderlich"
  message={getConfirmMessage()}
  confirmText="Ja, fortfahren"
  cancelText="Abbrechen"
  onConfirm={handleConfirmProceed}
  onCancel={handleConfirmCancel}
/>
