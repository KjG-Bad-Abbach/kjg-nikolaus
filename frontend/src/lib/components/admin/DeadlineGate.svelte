<script lang="ts">
  /**
   * Deadline gate component
   * Wraps content and shows view-only mode before deadline
   *
   * @example
   * ```svelte
   * <DeadlineGate canEdit={pastDeadline} deadlineDate="2024-12-01T23:59:59+01:00">
   *   <TimeSlotGrid ... />
   * </DeadlineGate>
   * ```
   */

  import { onMount, type Snippet } from 'svelte';

  interface Props {
    /** Whether editing is allowed (past deadline) */
    canEdit: boolean;
    /** Deadline date string for display */
    deadlineDate?: string | null;
    /** Content to wrap */
    children: Snippet;
  }

  let { canEdit, deadlineDate = null, children }: Props = $props();
  let timeZone = $state<string | null>(null);
  onMount(() => {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });

  // Format deadline for display
  function formatDeadline(dateString: string): string {
    if (timeZone === null) return '';

    const date = new Date(dateString);
    return date.toLocaleString('de-DE', {
      timeZone,
      dateStyle: 'long',
      timeStyle: 'short',
    });
  }
</script>

{#if !canEdit}
  <div class="space-y-4">
    <div
      class="rounded-lg border-2 border-yellow-400 bg-yellow-50 p-4"
      data-testid="deadline-gate-warning"
    >
      <div class="flex items-start gap-3">
        <svg
          class="mt-0.5 h-6 w-6 shrink-0 text-yellow-600"
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
          />
        </svg>
        <div class="flex-1">
          <h3 class="font-semibold text-yellow-900">Nur-Ansicht-Modus</h3>
          <p class="mt-1 text-sm text-yellow-800">
            Die Zeitslot-Zuweisung ist erst nach der Routenplanungsfrist möglich.
            {#if deadlineDate}
              <br />
              <strong>Frist:</strong>{` ${formatDeadline(deadlineDate)}`}
            {/if}
          </p>
        </div>
      </div>
    </div>

    <fieldset disabled class="pointer-events-none opacity-60" data-testid="deadline-gate-content">
      {@render children()}
    </fieldset>
  </div>
{:else}
  <div data-testid="deadline-gate-editable">
    {@render children()}
  </div>
{/if}
