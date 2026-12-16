<script module lang="ts">
  import type { BookingCustomization } from '$lib/stores/emailSelectionStore.svelte';

  export type EmailPreviewContent = {
    subject: string;
    html: string;
    text: string;
  };

  export type PreviewEmail = (
    bookingId: string,
    customization: BookingCustomization | undefined,
    timeZone: string,
    signal: AbortSignal,
  ) => Promise<EmailPreviewContent>;
</script>

<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { isAppointmentTimestamp } from '@kjg/booking-completion/appointment';
  import type { AdminBooking } from '$lib/types/admin';
  import { useEmailSelectionStore } from '$lib/stores/emailSelectionStore.svelte';
  import { getBookingName } from '$lib/utils/bookingName';
  import { formatPlanningSlot } from '$lib/utils/bookingPlanning';
  import { formatAdminDateTime } from '$lib/utils/dateFormat';
  import { isolateEmailHtml } from '$lib/utils/isolateEmailHtml';

  interface Props {
    selectedBookings: AdminBooking[];
    mailTimeZone: string;
    onPreviewEmail: PreviewEmail;
    onReviewedTimeZone: (timeZone: string | null) => void;
  }

  let { selectedBookings, mailTimeZone, onPreviewEmail, onReviewedTimeZone }: Props = $props();
  let browserTimeZone = $state<string | undefined>();
  onMount(() => {
    browserTimeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });
  const emailSelectionStore = useEmailSelectionStore();
  let selectionState = $derived($emailSelectionStore);
  let selectedBookingId = $state('');
  let selectedBookingForPreview = $derived(
    selectedBookings.find((booking) => booking.documentId === selectedBookingId) ??
      selectedBookings[0],
  );
  let customization = $derived(
    selectedBookingForPreview &&
      selectionState.customizations.get(selectedBookingForPreview.documentId),
  );
  const slotOverwrite = $derived(
    customization?.assigned_time_slot_overwrite !== undefined
      ? customization.assigned_time_slot_overwrite
      : selectedBookingForPreview?.confirmation?.assigned_time_slot_overwrite,
  );
  const isDirectVisit = $derived(
    !selectedBookingForPreview?.confirmation?.assigned_time_slot &&
      isAppointmentTimestamp(slotOverwrite),
  );
  const additionalHint = $derived(
    customization?.additional_hint_text ??
      selectedBookingForPreview?.confirmation?.additional_hint_text,
  );
  let refreshCount = $state(0);
  let previewRequest = $derived(
    selectedBookingForPreview
      ? {
          booking: selectedBookingForPreview,
          customization,
          slotOverwrite,
          timeZone: mailTimeZone,
          refreshCount,
        }
      : null,
  );
  let preview = $state.raw<
    | (EmailPreviewContent & {
        srcdoc: string;
        timeZone: string;
        request: NonNullable<typeof previewRequest>;
      })
    | null
  >(null);
  let displayedPreview = $derived(preview?.request === previewRequest ? preview : null);
  let isLoading = $state(false);
  let previewError = $state<string | null>(null);
  let disposed = false;

  $effect(() => {
    const request = previewRequest;
    preview = null;
    previewError = null;
    isLoading = !!request;
    onReviewedTimeZone(null);
    if (!request) return;

    let active = true;
    const controller = new AbortController();
    async function requestPreview(request: NonNullable<typeof previewRequest>): Promise<void> {
      try {
        if (request.slotOverwrite != null && !isAppointmentTimestamp(request.slotOverwrite))
          throw new Error(
            'Ungültiger Besuchstermin. Bitte unter Anpassungen neu auswählen oder löschen.',
          );
        const timeZone = request.timeZone;
        if (!timeZone)
          throw new Error('Die konfigurierte E-Mail-Zeitzone fehlt. Bitte lade die Seite neu.');
        const content = await onPreviewEmail(
          request.booking.documentId,
          request.customization,
          timeZone,
          controller.signal,
        );
        const srcdoc = isolateEmailHtml(content.html);
        if (!active) return;
        preview = {
          ...content,
          srcdoc,
          timeZone,
          request,
        };
      } catch (error) {
        if (!active) return;
        previewError =
          error instanceof Error ? error.message : 'Die Vorschau konnte nicht geladen werden.';
        isLoading = false;
      }
    }
    void requestPreview(request);
    return () => {
      active = false;
      controller.abort();
    };
  });

  onDestroy(() => {
    disposed = true;
  });

  function markReviewed(content: NonNullable<typeof preview>): void {
    if (disposed || displayedPreview !== content) return;
    isLoading = false;
    onReviewedTimeZone(content.timeZone);
  }

  function formatTimeSlot(booking: AdminBooking, timeZone: string): string {
    if (!booking.confirmation?.assigned_time_slot) {
      return 'Kein Zeitslot zugewiesen';
    }
    return formatPlanningSlot(booking.confirmation.assigned_time_slot, timeZone);
  }
</script>

<div class="rounded-lg border border-gray-200 bg-white p-4" data-testid="email-preview">
  <h3 class="mb-4 text-lg font-semibold text-gray-900">E-Mail-Vorschau</h3>
  <p class="mb-4 text-sm text-gray-600">
    Informative Vorschau: Beim Versand gelten die aktuell gespeicherten Buchungs-, Zeitslot-,
    Anpassungs- und Vorlagendaten (zuletzt gespeicherte Änderungen haben Vorrang).
  </p>

  {#if selectedBookings.length === 0}
    <div class="py-8 text-center text-gray-500">
      Wähle zuerst Buchungen aus, um eine Vorschau zu sehen
    </div>
  {:else}
    <!-- Booking selector for preview -->
    <div class="mb-4 rounded-lg bg-gray-50 p-3">
      <label for="preview-booking" class="mb-2 block text-sm font-medium text-gray-700">
        Vorschau für:
      </label>
      <select
        id="preview-booking"
        value={selectedBookingForPreview.documentId}
        onchange={(event) => {
          selectedBookingId = event.currentTarget.value;
        }}
        class="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
      >
        {#each selectedBookings as booking (booking.documentId)}
          <option value={booking.documentId}>
            {getBookingName(booking)}
          </option>
        {/each}
      </select>
    </div>
    <button
      type="button"
      onclick={() => {
        refreshCount += 1;
      }}
      class="mb-4 rounded bg-gray-200 px-3 py-2 text-sm text-gray-800"
    >
      Vorschau aktualisieren
    </button>
    {#if isLoading}
      <p role="status" class="mb-4 text-sm text-gray-600">Vorschau wird geladen...</p>
    {/if}
    {#if previewError}
      <p role="alert" class="mb-4 text-sm text-red-800">{previewError}</p>
    {/if}

    {#if displayedPreview}
      {@const content = displayedPreview}
      <!-- Subject line preview -->
      <div class="mb-4 rounded-lg border border-gray-200 bg-white p-3">
        <h4 class="mb-2 text-xs font-semibold tracking-wide text-gray-500 uppercase">Betreff</h4>
        <div class="font-medium break-words text-gray-900" data-testid="email-preview-subject">
          {content.subject}
        </div>
      </div>

      <!-- Body preview -->
      <div class="mb-4 rounded-lg border border-gray-200 bg-white p-3">
        <h4 class="mb-2 text-xs font-semibold tracking-wide text-gray-500 uppercase">Nachricht</h4>
        {#key content}
          <iframe
            title="HTML-E-Mail-Vorschau"
            sandbox=""
            referrerpolicy="no-referrer"
            srcdoc={content.srcdoc}
            onload={() => markReviewed(content)}
            class="h-96 w-full border-0"
            data-testid="email-preview-body"
          ></iframe>
        {/key}
        <h4 class="mt-4 mb-2 text-xs font-semibold tracking-wide text-gray-500 uppercase">
          Klartext
        </h4>
        <pre
          class="text-sm whitespace-pre-wrap text-gray-700"
          data-testid="email-preview-text">{content.text}</pre>
      </div>
    {/if}

    <!-- Booking details summary -->
    <div class="rounded-lg border border-blue-200 bg-blue-50 p-3">
      <h4 class="mb-2 text-sm font-semibold text-blue-900">Buchungsdetails</h4>
      <div class="space-y-1 text-sm text-blue-800" data-testid="email-preview-details">
        <div>
          <strong>Name:</strong>
          {getBookingName(selectedBookingForPreview)}
        </div>
        <div>
          <strong>E-Mail:</strong>
          {selectedBookingForPreview.contact_person.email}
        </div>
        <div>
          {#if isDirectVisit}
            <strong>Direkt geplanter Besuch:</strong>
            {browserTimeZone && slotOverwrite
              ? formatAdminDateTime(slotOverwrite, browserTimeZone)
              : ''}
          {:else}
            <strong>Zeitslot:</strong>
            {browserTimeZone ? formatTimeSlot(selectedBookingForPreview, browserTimeZone) : ''}
          {/if}
        </div>
        {#if selectedBookingForPreview.children && selectedBookingForPreview.children.length > 0}
          <div>
            <strong>Kinder ({selectedBookingForPreview.children.length}):</strong>
            {selectedBookingForPreview.children.map((c) => c.name).join(', ')}
          </div>
        {/if}
        {#if !isDirectVisit && slotOverwrite != null && displayedPreview && browserTimeZone}
          <div
            class="mt-2 rounded bg-amber-100 p-2 text-amber-700"
            data-testid="email-preview-slot-warning"
          >
            <strong>Zeitslot überschrieben:</strong>
            {formatAdminDateTime(slotOverwrite, browserTimeZone)}
          </div>
        {/if}
        {#if additionalHint}
          <div
            class="mt-2 rounded bg-amber-100 p-2 text-amber-700"
            data-testid="email-preview-hint-warning"
          >
            <strong>Zusätzlicher Hinweis:</strong>
            <div class="mt-1 whitespace-pre-wrap">
              {additionalHint}
            </div>
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>
