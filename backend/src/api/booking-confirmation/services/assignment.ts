import type { Core, Data } from '@strapi/strapi';
import { withBookingHistoryChange } from '../../../utils/bookingHistory';
import { isPlanningOpen, lockPlanningConfig } from '../../../utils/planningConfig';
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
  assigned_team?: string | null;
}

type ConfirmationDeliveryAssignment = Pick<
  Required<ConfirmationPatch>,
  'assigned_time_slot' | 'assigned_time_slot_overwrite' | 'additional_hint_text'
>;

export function confirmationDeliveryAssignment(
  current: Data.ContentType<typeof confirmationUid> | null
): ConfirmationDeliveryAssignment {
  return {
    assigned_time_slot: current?.assigned_time_slot?.documentId ?? null,
    assigned_time_slot_overwrite: normalizeAppointmentTimestamp(
      current?.assigned_time_slot_overwrite ?? null
    ),
    additional_hint_text: current?.additional_hint_text ?? null,
  };
}

export function hasConfirmationDeliveryChange(
  before: ConfirmationDeliveryAssignment,
  after: ConfirmationDeliveryAssignment
): boolean {
  // Slot identity and override representation also feed customized email placeholders.
  return (
    before.assigned_time_slot !== after.assigned_time_slot ||
    before.assigned_time_slot_overwrite !== after.assigned_time_slot_overwrite ||
    before.additional_hint_text !== after.additional_hint_text
  );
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
  allowCapacityOverride: boolean;
} {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new AssignmentError('badRequest', 'Provide confirmation fields in the data object.');
  }
  const customizationFields = ['assigned_time_slot_overwrite', 'additional_hint_text'] as const;
  const allowedFields = [
    ...(creating ? ['booking'] : []),
    'assigned_time_slot',
    'assigned_team',
    'allow_capacity_override',
    ...customizationFields,
  ];
  if (Object.keys(data).some((key) => !allowedFields.includes(key))) {
    throw new AssignmentError(
      'badRequest',
      'Only assignment and customization fields may be saved here.'
    );
  }
  const input = data as Record<string, unknown>;
  if ('allow_capacity_override' in input && typeof input.allow_capacity_override !== 'boolean') {
    throw new AssignmentError('badRequest', 'Provide a boolean capacity override.');
  }
  const patch: ConfirmationPatch = {};
  for (const field of ['assigned_time_slot', 'assigned_team'] as const) {
    if (field in input) {
      patch[field] = input[field] === null ? null : documentId(input[field]);
    }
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
    allowCapacityOverride: input.allow_capacity_override === true,
  };
}

function requirePlanningOpen(config: Data.ContentType<typeof configUid> | null, now: Date): void {
  if (!config) {
    throw new AssignmentError(
      'badRequest',
      'Assignment configuration is unavailable. Ask an administrator to repair it.'
    );
  }
  // Enforce route_planning_deadline check
  // If before deadline, reject update
  if (!isPlanningOpen(config, now)) {
    throw new AssignmentError(
      'forbidden',
      'Assignments are allowed only after a valid route planning deadline.'
    );
  }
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
    populate: { confirmation: { populate: ['assigned_time_slot', 'assigned_team'] } },
  });
  if (!booking) throw new AssignmentError('notFound', 'Booking not found. Reload the bookings.');
  return booking;
}

async function requireAvailableSlot(
  strapi: Core.Strapi,
  slotId: string | null,
  changed: boolean,
  allowCapacityOverride: boolean
): Promise<Data.ContentType<'api::time-slot.time-slot'> | null> {
  if (slotId === null) return null;
  const slot = await strapi.documents('api::time-slot.time-slot').findOne({ documentId: slotId });
  if (!slot) {
    throw new AssignmentError('notFound', 'Time slot not found. Reload the available slots.');
  }
  if (changed && (!Number.isInteger(slot.max_bookings) || slot.max_bookings < 1)) {
    throw new AssignmentError(
      'badRequest',
      'Time slot capacity is unavailable. Ask an administrator to repair it.'
    );
  }
  // Count linked bookings, not detached confirmations left by native one-to-one replacement.
  const occupancy = await strapi.documents(bookingUid).count({
    filters: { confirmation: { assigned_time_slot: { documentId: slotId } } },
  });
  if (changed && !allowCapacityOverride && occupancy >= slot.max_bookings) {
    throw new AssignmentError('conflict', 'This time slot is full. Choose another slot.');
  }
  return slot;
}

async function requireAvailableTeam(
  strapi: Core.Strapi,
  teamId: string | null,
  slotId: string | null
): Promise<void> {
  if (teamId === null) return;
  if (slotId === null) {
    throw new AssignmentError('badRequest', 'Assign a time slot before assigning a team.');
  }
  if (!(await strapi.documents('api::team.team').findOne({ documentId: teamId }))) {
    throw new AssignmentError('notFound', 'Team not found. Reload the available teams.');
  }
}

function relationAppointmentPatch(
  current: Data.ContentType<typeof confirmationUid> | null,
  patch: ConfirmationPatch,
  slot: Data.ContentType<'api::time-slot.time-slot'> | null
): ConfirmationPatch {
  const slotChanged =
    (current?.assigned_time_slot?.documentId ?? null) !== (slot?.documentId ?? null);
  const teamChanged =
    patch.assigned_team !== undefined &&
    patch.assigned_team !== (current?.assigned_team?.documentId ?? null);
  if ((!slotChanged && !teamChanged) || patch.assigned_time_slot_overwrite !== undefined)
    return patch;
  if (!current?.confirmation_sent) return { ...patch, assigned_time_slot_overwrite: null };
  const override = normalizeAppointmentTimestamp(current.assigned_time_slot_overwrite ?? null);
  const appointment =
    override ?? normalizeAppointmentTimestamp(current.assigned_time_slot?.start ?? null);
  return {
    ...patch,
    assigned_time_slot_overwrite:
      override ??
      (appointment === normalizeAppointmentTimestamp(slot?.start ?? null) ? null : appointment),
  };
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async mutate({
    confirmationId,
    data,
    actor,
    now,
  }: AssignmentRequest): Promise<Data.ContentType<typeof confirmationUid>> {
    const {
      bookingId,
      patch: submittedPatch,
      allowCapacityOverride,
    } = assignmentInput(data, confirmationId === null);
    return strapi.db.transaction(async ({ trx }) => {
      requirePlanningOpen(await lockPlanningConfig(strapi, trx), now);
      const booking = await assignmentBooking(strapi, bookingId, confirmationId);
      const current = booking.confirmation;
      const before = {
        ...confirmationDeliveryAssignment(current),
        assigned_team: current?.assigned_team?.documentId ?? null,
        confirmation_sent: current?.confirmation_sent ?? false,
      };
      let patch: ConfirmationPatch;
      try {
        patch = resolveAppointmentPatch(submittedPatch);
      } catch (error) {
        if (error instanceof TypeError) throw new AssignmentError('badRequest', error.message);
        throw error;
      }
      const allocation = { ...before, ...patch };
      const slot = await requireAvailableSlot(
        strapi,
        allocation.assigned_time_slot,
        before.assigned_time_slot !== allocation.assigned_time_slot,
        allowCapacityOverride
      );
      await requireAvailableTeam(strapi, allocation.assigned_team, allocation.assigned_time_slot);
      patch = relationAppointmentPatch(current, patch, slot);
      const after = { ...before, ...patch };
      const changed = Object.entries(patch).some(([field, value]) => before[field] !== value);
      if (hasConfirmationDeliveryChange(before, after)) after.confirmation_sent = false;

      const confirmations = strapi.documents(confirmationUid);
      const output = {
        fields: ['confirmation_sent', 'assigned_time_slot_overwrite', 'additional_hint_text'],
        populate: {
          assigned_time_slot: { fields: ['documentId', 'start', 'end'] },
          assigned_team: { fields: ['documentId', 'name', 'date'] },
        },
      } satisfies Pick<Parameters<typeof confirmations.findOne>[0], 'fields' | 'populate'>;
      const change = { actor, before, after };
      if (!current) {
        return withBookingHistoryChange(strapi, confirmationUid, change, () =>
          confirmations.create({
            ...output,
            data: {
              booking: booking.documentId,
              ...patch,
              assigned_time_slot: after.assigned_time_slot,
              assigned_team: after.assigned_team,
              confirmation_sent: false,
              additional_hint_type:
                strapi.contentType(confirmationUid).attributes.additional_hint_type.default,
            },
          })
        );
      }
      if (!changed) {
        return confirmations.findOne({
          ...output,
          documentId: current.documentId,
        });
      }
      return withBookingHistoryChange(strapi, confirmationUid, change, () =>
        confirmations.update({
          ...output,
          documentId: current.documentId,
          data: { ...patch, confirmation_sent: after.confirmation_sent },
        })
      );
    });
  },
});
