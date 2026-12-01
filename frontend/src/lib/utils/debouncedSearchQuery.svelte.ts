import { untrack } from 'svelte';

interface DebouncedSearchQuery {
  readonly value: string;
  applyImmediately(): void;
}

export function useDebouncedSearchQuery(getQuery: () => string): DebouncedSearchQuery {
  let value = $state(untrack(getQuery));
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancelPending(): void {
    clearTimeout(timer);
  }

  $effect(() => {
    const query = getQuery();
    if (query === untrack(() => value)) return;
    const searchDebounce_ms = 300;
    timer = setTimeout(() => {
      value = query;
    }, searchDebounce_ms);
    return cancelPending;
  });

  return {
    get value(): string {
      return value;
    },
    applyImmediately(): void {
      cancelPending();
      value = untrack(getQuery);
    },
  };
}
