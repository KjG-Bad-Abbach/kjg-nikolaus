<script lang="ts" generics="Choice extends BookingFilterChoice">
  import { restrictedChoiceCount, type BookingFilterChoice } from '$lib/utils/adminOverview';

  const labels = {
    empty: 'Leer',
    partial: 'Teilweise',
    complete: 'Vollständig',
    filled: 'Ausgefüllt',
    unassigned: 'Nicht zugewiesen',
    assigned: 'Zugewiesen',
    notSent: 'Nicht versendet',
    sent: 'Versendet',
    withoutHint: 'Ohne Hinweis',
    withHint: 'Mit Hinweis',
  };

  let {
    label,
    choices,
    selected = $bindable(),
    showLabel = false,
  }: {
    label: string;
    choices: readonly Choice[];
    selected: Choice[];
    showLabel?: boolean;
  } = $props();
  const count = $derived(restrictedChoiceCount(selected, choices));

  function updateChoice(choice: Choice, checked: boolean): void {
    selected = choices.filter((candidate) =>
      candidate === choice ? checked : selected.includes(candidate),
    );
  }
</script>

<fieldset>
  <legend class={showLabel ? 'mb-0.5 font-semibold' : 'sr-only'}>{label}</legend>
  <!-- Keep count and choice labels as standalone expressions: mixed text adds unreachable Svelte fallbacks. -->
  {#if count}
    <span class="inline-block rounded bg-blue-100 px-1.5 py-0.5 font-semibold text-blue-900">
      {count + ' ausgewählt'}
    </span>
  {/if}
  {#each choices as choice (choice)}
    <label class="flex min-h-7 cursor-pointer items-center gap-2 whitespace-nowrap">
      <input
        type="checkbox"
        value={choice}
        checked={selected.includes(choice)}
        onchange={(event) => updateChoice(choice, event.currentTarget.checked)}
        class="h-4 w-4 rounded border-gray-500 text-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
      />
      <span>{labels[choice]}</span>
    </label>
  {/each}
</fieldset>
