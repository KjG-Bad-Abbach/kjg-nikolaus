import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
import { useDebouncedSearchQuery } from './debouncedSearchQuery.svelte';

it('DebouncedSearchQuery_DestroyWithPendingQuery_Expect_CancelledTimer', ({ onTestFinished }) => {
  // Arrange
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  let query = $state('');
  const destroy = $effect.root(() => {
    useDebouncedSearchQuery(() => query);
  });

  try {
    flushSync();
    flushSync(() => {
      query = 'Robin';
    });
    expect(vi.getTimerCount()).toBe(1);
  } finally {
    // Act
    destroy();
  }

  // Assert
  expect(vi.getTimerCount()).toBe(0);
});
