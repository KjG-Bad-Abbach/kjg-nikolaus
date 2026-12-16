import type { Core } from '@strapi/strapi';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { medianSlotDuration_ms } from '@kjg/booking-completion/appointment';
import createAssignment, { AssignmentError } from '@/api/booking-confirmation/services/assignment';

const configUid = 'api::config.config';
const bookingUid = 'api::booking.booking';
const confirmationUid = 'api::booking-confirmation.booking-confirmation';
const slotUid = 'api::time-slot.time-slot';
const bookingId = 'booking-document';
const confirmationId = 'confirmation-document';
const destinationId = 'destination-slot';
const deadline = '2026-11-16T12:00:00.000Z';

function unexpectedCall(operation: string): Mock<() => never> {
  return vi.fn((): never => {
    throw new Error(`Unexpected persistence operation: ${operation}`);
  });
}

function findDocument<T>(
  expectedId: string,
  document: T
): Mock<(query: { documentId: string }) => Promise<T>> {
  return vi.fn(async ({ documentId }: { documentId: string }): Promise<T> => {
    if (documentId !== expectedId) throw new Error(`Unexpected document lookup: ${documentId}`);
    return document;
  });
}

function createHarness(action: 'create' | 'update', capacity: unknown) {
  const booking = {
    documentId: bookingId,
    confirmation:
      action === 'update'
        ? {
            documentId: confirmationId,
            assigned_time_slot: { documentId: 'original-slot' },
            confirmation_sent: true,
            additional_hint_text: 'Saved hint',
          }
        : null,
  };
  const findSlot = findDocument(destinationId, {
    documentId: destinationId,
    max_bookings: capacity,
  });
  const count = unexpectedCall('booking.count');
  const create = unexpectedCall('confirmation.create');
  const update = unexpectedCall('confirmation.update');
  const addHistoryEntry = unexpectedCall('booking.addHistoryEntry');
  const documents = new Map<string, object>([
    [
      configUid,
      { findFirst: async () => ({ route_planning_deadline: deadline, max_time_slots: 2 }) },
    ],
    [bookingUid, { findOne: findDocument(bookingId, booking), count }],
    [
      confirmationUid,
      {
        findOne:
          action === 'update'
            ? findDocument(confirmationId, { booking: { documentId: bookingId } })
            : unexpectedCall('confirmation.findOne during creation'),
        create,
        update,
      },
    ],
    [slotUid, { findOne: findSlot }],
  ]);
  const trx = (table: string) => {
    if (table !== 'configs') throw new Error(`Unexpected transaction table: ${table}`);
    return {
      select: () => ({
        orderBy: () => ({ forUpdate: () => ({ first: async () => ({ id: 1 }) }) }),
      }),
    };
  };
  const strapi = {
    documents(uid: string) {
      if (!documents.has(uid)) throw new Error(`Unexpected document collection: ${uid}`);
      return documents.get(uid);
    },
    db: {
      transaction: (run: (context: { trx: typeof trx }) => Promise<unknown>) => run({ trx }),
      metadata: {
        get(uid: string) {
          if (uid !== configUid) throw new Error(`Unexpected metadata lookup: ${uid}`);
          return { tableName: 'configs' };
        },
      },
    },
    service(uid: string) {
      if (uid !== bookingUid) throw new Error(`Unexpected service lookup: ${uid}`);
      return { addHistoryEntry };
    },
  };
  const service = createAssignment({ strapi: strapi as unknown as Core.Strapi });
  return { service, findSlot, count, create, update, addHistoryEntry };
}

describe('Assignment destination capacity', () => {
  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [false, true].flatMap((allowCapacityOverride) =>
        [undefined, null, 0, -1, 1.5, '2', NaN, Infinity].map((capacity) => ({
          action,
          capacity,
          allowCapacityOverride,
        }))
      )
    )
  )(
    'mutate($action)_InvalidDestinationCapacity($capacity)_CapacityOverride($allowCapacityOverride)_Expect_UnavailableInventoryWithoutWrites',
    async ({ action, capacity, allowCapacityOverride }) => {
      // Arrange
      const { service, findSlot, count, create, update, addHistoryEntry } = createHarness(
        action,
        capacity
      );

      // Act
      const result = service.mutate({
        confirmationId: action === 'create' ? null : confirmationId,
        data: {
          ...(action === 'create' ? { booking: bookingId } : {}),
          assigned_time_slot: destinationId,
          allow_capacity_override: allowCapacityOverride,
          additional_hint_text: 'Must not persist',
        },
        actor: { id: 42 },
        now: new Date('2026-11-16T12:00:00.001Z'),
      });

      // Assert
      await expect(result).rejects.toBeInstanceOf(AssignmentError);
      await expect(result).rejects.toMatchObject({
        response: 'badRequest',
        message: 'Time slot capacity is unavailable. Ask an administrator to repair it.',
      });
      expect(findSlot).toHaveBeenCalled();
      expect(count).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(addHistoryEntry).not.toHaveBeenCalled();
    }
  );
});

describe('Direct visit duration', () => {
  it.each([
    { durations_ms: [], expected_ms: null },
    { durations_ms: [0, -1, NaN], expected_ms: null },
    { durations_ms: [60_000], expected_ms: 60_000 },
    { durations_ms: [900_000, 60_000, 0, 120_000], expected_ms: 120_000 },
    { durations_ms: [240_000, 120_000, NaN, 30_000, 20_000], expected_ms: 75_000 },
    { durations_ms: [2, 1], expected_ms: 2 },
  ])(
    'medianSlotDuration_ms_Durations($durations_ms)_Expect_$expected_ms',
    ({ durations_ms, expected_ms }) => {
      // Arrange
      const start_ms = Date.parse('2026-12-06T17:00:00Z');
      const slots = durations_ms.map((duration_ms) => ({
        start: new Date(start_ms).toISOString(),
        end: Number.isFinite(duration_ms)
          ? new Date(start_ms + duration_ms).toISOString()
          : 'invalid',
      }));

      // Act
      const result_ms = medianSlotDuration_ms(slots);

      // Assert
      expect(result_ms).toBe(expected_ms);
    }
  );
});
