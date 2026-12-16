<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import AdminLayout from '../+layout.svelte';
  import EmailWizard from '$lib/components/admin/EmailWizard.svelte';
  import AssignmentPage from '../assign-slots/+page.svelte';
  import OverviewPage from '../+page.svelte';

  let {
    data,
    wizardProps,
    assignmentProps,
  }: {
    data: ComponentProps<typeof AdminLayout>['data'];
    wizardProps: ComponentProps<typeof EmailWizard> | null;
    assignmentProps: ComponentProps<typeof AssignmentPage> | null;
  } = $props();
</script>

<AdminLayout {data}>
  {#if wizardProps !== null}
    <EmailWizard {...wizardProps} />
  {:else if assignmentProps !== null}
    <AssignmentPage {...assignmentProps} />
  {:else}
    <OverviewPage data={{ ...data, timeSlots: [], inventoryError: null }} />
  {/if}
</AdminLayout>
