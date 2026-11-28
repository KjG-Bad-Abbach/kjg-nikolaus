/**
 * Auto-save utility with debouncing
 * Automatically saves changes after a 2-second delay
 *
 * @example
 * ```ts
 * import { createAutoSave } from '$lib/utils/autoSave.svelte';
 *
 * const autoSave = createAutoSave(async (bookingId, timeSlotId) => {
 *   await saveAssignment(bookingId, timeSlotId);
 * }, 2000);
 *
 * // Trigger auto-save (debounced)
 * autoSave.debouncedSave('booking-1', 'slot-1');
 *
 * // Cancel pending saves
 * autoSave.cancel(null);
 *
 * // Flush immediately
 * await autoSave.flush(null);
 * ```
 */

import { SvelteMap } from 'svelte/reactivity';

type SaveHandler<Payload> = (bookingId: string, payload: Payload) => Promise<void>;

interface PendingChange<Payload> {
  payload: Payload;
}

interface AutoSaveInstance<Payload> {
  /** Debounced save function */
  debouncedSave: (bookingId: string, payload: Payload) => void;
  /** Discard requested queued saves (null means all), without cancelling running writes */
  cancel: (bookingIds: readonly string[] | null) => void;
  /** Drain requested bookings (null means all); reject on failure without automatic retries */
  flush: (bookingIds: readonly string[] | null) => Promise<void>;
  /** Check for queued, running, or failed dirty work */
  hasPending: () => boolean;
}

/**
 * Create an auto-save instance with debouncing
 * @param saveHandler - Async function to save a booking change
 * @param delay_ms - Debounce delay in milliseconds (default: 2000)
 */
export function createAutoSave<Payload>(
  saveHandler: SaveHandler<Payload>,
  delay_ms: number = 2000,
): AutoSaveInstance<Payload> {
  // Map of booking ID to timeout ID
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- Scheduler bookkeeping is not reactive UI state.
  const timeouts = new Map<string, ReturnType<typeof setTimeout>>();
  // Map of booking ID to latest pending payload; identity distinguishes repeated edits.
  const pendingChanges = new SvelteMap<string, PendingChange<Payload>>();
  const inFlight = new SvelteMap<
    string,
    { change: PendingChange<Payload>; promise: Promise<void> }
  >();

  const clearBookingTimeout = (bookingId: string): void => {
    const timeoutId = timeouts.get(bookingId);
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
    timeouts.delete(bookingId);
  };

  const clearTimeouts = (bookingIds: readonly string[] | null): void => {
    // Clear requested timeouts, or all timeouts when null.
    for (const bookingId of bookingIds ?? timeouts.keys()) {
      clearBookingTimeout(bookingId);
    }
  };

  const saveBooking = (
    bookingId: string,
    attemptedChanges: Set<PendingChange<Payload>>,
  ): Promise<void> | undefined => {
    // Serialize writes for this booking, without blocking unrelated bookings.
    const running = inFlight.get(bookingId);
    const change = running?.change ?? pendingChanges.get(bookingId);
    // Each drain observes running writes, but never retries an identity it already attempted.
    if (!change || (!running && attemptedChanges.has(change))) return;
    attemptedChanges.add(change);
    if (running) return running.promise;

    // Execute save; only an acknowledgment of the latest edit clears dirty work.
    const promise = Promise.resolve()
      .then(() => saveHandler(bookingId, change.payload))
      .then(() => {
        if (pendingChanges.get(bookingId) === change) pendingChanges.delete(bookingId);
      })
      .finally(() => {
        inFlight.delete(bookingId);
      });
    inFlight.set(bookingId, { change, promise });
    return promise;
  };

  const debouncedSave = (bookingId: string, payload: Payload): void => {
    // Clear existing timeout for this booking
    clearBookingTimeout(bookingId);

    // Store pending change
    pendingChanges.set(bookingId, { payload });

    // Set new timeout
    const timeoutId = setTimeout(async () => {
      // Remove the timer, retaining pending work until it is acknowledged.
      timeouts.delete(bookingId);

      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- This drain's attempted identities are not reactive UI state.
      const attemptedChanges = new Set<PendingChange<Payload>>();
      // Execute saves whose debounce elapsed, including distinct edits after a failed predecessor.
      while (!timeouts.has(bookingId)) {
        const save = saveBooking(bookingId, attemptedChanges);
        if (!save) break;
        try {
          await save;
        } catch (error) {
          // Error feedback is owned by saveHandler; failed work remains retryable.
          console.error(`Auto-save failed for booking ${bookingId}:`, error);
        }
      }
    }, delay_ms);

    timeouts.set(bookingId, timeoutId);
  };

  const cancel = (bookingIds: readonly string[] | null): void => {
    clearTimeouts(bookingIds);
    for (const bookingId of bookingIds ?? pendingChanges.keys()) {
      // A running write cannot be cancelled and must remain dirty if it fails.
      const running = inFlight.get(bookingId);
      if (running) pendingChanges.set(bookingId, running.change);
      else pendingChanges.delete(bookingId);
    }
  };

  const hasPending = (): boolean => {
    return pendingChanges.size > 0 || inFlight.size > 0;
  };

  const flush = async (bookingIds: readonly string[] | null): Promise<void> => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- This drain's attempted identities are not reactive UI state.
    const attemptedChanges = new Set<PendingChange<Payload>>();
    let failure: { reason: unknown } | undefined;
    const flushBooking = async (bookingId: string, initialSave: Promise<void>): Promise<void> => {
      let save: Promise<void> | undefined = initialSave;
      while (save) {
        try {
          await save;
        } catch (error) {
          // Retain the first failure while draining distinct successors, not retrying failed identities.
          failure ??= { reason: error };
        }
        // Each booking's successors bypass debounce without waiting for unrelated writes.
        clearBookingTimeout(bookingId);
        save = saveBooking(bookingId, attemptedChanges);
      }
    };

    while (true) {
      // Cancel requested timeouts and execute queued saves immediately, including edits made while waiting.
      clearTimeouts(bookingIds);
      const requestedIds = bookingIds ?? [...pendingChanges.keys(), ...inFlight.keys()];
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- This deduplicated snapshot is not reactive UI state.
      const saves = [...new Set(requestedIds)]
        .map((bookingId) => {
          const save = saveBooking(bookingId, attemptedChanges);
          return save ? flushBooking(bookingId, save) : undefined;
        })
        .filter((save) => save !== undefined);
      if (saves.length === 0) break;
      await Promise.all(saves);
    }
    if (failure) throw failure.reason;
  };

  return {
    debouncedSave,
    cancel,
    flush,
    hasPending,
  };
}
