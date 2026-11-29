<script lang="ts">
  import { onMount } from 'svelte';

  let { mailTimeZone }: { mailTimeZone: string | null | undefined } = $props();
  let browserTimeZone = $state<string | undefined>();

  onMount(() => {
    browserTimeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });
</script>

{#if browserTimeZone && mailTimeZone && browserTimeZone !== mailTimeZone}
  <p
    role="status"
    data-testid="time-zone-notice"
    class="my-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
  >
    {`Zeiten auf dieser Seite: ${browserTimeZone}. E-Mails verwenden ${mailTimeZone}. Du kannst wie gewohnt fortfahren.`}
  </p>
{/if}
