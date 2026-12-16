<script lang="ts">
  import type { AdminBooking } from '$lib/types/admin';
  import type { EmailSendResult } from '$lib/stores/emailSelectionStore.svelte';

  interface Props {
    results: Map<string, EmailSendResult>;
    selectedBookings: AdminBooking[];
    isBusy: boolean;
    onCheckSentStatus: () => void;
    onResendUnresolved: () => void;
    onRetry?: (bookingIds: string[]) => void;
  }

  let { results, selectedBookings, isBusy, onCheckSentStatus, onResendUnresolved, onRetry }: Props =
    $props();

  let certainResults = $derived(
    Array.from(results.entries()).filter(([, result]) => !result.deliveryUncertain),
  );
  let successCount = $derived(certainResults.filter(([, result]) => result.success).length);
  let failedBookingIds = $derived(
    certainResults.filter(([, result]) => !result.success).map(([bookingId]) => bookingId),
  );
  let failureCount = $derived(failedBookingIds.length);
  let uncertainCount = $derived(results.size - certainResults.length);

  function getResultForBooking(bookingId: string): EmailSendResult | undefined {
    return results.get(bookingId);
  }
</script>

<div class="rounded-lg border border-gray-200 bg-white p-4">
  <h3 class="mb-4 text-lg font-semibold text-gray-900">Versand-Ergebnisse</h3>

  {#if results.size === 0}
    <div class="py-8 text-center text-gray-500">Keine Ergebnisse vorhanden</div>
  {:else}
    <!-- Summary cards -->
    <div class="mb-6 grid grid-cols-2 gap-3">
      <!-- Success card -->
      <div class="rounded-lg border border-green-200 bg-green-50 p-4">
        <div class="text-2xl font-bold text-green-600">{successCount}</div>
        <div class="text-sm text-green-700">Erfolgreich versendet</div>
      </div>

      <!-- Failure card -->
      <div
        class="p-4 {failureCount > 0
          ? 'border border-red-200 bg-red-50'
          : 'border border-gray-200 bg-gray-50'} rounded-lg"
      >
        <div class="text-2xl font-bold {failureCount > 0 ? 'text-red-600' : 'text-gray-600'}">
          {failureCount}
        </div>
        <div class="text-sm {failureCount > 0 ? 'text-red-700' : 'text-gray-700'}">
          Fehler beim Versand
        </div>
      </div>

      {#if uncertainCount > 0}
        <div class="rounded-lg border border-amber-200 bg-amber-50 p-4">
          <div class="text-2xl font-bold text-amber-600">{uncertainCount}</div>
          <div class="text-sm text-amber-700">Zustellung ungewiss</div>
        </div>
      {/if}
    </div>

    <!-- Results list -->
    <!-- Scrollbar styling for results list -->
    <div class="admin-scrollbar max-h-96 space-y-2 overflow-y-auto">
      {#each selectedBookings as booking (booking.documentId)}
        {@const result = getResultForBooking(booking.documentId)}

        {#if result}
          <div
            class="flex items-start gap-3 rounded-lg border p-3 {result.deliveryUncertain
              ? 'border-amber-200 bg-amber-50'
              : result.success
                ? 'border-green-200 bg-green-50'
                : 'border-red-200 bg-red-50'}"
          >
            <!-- Icon -->
            <div class="mt-0.5 shrink-0">
              {#if result.deliveryUncertain}
                <div
                  class="flex h-5 w-5 items-center justify-center rounded-full bg-amber-600 text-xs font-bold text-white"
                  aria-hidden="true"
                >
                  ?
                </div>
              {:else if result.success}
                <div class="flex h-5 w-5 items-center justify-center rounded-full bg-green-600">
                  <svg class="h-3 w-3 text-white" fill="currentColor" viewBox="0 0 20 20">
                    <path
                      fill-rule="evenodd"
                      d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                      clip-rule="evenodd"
                    />
                  </svg>
                </div>
              {:else}
                <div class="flex h-5 w-5 items-center justify-center rounded-full bg-red-600">
                  <svg class="h-3 w-3 text-white" fill="currentColor" viewBox="0 0 20 20">
                    <path
                      fill-rule="evenodd"
                      d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                      clip-rule="evenodd"
                    />
                  </svg>
                </div>
              {/if}
            </div>

            <!-- Content -->
            <div class="min-w-0 flex-1">
              <div
                class="font-medium {result.deliveryUncertain
                  ? 'text-amber-900'
                  : result.success
                    ? 'text-green-900'
                    : 'text-red-900'}"
              >
                {booking.contact_person.first_name}
                {booking.contact_person.last_name}
              </div>
              <div
                class="text-sm {result.deliveryUncertain
                  ? 'text-amber-700'
                  : result.success
                    ? 'text-green-700'
                    : 'text-red-700'}"
              >
                {booking.contact_person.email}
              </div>
              {#if result.deliveryUncertain}
                <div class="mt-1 text-xs text-amber-700">Zustellung ungewiss</div>
              {/if}
              {#if result.error}
                <div
                  class="text-xs {result.deliveryUncertain
                    ? 'text-amber-600'
                    : result.success
                      ? 'text-green-600'
                      : 'text-red-600'} mt-1 font-mono"
                >
                  {result.success ? result.error : `Fehler: ${result.error}`}
                </div>
              {:else if result.success}
                <div class="mt-1 text-xs text-green-600">E-Mail versendet</div>
              {/if}
            </div>
          </div>
        {/if}
      {/each}
    </div>

    {#if uncertainCount > 0}
      <div class="mt-6 space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
        <button
          type="button"
          onclick={onCheckSentStatus}
          disabled={isBusy}
          class="w-full rounded-lg bg-gray-200 px-4 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-300 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Versandstatus prüfen
        </button>
        <button
          type="button"
          onclick={onResendUnresolved}
          disabled={isBusy}
          class="w-full rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {`Ungeklärte E-Mails erneut versenden (${uncertainCount})`}
        </button>
      </div>
    {/if}

    <!-- Retry button -->
    {#if failureCount > 0 && onRetry}
      <div class="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4">
        <p class="mb-3 text-sm text-amber-800">
          {`${failureCount} ${
            failureCount === 1
              ? 'E-Mail konnte nicht versendet werden'
              : 'E-Mails konnten nicht versendet werden'
          } . Du kannst es erneut versuchen.`}
        </p>
        <button
          type="button"
          onclick={() => onRetry!(failedBookingIds)}
          disabled={isBusy}
          class="w-full rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {`Fehlgeschlagene E-Mails erneut versenden (${failureCount})`}
        </button>
      </div>
    {/if}
  {/if}
</div>
