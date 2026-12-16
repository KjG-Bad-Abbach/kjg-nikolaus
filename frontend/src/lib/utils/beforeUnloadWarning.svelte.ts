/**
 * Browser beforeunload warning handler
 * Shows warning when user tries to close tab with unsaved changes
 *
 * @example
 * ```ts
 * import { registerBeforeUnload } from '$lib/utils/beforeUnloadWarning.svelte';
 *
 * // Register warning
 * const cleanup = registerBeforeUnload(() => autoSave.hasPending());
 *
 * // Unregister when component unmounts
 * cleanup();
 * ```
 */

type UnsavedChangesChecker = () => boolean;

/**
 * Register beforeunload warning
 * Shows browser warning dialog if checker returns true
 *
 * @param checker - Function that returns true if there are unsaved changes
 */
export function registerBeforeUnload(checker: UnsavedChangesChecker): () => void {
  function handleBeforeUnload(event: BeforeUnloadEvent): void {
    if (checker()) {
      // Standard way to show warning dialog
      event.preventDefault();
      // Chrome requires returnValue to be set
      event.returnValue = '';
    }
  }

  window.addEventListener('beforeunload', handleBeforeUnload);
  return () => window.removeEventListener('beforeunload', handleBeforeUnload);
}
