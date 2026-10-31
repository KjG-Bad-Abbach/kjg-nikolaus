import { getContext, onMount, setContext } from 'svelte';

interface AdminDeadlineClock {
  readonly timestamp_ms: number | undefined;
}

const clockKey = Symbol('admin-deadline-clock');

/** Share one mounted clock with descendants, never mutable time across SSR requests. */
export function useAdminDeadlineClock(): AdminDeadlineClock {
  const inherited = getContext<AdminDeadlineClock | undefined>(clockKey);
  if (inherited) return inherited;

  const clock = $state<{ timestamp_ms: number | undefined }>({ timestamp_ms: undefined });
  setContext<AdminDeadlineClock>(clockKey, clock);
  onMount(() => {
    const tick = (): void => {
      clock.timestamp_ms = Date.now();
    };
    tick();
    const clockInterval_ms = 1000;
    const interval = setInterval(tick, clockInterval_ms);
    return () => clearInterval(interval);
  });
  return clock;
}
