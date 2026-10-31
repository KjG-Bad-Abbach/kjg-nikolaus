<script lang="ts">
  /**
   * Auto-save indicator component
   * Shows visual feedback for save operations
   *
   * @example
   * ```svelte
   * <AutoSaveIndicator loading={loadingBookings.size > 0} {error} />
   * ```
   */

  interface Props {
    /** Whether a save operation is in progress */
    loading?: boolean;
    /** Error message if save failed */
    error?: string | null;
    /** Success message (shown briefly after save) */
    success?: boolean;
  }

  let { loading = false, error = null, success = false }: Props = $props();
</script>

{#if loading}
  <div class="flex items-center gap-2 text-sm text-gray-600" data-testid="autosave-loading">
    <svg
      class="h-4 w-4 animate-spin text-blue-600"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
    >
      <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"
      ></circle>
      <path
        class="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
      ></path>
    </svg>
    <span>Speichert...</span>
  </div>
{:else if error}
  <div class="flex items-center gap-2 text-sm text-red-600" data-testid="autosave-error">
    <svg
      class="h-4 w-4"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
    >
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
      />
    </svg>
    <span>{error}</span>
  </div>
{:else if success}
  <div class="flex items-center gap-2 text-sm text-green-600" data-testid="autosave-success">
    <svg
      class="h-4 w-4"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
    >
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
      />
    </svg>
    <span>Gespeichert</span>
  </div>
{/if}
