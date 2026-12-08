import { describe, it, expect } from 'vitest';
import {
  getBookingStatus,
  getBookingStatusLabel,
  getBookingStatusColor,
  getBookingStatusIcon,
  canAdminAssignSlots,
  isReadyForConfirmation,
} from './derivedBookingStores.svelte';
import type { AdminBooking } from '$lib/types/admin';

describe('derivedBookingStores', () => {
  const completeBooking: AdminBooking = {
    id: 'complete',
    documentId: 'complete',
    contact_person: {
      first_name: 'John',
      last_name: 'Doe',
      email: 'john@example.com',
      phone_number: '123456789',
    },
    location: { street: 'Main St', house_number: '1', zip_code: '12345', place: 'City' },
    present_location: 'Hallway',
    time_slots: [1, 2].map((index) => ({
      documentId: `slot-${index}`,
      start: '2024-12-05T19:00:00Z',
      end: '2024-12-05T19:30:00Z',
    })),
    children: [{ name: 'Child', identification_trait: 'Red shirt', speech: 'Likes candy' }],
  };

  describe('getBookingStatus', () => {
    it.each([
      {
        field: 'Contact',
        updates: { contact_person: { ...completeBooking.contact_person, phone_number: ' \t' } },
        routeComplete: true,
      },
      { field: 'GiftLocation', updates: { present_location: ' \t' }, routeComplete: true },
      {
        field: 'MissingGiftLocation',
        updates: { present_location: undefined },
        routeComplete: true,
      },
      ...(['name', 'identification_trait', 'speech'] as const).map((field) => ({
        field: `Child${field}`,
        updates: { children: [{ ...completeBooking.children![0], [field]: ' \t' }] },
        routeComplete: true,
      })),
      {
        field: 'Preferences',
        updates: { time_slots: completeBooking.time_slots!.slice(0, 1) },
        routeComplete: false,
      },
      {
        field: 'Address',
        updates: { location: { ...completeBooking.location!, street: ' \t' } },
        routeComplete: false,
      },
    ])(
      'GetBookingStatus_MissingField_Expect_PublicCompletionRules ($field)',
      ({ updates, routeComplete }) => {
        // Arrange
        const booking = { ...completeBooking, ...updates };

        // Act
        const status = getBookingStatus(booking, 2);

        // Assert
        expect(status.isRoutePlanningFilled).toBe(routeComplete);
        expect(status.isEverythingFilled).toBe(false);
      },
    );

    it('GetBookingStatus_ConfiguredPreferenceCount_Expect_CompletionAtConfiguredCount', () => {
      // Arrange
      const booking = completeBooking;

      // Act
      const configured = getBookingStatus(booking, 2);
      const insufficient = getBookingStatus(booking, 3);
      const exceeded = getBookingStatus(booking, 1);

      // Assert
      expect(configured.isEverythingFilled).toBe(true);
      expect(insufficient.isRoutePlanningFilled).toBe(false);
      expect(insufficient.isEverythingFilled).toBe(false);
      expect(exceeded.isRoutePlanningFilled).toBe(true);
      expect(exceeded.isEverythingFilled).toBe(true);
    });

    it('should return incomplete status when nothing is filled', () => {
      const booking: AdminBooking = {
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: '',
          last_name: '',
          email: '',
        },
        location: undefined,
        time_slots: undefined,
        children: undefined,
      };

      const status = getBookingStatus(booking);

      expect(status.isContactFilled).toBe(false);
      expect(status.isLocationFilled).toBe(false);
      expect(status.areTimeSlotsFilled).toBe(false);
      expect(status.areChildrenFilled).toBe(false);
      expect(status.isRoutePlanningFilled).toBe(false);
      expect(status.isEverythingFilled).toBe(false);
    });

    it('should return route planning status when contact and location and time slots are filled', () => {
      const booking: AdminBooking = {
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: 'John',
          last_name: 'Doe',
          email: 'john@example.com',
          phone_number: '123456789',
        },
        location: {
          street: 'Main St',
          house_number: '123',
          zip_code: '12345',
          place: 'City',
        },
        time_slots: [
          {
            id: '1',
            documentId: 'ts-1',
            start: '2024-12-05T19:30+01:00',
            end: '2024-12-05T20:00+01:00',
          },
          {
            id: '2',
            documentId: 'ts-2',
            start: '2024-12-06T19:30+01:00',
            end: '2024-12-06T20:00+01:00',
          },
          {
            id: '3',
            documentId: 'ts-3',
            start: '2024-12-07T19:30+01:00',
            end: '2024-12-07T20:00+01:00',
          },
        ],
        children: undefined,
      };

      const status = getBookingStatus(booking);

      expect(status.isContactFilled).toBe(true);
      expect(status.isLocationFilled).toBe(true);
      expect(status.areTimeSlotsFilled).toBe(true);
      expect(status.areChildrenFilled).toBe(false);
      expect(status.isRoutePlanningFilled).toBe(true);
      expect(status.isEverythingFilled).toBe(false);
    });

    it('should return complete status when everything is filled', () => {
      const booking: AdminBooking = {
        present_location: 'Hallway',
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: 'John',
          last_name: 'Doe',
          email: 'john@example.com',
          phone_number: '123456789',
        },
        location: {
          street: 'Main St',
          house_number: '123',
          zip_code: '12345',
          place: 'City',
        },
        time_slots: [
          {
            id: '1',
            documentId: 'ts-1',
            start: '2024-12-05T19:30+01:00',
            end: '2024-12-05T20:00+01:00',
          },
          {
            id: '2',
            documentId: 'ts-2',
            start: '2024-12-06T19:30+01:00',
            end: '2024-12-06T20:00+01:00',
          },
          {
            id: '3',
            documentId: 'ts-3',
            start: '2024-12-07T19:30+01:00',
            end: '2024-12-07T20:00+01:00',
          },
        ],
        children: [
          {
            id: '1',
            name: 'Child 1',
            identification_trait: 'Red shirt',
            speech: 'Likes candy',
          },
        ],
      };

      const status = getBookingStatus(booking);

      expect(status.isContactFilled).toBe(true);
      expect(status.isLocationFilled).toBe(true);
      expect(status.areTimeSlotsFilled).toBe(true);
      expect(status.areChildrenFilled).toBe(true);
      expect(status.isRoutePlanningFilled).toBe(true);
      expect(status.isEverythingFilled).toBe(true);
    });

    it('should handle custom maxTimeSlots', () => {
      const booking: AdminBooking = {
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: 'John',
          last_name: 'Doe',
          email: 'john@example.com',
          phone_number: '123456789',
        },
        location: {
          street: 'Main St',
          house_number: '123',
          zip_code: '12345',
          place: 'City',
        },
        time_slots: [
          {
            id: '1',
            documentId: 'ts-1',
            start: '2024-12-05T19:30+01:00',
            end: '2024-12-05T20:00+01:00',
          },
          {
            id: '2',
            documentId: 'ts-2',
            start: '2024-12-06T19:30+01:00',
            end: '2024-12-06T20:00+01:00',
          },
        ],
      };

      const status = getBookingStatus(booking, 2);
      expect(status.areTimeSlotsFilled).toBe(true);

      const statusWith3 = getBookingStatus(booking, 3);
      expect(statusWith3.areTimeSlotsFilled).toBe(false);
    });

    it('should handle missing children array', () => {
      const booking: AdminBooking = {
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: 'John',
          last_name: 'Doe',
          email: 'john@example.com',
          phone_number: '123456789',
        },
        location: {
          street: 'Main St',
          house_number: '123',
          zip_code: '12345',
          place: 'City',
        },
        time_slots: [
          {
            id: '1',
            documentId: 'ts-1',
            start: '2024-12-05T19:30+01:00',
            end: '2024-12-05T20:00+01:00',
          },
          {
            id: '2',
            documentId: 'ts-2',
            start: '2024-12-06T19:30+01:00',
            end: '2024-12-06T20:00+01:00',
          },
          {
            id: '3',
            documentId: 'ts-3',
            start: '2024-12-07T19:30+01:00',
            end: '2024-12-07T20:00+01:00',
          },
        ],
      };

      const status = getBookingStatus(booking);
      expect(status.areChildrenFilled).toBe(false);
    });

    it('should require all child fields to be filled', () => {
      const bookingWithPartialChild: AdminBooking = {
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: 'John',
          last_name: 'Doe',
          email: 'john@example.com',
          phone_number: '123456789',
        },
        location: {
          street: 'Main St',
          house_number: '123',
          zip_code: '12345',
          place: 'City',
        },
        time_slots: [
          {
            id: '1',
            documentId: 'ts-1',
            start: '2024-12-05T19:30+01:00',
            end: '2024-12-05T20:00+01:00',
          },
          {
            id: '2',
            documentId: 'ts-2',
            start: '2024-12-06T19:30+01:00',
            end: '2024-12-06T20:00+01:00',
          },
          {
            id: '3',
            documentId: 'ts-3',
            start: '2024-12-07T19:30+01:00',
            end: '2024-12-07T20:00+01:00',
          },
        ],
        children: [
          {
            id: '1',
            name: 'Child 1',
            identification_trait: 'Red shirt',
            speech: '', // Missing speech
          },
        ],
      };

      const status = getBookingStatus(bookingWithPartialChild);
      expect(status.areChildrenFilled).toBe(false);
    });
  });

  it.each([
    { assigned: true, sent: false, complete: false, expected: true },
    { assigned: true, sent: false, complete: true, expected: true },
    { assigned: true, sent: undefined, complete: false, expected: true },
    { assigned: true, sent: true, complete: false, expected: false },
    { assigned: false, sent: false, complete: true, expected: false },
    { assigned: false, sent: true, complete: true, expected: false },
    { assigned: null, sent: false, complete: true, expected: false },
  ])(
    'IsReadyForConfirmation_Conditions_Expect_AssignedUnsentOnly ($assigned, $sent, $complete, $expected)',
    ({ assigned, sent, complete, expected }) => {
      // Arrange
      const booking: AdminBooking = {
        ...(complete
          ? completeBooking
          : {
              id: 'incomplete',
              documentId: 'incomplete',
              contact_person: completeBooking.contact_person,
            }),
        confirmation: {
          id: 'confirmation',
          ...(sent === undefined ? {} : { confirmation_sent: sent }),
          assigned_team: { documentId: 'team-a', name: 'Team A', date: '2024-12-06' },
          assigned_time_slot: assigned
            ? completeBooking.time_slots![0]
            : assigned === null
              ? null
              : undefined,
        } as AdminBooking['confirmation'],
      };

      // Act
      const ready = isReadyForConfirmation(booking);

      // Assert
      expect(ready).toBe(expected);
      expect(getBookingStatus(booking, 2).isEverythingFilled).toBe(complete);
      expect(isReadyForConfirmation({ ...booking, confirmation: undefined })).toBe(false);
    },
  );

  describe('getBookingStatusLabel', () => {
    it('GetBookingStatusLabel_CompleteBooking_Expect_GermanCompletionLabel', () => {
      // Arrange
      const booking: AdminBooking = {
        present_location: 'Hallway',
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: 'John',
          last_name: 'Doe',
          email: 'john@example.com',
          phone_number: '123456789',
        },
        location: {
          street: 'Main St',
          house_number: '123',
          zip_code: '12345',
          place: 'City',
        },
        time_slots: [
          {
            id: '1',
            documentId: 'ts-1',
            start: '2024-12-05T19:30+01:00',
            end: '2024-12-05T20:00+01:00',
          },
          {
            id: '2',
            documentId: 'ts-2',
            start: '2024-12-06T19:30+01:00',
            end: '2024-12-06T20:00+01:00',
          },
          {
            id: '3',
            documentId: 'ts-3',
            start: '2024-12-07T19:30+01:00',
            end: '2024-12-07T20:00+01:00',
          },
        ],
        children: [
          {
            id: '1',
            name: 'Child 1',
            identification_trait: 'Red shirt',
            speech: 'Likes candy',
          },
        ],
      };

      // Act
      const label = getBookingStatusLabel(booking);
      // Assert
      expect(label).toBe('Vollständig');
    });

    it('GetBookingStatusLabel_PlanningCompleteBooking_Expect_GermanPlanningDataLabel', () => {
      // Arrange
      const booking: AdminBooking = {
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: 'John',
          last_name: 'Doe',
          email: 'john@example.com',
          phone_number: '123456789',
        },
        location: {
          street: 'Main St',
          house_number: '123',
          zip_code: '12345',
          place: 'City',
        },
        time_slots: [
          {
            id: '1',
            documentId: 'ts-1',
            start: '2024-12-05T19:30+01:00',
            end: '2024-12-05T20:00+01:00',
          },
          {
            id: '2',
            documentId: 'ts-2',
            start: '2024-12-06T19:30+01:00',
            end: '2024-12-06T20:00+01:00',
          },
          {
            id: '3',
            documentId: 'ts-3',
            start: '2024-12-07T19:30+01:00',
            end: '2024-12-07T20:00+01:00',
          },
        ],
      };

      // Act
      const label = getBookingStatusLabel(booking);
      // Assert
      expect(label).toBe('Planungsangaben vollständig');
    });

    it('GetBookingStatusLabel_IncompleteBooking_Expect_GermanIncompleteLabel', () => {
      // Arrange
      const booking: AdminBooking = {
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: '',
          last_name: '',
          email: '',
        },
      };

      // Act
      const label = getBookingStatusLabel(booking);
      // Assert
      expect(label).toBe('Unvollständig');
    });
  });

  describe('getBookingStatusColor', () => {
    it('should return "green" for complete bookings', () => {
      const booking: AdminBooking = {
        present_location: 'Hallway',
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: 'John',
          last_name: 'Doe',
          email: 'john@example.com',
          phone_number: '123456789',
        },
        location: {
          street: 'Main St',
          house_number: '123',
          zip_code: '12345',
          place: 'City',
        },
        time_slots: [
          {
            id: '1',
            documentId: 'ts-1',
            start: '2024-12-05T19:30+01:00',
            end: '2024-12-05T20:00+01:00',
          },
          {
            id: '2',
            documentId: 'ts-2',
            start: '2024-12-06T19:30+01:00',
            end: '2024-12-06T20:00+01:00',
          },
          {
            id: '3',
            documentId: 'ts-3',
            start: '2024-12-07T19:30+01:00',
            end: '2024-12-07T20:00+01:00',
          },
        ],
        children: [
          {
            id: '1',
            name: 'Child 1',
            identification_trait: 'Red shirt',
            speech: 'Likes candy',
          },
        ],
      };

      const color = getBookingStatusColor(booking);
      expect(color).toBe('green');
    });

    it('should return "yellow" for route planning filled bookings', () => {
      const booking: AdminBooking = {
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: 'John',
          last_name: 'Doe',
          email: 'john@example.com',
          phone_number: '123456789',
        },
        location: {
          street: 'Main St',
          house_number: '123',
          zip_code: '12345',
          place: 'City',
        },
        time_slots: [
          {
            id: '1',
            documentId: 'ts-1',
            start: '2024-12-05T19:30+01:00',
            end: '2024-12-05T20:00+01:00',
          },
          {
            id: '2',
            documentId: 'ts-2',
            start: '2024-12-06T19:30+01:00',
            end: '2024-12-06T20:00+01:00',
          },
          {
            id: '3',
            documentId: 'ts-3',
            start: '2024-12-07T19:30+01:00',
            end: '2024-12-07T20:00+01:00',
          },
        ],
      };

      const color = getBookingStatusColor(booking);
      expect(color).toBe('yellow');
    });

    it('should return "red" for incomplete bookings', () => {
      const booking: AdminBooking = {
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: '',
          last_name: '',
          email: '',
        },
      };

      const color = getBookingStatusColor(booking);
      expect(color).toBe('red');
    });
  });

  describe('getBookingStatusIcon', () => {
    it('should return "✓" for complete bookings', () => {
      const booking: AdminBooking = {
        present_location: 'Hallway',
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: 'John',
          last_name: 'Doe',
          email: 'john@example.com',
          phone_number: '123456789',
        },
        location: {
          street: 'Main St',
          house_number: '123',
          zip_code: '12345',
          place: 'City',
        },
        time_slots: [
          {
            id: '1',
            documentId: 'ts-1',
            start: '2024-12-05T19:30+01:00',
            end: '2024-12-05T20:00+01:00',
          },
          {
            id: '2',
            documentId: 'ts-2',
            start: '2024-12-06T19:30+01:00',
            end: '2024-12-06T20:00+01:00',
          },
          {
            id: '3',
            documentId: 'ts-3',
            start: '2024-12-07T19:30+01:00',
            end: '2024-12-07T20:00+01:00',
          },
        ],
        children: [
          {
            id: '1',
            name: 'Child 1',
            identification_trait: 'Red shirt',
            speech: 'Likes candy',
          },
        ],
      };

      const icon = getBookingStatusIcon(booking);
      expect(icon).toBe('✓');
    });

    it('should return "⚠" for route planning filled bookings', () => {
      const booking: AdminBooking = {
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: 'John',
          last_name: 'Doe',
          email: 'john@example.com',
          phone_number: '123456789',
        },
        location: {
          street: 'Main St',
          house_number: '123',
          zip_code: '12345',
          place: 'City',
        },
        time_slots: [
          {
            id: '1',
            documentId: 'ts-1',
            start: '2024-12-05T19:30+01:00',
            end: '2024-12-05T20:00+01:00',
          },
          {
            id: '2',
            documentId: 'ts-2',
            start: '2024-12-06T19:30+01:00',
            end: '2024-12-06T20:00+01:00',
          },
          {
            id: '3',
            documentId: 'ts-3',
            start: '2024-12-07T19:30+01:00',
            end: '2024-12-07T20:00+01:00',
          },
        ],
      };

      const icon = getBookingStatusIcon(booking);
      expect(icon).toBe('⚠');
    });

    it('should return "✗" for incomplete bookings', () => {
      const booking: AdminBooking = {
        id: '1',
        documentId: 'doc-1',
        contact_person: {
          first_name: '',
          last_name: '',
          email: '',
        },
      };

      const icon = getBookingStatusIcon(booking);
      expect(icon).toBe('✗');
    });
  });

  describe('canAdminAssignSlots', () => {
    it('should return false when deadline is null', () => {
      // Arrange
      // Act
      // Assert
      expect(canAdminAssignSlots(null, Date.now())).toBe(false);
    });

    it('should return false when deadline is undefined', () => {
      // Arrange
      // Act
      // Assert
      expect(canAdminAssignSlots(undefined, Date.now())).toBe(false);
    });

    it('should return true when current time is after deadline', () => {
      // Arrange
      const pastDeadline = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      // Act
      // Assert
      expect(canAdminAssignSlots(pastDeadline, Date.now())).toBe(true);
    });

    it('should return false when current time is before deadline', () => {
      // Arrange
      const futureDeadline = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      // Act
      // Assert
      expect(canAdminAssignSlots(futureDeadline, Date.now())).toBe(false);
    });

    it('should handle edge case when deadline is exactly now', () => {
      // Arrange
      const timestamp_ms = Date.now();
      const now = new Date(timestamp_ms).toISOString();
      // Act
      const result = canAdminAssignSlots(now, timestamp_ms);
      // Assert
      expect(result).toBe(false);
    });
  });
});
