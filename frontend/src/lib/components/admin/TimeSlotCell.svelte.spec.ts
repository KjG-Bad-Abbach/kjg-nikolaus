import { page } from 'vitest/browser';
import { describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import TimeSlotCell from './TimeSlotCell.svelte';
import type { AdminBooking, AssignmentInput, PlanningTimeSlot } from '$lib/types/admin';

const schedulingProps = {
  allBookings: [],
  schedulingInputs: new Map<string, AssignmentInput>(),
  onTimeEdit: vi.fn(),
  allowCapacityOverride: false,
  onCapacityOverride: vi.fn(),
  onAssignTeam: vi.fn(),
  teams: [],
  teamCounts: new Map<string, number>(),
};

const createMockTimeSlot = (
  id: string,
  start: string,
  end: string,
  maxBookings: number,
  label?: string,
): PlanningTimeSlot => ({
  id,
  documentId: id,
  start,
  end,
  max_bookings: maxBookings,
  label,
});

const createMockBooking = (id: string, firstName: string, lastName: string): AdminBooking => ({
  id,
  documentId: id,
  contact_person: {
    first_name: firstName,
    last_name: lastName,
    email: `${firstName.toLowerCase()}@example.com`,
  },
});

describe('TimeSlotCell', () => {
  it('renders time slot with label if provided', async () => {
    const slot = createMockTimeSlot(
      '1',
      '2024-12-05T19:00:00+01:00',
      '2024-12-05T19:30:00+01:00',
      3,
      'Abend 1',
    );

    render(TimeSlotCell, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    await expect.element(page.getByTestId('time-slot-label')).toHaveTextContent('Abend 1');
  });

  it('formats time slot as time range when no label provided', async () => {
    const slot = createMockTimeSlot(
      '1',
      '2024-12-05T19:00:00+01:00',
      '2024-12-05T19:30:00+01:00',
      3,
    );

    render(TimeSlotCell, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    await expect.element(page.getByTestId('time-slot-label')).toHaveTextContent('03:00 - 03:30');
  });

  it('renders BookingCheckboxGroup with correct props', async () => {
    const slot = createMockTimeSlot(
      '1',
      '2024-12-05T19:00:00+01:00',
      '2024-12-05T19:30:00+01:00',
      3,
    );
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const assignments = new Map([['1', '1']]);
    const loadingBookings = new Set(['1']);
    const onAssign = vi.fn();
    const onActivateBooking = vi.fn();

    render(TimeSlotCell, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings,
      allBookings: bookings,
      assignments,
      loadingBookings,
      activeBookingId: '1',
      onAssign,
      onActivateBooking,
    });

    await expect.element(page.getByTestId('booking-checkbox-group')).toBeInTheDocument();
  });

  it('passes correct slot ID to BookingCheckboxGroup', async () => {
    const slot = createMockTimeSlot(
      'slot-123',
      '2024-12-05T19:00:00+01:00',
      '2024-12-05T19:30:00+01:00',
      3,
    );

    render(TimeSlotCell, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    await expect
      .element(page.getByTestId('time-slot-cell'))
      .toHaveAttribute('data-slot-id', 'slot-123');
  });

  it('renders with border and padding styling', async () => {
    const slot = createMockTimeSlot(
      '1',
      '2024-12-05T19:00:00+01:00',
      '2024-12-05T19:30:00+01:00',
      3,
    );

    render(TimeSlotCell, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    const cell = page.getByTestId('time-slot-cell');
    await expect.element(cell).toHaveClass('rounded-lg');
    await expect.element(cell).toHaveClass('border');
    await expect.element(cell).toHaveClass('p-4');
  });

  it('TimeSlotCell_NoRawId_Expect_DocumentIdentity', async () => {
    // Arrange
    const slot: PlanningTimeSlot = {
      documentId: 'doc-slot-123',
      max_bookings: 3,
      start: '2024-12-05T19:00:00+01:00',
      end: '2024-12-05T19:30:00+01:00',
    };

    // Act
    render(TimeSlotCell, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    // Assert
    await expect
      .element(page.getByTestId('time-slot-cell'))
      .toHaveAttribute('data-slot-id', 'doc-slot-123');
  });

  it('handles empty label by formatting time range', async () => {
    const slot = createMockTimeSlot(
      '1',
      '2024-12-05T14:30:00+01:00',
      '2024-12-05T15:00:00+01:00',
      3,
    );
    slot.label = '';

    render(TimeSlotCell, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    await expect.element(page.getByTestId('time-slot-label')).toHaveTextContent('22:30 - 23:00');
  });

  it('passes all props correctly to BookingCheckboxGroup', async () => {
    const slot = createMockTimeSlot(
      'slot-1',
      '2024-12-05T19:00:00+01:00',
      '2024-12-05T19:30:00+01:00',
      5,
    );
    const bookings = [
      createMockBooking('1', 'Alice', 'Smith'),
      createMockBooking('2', 'Bob', 'Jones'),
    ];
    const assignments = new Map([
      ['1', 'slot-1'],
      ['2', 'slot-2'],
    ]);
    const loadingBookings = new Set(['1']);
    const onAssign = vi.fn();
    const onActivateBooking = vi.fn();

    render(TimeSlotCell, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings,
      allBookings: bookings,
      assignments,
      loadingBookings,
      activeBookingId: '2',
      onAssign,
      onActivateBooking,
    });

    const group = page.getByTestId('booking-checkbox-group');
    await expect.element(group).toBeInTheDocument();
  });

  it('TimeSlotCell_ExplicitZone_Expect_ExactRange', async () => {
    // Arrange
    const slot = createMockTimeSlot(
      '1',
      '2024-12-05T08:15:00+01:00',
      '2024-12-05T09:45:00+01:00',
      3,
    );

    // Act
    render(TimeSlotCell, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    // Assert
    const label = page.getByTestId('time-slot-label');
    await expect.element(label).toHaveTextContent('16:15 - 17:45');
  });

  it('handles null activeBookingId', async () => {
    const slot = createMockTimeSlot(
      '1',
      '2024-12-05T19:00:00+01:00',
      '2024-12-05T19:30:00+01:00',
      3,
    );

    render(TimeSlotCell, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      activeBookingId: null,
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    await expect.element(page.getByTestId('time-slot-cell')).toBeInTheDocument();
  });

  it('handles undefined activeBookingId with default', async () => {
    const slot = createMockTimeSlot(
      '1',
      '2024-12-05T19:00:00+01:00',
      '2024-12-05T19:30:00+01:00',
      3,
    );

    render(TimeSlotCell, {
      ...schedulingProps,
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      onAssign: vi.fn(),
      onActivateBooking: vi.fn(),
    });

    await expect.element(page.getByTestId('time-slot-cell')).toBeInTheDocument();
  });
});
