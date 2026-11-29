/**
 * Unit tests for autoSave utility
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { createAutoSave } from './autoSave.svelte';

function deferredSave(): {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
} {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

describe('autoSave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('debouncedSave', () => {
    it('DebouncedSave_DelayElapsed_Expect_OneSaveWithSuppliedSlot', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      // Act
      autoSave.debouncedSave('booking-1', 'slot-1');

      // Assert
      // Should not execute immediately
      expect(saveHandler).not.toHaveBeenCalled();

      // Act
      // Fast-forward time
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      // Should execute after delay
      expect(saveHandler).toHaveBeenCalledWith('booking-1', 'slot-1');
      expect(saveHandler).toHaveBeenCalledTimes(1);
    });

    it('DebouncedSave_RepeatedBookingEdits_Expect_OnlyLatestValueSaved', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      // Act
      autoSave.debouncedSave('booking-1', 'slot-1');
      await vi.advanceTimersByTimeAsync(1000);

      autoSave.debouncedSave('booking-1', 'slot-2');
      await vi.advanceTimersByTimeAsync(1000);

      autoSave.debouncedSave('booking-1', 'slot-3');
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      // Should only save the last value
      expect(saveHandler).toHaveBeenCalledTimes(1);
      expect(saveHandler).toHaveBeenCalledWith('booking-1', 'slot-3');
    });

    it('DebouncedSave_MultipleBookings_Expect_IndependentDebounceDeadlines', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      // Act
      autoSave.debouncedSave('booking-1', 'slot-1');
      await vi.advanceTimersByTimeAsync(1000);

      autoSave.debouncedSave('booking-2', 'slot-2');
      await vi.advanceTimersByTimeAsync(1000);

      // Assert
      // booking-1 should save after 2s total
      expect(saveHandler).toHaveBeenCalledTimes(1);
      expect(saveHandler).toHaveBeenCalledWith('booking-1', 'slot-1');

      // Act
      await vi.advanceTimersByTimeAsync(1000);

      // Assert
      // booking-2 should save after its own 2s
      expect(saveHandler).toHaveBeenCalledTimes(2);
      expect(saveHandler).toHaveBeenCalledWith('booking-2', 'slot-2');
    });

    it('DebouncedSave_NullTimeSlotId_Expect_NullPassedToSaveHandler', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      // Act
      autoSave.debouncedSave('booking-1', null);
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      expect(saveHandler).toHaveBeenCalledWith('booking-1', null);
    });

    it('DebouncedSave_SaveRejected_Expect_ErrorLogged', async () => {
      // Arrange
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const saveHandler = vi.fn().mockRejectedValue(new Error('Save failed'));
      const autoSave = createAutoSave(saveHandler, 2000);

      // Act
      autoSave.debouncedSave('booking-1', 'slot-1');
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      expect(saveHandler).toHaveBeenCalled();
      expect(consoleErrorSpy).toHaveBeenCalled();

      consoleErrorSpy.mockRestore();
    });

    it('DebouncedSave_CustomDelay_Expect_SaveOnlyAfterConfiguredDelay', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 5000);

      // Act
      autoSave.debouncedSave('booking-1', 'slot-1');

      await vi.advanceTimersByTimeAsync(4999);
      // Assert
      expect(saveHandler).not.toHaveBeenCalled();

      // Act
      await vi.advanceTimersByTimeAsync(1);
      // Assert
      expect(saveHandler).toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it.each(['queued', 'failed'] as const)(
      'Cancel_Selected%sBooking_Expect_UnrelatedWorkRetainedWithoutRetryingRestoredInput',
      async (state) => {
        // Arrange
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const saveHandler = vi.fn(async (bookingId: string): Promise<void> => {
          if (bookingId === 'restored') throw new Error('Offline');
        });
        const autoSave = createAutoSave(saveHandler, 0);
        autoSave.debouncedSave('restored', 'unsaved-slot');
        if (state === 'failed') await vi.advanceTimersByTimeAsync(0);
        autoSave.debouncedSave('other', 'other-slot');

        // Act
        autoSave.cancel(['restored']);
        await vi.advanceTimersByTimeAsync(0);
        await autoSave.flush(null);

        // Assert
        expect(saveHandler.mock.calls).toEqual(
          state === 'failed'
            ? [
                ['restored', 'unsaved-slot'],
                ['other', 'other-slot'],
              ]
            : [['other', 'other-slot']],
        );
        expect(autoSave.hasPending()).toBe(false);
      },
    );

    it('Cancel_PendingSaves_Expect_NoWritesAfterDelay', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');
      autoSave.debouncedSave('booking-2', 'slot-2');

      await vi.advanceTimersByTimeAsync(1000);

      // Act
      autoSave.cancel(null);

      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      // Should not execute any saves
      expect(saveHandler).not.toHaveBeenCalled();
    });

    it('Cancel_PendingSave_Expect_PendingStateCleared', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');
      expect(autoSave.hasPending()).toBe(true);

      // Act
      autoSave.cancel(null);
      // Assert
      expect(autoSave.hasPending()).toBe(false);
    });

    it('Cancel_NewSaveAfterCancellation_Expect_NewValueSaved', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');
      autoSave.cancel(null);

      // Act
      autoSave.debouncedSave('booking-2', 'slot-2');
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      expect(saveHandler).toHaveBeenCalledTimes(1);
      expect(saveHandler).toHaveBeenCalledWith('booking-2', 'slot-2');
    });
  });

  describe('flush', () => {
    it('Flush_PendingBookings_Expect_AllSavedImmediately', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');
      autoSave.debouncedSave('booking-2', 'slot-2');
      autoSave.debouncedSave('booking-3', 'slot-3');

      // Act
      await autoSave.flush(null);

      // Assert
      expect(saveHandler).toHaveBeenCalledTimes(3);
      expect(saveHandler).toHaveBeenCalledWith('booking-1', 'slot-1');
      expect(saveHandler).toHaveBeenCalledWith('booking-2', 'slot-2');
      expect(saveHandler).toHaveBeenCalledWith('booking-3', 'slot-3');
    });

    it('Flush_PendingSave_Expect_PendingStateCleared', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');
      expect(autoSave.hasPending()).toBe(true);

      // Act
      await autoSave.flush(null);
      // Assert
      expect(autoSave.hasPending()).toBe(false);
    });

    it('Flush_PendingTimer_Expect_NoAdditionalSaveAfterDelay', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');
      // Act
      await autoSave.flush(null);

      // Advance time - should not trigger additional saves
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      expect(saveHandler).toHaveBeenCalledTimes(1);
    });

    it('Flush_FailedSave_Expect_RejectionAndRetryablePendingWork', async () => {
      // Arrange
      const error = new Error('Flush failed');
      const saveHandler = vi.fn().mockRejectedValue(error);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');

      // Act
      const flush = autoSave.flush(null);

      // Assert
      await expect(flush).rejects.toBe(error);
      expect(saveHandler).toHaveBeenCalledTimes(1);
      expect(autoSave.hasPending()).toBe(true);
    });

    it('Flush_NoPendingSaves_Expect_NoWrites', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      // Act
      await autoSave.flush(null);

      // Assert
      expect(saveHandler).not.toHaveBeenCalled();
    });
  });

  describe('selected flush', () => {
    it.each(['queued', 'failed'] as const)(
      'Flush_Unselected_%s_Expect_OnlySelectedWorkSaved',
      async (state) => {
        // Arrange
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const error = new Error('Unrelated save failed');
        const saveHandler = vi.fn(async (bookingId: string): Promise<void> => {
          if (bookingId === 'unselected') throw error;
        });
        const autoSave = createAutoSave(saveHandler);
        autoSave.debouncedSave('unselected', 'other-slot');
        if (state === 'failed') await vi.advanceTimersByTimeAsync(2000);
        autoSave.debouncedSave('selected', 'selected-slot');

        // Act
        await expect(autoSave.flush(['selected'])).resolves.toBeUndefined();

        // Assert
        expect(saveHandler.mock.calls).toEqual(
          state === 'failed'
            ? [
                ['unselected', 'other-slot'],
                ['selected', 'selected-slot'],
              ]
            : [['selected', 'selected-slot']],
        );
        expect(autoSave.hasPending()).toBe(true);
      },
    );

    it.each(['resolve', 'reject'] as const)(
      'Flush_UnselectedInFlightWill_%s_Expect_SelectedCompletionIndependent',
      async (outcome) => {
        // Arrange
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const otherWrite = deferredSave();
        const saveHandler = vi
          .fn()
          .mockReturnValueOnce(otherWrite.promise)
          .mockResolvedValue(undefined);
        const autoSave = createAutoSave(saveHandler);
        autoSave.debouncedSave('unselected', 'other-slot');
        await vi.advanceTimersByTimeAsync(2000);
        autoSave.debouncedSave('selected', 'selected-slot');
        let settled = false;

        // Act
        const flush = autoSave.flush(['selected']).then(() => {
          settled = true;
        });
        await vi.advanceTimersByTimeAsync(0);

        // Assert
        expect(settled).toBe(true);
        await flush;
        expect(saveHandler.mock.calls).toEqual([
          ['unselected', 'other-slot'],
          ['selected', 'selected-slot'],
        ]);
        expect(autoSave.hasPending()).toBe(true);
        if (outcome === 'resolve') otherWrite.resolve();
        else otherWrite.reject(new Error('Unrelated save failed'));
        await vi.advanceTimersByTimeAsync(0);
        expect(autoSave.hasPending()).toBe(outcome === 'reject');
      },
    );

    it('Flush_UnselectedTimersBeforeAndDuringDrain_Expect_OriginalDebounceDeadlines', async () => {
      // Arrange
      const selectedWrite = deferredSave();
      const saveHandler = vi.fn((bookingId: string): Promise<void> => {
        return bookingId === 'selected' ? selectedWrite.promise : Promise.resolve();
      });
      const autoSave = createAutoSave(saveHandler);
      autoSave.debouncedSave('before', 'before-slot');
      await vi.advanceTimersByTimeAsync(500);
      autoSave.debouncedSave('selected', 'selected-slot');

      // Act
      const flush = autoSave.flush(['selected']);
      autoSave.debouncedSave('during', 'during-slot');
      await vi.advanceTimersByTimeAsync(500);
      selectedWrite.resolve();
      await flush;

      // Assert
      expect(saveHandler.mock.calls).toEqual([['selected', 'selected-slot']]);
      await vi.advanceTimersByTimeAsync(999);
      expect(saveHandler).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(saveHandler).toHaveBeenLastCalledWith('before', 'before-slot');
      expect(saveHandler).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(499);
      expect(saveHandler).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(saveHandler).toHaveBeenLastCalledWith('during', 'during-slot');
      expect(saveHandler).toHaveBeenCalledTimes(3);
      expect(autoSave.hasPending()).toBe(false);
    });

    it.each(['queued', 'in-flight', 'failed'] as const)(
      'Flush_EmptySelectionWith_%s_Work_Expect_NoDrainOrWait',
      async (state) => {
        // Arrange
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const write = deferredSave();
        const saveHandler = vi.fn().mockReturnValue(write.promise);
        const autoSave = createAutoSave(saveHandler);
        autoSave.debouncedSave('unselected', 'other-slot');
        if (state !== 'queued') await vi.advanceTimersByTimeAsync(2000);
        if (state === 'failed') {
          write.reject(new Error('Offline'));
          await vi.advanceTimersByTimeAsync(0);
        }
        let settled = false;

        // Act
        const flush = autoSave.flush([]).then(
          () => {
            settled = true;
          },
          () => {},
        );
        await vi.advanceTimersByTimeAsync(0);

        // Assert
        expect(settled).toBe(true);
        await flush;
        expect(saveHandler).toHaveBeenCalledTimes(state === 'queued' ? 0 : 1);
        expect(autoSave.hasPending()).toBe(true);
        write.resolve();
        await vi.advanceTimersByTimeAsync(2000);
        expect(saveHandler).toHaveBeenCalledTimes(1);
        expect(autoSave.hasPending()).toBe(state === 'failed');
      },
    );

    it.each([
      ['queued', 'success'],
      ['queued', 'predecessor-failure'],
      ['queued', 'latest-failure'],
      ['in-flight', 'success'],
      ['in-flight', 'predecessor-failure'],
      ['in-flight', 'latest-failure'],
    ] as const)(
      'Flush_Selected_%s_With_%s_Expect_DrainLatestIdentityAndRetainFailures',
      async (state, outcome) => {
        // Arrange
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const firstWrite = deferredSave();
        const latestWrite = deferredSave();
        const error = new Error('Selected save failed');
        const payload = { additional_hint_text: '' };
        const saveHandler = vi
          .fn()
          .mockReturnValueOnce(firstWrite.promise)
          .mockReturnValueOnce(latestWrite.promise)
          .mockResolvedValue(undefined);
        const autoSave = createAutoSave(saveHandler);
        autoSave.debouncedSave('selected', payload);
        if (state === 'in-flight') await vi.advanceTimersByTimeAsync(2000);
        let settled = false;

        // Act
        const flush = autoSave.flush(['selected']);
        const completion =
          outcome === 'success'
            ? expect(flush).resolves.toBeUndefined()
            : expect(flush).rejects.toBe(error);
        void flush.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          },
        );
        await vi.advanceTimersByTimeAsync(0);
        autoSave.debouncedSave('selected', payload);
        if (outcome === 'predecessor-failure') firstWrite.reject(error);
        else firstWrite.resolve();
        await vi.advanceTimersByTimeAsync(0);

        // Assert
        expect(settled).toBe(false);
        expect(saveHandler.mock.calls).toEqual([
          ['selected', payload],
          ['selected', payload],
        ]);
        expect(saveHandler.mock.calls[1][1]).toBe(payload);
        expect(autoSave.hasPending()).toBe(true);
        if (outcome === 'latest-failure') latestWrite.reject(error);
        else latestWrite.resolve();
        await completion;
        expect(autoSave.hasPending()).toBe(outcome === 'latest-failure');
        await vi.advanceTimersByTimeAsync(10000);
        expect(saveHandler).toHaveBeenCalledTimes(2);
        if (outcome === 'latest-failure') {
          await autoSave.flush(['selected']);
          expect(saveHandler).toHaveBeenCalledTimes(3);
          expect(saveHandler).toHaveBeenLastCalledWith('selected', payload);
          expect(autoSave.hasPending()).toBe(false);
        }
      },
    );

    it.each([{ bookingIds: null }, { bookingIds: ['first', 'later'] }] as const)(
      'Flush_Selection_$bookingIds_WithNewBookingWhileWaiting_Expect_IncludedInDrain',
      async ({ bookingIds }) => {
        // Arrange
        const firstWrite = deferredSave();
        const saveHandler = vi
          .fn()
          .mockReturnValueOnce(firstWrite.promise)
          .mockResolvedValue(undefined);
        const autoSave = createAutoSave(saveHandler);
        autoSave.debouncedSave('first', 'first-slot');

        // Act
        const flush = autoSave.flush(bookingIds);
        await vi.advanceTimersByTimeAsync(0);
        autoSave.debouncedSave('later', 'later-slot');
        firstWrite.resolve();
        await flush;

        // Assert
        expect(saveHandler.mock.calls).toEqual([
          ['first', 'first-slot'],
          ['later', 'later-slot'],
        ]);
        expect(autoSave.hasPending()).toBe(false);
        await vi.advanceTimersByTimeAsync(2000);
        expect(saveHandler).toHaveBeenCalledTimes(2);
      },
    );
  });

  describe('completion', () => {
    it('Flush_CustomizationPayloads_Expect_IdentityPreservedAcrossFailedPredecessorAndRetry', async () => {
      // Arrange
      const predecessor = deferredSave();
      const saveHandler = vi
        .fn<(bookingId: string, patch: { additional_hint_text: string }) => Promise<void>>()
        .mockReturnValueOnce(predecessor.promise)
        .mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);
      const first = { additional_hint_text: 'First hint' };
      const latest = { additional_hint_text: '' };
      autoSave.debouncedSave('booking-1', first);
      const flush = autoSave.flush(null);
      const rejected = expect(flush).rejects.toThrow('Offline');
      await Promise.resolve();

      // Act
      autoSave.debouncedSave('booking-1', latest);
      predecessor.reject(new Error('Offline'));
      await rejected;

      // Assert
      expect(saveHandler.mock.calls.map(([, payload]) => payload)).toEqual([first, latest]);
      expect(saveHandler.mock.calls[0][1]).toBe(first);
      expect(saveHandler.mock.calls[1][1]).toBe(latest);
      expect(autoSave.hasPending()).toBe(false);
    });
    it('DebouncedSave_EditBeforeAcknowledgment_Expect_FullDebounceForLatestEdit', async () => {
      // Arrange
      const write = deferredSave();
      const saveHandler = vi.fn().mockReturnValueOnce(write.promise).mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler);
      autoSave.debouncedSave('booking-1', 'slot-1');
      await vi.advanceTimersByTimeAsync(2000);

      // Act
      autoSave.debouncedSave('booking-1', 'slot-1');
      write.resolve();
      await vi.advanceTimersByTimeAsync(1999);

      // Assert
      expect(autoSave.hasPending()).toBe(true);
      expect(saveHandler).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(saveHandler).toHaveBeenCalledTimes(2);
      expect(autoSave.hasPending()).toBe(false);
    });

    it('Flush_EditWhileWaiting_Expect_LatestEditIncludedInCompletion', async () => {
      // Arrange
      const firstWrite = deferredSave();
      const latestWrite = deferredSave();
      const saveHandler = vi
        .fn()
        .mockReturnValueOnce(firstWrite.promise)
        .mockReturnValueOnce(latestWrite.promise);
      const autoSave = createAutoSave(saveHandler);
      autoSave.debouncedSave('booking-1', 'slot-1');
      let settled = false;

      // Act
      const flush = autoSave.flush(null).then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      autoSave.debouncedSave('booking-1', 'slot-2');
      firstWrite.resolve();
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(settled).toBe(false);
      expect(autoSave.hasPending()).toBe(true);
      expect(saveHandler).toHaveBeenLastCalledWith('booking-1', 'slot-2');
      latestWrite.resolve();
      await flush;
      expect(autoSave.hasPending()).toBe(false);
      await vi.advanceTimersByTimeAsync(2000);
      expect(saveHandler).toHaveBeenCalledTimes(2);
    });

    it('Flush_OneFailureWithAnotherWriteRunning_Expect_WaitThenRejectWithoutRetry', async () => {
      // Arrange
      const write = deferredSave();
      const error = new Error('Save failed');
      const saveHandler = vi.fn().mockRejectedValueOnce(error).mockReturnValueOnce(write.promise);
      const autoSave = createAutoSave(saveHandler);
      autoSave.debouncedSave('booking-1', 'slot-1');
      autoSave.debouncedSave('booking-2', 'slot-2');
      let settled = false;

      // Act
      const flush = autoSave.flush(null);
      const rejection = expect(flush).rejects.toBe(error);
      void flush.catch(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(settled).toBe(false);
      write.resolve();
      await rejection;
      expect(saveHandler).toHaveBeenCalledTimes(2);
      expect(autoSave.hasPending()).toBe(true);
      await vi.advanceTimersByTimeAsync(10000);
      expect(saveHandler).toHaveBeenCalledTimes(2);
    });

    it.each(['resolve', 'reject'] as const)(
      'Flush_InFlightSaveThatWill_%s_Expect_WaitAndPreserveFailure',
      async (outcome) => {
        // Arrange
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const write = deferredSave();
        const error = new Error('Save failed');
        const saveHandler = vi.fn().mockReturnValue(write.promise);
        const autoSave = createAutoSave(saveHandler);
        autoSave.debouncedSave('booking-1', 'slot-1');
        await vi.advanceTimersByTimeAsync(2000);
        expect(autoSave.hasPending()).toBe(true);
        let settled = false;

        // Act
        const flush = autoSave.flush(null);
        void flush.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          },
        );
        await vi.advanceTimersByTimeAsync(0);

        // Assert
        expect(settled).toBe(false);
        if (outcome === 'resolve') {
          write.resolve();
          await flush;
          expect(autoSave.hasPending()).toBe(false);
        } else {
          write.reject(error);
          await expect(flush).rejects.toBe(error);
          expect(autoSave.hasPending()).toBe(true);
        }
        expect(saveHandler).toHaveBeenCalledTimes(1);
      },
    );

    it.each([
      ['resolve', null],
      ['reject', null],
      ['resolve', 'slot-1'],
      ['reject', 'slot-1'],
    ] as const)(
      'DebouncedSave_NewerEditDuring_%s_With_%s_Expect_LatestWorkRetainedAndSerialized',
      async (outcome, timeSlotId) => {
        // Arrange
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const firstWrite = deferredSave();
        const latestWrite = deferredSave();
        const saveHandler = vi
          .fn()
          .mockReturnValueOnce(firstWrite.promise)
          .mockReturnValueOnce(latestWrite.promise);
        const autoSave = createAutoSave(saveHandler);
        autoSave.debouncedSave('booking-1', 'slot-1');
        await vi.advanceTimersByTimeAsync(2000);

        // Act
        autoSave.debouncedSave('booking-1', timeSlotId);
        await vi.advanceTimersByTimeAsync(2000);

        // Assert
        expect(saveHandler).toHaveBeenCalledTimes(1);
        if (outcome === 'resolve') firstWrite.resolve();
        else firstWrite.reject(new Error('First write failed'));
        await vi.advanceTimersByTimeAsync(0);
        expect(autoSave.hasPending()).toBe(true);
        expect(saveHandler).toHaveBeenCalledTimes(2);
        expect(saveHandler).toHaveBeenLastCalledWith('booking-1', timeSlotId);
        const flush = autoSave.flush(null);
        latestWrite.resolve();
        await flush;
        expect(autoSave.hasPending()).toBe(false);
        await vi.advanceTimersByTimeAsync(2000);
        expect(saveHandler).toHaveBeenCalledTimes(2);
      },
    );

    it.each([
      ['timer', true],
      ['timer', false],
      ['flush', false],
    ] as const)(
      'Flush_PredecessorStartedBy_%s_SuccessorDebounceElapsed_%s_Expect_WaitThenReject',
      async (firstWriteStartedBy, successorDebounceElapsed) => {
        // Arrange
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const firstWrite = deferredSave();
        const latestWrite = deferredSave();
        const error = new Error('First write failed');
        const saveHandler = vi
          .fn()
          .mockReturnValueOnce(firstWrite.promise)
          .mockReturnValueOnce(latestWrite.promise);
        const autoSave = createAutoSave(saveHandler);
        autoSave.debouncedSave('booking-1', 'slot-1');
        if (firstWriteStartedBy === 'timer') await vi.advanceTimersByTimeAsync(2000);
        if (successorDebounceElapsed) {
          autoSave.debouncedSave('booking-1', 'slot-2');
          await vi.advanceTimersByTimeAsync(2000);
        }
        let settled = false;

        // Act
        const flush = autoSave.flush(null);
        const rejection = expect(flush).rejects.toBe(error);
        void flush.catch(() => {
          settled = true;
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(saveHandler).toHaveBeenCalledTimes(1);
        if (!successorDebounceElapsed) autoSave.debouncedSave('booking-1', 'slot-2');
        firstWrite.reject(error);
        await vi.advanceTimersByTimeAsync(0);

        // Assert
        expect(saveHandler).toHaveBeenCalledTimes(2);
        expect(saveHandler).toHaveBeenLastCalledWith('booking-1', 'slot-2');
        expect(settled).toBe(false);
        expect(autoSave.hasPending()).toBe(true);
        latestWrite.resolve();
        await rejection;
        expect(autoSave.hasPending()).toBe(false);
        await vi.advanceTimersByTimeAsync(10000);
        expect(saveHandler).toHaveBeenCalledTimes(2);
      },
    );

    it('Flush_TimerFailure_Expect_RetryLatestValueOnce', async () => {
      // Arrange
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const saveHandler = vi
        .fn()
        .mockRejectedValueOnce(new Error('Offline'))
        .mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler);
      autoSave.debouncedSave('booking-1', 'slot-1');
      await vi.advanceTimersByTimeAsync(2000);
      expect(autoSave.hasPending()).toBe(true);
      await vi.advanceTimersByTimeAsync(10000);
      expect(saveHandler).toHaveBeenCalledTimes(1);

      // Act
      await autoSave.flush(null);

      // Assert
      expect(saveHandler).toHaveBeenCalledTimes(2);
      expect(saveHandler).toHaveBeenLastCalledWith('booking-1', 'slot-1');
      expect(autoSave.hasPending()).toBe(false);
    });

    it('Flush_QueuedAndIndependentInFlightBookings_Expect_AllWritesComplete', async () => {
      // Arrange
      const firstWrite = deferredSave();
      const otherWrite = deferredSave();
      const saveHandler = vi
        .fn()
        .mockReturnValueOnce(firstWrite.promise)
        .mockReturnValueOnce(otherWrite.promise)
        .mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler);
      autoSave.debouncedSave('booking-1', 'slot-1');
      await vi.advanceTimersByTimeAsync(2000);
      autoSave.debouncedSave('booking-1', 'slot-2');
      autoSave.debouncedSave('booking-2', 'slot-3');
      let settled = false;

      // Act
      const flush = autoSave.flush(null).then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(saveHandler).toHaveBeenCalledTimes(2);
      expect(saveHandler).toHaveBeenLastCalledWith('booking-2', 'slot-3');
      autoSave.debouncedSave('booking-2', 'slot-4');
      otherWrite.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(saveHandler).toHaveBeenCalledTimes(3);
      expect(saveHandler).toHaveBeenLastCalledWith('booking-2', 'slot-4');
      expect(settled).toBe(false);
      firstWrite.resolve();
      await flush;
      expect(saveHandler).toHaveBeenCalledTimes(4);
      expect(saveHandler).toHaveBeenLastCalledWith('booking-1', 'slot-2');
      expect(autoSave.hasPending()).toBe(false);
    });

    it.each(['resolve', 'reject'] as const)(
      'Cancel_InFlightWriteThatWill_%s_Expect_OnlyQueuedWorkDiscarded',
      async (outcome) => {
        // Arrange
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const write = deferredSave();
        const saveHandler = vi.fn().mockReturnValueOnce(write.promise).mockResolvedValue(undefined);
        const autoSave = createAutoSave(saveHandler);
        autoSave.debouncedSave('booking-1', 'slot-1');
        await vi.advanceTimersByTimeAsync(2000);
        autoSave.debouncedSave('booking-1', 'slot-2');

        // Act
        autoSave.cancel(null);

        // Assert
        expect(autoSave.hasPending()).toBe(true);
        if (outcome === 'resolve') write.resolve();
        else write.reject(new Error('Running write failed after cancellation'));
        await vi.advanceTimersByTimeAsync(0);
        expect(autoSave.hasPending()).toBe(outcome === 'reject');
        await autoSave.flush(null);
        await vi.advanceTimersByTimeAsync(2000);
        expect(autoSave.hasPending()).toBe(false);
        expect(saveHandler).toHaveBeenCalledTimes(outcome === 'resolve' ? 1 : 2);
        expect(saveHandler).toHaveBeenLastCalledWith('booking-1', 'slot-1');
      },
    );
  });

  describe('hasPending', () => {
    it('HasPending_InitialState_Expect_False', () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      // Act
      // Assert
      expect(autoSave.hasPending()).toBe(false);
    });

    it('HasPending_QueuedSave_Expect_True', () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');

      // Act
      // Assert
      expect(autoSave.hasPending()).toBe(true);
    });

    it('HasPending_CompletedSave_Expect_False', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');
      await vi.advanceTimersByTimeAsync(2000);

      // Act
      // Assert
      expect(autoSave.hasPending()).toBe(false);
    });

    it('HasPending_CancelledSave_Expect_False', () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');
      autoSave.cancel(null);

      // Act
      // Assert
      expect(autoSave.hasPending()).toBe(false);
    });

    it('HasPending_FlushedSave_Expect_False', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');
      await autoSave.flush(null);

      // Act
      // Assert
      expect(autoSave.hasPending()).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('DebouncedSave_HundredRapidEdits_Expect_OnlyFinalValueSaved', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      // Act
      // Rapid fire
      for (let i = 0; i < 100; i++) {
        autoSave.debouncedSave('booking-1', `slot-${i}`);
      }

      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      // Should only save once with last value
      expect(saveHandler).toHaveBeenCalledTimes(1);
      expect(saveHandler).toHaveBeenCalledWith('booking-1', 'slot-99');
    });

    it('Flush_InterleavedWithDebouncedSaves_Expect_EachBookingSavedOnce', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      autoSave.debouncedSave('booking-1', 'slot-1');
      await vi.advanceTimersByTimeAsync(1000);

      // Act
      await autoSave.flush(null);
      // Assert
      expect(saveHandler).toHaveBeenCalledTimes(1);

      // Act
      autoSave.debouncedSave('booking-2', 'slot-2');
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      expect(saveHandler).toHaveBeenCalledTimes(2);
    });

    it('DebouncedSave_OverlappingUpdatesEndingWithNull_Expect_OnlyFinalNullSaved', async () => {
      // Arrange
      const saveHandler = vi.fn().mockResolvedValue(undefined);
      const autoSave = createAutoSave(saveHandler, 2000);

      // Act
      autoSave.debouncedSave('booking-1', 'slot-1');
      await vi.advanceTimersByTimeAsync(500);

      autoSave.debouncedSave('booking-1', 'slot-2');
      await vi.advanceTimersByTimeAsync(500);

      autoSave.debouncedSave('booking-1', null);
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      // Should save only the final null value
      expect(saveHandler).toHaveBeenCalledTimes(1);
      expect(saveHandler).toHaveBeenCalledWith('booking-1', null);
    });
  });
});
