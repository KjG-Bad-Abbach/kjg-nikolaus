<script lang="ts">
  import { SvelteMap } from 'svelte/reactivity';
  import { untrack } from 'svelte';
  import { deserialize } from '$app/forms';
  import EmailWizard from '$lib/components/admin/EmailWizard.svelte';
  import BookingSelectionSummary from '$lib/components/admin/BookingSelectionSummary.svelte';
  import type { EmailPreviewContent } from '$lib/components/admin/EmailPreview.svelte';
  import type { AdminBooking } from '$lib/types/admin';
  import { projectEmailSendResults, projectReconciledSentStatuses } from '$lib/utils/emailDelivery';
  import type { PageData } from './$types';
  import type {
    EmailSendResult,
    BookingCustomization,
    SavedAssignment,
    ReconciledSentStatus,
  } from '$lib/stores/emailSelectionStore.svelte';

  let { data }: { data: PageData } = $props();

  // eslint-disable-next-line svelte/prefer-writable-derived -- The page owns the canonical array updated through the wizard binding.
  let allBookings = $state<AdminBooking[]>(untrack(() => data.bookings));
  $effect(() => {
    allBookings = data.bookings;
  });

  let selectedCount = $state(0);

  async function handleSaveCustomization(
    bookingId: string,
    patch: BookingCustomization,
    expectedOwnerId: number,
  ): Promise<SavedAssignment> {
    const formData = new FormData();
    formData.append('bookingId', bookingId);
    formData.append('customization', JSON.stringify(patch));
    formData.append('expectedOwnerId', String(expectedOwnerId));
    const response = await fetch('?/saveCustomization', { method: 'POST', body: formData });
    const result = deserialize<{ customization: SavedAssignment }, { error: string }>(
      await response.text(),
    );
    if (result.type !== 'success') {
      throw new Error(
        result.type === 'failure'
          ? result.data!.error
          : 'Die Anpassungen konnten nicht gespeichert werden. Bitte versuche es erneut.',
      );
    }
    return result.data!.customization;
  }

  async function handleSendEmails(
    bookingIds: string[],
    customizations: Record<string, BookingCustomization>,
    timeZone: string,
  ): Promise<Map<string, EmailSendResult>> {
    const formData = new FormData();
    formData.append('bookingIds', JSON.stringify(bookingIds));
    formData.append('customizations', JSON.stringify(customizations));
    formData.append('timeZone', timeZone);

    type SendData = { results?: unknown; error?: string };
    let result: ReturnType<typeof deserialize<SendData, SendData>>;
    try {
      const response = await fetch('?/sendEmails', {
        method: 'POST',
        body: formData,
      });
      result = deserialize<SendData, SendData>(await response.text());
      if (!result || typeof result !== 'object') throw new Error('Invalid action response');
    } catch {
      return new SvelteMap(Object.entries(projectEmailSendResults(bookingIds, undefined)));
    }
    if (result.type === 'failure' && [400, 401, 403].includes(result.status)) {
      const error =
        result.data?.error ||
        'Prüfe deine Eingaben und Admin-Berechtigungen, bevor du es erneut versuchst.';
      return new SvelteMap(bookingIds.map((bookingId) => [bookingId, { success: false, error }]));
    }
    const outcomes =
      result.type === 'success' || result.type === 'failure' ? result.data?.results : undefined;
    return new SvelteMap(Object.entries(projectEmailSendResults(bookingIds, outcomes)));
  }

  async function handleReconcileSentStatus(
    bookingIds: string[],
  ): Promise<Record<string, ReconciledSentStatus>> {
    const formData = new FormData();
    formData.append('bookingIds', JSON.stringify(bookingIds));
    const statusError =
      'Der Versandstatus konnte nicht geprüft werden. Wiederhole die Statusprüfung vor einem erneuten Versand.';
    let result: ReturnType<typeof deserialize<{ sentStatuses: unknown }, { error: string }>>;
    try {
      const response = await fetch('?/reconcileSentStatus', { method: 'POST', body: formData });
      result = deserialize(await response.text());
      if (!result || typeof result !== 'object') throw new Error('Invalid action response');
    } catch {
      throw new Error(statusError);
    }
    if (result.type !== 'success') {
      throw new Error(result.type === 'failure' ? result.data!.error : statusError);
    }
    const statuses = result.data?.sentStatuses;
    if (!statuses || typeof statuses !== 'object' || Array.isArray(statuses)) {
      throw new Error(statusError);
    }
    return projectReconciledSentStatuses(bookingIds, statuses);
  }

  async function handlePreviewEmail(
    bookingId: string,
    customization: BookingCustomization | undefined,
    timeZone: string,
    signal: AbortSignal,
  ): Promise<EmailPreviewContent> {
    const formData = new FormData();
    formData.append('bookingId', bookingId);
    if (customization !== undefined)
      formData.append('customization', JSON.stringify(customization));
    formData.append('timeZone', timeZone);
    const response = await fetch('?/previewEmail', { method: 'POST', body: formData, signal });
    const result = deserialize<EmailPreviewContent, { error: string }>(await response.text());
    if (result.type !== 'success') {
      throw new Error(
        result.type === 'failure'
          ? result.data!.error
          : 'Die E-Mail-Vorschau konnte nicht geladen werden. Bitte versuche es erneut.',
      );
    }
    return result.data!;
  }
</script>

<div class="admin-email-page space-y-6">
  <!-- Page header -->
  <div>
    <h1 class="text-3xl font-bold text-gray-900">Bestätigungs-E-Mails versenden</h1>
    <p class="mt-2 text-gray-600">
      Wähle Buchungen aus und versende Bestätigungs-E-Mails an die Familien
    </p>
  </div>

  {#if data.bookingFocusError}
    <p role="status" class="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
      {data.bookingFocusError}
    </p>
  {/if}

  <p
    class="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-700"
    aria-live="polite"
  >
    Alle Buchungen:
    <BookingSelectionSummary bookings={allBookings} {selectedCount} />
  </p>

  <!-- Email Wizard -->
  {#if data.config.usesDefaultTemplates}
    <p
      role="status"
      data-testid="email-template-warning"
      class="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
    >
      E-Mail-Vorlagen fehlen oder sind leer. Die Standardvorlagen werden verwendet.
    </p>
  {/if}
  {#key data.userId}
    <!-- Freeze the keyed owner even for callbacks retained after this account instance is destroyed. -->
    {@const ownerId = untrack(() => data.userId)}
    <EmailWizard
      userId={ownerId}
      bind:allBookings
      bind:selectedCount
      focusBookingId={data.focusBookingId}
      maxTimeSlots={data.config.max_time_slots}
      mailTimeZone={data.config.time_zone}
      routePlanningDeadline={data.config.route_planning_deadline}
      finalDeadline={data.config.final_deadline}
      publicBookingBaseUrl={data.config.external_frontend_url ?? null}
      onSaveCustomization={(bookingId, patch) => handleSaveCustomization(bookingId, patch, ownerId)}
      onPreviewEmail={handlePreviewEmail}
      onSendEmails={handleSendEmails}
      onReconcileSentStatus={handleReconcileSentStatus}
    />
  {/key}
</div>
