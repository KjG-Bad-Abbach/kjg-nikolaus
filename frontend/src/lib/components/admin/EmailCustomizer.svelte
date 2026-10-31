<script lang="ts">
  import { onMount } from 'svelte';
  import type { AdminBooking } from '$lib/types/admin';
  import type { BookingCustomization } from '$lib/stores/emailSelectionStore.svelte';
  import { getBookingName } from '$lib/utils/bookingName';

  interface Props {
    selectedBookings: AdminBooking[];
    customizations: Map<string, BookingCustomization>;
    canEdit: (bookingId: string) => boolean;
    onCustomizationChange: (
      bookingId: string,
      field: keyof BookingCustomization,
      value: string,
    ) => boolean;
  }

  let { selectedBookings, customizations, canEdit, onCustomizationChange }: Props = $props();

  // SSR cannot know the browser's zone; wait for mounting instead of guessing.
  let timeZone = $state<string | undefined>();
  onMount(() => {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });

  function getCustomizationValue(booking: AdminBooking, field: keyof BookingCustomization): string {
    const customization = customizations.get(booking.documentId);
    return customization?.[field] ?? booking.confirmation?.[field] ?? '';
  }

  function changeValue(
    booking: AdminBooking,
    field: keyof BookingCustomization,
    target: HTMLInputElement | HTMLTextAreaElement,
  ): void {
    if (!onCustomizationChange(booking.documentId, field, target.value)) {
      // Keep unapproved input out of the controlled display as well as the autosave queue.
      target.value = getCustomizationValue(booking, field);
    }
  }

  function formatTimeSlot(booking: AdminBooking): string {
    if (!booking.confirmation?.assigned_time_slot) {
      return 'Kein Zeitslot zugewiesen';
    }
    if (!timeZone) return '';
    return new Date(booking.confirmation.assigned_time_slot.start).toLocaleString('de-DE', {
      timeZone,
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
</script>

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
              Standard-Zeitslot: {formatTimeSlot(booking)}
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
                Zeitslot-Text überschreiben (optional)
              </label>
              <input
                id={'overwrite-' + booking.documentId}
                data-testid={'timeslot-overwrite-input-' + booking.documentId}
                type="text"
                disabled={!canEdit(booking.documentId)}
                value={getCustomizationValue(booking, 'assigned_time_slot_overwrite')}
                oninput={(e) =>
                  changeValue(booking, 'assigned_time_slot_overwrite', e.currentTarget)}
                placeholder="z.B. Freitag, 5. Dezember um 19:30 Uhr"
                class="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
              />
              <p data-testid="timeslot-overwrite-helper" class="mt-1 text-xs text-gray-500">
                Falls leer, wird der Standard-Zeitslot verwendet
              </p>
            </div>

            <!-- Additional hint -->
            <div>
              <label
                for={'hint-' + booking.documentId}
                class="mb-1 block text-sm font-medium text-gray-700"
              >
                Zusätzlicher Hinweis (optional)
              </label>
              <textarea
                id={'hint-' + booking.documentId}
                data-testid={'additional-hint-textarea-' + booking.documentId}
                disabled={!canEdit(booking.documentId)}
                value={getCustomizationValue(booking, 'additional_hint_text')}
                oninput={(e) => changeValue(booking, 'additional_hint_text', e.currentTarget)}
                placeholder="z.B. Bitte Glocke läuten oder besondere Anweisungen"
                rows="3"
                class="w-full resize-none rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
              ></textarea>
              <p data-testid="additional-hint-helper" class="mt-1 text-xs text-gray-500">
                Zeilenumbrüche werden in der E-Mail als &lt;br /&gt; dargestellt
              </p>
            </div>
          </div>
        </div>
      {/each}
    </div>
  {/if}
</div>
