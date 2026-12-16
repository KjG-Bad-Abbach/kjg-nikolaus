import { page } from 'vitest/browser';
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import StatusBadge from './StatusBadge.svelte';
import type { AdminBooking } from '$lib/types/admin';

/**
 * Unit tests for StatusBadge component
 * Tests rendering of status badges with correct colors and icons
 */

describe('StatusBadge', () => {
  const createBooking = (overrides: Partial<AdminBooking> = {}): AdminBooking => ({
    id: '1',
    documentId: 'doc-1',
    present_location: 'Hallway',
    contact_person: {
      first_name: 'John',
      last_name: 'Doe',
      email: 'john@example.com',
      phone_number: '',
    },
    ...overrides,
  });

  it('should render complete badge with green background', async () => {
    // Arrange
    const booking = createBooking({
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
      children: [{ id: '1', name: 'Child 1', identification_trait: 'trait', speech: 'speech' }],
    });

    // Act
    render(StatusBadge, {
      booking,
      maxTimeSlots: 3,
    });

    // Assert
    const badgeLocator = page.getByTestId('status-badge');
    await expect.element(badgeLocator).toBeInTheDocument();
    await expect.element(badgeLocator).toHaveTextContent(/✓/);
    await expect.element(badgeLocator).toHaveTextContent(/Vollständig/);
    await expect.element(badgeLocator).toHaveClass('bg-green-100');
    await expect.element(badgeLocator).toHaveClass('text-green-800');
  });

  it('should render route planning badge with yellow background', async () => {
    // Arrange
    const booking = createBooking({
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
    });

    // Act
    render(StatusBadge, {
      booking,
      maxTimeSlots: 3,
    });

    // Assert
    const badgeLocator = page.getByTestId('status-badge');
    await expect.element(badgeLocator).toBeInTheDocument();
    await expect.element(badgeLocator).toHaveTextContent(/⚠/);
    await expect.element(badgeLocator).toHaveTextContent(/Planungsangaben vollständig/);
    await expect.element(badgeLocator).toHaveClass('bg-yellow-100');
    await expect.element(badgeLocator).toHaveClass('text-yellow-800');
  });

  it('should render incomplete badge with red background', async () => {
    // Arrange
    const booking = createBooking();

    // Act
    render(StatusBadge, {
      booking,
      maxTimeSlots: 3,
    });

    // Assert
    const badgeLocator = page.getByTestId('status-badge');
    await expect.element(badgeLocator).toBeInTheDocument();
    await expect.element(badgeLocator).toHaveTextContent(/✗/);
    await expect.element(badgeLocator).toHaveTextContent(/Unvollständig/);
    await expect.element(badgeLocator).toHaveClass('bg-red-100');
    await expect.element(badgeLocator).toHaveClass('text-red-800');
  });

  it('should respect maxTimeSlots prop for time slot checking', async () => {
    // Create booking with only 2 time slots but maxTimeSlots = 3
    const booking = createBooking({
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
      children: undefined,
    });

    render(StatusBadge, {
      booking,
      maxTimeSlots: 3,
    });

    // Should be incomplete because only 2 time slots < 3 maxTimeSlots
    const badgeLocator = page.getByTestId('status-badge');
    await expect.element(badgeLocator).toHaveTextContent(/Unvollständig/);
  });

  it('should handle custom maxTimeSlots value', async () => {
    // Create booking with 2 time slots and maxTimeSlots = 2
    const booking = createBooking({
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
      children: undefined,
    });

    render(StatusBadge, {
      booking,
      maxTimeSlots: 2,
    });

    // Should be route planning because 2 time slots >= 2 maxTimeSlots (with location and contact)
    const badgeLocator = page.getByTestId('status-badge');
    await expect.element(badgeLocator).toHaveTextContent(/Planungsangaben vollständig/);
  });

  it('should handle booking with null time_slots', async () => {
    const booking = createBooking({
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
      time_slots: undefined,
    });

    render(StatusBadge, {
      booking,
      maxTimeSlots: 3,
    });

    const badgeLocator = page.getByTestId('status-badge');
    await expect.element(badgeLocator).toHaveTextContent(/Unvollständig/);
    await expect.element(badgeLocator).toHaveClass('bg-red-100');
  });

  it('should handle booking with completely empty data', async () => {
    const booking: AdminBooking = {
      id: '1',
      documentId: 'doc-1',
      contact_person: {
        first_name: '',
        last_name: '',
        email: '',
        phone_number: '',
      },
    };

    render(StatusBadge, {
      booking,
      maxTimeSlots: 3,
    });

    const badgeLocator = page.getByTestId('status-badge');
    await expect.element(badgeLocator).toHaveTextContent(/Unvollständig/);
    await expect.element(badgeLocator).toHaveClass('bg-red-100');
    await expect.element(badgeLocator).toHaveClass('text-red-800');
    await expect.element(badgeLocator).toHaveTextContent(/✗/);
  });

  it('should show incomplete when only partial data exists', async () => {
    const booking = createBooking({
      contact_person: {
        first_name: 'John',
        last_name: 'Doe',
        email: 'john@example.com',
        phone_number: '',
      },
      location: {
        street: 'Main St',
        house_number: '123',
        zip_code: '',
        place: '',
      },
    });

    render(StatusBadge, {
      booking,
      maxTimeSlots: 3,
    });

    const badgeLocator = page.getByTestId('status-badge');
    await expect.element(badgeLocator).toHaveTextContent(/Unvollständig/);
    await expect.element(badgeLocator).toHaveClass('bg-red-100');
    await expect.element(badgeLocator).toHaveClass('text-red-800');
  });

  it('should display correct icon for each status', async () => {
    // Complete status
    const completeBooking = createBooking({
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
      children: [{ id: '1', name: 'Child 1', identification_trait: 'trait', speech: 'speech' }],
    });

    const { unmount: unmount1 } = render(StatusBadge, {
      booking: completeBooking,
      maxTimeSlots: 3,
    });

    await expect.element(page.getByTestId('status-badge')).toHaveTextContent(/✓/);

    unmount1();

    // Incomplete status
    const incompleteBooking = createBooking();
    render(StatusBadge, {
      booking: incompleteBooking,
      maxTimeSlots: 3,
    });

    await expect.element(page.getByTestId('status-badge')).toHaveTextContent(/✗/);
  });

  it('should handle booking with missing location (incomplete)', async () => {
    const booking = createBooking({
      contact_person: {
        first_name: 'John',
        last_name: 'Doe',
        email: 'john@example.com',
        phone_number: '123456789',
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
    });

    render(StatusBadge, {
      booking,
      maxTimeSlots: 3,
    });

    const badgeLocator = page.getByTestId('status-badge');
    await expect.element(badgeLocator).toHaveTextContent(/Unvollständig/);
    await expect.element(badgeLocator).toHaveClass('bg-red-100');
  });

  it('StatusBadge_MissingContact_Expect_RoutePlanning', async () => {
    // Arrange
    const booking = createBooking({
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
    });

    // Act
    render(StatusBadge, {
      booking,
      maxTimeSlots: 3,
    });

    // Assert
    const badgeLocator = page.getByTestId('status-badge');
    await expect.element(badgeLocator).toHaveTextContent(/Planungsangaben vollständig/);
  });

  it('should use default maxTimeSlots of 3 when not provided', async () => {
    const booking = createBooking({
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
    });

    render(StatusBadge, {
      booking,
    });

    const badgeLocator = page.getByTestId('status-badge');
    await expect.element(badgeLocator).toHaveTextContent(/Planungsangaben vollständig/);
  });

  it('StatusBadge_CompletionUpdates_Expect_OnlyCurrentStatusColors', async () => {
    // Arrange
    const greenBooking = createBooking({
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
      children: [{ id: '1', name: 'Child 1', identification_trait: 'trait', speech: 'speech' }],
    });

    const screen = render(StatusBadge, {
      booking: greenBooking,
      maxTimeSlots: 3,
    });

    for (const { booking, label, icon, color } of [
      { booking: greenBooking, label: 'Vollständig', icon: '✓', color: 'green' },
      {
        booking: { ...greenBooking, children: undefined },
        label: 'Planungsangaben vollständig',
        icon: '⚠',
        color: 'yellow',
      },
      { booking: createBooking(), label: 'Unvollständig', icon: '✗', color: 'red' },
    ]) {
      // Act
      await screen.rerender({ booking });

      // Assert
      const badge = page.getByTestId('status-badge');
      await expect.element(badge).toHaveTextContent(label);
      await expect.element(badge).toHaveTextContent(icon);
      await expect.element(badge).toHaveClass(`bg-${color}-100`);
      await expect.element(badge).toHaveClass(`text-${color}-800`);
      for (const otherColor of ['green', 'yellow', 'red'].filter((value) => value !== color)) {
        await expect.element(badge).not.toHaveClass(`bg-${otherColor}-100`);
        await expect.element(badge).not.toHaveClass(`text-${otherColor}-800`);
      }
    }
  });
});
