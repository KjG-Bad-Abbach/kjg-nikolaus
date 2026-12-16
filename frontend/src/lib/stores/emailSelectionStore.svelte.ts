import { getContext, setContext } from 'svelte';
import { get, writable, type Readable } from 'svelte/store';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { BookingConfirmation, DailyTeam, TimeSlot } from '$lib/types/admin';

export interface BookingCustomization {
  assigned_time_slot_overwrite?: string | null;
  additional_hint_text?: string;
}

export interface SavedCustomization {
  bookingId: string;
  documentId: string;
  confirmationSent: boolean;
  assigned_time_slot_overwrite: string | null;
  additional_hint_text: string | null;
}

export interface SavedAssignment extends SavedCustomization {
  assigned_time_slot: Pick<TimeSlot, 'documentId' | 'start' | 'end'> | null;
  assigned_team: DailyTeam | null;
  assigned_visit_duration_ms?: number | null;
}

export function assignmentConfirmation(saved: SavedAssignment): BookingConfirmation {
  return {
    id: saved.documentId,
    documentId: saved.documentId,
    confirmation_sent: saved.confirmationSent,
    assigned_time_slot: saved.assigned_time_slot,
    assigned_team: saved.assigned_team,
    assigned_time_slot_overwrite: saved.assigned_time_slot_overwrite,
    assigned_visit_duration_ms: saved.assigned_visit_duration_ms ?? null,
    additional_hint_text: saved.additional_hint_text,
  };
}

export interface EmailSendResult {
  success: boolean;
  error?: string;
  deliveryUncertain?: true;
}

export interface ReconciledSentStatus {
  confirmationSent: boolean;
  confirmationDocumentId?: string;
}

interface EmailSelectionState {
  selectedIds: Set<string>;
  customizations: Map<string, BookingCustomization>;
}

interface EmailSelectionStore extends Readable<EmailSelectionState> {
  toggleSelection: (bookingId: string) => void;
  selectAll: (bookingIds: string[]) => void;
  clearSelection: () => void;
  isSelected: (bookingId: string) => boolean;
  getSelectedIds: () => string[];
  setCustomization: (bookingId: string, customization: BookingCustomization) => void;
  getCustomization: (bookingId: string) => BookingCustomization | undefined;
  getAllCustomizations: () => Record<string, BookingCustomization>;
  reset: () => void;
}

/**
 * Email selection store for managing booking selection and customizations
 * Handles instance-owned selection state and per-booking customization
 *
 * @example
 * ```ts
 * import { useEmailSelectionStore } from '$lib/stores/emailSelectionStore.svelte';
 *
 * const emailSelectionStore = useEmailSelectionStore(); // During component initialization
 *
 * // Select bookings
 * emailSelectionStore.toggleSelection('booking-1');
 * emailSelectionStore.selectAll(['booking-1', 'booking-2']);
 *
 * // Set customization
 * emailSelectionStore.setCustomization('booking-1', {
 *   assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z'
 * });
 *
 * // Check if selected
 * const isSelected = emailSelectionStore.isSelected('booking-1');
 * ```
 */
export function createEmailSelectionStore(): EmailSelectionStore {
  const store = writable<EmailSelectionState>({
    selectedIds: new SvelteSet(),
    customizations: new SvelteMap(),
  });
  const { subscribe, set, update } = store;

  return {
    subscribe,

    /**
     * Toggle selection of a single booking
     */
    toggleSelection: (bookingId: string): void => {
      update((state) => {
        const newSelected = new SvelteSet(state.selectedIds);
        if (newSelected.has(bookingId)) {
          newSelected.delete(bookingId);
        } else {
          newSelected.add(bookingId);
        }
        return { ...state, selectedIds: newSelected };
      });
    },

    /**
     * Select multiple bookings (replaces current selection)
     */
    selectAll: (bookingIds: string[]): void => {
      update((state) => ({
        ...state,
        selectedIds: new SvelteSet(bookingIds),
      }));
    },

    /**
     * Clear all selections
     */
    clearSelection: (): void => {
      update((state) => ({
        ...state,
        selectedIds: new SvelteSet(),
      }));
    },

    /**
     * Check if a booking is selected
     */
    isSelected: (bookingId: string): boolean => {
      return get(store).selectedIds.has(bookingId);
    },

    /**
     * Get selected booking IDs as array
     */
    getSelectedIds: (): string[] => {
      return Array.from(get(store).selectedIds);
    },

    /**
     * Set customization for a specific booking
     */
    setCustomization: (bookingId: string, customization: BookingCustomization): void => {
      update((state) => {
        const newCustomizations = new SvelteMap(state.customizations);
        newCustomizations.set(bookingId, { ...customization });
        return { ...state, customizations: newCustomizations };
      });
    },

    /**
     * Get customization for a specific booking
     */
    getCustomization: (bookingId: string): BookingCustomization | undefined => {
      return get(store).customizations.get(bookingId);
    },

    /**
     * Get all customizations as object (for API request)
     */
    getAllCustomizations: (): Record<string, BookingCustomization> => {
      const customizations: Record<string, BookingCustomization> = {};
      get(store).customizations.forEach((value, key) => {
        customizations[key] = value;
      });
      return customizations;
    },

    /**
     * Reset entire store
     */
    reset: (): void => {
      set({
        selectedIds: new SvelteSet(),
        customizations: new SvelteMap(),
      });
    },
  };
}

const selectionKey = Symbol('email-selection-store');

/** Share selection with descendants, never mutable selection across SSR requests. */
export function useEmailSelectionStore(): EmailSelectionStore {
  const inherited = getContext<EmailSelectionStore | undefined>(selectionKey);
  if (inherited) return inherited;

  const store = createEmailSelectionStore();
  setContext<EmailSelectionStore>(selectionKey, store);
  return store;
}
