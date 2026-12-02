<script lang="ts">
  import { onDestroy, type Snippet } from 'svelte';

  /**
   * Confirmation dialog component
   * Shows a modal dialog for confirming actions
   *
   * @example
   * ```svelte
   * <ConfirmDialog
   *   open={showDialog}
   *   title="Bestätigung erforderlich"
   *   message="Möchten Sie fortfahren?"
   *   confirmText="Ja"
   *   cancelText="Nein"
   *   onConfirm={handleConfirm}
   *   onCancel={handleCancel}
   * />
   * ```
   */

  interface Props {
    /** Whether dialog is open */
    open?: boolean;
    /** Dialog title */
    title: string;
    /** Dialog message/content */
    message: string;
    content?: Snippet<[titleId: string]>;
    busy?: boolean;
    /** Confirm button text */
    confirmText?: string;
    /** Cancel button text */
    cancelText?: string;
    /** Callback when confirmed */
    onConfirm: () => void;
    /** Callback when cancelled */
    onCancel: () => void;
  }

  let {
    open = false,
    title,
    message,
    content,
    busy = false,
    confirmText = 'Bestätigen',
    cancelText = 'Abbrechen',
    onConfirm,
    onCancel,
  }: Props = $props();

  const titleId = $props.id();
  let dialog: HTMLDialogElement;

  // Keep the node mounted so controlled close restores focus natively.
  $effect(() => {
    if (open) {
      dialog.setAttribute('data-selecting-initial-focus', '');
      dialog.showModal();
      dialog.removeAttribute('data-selecting-initial-focus');
    } else dialog.close();
  });

  onDestroy(() => dialog?.close());

  function cancel(): void {
    if (!busy) onCancel();
  }

  function handleBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      cancel();
    }
  }

  function handleCancel(event: Event): void {
    // The caller owns closing, including cancellation; native close must not bypass it.
    event.preventDefault();
    cancel();
  }
</script>

<dialog
  bind:this={dialog}
  class="fixed inset-0 z-50 m-0 flex h-full max-h-none w-full max-w-none items-center justify-center overflow-visible border-0 bg-black/50 p-0 text-inherit not-[[open]]:hidden backdrop:bg-transparent"
  onclick={handleBackdropClick}
  oncancel={handleCancel}
  aria-modal="true"
  aria-labelledby={titleId}
  data-testid="confirm-dialog"
>
  {#if content}
    {@render content(titleId)}
  {:else}
    <div class="w-full max-w-md rounded-lg bg-white p-6 shadow-xl">
      <h2 id={titleId} class="mb-4 text-xl font-semibold text-gray-900">
        {title}
      </h2>

      <p class="mb-6 whitespace-pre-line text-gray-700">
        {message}
      </p>

      <div class="flex justify-end gap-3">
        <button
          type="button"
          onclick={cancel}
          disabled={busy}
          class="rounded-lg border border-gray-300 px-4 py-2 text-gray-700 transition-colors hover:bg-gray-50"
          data-testid="confirm-dialog-cancel"
        >
          {cancelText}
        </button>
        <button
          type="button"
          onclick={onConfirm}
          disabled={busy}
          class="rounded-lg bg-blue-600 px-4 py-2 text-white transition-colors hover:bg-blue-700"
          data-testid="confirm-dialog-confirm"
        >
          {confirmText}
        </button>
      </div>
    </div>
  {/if}
</dialog>
