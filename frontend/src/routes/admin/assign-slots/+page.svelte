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
  assignmentStore.initializeAssignments(
    new SvelteMap(
      bookings.flatMap((booking) => {
        const slotId = booking.confirmation?.assigned_time_slot?.documentId;
        return slotId ? [[booking.documentId, slotId] as const] : [];
      }),
    ),
  );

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

    // Check if confirmation has been sent
    if (needsConfirmationWarning(booking)) {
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
    const { bookingId } = confirmDialogState;
    const booking = bookings.find((booking) => booking.documentId === bookingId);
    if (!booking) return '';

    const name = getBookingName(booking);
    const email = booking.contact_person.email || 'Keine E-Mail';

    return `Diese Buchung hat bereits eine Bestätigungs-E-Mail erhalten.\n\nName: ${name}\nE-Mail: ${email}\n\nWenn die Änderung erfolgreich gespeichert wird, wird das Kennzeichen confirmation_sent zurückgesetzt und die Familie muss gegebenenfalls eine neue Bestätigungs-E-Mail erhalten.\n\nMöchtest du fortfahren?`;
  }

  async function retry(): Promise<void> {
    try {
      await autoSave.flush(null);
    } catch {
      // The save handler retains actionable per-booking feedback and scheduler dirty work.
    }
  }
</script>

<svelte:head>
  <title>Zeitslot-Zuweisung - Admin</title>
</svelte:head>

<div class="container mx-auto px-4 py-8">
  <div class="mb-6">
    <h1 class="text-3xl font-bold text-gray-900">Zeitslot-Zuweisung</h1>
    {#if maxBookings !== undefined}
      <p class="mt-2 text-gray-600">
        Weise jeder Buchung einen endgültigen Zeitslot zu. Maximal {maxBookings} Buchungen pro Zeitslot.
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
        onAssign={handleAssign}
      />
    </DeadlineGate>
  {/if}
</div>

<ConfirmDialog
  open={confirmDialogState.open}
  title="Bestätigung erforderlich"
  message={getConfirmMessage()}
  confirmText="Ja, fortfahren"
  cancelText="Abbrechen"
  onConfirm={handleConfirmProceed}
  onCancel={handleConfirmCancel}
/>
