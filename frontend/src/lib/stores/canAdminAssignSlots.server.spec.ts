/**
 * Unit tests for canAdminAssignSlots function
 * Tests run in server environment to use vi.setSystemTime
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { canAdminAssignSlots } from './derivedBookingStores.svelte';

describe('canAdminAssignSlots', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('CanAdminAssignSlots_NullDeadline_Expect_Readonly', () => {
    // Arrange
    // Act
    // Assert
    expect(canAdminAssignSlots(null, Date.now())).toBe(false);
  });

  it('CanAdminAssignSlots_UndefinedDeadline_Expect_Readonly', () => {
    // Arrange
    // Act
    // Assert
    expect(canAdminAssignSlots(undefined, Date.now())).toBe(false);
  });

  it('CanAdminAssignSlots_AfterDeadline_Expect_Editable', () => {
    // Arrange
    // Mock current time to 2024-12-02
    const mockNow_ms = new Date('2024-12-02T00:00:00Z').getTime();
    vi.setSystemTime(mockNow_ms);

    const deadline = '2024-12-01T23:59:59+01:00';

    // Act
    // Assert
    expect(canAdminAssignSlots(deadline, Date.now())).toBe(true);
  });

  it('CanAdminAssignSlots_BeforeDeadline_Expect_Readonly', () => {
    // Arrange
    // Mock current time to 2024-11-30
    const mockNow_ms = new Date('2024-11-30T00:00:00Z').getTime();
    vi.setSystemTime(mockNow_ms);

    const deadline = '2024-12-01T23:59:59+01:00';

    // Act
    // Assert
    expect(canAdminAssignSlots(deadline, Date.now())).toBe(false);
  });

  it('CanAdminAssignSlots_AtDeadline_Expect_Readonly', () => {
    // Arrange
    // Mock current time to exact deadline
    const deadline = '2024-12-01T23:59:59+01:00';
    const mockNow_ms = new Date(deadline).getTime();
    vi.setSystemTime(mockNow_ms);

    // Act
    // Assert
    expect(canAdminAssignSlots(deadline, Date.now())).toBe(false);
  });

  it('CanAdminAssignSlots_PastDeadlinesWithDifferentTimezones_Expect_Editable', () => {
    // Arrange
    // Mock current time to 2024-12-02 12:00:00 UTC
    // This is definitely after all the deadlines we'll test
    const mockNow_ms = new Date('2024-12-02T12:00:00Z').getTime();
    vi.setSystemTime(mockNow_ms);

    // UTC deadline (past)
    // Act
    // Assert
    expect(canAdminAssignSlots('2024-12-01T23:59:59Z', Date.now())).toBe(true);

    // CET deadline (past)
    expect(canAdminAssignSlots('2024-12-01T23:59:59+01:00', Date.now())).toBe(true);

    // EST deadline (past - 2024-12-01 23:59:59 EST = 2024-12-02 04:59:59 UTC)
    expect(canAdminAssignSlots('2024-12-01T23:59:59-05:00', Date.now())).toBe(true);
  });

  it('CanAdminAssignSlots_FarFutureDeadline_Expect_Readonly', () => {
    // Arrange
    // Mock current time to 2024-12-01
    const mockNow_ms = new Date('2024-12-01T00:00:00Z').getTime();
    vi.setSystemTime(mockNow_ms);

    const deadline = '2025-12-01T23:59:59+01:00';

    // Act
    // Assert
    expect(canAdminAssignSlots(deadline, Date.now())).toBe(false);
  });

  it('CanAdminAssignSlots_FarPastDeadline_Expect_Editable', () => {
    // Arrange
    // Mock current time to 2024-12-01
    const mockNow_ms = new Date('2024-12-01T00:00:00Z').getTime();
    vi.setSystemTime(mockNow_ms);

    const deadline = '2023-12-01T23:59:59+01:00';

    // Act
    // Assert
    expect(canAdminAssignSlots(deadline, Date.now())).toBe(true);
  });

  it('CanAdminAssignSlots_InvalidDeadline_Expect_Readonly', () => {
    // Arrange
    // Act
    const result = canAdminAssignSlots('invalid-date', Date.now());

    // Invalid date creates NaN which fails comparison
    // Assert
    expect(result).toBe(false);
  });

  it('CanAdminAssignSlots_OneSecondPastDeadline_Expect_Editable', () => {
    // Arrange
    const deadline = '2024-12-01T23:59:59+01:00';
    const oneSecondPast_ms = new Date(new Date(deadline).getTime() + 1000).getTime();
    vi.setSystemTime(oneSecondPast_ms);

    // Act
    // Assert
    expect(canAdminAssignSlots(deadline, Date.now())).toBe(true);
  });

  it('CanAdminAssignSlots_OneSecondBeforeDeadline_Expect_Readonly', () => {
    // Arrange
    const deadline = '2024-12-01T23:59:59+01:00';
    const oneSecondBefore_ms = new Date(new Date(deadline).getTime() - 1000).getTime();
    vi.setSystemTime(oneSecondBefore_ms);

    // Act
    // Assert
    expect(canAdminAssignSlots(deadline, Date.now())).toBe(false);
  });
  it.each([undefined, NaN, Infinity, -Infinity])(
    'CanAdminAssignSlots_UnavailableTimestamp%s_Expect_Readonly',
    (timestamp_ms) => {
      // Arrange
      const deadline = '2024-12-01T00:00:00Z';

      // Act
      const canEdit = canAdminAssignSlots(deadline, timestamp_ms);

      // Assert
      expect(canEdit).toBe(false);
    },
  );

  it('CanAdminAssignSlots_SuppliedTimestamp_Expect_StrictBoundaryIndependentOfAmbientClock', () => {
    // Arrange
    const deadline = '2024-12-01T00:00:00Z';
    const deadline_ms = new Date(deadline).getTime();
    vi.setSystemTime(new Date('2099-01-01T00:00:00Z'));

    // Act
    // Assert
    expect(canAdminAssignSlots(deadline, deadline_ms - 1)).toBe(false);
    expect(canAdminAssignSlots(deadline, deadline_ms)).toBe(false);
    expect(canAdminAssignSlots(deadline, deadline_ms + 1)).toBe(true);
  });
});
