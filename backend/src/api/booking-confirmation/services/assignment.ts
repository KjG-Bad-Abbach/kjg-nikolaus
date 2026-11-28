import type { Core, Data } from '@strapi/strapi';
import {
  normalizeAppointmentTimestamp,
  resolveAppointmentPatch,
} from '@kjg/booking-completion/appointment';
import {
  ConfirmationInputError,
  validateConfirmationCustomization,
  type ConfirmationCustomization,
} from '../../../utils/ConfirmationEmail';

const confirmationUid = 'api::booking-confirmation.booking-confirmation';
const bookingUid = 'api::booking.booking';
const configUid = 'api::config.config';

export class AssignmentError extends Error {
  constructor(
    readonly response: 'badRequest' | 'forbidden' | 'notFound' | 'conflict',
    message: string
  ) {
    super(message);
  }
}

interface AssignmentRequest {
  confirmationId: string | null;
  data: unknown;
  actor: { id: number };
  now: Date;
}

interface ConfirmationPatch extends ConfirmationCustomization {
  assigned_time_slot?: string | null;
}

function documentId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AssignmentError('badRequest', 'Provide a non-empty document ID.');
  }
  return value.trim();
}

function assignmentInput(
  data: unknown,
  creating: boolean
): {
  bookingId: string | null;
  patch: ConfirmationPatch;
} {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new AssignmentError('badRequest', 'Provide confirmation fields in the data object.');
  }
  const customizationFields = ['assigned_time_slot_overwrite', 'additional_hint_text'] as const;
  const allowedFields = [
    ...(creating ? ['booking'] : []),
    'assigned_time_slot',
    ...customizationFields,
  ];
  if (Object.keys(data).some((key) => !allowedFields.includes(key))) {
    throw new AssignmentError(
      'badRequest',
      'Only assignment and customization fields may be saved here.'
    );
  }
  const input = data as Record<string, unknown>;
  const patch: ConfirmationPatch = {};
  if ('assigned_time_slot' in input) {
    patch.assigned_time_slot =
      input.assigned_time_slot === null ? null : documentId(input.assigned_time_slot);
  }
  const customization = Object.fromEntries(
    customizationFields.filter((field) => field in input).map((field) => [field, input[field]])
  );
  try {
    validateConfirmationCustomization(customization);
  } catch (error) {
    if (error instanceof ConfirmationInputError) {
      throw new AssignmentError('badRequest', error.message);
    }
    throw error;
  }
  Object.assign(patch, customization);
  if ('assigned_time_slot_overwrite' in patch) {
    patch.assigned_time_slot_overwrite = normalizeAppointmentTimestamp(
      patch.assigned_time_slot_overwrite
    );
  }
  return {
    bookingId: creating ? documentId(input.booking) : null,
    patch,
  };
}

function assignmentCapacity(config: Data.ContentType<typeof configUid> | null, now: Date): number {
  if (!config || !Number.isInteger(config.max_time_slots) || config.max_time_slots < 1) {
    throw new AssignmentError(
      'badRequest',
      'Assignment configuration is unavailable. Ask an administrator to repair it.'
    );
  }
  // Enforce route_planning_deadline check
  // If before deadline, reject update
  if (
    !config.route_planning_deadline ||
    !(now.getTime() > new Date(config.route_planning_deadline).getTime())
  ) {
    throw new AssignmentError(
      'forbidden',
      'Assignments are allowed only after a valid route planning deadline.'
    );
  }
  return config.max_time_slots;
}

async function assignmentBooking(
  strapi: Core.Strapi,
  bookingId: string | null,
  confirmationId: string | null
): Promise<Data.ContentType<typeof bookingUid>> {
  const existing =
    confirmationId === null
      ? null
      : await strapi.documents(confirmationUid).findOne({
          documentId: confirmationId,
          populate: ['booking'],
        });
  if (confirmationId !== null && !existing?.booking) {
    throw new AssignmentError('notFound', 'Booking confirmation not found. Reload the bookings.');
  }
  const booking = await strapi.documents(bookingUid).findOne({
    documentId: bookingId ?? existing.booking.documentId,
    populate: { confirmation: { populate: ['assigned_time_slot'] } },
  });
  if (!booking) throw new AssignmentError('notFound', 'Booking not found. Reload the bookings.');
  return booking;
}

async function requireAvailableSlot(
  strapi: Core.Strapi,
  slotId: string | null,
  changed: boolean,
  capacity: number
): Promise<void> {
  if (slotId === null) return;
  const slot = await strapi.documents('api::time-slot.time-slot').findOne({ documentId: slotId });
  if (!slot) {
    throw new AssignmentError('notFound', 'Time slot not found. Reload the available slots.');
  }
  // Count linked bookings, not detached confirmations left by native one-to-one replacement.
  const occupancy = await strapi.documents(bookingUid).count({
    filters: { confirmation: { assigned_time_slot: { documentId: slotId } } },
  });
  if (changed && occupancy >= capacity) {
    throw new AssignmentError('conflict', 'This time slot is full. Choose another slot.');
  }
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async mutate({
    confirmationId,
    data,
    actor,
    now,
  }: AssignmentRequest): Promise<Data.ContentType<typeof confirmationUid>> {
    const { bookingId, patch: submittedPatch } = assignmentInput(data, confirmationId === null);
    return strapi.db.transaction(async ({ trx }) => {
      // The singleton config row serializes assignment reads/writes across processes,
      // including creation when there is no confirmation row to lock yet.
      await trx(strapi.db.metadata.get(configUid).tableName)
        .select('id')
        .orderBy('id')
        .forUpdate()
        .first();
      const capacity = assignmentCapacity(await strapi.documents(configUid).findFirst(), now);
      const booking = await assignmentBooking(strapi, bookingId, confirmationId);
      const current = booking.confirmation;
      const before = {
        assigned_time_slot: current?.assigned_time_slot?.documentId ?? null,
        confirmation_sent: current?.confirmation_sent ?? false,
        assigned_time_slot_overwrite: normalizeAppointmentTimestamp(
          current?.assigned_time_slot_overwrite ?? null
        ),
        additional_hint_text: current?.additional_hint_text ?? null,
      };
      let patch: ConfirmationPatch;
      try {
        patch = resolveAppointmentPatch(submittedPatch);
      } catch (error) {
        if (error instanceof TypeError) throw new AssignmentError('badRequest', error.message);
        throw error;
      }
      const after = { ...before, ...patch, confirmation_sent: false };
      const changed = Object.entries(patch).some(([field, value]) => before[field] !== value);
      await requireAvailableSlot(
        strapi,
        after.assigned_time_slot,
        before.assigned_time_slot !== after.assigned_time_slot,
        capacity
      );

      const confirmations = strapi.documents(confirmationUid);
      const output = {
        fields: ['confirmation_sent', 'assigned_time_slot_overwrite', 'additional_hint_text'],
        populate: { assigned_time_slot: { fields: ['documentId', 'start', 'end'] } },
      } satisfies Pick<Parameters<typeof confirmations.findOne>[0], 'fields' | 'populate'>;
      let saved: Data.ContentType<typeof confirmationUid>;
      if (!current) {
        saved = await confirmations.create({
          ...output,
          data: {
            booking: booking.documentId,
            ...patch,
            assigned_time_slot: after.assigned_time_slot,
            confirmation_sent: false,
            additional_hint_type:
              strapi.contentType(confirmationUid).attributes.additional_hint_type.default,
          },
        });
      } else if (changed) {
        saved = await confirmations.update({
          ...output,
          documentId: current.documentId,
          data: { ...patch, confirmation_sent: false },
        });
      } else {
        return confirmations.findOne({
          ...output,
          documentId: current.documentId,
        });
      }
      if (changed) {
        await strapi.service(bookingUid).addHistoryEntry(booking.documentId, {
          actor,
          before,
          after,
        });
      }
      return saved;
    });
  },
});
