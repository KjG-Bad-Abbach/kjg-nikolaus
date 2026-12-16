<script lang="ts">
  import DeadlineGate from './DeadlineGate.svelte';

  interface Props {
    canEdit: boolean;
    deadlineDate?: string | null;
  }

  let { canEdit, deadlineDate = null }: Props = $props();
</script>

<DeadlineGate {canEdit} {deadlineDate}>
  <div>Test Content</div>
  <input type="checkbox" aria-label="Test assignment" disabled={!canEdit} />
  <button type="button">Test details</button>
</DeadlineGate>
