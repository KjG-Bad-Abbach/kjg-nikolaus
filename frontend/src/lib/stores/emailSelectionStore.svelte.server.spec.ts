import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { render } from 'svelte/server';
import { createEmailSelectionStore } from './emailSelectionStore.svelte';
import BookingSelector from '$lib/components/admin/BookingSelector.svelte';
import EmailCustomizer from '$lib/components/admin/EmailCustomizer.svelte';
import type { AdminBooking } from '$lib/types/admin';

describe('emailSelectionStore', () => {
  let emailSelectionStore: ReturnType<typeof createEmailSelectionStore>;

  beforeEach(() => {
    emailSelectionStore = createEmailSelectionStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('selection management', () => {
    it('EmailSelectionStore_NewInstance_Expect_EmptySelection', () => {
      // Arrange
      // Act
      const state = get(emailSelectionStore);
      // Assert
      expect(state.selectedIds.size).toBe(0);
    });

    it('ToggleSelection_UnselectedBooking_Expect_Selected', () => {
      // Arrange
      // Act
      emailSelectionStore.toggleSelection('booking-1');
      const state = get(emailSelectionStore);
      // Assert
      expect(state.selectedIds.has('booking-1')).toBe(true);
    });

    it('ToggleSelection_SelectedBooking_Expect_Deselected', () => {
      // Arrange
      emailSelectionStore.toggleSelection('booking-1');
      // Act
      emailSelectionStore.toggleSelection('booking-1');
      const state = get(emailSelectionStore);
      // Assert
      expect(state.selectedIds.has('booking-1')).toBe(false);
    });

    it('ToggleSelection_MultipleBookings_Expect_IndependentSelections', () => {
      // Arrange
      // Act
      emailSelectionStore.toggleSelection('booking-1');
      emailSelectionStore.toggleSelection('booking-2');
      const state = get(emailSelectionStore);
      // Assert
      expect(state.selectedIds.has('booking-1')).toBe(true);
      expect(state.selectedIds.has('booking-2')).toBe(true);
    });

    it('SelectAll_MultipleBookings_Expect_AllSelected', () => {
      // Arrange
      // Act
      emailSelectionStore.selectAll(['booking-1', 'booking-2', 'booking-3']);
      const state = get(emailSelectionStore);
      // Assert
      expect(state.selectedIds.size).toBe(3);
      expect(state.selectedIds.has('booking-1')).toBe(true);
      expect(state.selectedIds.has('booking-2')).toBe(true);
      expect(state.selectedIds.has('booking-3')).toBe(true);
    });

    it('SelectAll_ExistingSelection_Expect_Replaced', () => {
      // Arrange
      emailSelectionStore.toggleSelection('booking-1');
      // Act
      emailSelectionStore.selectAll(['booking-2', 'booking-3']);
      const state = get(emailSelectionStore);
      // Assert
      expect(state.selectedIds.size).toBe(2);
      expect(state.selectedIds.has('booking-1')).toBe(false);
      expect(state.selectedIds.has('booking-2')).toBe(true);
    });

    it('ClearSelection_SelectedBookings_Expect_EmptySelection', () => {
      // Arrange
      emailSelectionStore.selectAll(['booking-1', 'booking-2']);
      // Act
      emailSelectionStore.clearSelection();
      const state = get(emailSelectionStore);
      // Assert
      expect(state.selectedIds.size).toBe(0);
    });

    it('IsSelected_SelectedAndUnselectedBookings_Expect_MatchingMembership', () => {
      // Arrange
      emailSelectionStore.toggleSelection('booking-1');
      // Act
      const selected = emailSelectionStore.isSelected('booking-1');
      const unselected = emailSelectionStore.isSelected('booking-2');
      // Assert
      expect(selected).toBe(true);
      expect(unselected).toBe(false);
    });

    it('GetSelectedIds_MultipleSelections_Expect_ArrayOfAllIds', () => {
      // Arrange
      emailSelectionStore.selectAll(['booking-2', 'booking-1', 'booking-3']);
      // Act
      const ids = emailSelectionStore.getSelectedIds();
      // Assert
      expect(ids).toEqual(['booking-2', 'booking-1', 'booking-3']);
      expect(ids).toHaveLength(3);
      expect(ids).toContain('booking-1');
      expect(ids).toContain('booking-2');
      expect(ids).toContain('booking-3');
    });
  });

  describe('customization management', () => {
    it('EmailSelectionStore_NewInstance_Expect_EmptyCustomizations', () => {
      // Arrange
      // Act
      const state = get(emailSelectionStore);
      // Assert
      expect(state.customizations.size).toBe(0);
    });

    it('SetCustomization_NewBooking_Expect_CustomizationStored', () => {
      // Arrange
      // Act
      emailSelectionStore.setCustomization('booking-1', {
        assigned_time_slot_overwrite: '2024-12-06T18:30:00.000Z',
      });
      const state = get(emailSelectionStore);
      // Assert
      expect(state.customizations.get('booking-1')).toEqual({
        assigned_time_slot_overwrite: '2024-12-06T18:30:00.000Z',
      });
    });

    it('SetCustomization_MultipleFields_Expect_AllFieldsStored', () => {
      // Arrange
      // Act
      emailSelectionStore.setCustomization('booking-1', {
        assigned_time_slot_overwrite: '2024-12-06T18:30:00.000Z',
        additional_hint_text: 'Bitte Glocke läuten',
      });
      const customization = emailSelectionStore.getCustomization('booking-1');
      // Assert
      expect(customization).toEqual({
        assigned_time_slot_overwrite: '2024-12-06T18:30:00.000Z',
        additional_hint_text: 'Bitte Glocke läuten',
      });
    });

    it('SetCustomization_ExistingBooking_Expect_CustomizationReplaced', () => {
      // Arrange
      emailSelectionStore.setCustomization('booking-1', {
        assigned_time_slot_overwrite: '2024-12-06T18:30:00.000Z',
      });
      // Act
      emailSelectionStore.setCustomization('booking-1', {
        additional_hint_text: 'Bitte Glocke läuten',
      });
      const customization = emailSelectionStore.getCustomization('booking-1');
      // Assert
      expect(customization).toEqual({
        additional_hint_text: 'Bitte Glocke läuten',
      });
    });

    it('GetCustomization_KnownBooking_Expect_StoredValue', () => {
      // Arrange
      emailSelectionStore.setCustomization('booking-1', {
        assigned_time_slot_overwrite: null,
      });
      // Act
      const customization = emailSelectionStore.getCustomization('booking-1');
      const repeatedCustomization = emailSelectionStore.getCustomization('booking-1');
      // Assert
      expect(customization?.assigned_time_slot_overwrite).toBeNull();
      expect(repeatedCustomization).toBe(customization);
    });

    it('GetCustomization_UnknownBooking_Expect_Undefined', () => {
      // Arrange
      // Act
      const customization = emailSelectionStore.getCustomization('booking-999');
      // Assert
      expect(customization).toBeUndefined();
    });

    it('GetAllCustomizations_MultipleBookings_Expect_ObjectKeyedByBookingId', () => {
      // Arrange
      emailSelectionStore.setCustomization('booking-1', {
        assigned_time_slot_overwrite: '2024-12-06T18:30:00.000Z',
      });
      emailSelectionStore.setCustomization('booking-2', {
        additional_hint_text: 'Hint 2',
      });
      // Act
      const all = emailSelectionStore.getAllCustomizations();
      // Assert
      expect(all).toEqual({
        'booking-1': { assigned_time_slot_overwrite: '2024-12-06T18:30:00.000Z' },
        'booking-2': { additional_hint_text: 'Hint 2' },
      });
      expect(all['booking-1']).toBe(emailSelectionStore.getCustomization('booking-1'));
      expect(all['booking-2']).toBe(emailSelectionStore.getCustomization('booking-2'));
    });

    it('GetAllCustomizations_NoCustomizations_Expect_EmptyObject', () => {
      // Arrange
      // Act
      const all = emailSelectionStore.getAllCustomizations();
      // Assert
      expect(all).toEqual({});
    });
  });

  describe('reset', () => {
    it('Reset_SelectedAndCustomizedBookings_Expect_EmptySelectionAndCustomizations', () => {
      // Arrange
      emailSelectionStore.selectAll(['booking-1', 'booking-2']);
      emailSelectionStore.setCustomization('booking-1', {
        assigned_time_slot_overwrite: '2024-12-06T18:30:00.000Z',
      });
      // Act
      emailSelectionStore.reset();

      const state = get(emailSelectionStore);
      // Assert
      expect(state.selectedIds.size).toBe(0);
      expect(state.customizations.size).toBe(0);
    });
  });

  it('EmailSelectionStore_IndependentInstances_Expect_SelectionCustomizationAndResetStayLocal', () => {
    // Arrange
    const second = createEmailSelectionStore();
    emailSelectionStore.selectAll(['booking-1']);
    emailSelectionStore.setCustomization('booking-1', { additional_hint_text: 'First' });

    // Act
    second.selectAll(['booking-2']);
    second.setCustomization('booking-1', { additional_hint_text: 'Second' });

    // Assert
    expect(emailSelectionStore.getSelectedIds()).toEqual(['booking-1']);
    expect(second.getSelectedIds()).toEqual(['booking-2']);
    expect(emailSelectionStore.getCustomization('booking-1')).toEqual({
      additional_hint_text: 'First',
    });
    expect(second.getCustomization('booking-1')).toEqual({ additional_hint_text: 'Second' });

    // Act
    emailSelectionStore.reset();

    // Assert
    expect(second.getSelectedIds()).toEqual(['booking-2']);
    expect(second.getCustomization('booking-1')).toEqual({ additional_hint_text: 'Second' });
  });

  it('EmailSelectionStore_CallerOwnedInputs_Expect_SelectionAndCustomizationAreCopied', () => {
    // Arrange
    const ids = ['booking-1'];
    const customization = { additional_hint_text: 'Original' };
    emailSelectionStore.selectAll(ids);
    emailSelectionStore.setCustomization('booking-1', customization);

    // Act
    ids.push('booking-2');
    customization.additional_hint_text = 'Changed outside';

    // Assert
    expect(emailSelectionStore.getSelectedIds()).toEqual(['booking-1']);
    expect(emailSelectionStore.getCustomization('booking-1')).toEqual({
      additional_hint_text: 'Original',
    });

    // Act
    emailSelectionStore.toggleSelection('booking-1');
    emailSelectionStore.setCustomization('booking-1', { additional_hint_text: 'Changed inside' });

    // Assert
    expect(ids).toEqual(['booking-1', 'booking-2']);
    expect(customization).toEqual({ additional_hint_text: 'Changed outside' });
  });

  it('EmailSelectionComponents_ServerRendering_Expect_NoBrowserTimeZoneGuessAndOverridePreserved', () => {
    // Arrange
    const booking: AdminBooking = {
      id: '1',
      documentId: 'booking-1',
      contact_person: { first_name: 'Alex', last_name: 'Family', email: 'alex@example.com' },
      confirmation: {
        id: 'confirmation-1',
        confirmation_sent: false,
        assigned_time_slot: {
          id: 'slot-1',
          documentId: 'slot-1',
          start: '2024-12-05T23:30:00Z',
          end: '2024-12-06T00:00:00Z',
        },
      },
    };
    const snapshot = structuredClone(booking);
    const formatDateTime = vi.spyOn(Date.prototype, 'toLocaleString');
    const resolveTimeZone = vi.spyOn(Intl, 'DateTimeFormat');
    const selectorProps = {
      focusBookingId: null,
      bookings: [booking],
      visibleBookings: [booking],
      totalBookings: 1,
      maxTimeSlots: 3,
    };

    // Act
    const selector = render(BookingSelector, { props: selectorProps });
    const customizer = render(EmailCustomizer, {
      props: {
        selectedBookings: [booking],
        customizations: new Map(),
        inputs: new Map(),
        failedFields: new Map(),
        onInput: vi.fn(),
        onRetry: vi.fn(),
        onRestore: vi.fn(),
        canEdit: () => false,
        onCustomizationChange: vi.fn(() => false),
      },
    });
    const overridden = {
      ...booking,
      confirmation: {
        ...booking.confirmation!,
        assigned_time_slot_overwrite: '2024-12-06T18:30:00.000Z',
      },
    };
    const overrideSelector = render(BookingSelector, {
      props: { ...selectorProps, bookings: [overridden], visibleBookings: [overridden] },
    });

    // Assert
    expect(formatDateTime).not.toHaveBeenCalled();
    expect(resolveTimeZone).not.toHaveBeenCalled();
    expect(selector.body).toContain('Alex Family');
    expect(customizer.body).toContain('Standard-Zeitslot:');
    expect(overrideSelector.body).not.toContain('2024-12-06');
    expect(overrideSelector.body).not.toContain('Freitag');
    expect(booking).toEqual(snapshot);
  });
});
