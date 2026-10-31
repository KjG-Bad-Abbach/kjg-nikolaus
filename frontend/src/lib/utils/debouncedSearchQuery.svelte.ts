import { untrack } from 'svelte';

interface DebouncedSearchQuery {
  readonly value: string;
}

export function useDebouncedSearchQuery(getQuery: () => string): DebouncedSearchQuery {
  let value = $state(untrack(getQuery));

  $effect(() => {
    const query = getQuery();
    const searchDebounce_ms = 300;
    const timer = setTimeout(() => {
      value = query;
    }, searchDebounce_ms);
    return () => clearTimeout(timer);
  });

  return {
    get value(): string {
      return value;
    },
  };
}
