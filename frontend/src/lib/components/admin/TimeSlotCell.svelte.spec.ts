import { page } from 'vitest/browser';
import { describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import TimeSlotCell from './TimeSlotCell.svelte';
import type { AdminBooking, AssignmentInput, TimeSlot } from '$lib/types/admin';

const schedulingProps = {
  schedulingInputs: new Map<string, AssignmentInput>(),
  onTimeEdit: vi.fn(),
  onAssignTeam: vi.fn(),
  teams: [],
  teamCounts: new Map<string, number>(),
};

const createMockTimeSlot = (id: string, start: string, end: string, label?: string): TimeSlot => ({
  id,
  documentId: id,
  start,
  end,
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
      'Abend 1',
    );

    render(TimeSlotCell, {
      ...schedulingProps,
      timeSlots: [slot],
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    await expect.element(page.getByTestId('time-slot-label')).toHaveTextContent('Abend 1');
  });

  it('formats time slot as time range when no label provided', async () => {
    const slot = createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00');

    render(TimeSlotCell, {
      ...schedulingProps,
      timeSlots: [slot],
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    await expect.element(page.getByTestId('time-slot-label')).toHaveTextContent('03:00 - 03:30');
  });

  it('renders BookingCheckboxGroup with correct props', async () => {
    const slot = createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00');
    const bookings = [createMockBooking('1', 'Alice', 'Smith')];
    const assignments = new Map([['1', '1']]);
    const loadingBookings = new Set(['1']);
    const onAssign = vi.fn();
    const onHoverChange = vi.fn();

    render(TimeSlotCell, {
      ...schedulingProps,
      timeSlots: [slot],
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings,
      assignments,
      loadingBookings,
      maxBookings: 3,
      hoveredBookingId: '1',
      onAssign,
      onHoverChange,
    });

    await expect.element(page.getByTestId('booking-checkbox-group')).toBeInTheDocument();
  });

  it('passes correct slot ID to BookingCheckboxGroup', async () => {
    const slot = createMockTimeSlot(
      'slot-123',
      '2024-12-05T19:00:00+01:00',
      '2024-12-05T19:30:00+01:00',
    );

    render(TimeSlotCell, {
      ...schedulingProps,
      timeSlots: [slot],
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    await expect
      .element(page.getByTestId('time-slot-cell'))
      .toHaveAttribute('data-slot-id', 'slot-123');
  });

  it('renders with border and padding styling', async () => {
    const slot = createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00');

    render(TimeSlotCell, {
      ...schedulingProps,
      timeSlots: [slot],
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    const cell = page.getByTestId('time-slot-cell');
    await expect.element(cell).toHaveClass('rounded-lg');
    await expect.element(cell).toHaveClass('border');
    await expect.element(cell).toHaveClass('p-4');
  });

  it('TimeSlotCell_NoRawId_Expect_DocumentIdentity', async () => {
    // Arrange
    const slot: TimeSlot = {
      documentId: 'doc-slot-123',
      start: '2024-12-05T19:00:00+01:00',
      end: '2024-12-05T19:30:00+01:00',
    };

    // Act
    render(TimeSlotCell, {
      ...schedulingProps,
      timeSlots: [slot],
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    // Assert
    await expect
      .element(page.getByTestId('time-slot-cell'))
      .toHaveAttribute('data-slot-id', 'doc-slot-123');
  });

  it('handles empty label by formatting time range', async () => {
    const slot = createMockTimeSlot('1', '2024-12-05T14:30:00+01:00', '2024-12-05T15:00:00+01:00');
    slot.label = '';

    render(TimeSlotCell, {
      ...schedulingProps,
      timeSlots: [slot],
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    await expect.element(page.getByTestId('time-slot-label')).toHaveTextContent('22:30 - 23:00');
  });

  it('passes all props correctly to BookingCheckboxGroup', async () => {
    const slot = createMockTimeSlot(
      'slot-1',
      '2024-12-05T19:00:00+01:00',
      '2024-12-05T19:30:00+01:00',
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
    const onHoverChange = vi.fn();

    render(TimeSlotCell, {
      ...schedulingProps,
      timeSlots: [slot],
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings,
      assignments,
      loadingBookings,
      maxBookings: 5,
      hoveredBookingId: '2',
      onAssign,
      onHoverChange,
    });

    const group = page.getByTestId('booking-checkbox-group');
    await expect.element(group).toBeInTheDocument();
  });

  it('TimeSlotCell_ExplicitZone_Expect_ExactRange', async () => {
    // Arrange
    const slot = createMockTimeSlot('1', '2024-12-05T08:15:00+01:00', '2024-12-05T09:45:00+01:00');

    // Act
    render(TimeSlotCell, {
      ...schedulingProps,
      timeSlots: [slot],
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    // Assert
    const label = page.getByTestId('time-slot-label');
    await expect.element(label).toHaveTextContent('16:15 - 17:45');
  });

  it('handles null hoveredBookingId', async () => {
    const slot = createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00');

    render(TimeSlotCell, {
      ...schedulingProps,
      timeSlots: [slot],
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      hoveredBookingId: null,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    await expect.element(page.getByTestId('time-slot-cell')).toBeInTheDocument();
  });

  it('handles undefined hoveredBookingId with default', async () => {
    const slot = createMockTimeSlot('1', '2024-12-05T19:00:00+01:00', '2024-12-05T19:30:00+01:00');

    render(TimeSlotCell, {
      ...schedulingProps,
      timeSlots: [slot],
      canEdit: true,
      onShowDetails: vi.fn(),
      timeSlot: slot,
      timeZone: 'Asia/Tokyo',
      bookings: [],
      assignments: new Map(),
      loadingBookings: new Set<string>(),
      maxBookings: 3,
      onAssign: vi.fn(),
      onHoverChange: vi.fn(),
    });

    await expect.element(page.getByTestId('time-slot-cell')).toBeInTheDocument();
  });
});
