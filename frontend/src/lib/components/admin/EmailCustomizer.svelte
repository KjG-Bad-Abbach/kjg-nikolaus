<script module lang="ts">
  import type { BookingCustomization } from '$lib/stores/emailSelectionStore.svelte';

  export type CustomizationInputs = Partial<Record<keyof BookingCustomization, string>>;
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import { SvelteDate, SvelteMap } from 'svelte/reactivity';
  import { isAppointmentTimestamp } from '@kjg/booking-completion/appointment';
  import type { AdminBooking } from '$lib/types/admin';
  import { getBookingName } from '$lib/utils/bookingName';
  import { formatPlanningSlot, isSameLocalMinute } from '$lib/utils/bookingPlanning';
  import type { CustomizationFieldEdits } from '$lib/utils/customizationDrafts';

  interface Props {
    selectedBookings: AdminBooking[];
    customizations: Map<string, BookingCustomization>;
    inputs: Map<string, CustomizationInputs>;
    failedFields: Map<string, CustomizationFieldEdits>;
    canEdit: (bookingId: string, field: keyof BookingCustomization) => boolean;
    onInput: (
      bookingId: string,
      field: keyof BookingCustomization,
      value: string | undefined,
    ) => void;
    onRetry: (bookingId: string, field: keyof BookingCustomization) => void;
    onRestore: (bookingId: string, field: keyof BookingCustomization) => void;
    onCustomizationChange: (
      bookingId: string,
      field: keyof BookingCustomization,
      value: string | null,
    ) => void;
  }

  let {
    selectedBookings,
    customizations,
    inputs,
    failedFields,
    canEdit,
    onInput,
    onRetry,
    onRestore,
    onCustomizationChange,
  }: Props = $props();

  const instanceId = $props.id();

  // SSR cannot know the browser's zone; wait for mounting instead of guessing.
  let timeZone = $state<string | undefined>();
  const inputErrors = new SvelteMap<string, string>();
  onMount(() => {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });

  function getCustomizationValue(
    booking: AdminBooking,
    field: keyof BookingCustomization,
  ): string | null {
    const value = customizations.get(booking.documentId)?.[field];
    return value !== undefined ? value : (booking.confirmation?.[field] ?? null);
  }

  function appointmentError(booking: AdminBooking): string | undefined {
    const override = getCustomizationValue(booking, 'assigned_time_slot_overwrite');
    const timestamp = override ?? booking.confirmation?.assigned_time_slot?.start;
    if (timestamp !== undefined && !isAppointmentTimestamp(timestamp)) {
      return 'Der gespeicherte Termin ist ungültig. Wähle Datum und Uhrzeit neu oder leere das Feld, um den zugewiesenen Zeitslot zu verwenden.';
    }
    return inputErrors.get(booking.documentId);
  }

  function localAppointmentValue(booking: AdminBooking): string {
    if (!timeZone) return '';
    const timestamp =
      getCustomizationValue(booking, 'assigned_time_slot_overwrite') ??
      booking.confirmation?.assigned_time_slot?.start;
    if (!isAppointmentTimestamp(timestamp)) return '';
    const date = new Date(timestamp);
    const pad = (value: number): string => String(value).padStart(2, '0');
    const calendarDate = `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const clockTime = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return `${calendarDate}T${clockTime}`;
  }

  function appointmentCustomizationValue(
    booking: AdminBooking,
    target: HTMLInputElement,
  ): string | null | undefined {
    const date = target.value ? new SvelteDate(target.value) : null;
    date?.setSeconds(0, 0);
    const timestamp = date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
    if (!target.validity.valid || (date && !isAppointmentTimestamp(timestamp))) {
      inputErrors.set(
        booking.documentId,
        'Gib ein gültiges Datum und eine gültige Uhrzeit ein oder leere das Feld vollständig.',
      );
      return undefined;
    }
    inputErrors.delete(booking.documentId);
    const original = booking.confirmation?.assigned_time_slot?.start;
    return date && isAppointmentTimestamp(original) && isSameLocalMinute(date, new Date(original))
      ? null
      : timestamp;
  }

  async function completeCustomization(
    booking: AdminBooking,
    target: HTMLInputElement | HTMLTextAreaElement,
  ): Promise<void> {
    // Native removal can blur a still-connected control before teardown.
    await Promise.resolve();
    if (!target.isConnected) return;
    const field =
      target instanceof HTMLInputElement ? 'assigned_time_slot_overwrite' : 'additional_hint_text';
    if (!canEdit(booking.documentId, field)) return;
    if (inputs.get(booking.documentId)?.[field] === undefined) return;
    const value =
      target instanceof HTMLInputElement
        ? appointmentCustomizationValue(booking, target)
        : target.value;
    if (value === undefined) return;
    onCustomizationChange(booking.documentId, field, value);
    onInput(booking.documentId, field, undefined);
    // Keep unapproved input out of the controlled display as well as the autosave queue.
    target.value =
      field === 'assigned_time_slot_overwrite'
        ? localAppointmentValue(booking)
        : (getCustomizationValue(booking, field) ?? '');
  }

  function formatTimeSlot(booking: AdminBooking): string {
    if (!booking.confirmation?.assigned_time_slot) {
      return 'Kein Zeitslot zugewiesen';
    }
    if (!timeZone) return '';
    return formatPlanningSlot(booking.confirmation.assigned_time_slot, timeZone);
  }
</script>

{#snippet fieldActions(bookingId: string, field: keyof BookingCustomization)}
  {@const failed = failedFields.get(bookingId)?.[field]}
  {@const unfinished = inputs.get(bookingId)?.[field] !== undefined}
  {#if failed || unfinished || customizations.get(bookingId)?.[field] !== undefined}
    <p class="mt-1 text-sm text-amber-800">Nicht gespeichert</p>
    {#if failed}
      <button type="button" onclick={() => onRetry(bookingId, field)}>Erneut versuchen</button>
    {/if}
    {#if failed || unfinished}
      <button
        type="button"
        class="cursor-pointer text-xs text-blue-700 underline hover:text-blue-900"
        onpointerdown={(event) => {
          // Restoring must not complete the focused input through blur before the click.
          event.preventDefault();
        }}
        onclick={() => {
          inputErrors.delete(bookingId);
          onRestore(bookingId, field);
        }}>Gespeicherten Wert wiederherstellen</button
      >
    {/if}
  {/if}
{/snippet}

<div class="rounded-lg border border-gray-200 bg-gray-50 p-4">
  <h3 class="mb-4 text-lg font-semibold text-gray-900">Anpassungen pro Buchung</h3>

  {#if selectedBookings.length === 0}
    <div data-testid="empty-state" class="py-8 text-center text-gray-500">
      Wähle zuerst Buchungen aus, um sie anzupassen
    </div>
  {:else}
    <!-- Scrollbar styling for customization list -->
    <div
      data-testid="bookings-scroll-container"
      class="admin-scrollbar max-h-96 space-y-6 overflow-y-auto pr-2"
    >
      {#each selectedBookings as booking (booking.documentId)}
        {@const overwriteHelperId = `${instanceId}-overwrite-helper-${booking.documentId}`}
        {@const hasAssignedSlot = !!booking.confirmation?.assigned_time_slot}
        <div
          data-testid={'booking-card-' + booking.documentId}
          class="rounded-lg border bg-white p-4 shadow-sm"
        >
          <!-- Booking header -->
          <div class="mb-3">
            <div
              data-testid={'booking-name-' + booking.documentId}
              class="font-semibold text-gray-900"
            >
              {getBookingName(booking)}
            </div>
            <div data-testid={'booking-email-' + booking.documentId} class="text-sm text-gray-600">
              {booking.contact_person.email}
            </div>
            <div
              data-testid={'booking-timeslot-' + booking.documentId}
              class="mt-1 text-xs text-gray-500"
            >
              Zugewiesener Zeitslot: {formatTimeSlot(booking)}
            </div>
          </div>

          <!-- Customization fields -->
          <div class="space-y-3">
            <!-- Time slot overwrite -->
            <div>
              <label
                for={'overwrite-' + booking.documentId}
                class="mb-1 block text-sm font-medium text-gray-700"
              >
                Termin überschreiben (optional)
              </label>
              <input
                id={'overwrite-' + booking.documentId}
                data-testid={'timeslot-overwrite-input-' + booking.documentId}
                type="datetime-local"
                step="60"
                aria-describedby={overwriteHelperId}
                disabled={!hasAssignedSlot ||
                  !canEdit(booking.documentId, 'assigned_time_slot_overwrite')}
                value={inputs.get(booking.documentId)?.assigned_time_slot_overwrite ??
                  localAppointmentValue(booking)}
                oninput={(e) =>
                  onInput(
                    booking.documentId,
                    'assigned_time_slot_overwrite',
                    e.currentTarget.value,
                  )}
                onchange={(e) => completeCustomization(booking, e.currentTarget)}
                onblur={(e) => completeCustomization(booking, e.currentTarget)}
                aria-invalid={!!appointmentError(booking)}
                class="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
              />
              {@render fieldActions(booking.documentId, 'assigned_time_slot_overwrite')}
              {#if appointmentError(booking)}
                <p role="alert" class="mt-1 text-sm text-red-800">{appointmentError(booking)}</p>
              {/if}
              <p
                id={overwriteHelperId}
                data-testid="timeslot-overwrite-helper"
                class="mt-1 text-xs text-gray-500"
              >
                {#if hasAssignedSlot}
                  Ohne abweichenden Termin gilt der zugewiesene Zeitslot.
                {:else}
                  Bitte zuerst auf der Seite „Zeitslot-Zuweisung“ einen Zeitslot zuweisen. Erst
                  danach kann der Termin hier überschrieben werden.
                {/if}
              </p>
            </div>

            <!-- Additional hint -->
            <div>
              <label
                for={'hint-' + booking.documentId}
                class="mb-1 block text-sm font-medium text-gray-700"
              >
                Nachricht an die Familie (optional)
              </label>
              <textarea
                id={'hint-' + booking.documentId}
                data-testid={'additional-hint-textarea-' + booking.documentId}
                disabled={!canEdit(booking.documentId, 'additional_hint_text')}
                value={inputs.get(booking.documentId)?.additional_hint_text ??
                  getCustomizationValue(booking, 'additional_hint_text') ??
                  ''}
                oninput={(e) =>
                  onInput(booking.documentId, 'additional_hint_text', e.currentTarget.value)}
                onchange={(e) => completeCustomization(booking, e.currentTarget)}
                onblur={(e) => completeCustomization(booking, e.currentTarget)}
                placeholder="z. B. Bitte halten Sie die Geschenke vor unserem Besuch bereit."
                rows="3"
                class="w-full resize-none rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
              ></textarea>
              {@render fieldActions(booking.documentId, 'additional_hint_text')}
            </div>
          </div>
        </div>
      {/each}
    </div>
  {/if}
</div>
