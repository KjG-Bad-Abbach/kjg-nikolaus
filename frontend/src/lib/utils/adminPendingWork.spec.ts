import { describe, expect, it } from 'vitest';
import { createAdminPendingWork } from './adminPendingWork';

describe('adminPendingWork', () => {
  it('hasPending_LiveEditorsAndDisposal_Expect_CurrentChecksAndUnregisteredOwnersIgnored', () => {
    // Arrange
    const work = createAdminPendingWork();
    let firstPending = false;
    let secondPending = true;
    const unregisterFirst = work.register(() => firstPending);
    const unregisterSecond = work.register(() => secondPending);

    // Act
    // Assert
    expect(work.hasPending()).toBe(true);

    // Act
    secondPending = false;

    // Assert
    expect(work.hasPending()).toBe(false);

    // Act
    firstPending = true;
    unregisterSecond();

    // Assert
    expect(work.hasPending()).toBe(true);

    // Act
    unregisterFirst();

    // Assert
    expect(work.hasPending()).toBe(false);
  });

  it('createAdminPendingWork_IndependentContexts_Expect_NoSharedPendingEditors', () => {
    // Arrange
    const first = createAdminPendingWork();
    const second = createAdminPendingWork();
    first.register(() => true);

    // Act
    // Assert
    expect(first.hasPending()).toBe(true);
    expect(second.hasPending()).toBe(false);
  });
});
