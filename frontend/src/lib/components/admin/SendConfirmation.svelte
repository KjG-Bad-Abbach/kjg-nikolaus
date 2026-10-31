<script lang="ts">
  import ConfirmDialog from './ConfirmDialog.svelte';

  interface Props {
    emailCount: number;
    isOpen: boolean;
    isSending?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  }

  let { emailCount, isOpen, isSending = false, onConfirm, onCancel }: Props = $props();
  const title = 'E-Mails wirklich versenden?';
</script>

<ConfirmDialog open={isOpen} {title} message="" busy={isSending} {onConfirm} {onCancel}>
  {#snippet content(titleId)}
    <div class="mx-4 max-w-sm rounded-lg bg-white p-6 shadow-lg">
      <!-- Header -->
      <h3 id={titleId} class="mb-2 text-lg font-semibold text-gray-900">{title}</h3>

      <!-- Content -->
      <div class="mb-6 space-y-3 text-gray-600">
        <p>
          Du bist dabei,
          <strong class="text-gray-900">{emailCount}</strong>
          Bestätigungs-E-Mails zu versenden.
        </p>

        <ul class="list-inside list-disc space-y-2 text-sm">
          <li>Die E-Mails werden sofort an die Familien versendet</li>
          <li>Der Status wird auf "Gesendet" aktualisiert</li>
          <li>Dieser Vorgang kann nicht rückgängig gemacht werden</li>
        </ul>

        {#if isSending}
          <div class="flex items-center gap-2 text-blue-600">
            <div
              class="h-4 w-4 animate-spin rounded-full border-2 border-blue-600 border-t-transparent"
            ></div>
            <span>E-Mails werden versendet...</span>
          </div>
        {/if}
      </div>

      <!-- Actions -->
      <div class="flex justify-end gap-3">
        <button
          type="button"
          onclick={onCancel}
          disabled={isSending}
          class="rounded-lg bg-gray-200 px-4 py-2 text-gray-700 transition-colors hover:bg-gray-300 disabled:cursor-not-allowed disabled:bg-gray-100"
        >
          Abbrechen
        </button>
        <button
          type="button"
          onclick={onConfirm}
          disabled={isSending}
          class="rounded-lg bg-blue-600 px-4 py-2 text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-400"
        >
          {isSending ? 'Wird versendet...' : 'E-Mails versenden'}
        </button>
      </div>
    </div>
  {/snippet}
</ConfirmDialog>
