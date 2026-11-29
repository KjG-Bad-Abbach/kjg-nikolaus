import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerBeforeUnload } from './beforeUnloadWarning.svelte';

afterEach(() => vi.unstubAllGlobals());

describe('registerBeforeUnload', () => {
  it('BeforeUnload_IndependentListeners_Expect_LivePendingStateAndInstanceCleanup', () => {
    // Arrange
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    let firstPending = false;
    let secondPending = false;
    const firstCleanup = registerBeforeUnload(() => firstPending);
    const secondCleanup = registerBeforeUnload(() => secondPending);
    const dispatch = (): boolean =>
      target.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(dispatch()).toBe(true);

    // Act
    firstPending = true;

    // Assert
    expect(dispatch()).toBe(false);

    // Act
    firstPending = false;
    secondPending = true;
    firstCleanup();

    // Assert
    expect(dispatch()).toBe(false);

    // Act
    secondCleanup();

    // Assert
    expect(dispatch()).toBe(true);
  });
});
