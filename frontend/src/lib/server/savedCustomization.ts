import {
  isAppointmentTimestamp,
  normalizeAppointmentTimestamp,
  resolveAppointmentPatch,
} from '@kjg/booking-completion/appointment';
import { normalizeTeam, readVisitDuration_ms } from './adminBookingReads';
import { requirePositiveTimeSlotDuration } from '$lib/utils/timeSlotDuration';
import type { BookingCustomization, SavedAssignment } from '$lib/stores/emailSelectionStore.svelte';
import type { AssignmentPatch } from '$lib/types/admin';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function savedTimeSlot(value: unknown): SavedAssignment['assigned_time_slot'] {
  if (value === null) return null;
  if (
    !isRecord(value) ||
    typeof value.documentId !== 'string' ||
    !value.documentId.trim() ||
    !isAppointmentTimestamp(value.start) ||
    !isAppointmentTimestamp(value.end)
  ) {
    throw new Error('Invalid assignment response');
  }
  requirePositiveTimeSlotDuration(value.start, value.end);
  return { documentId: value.documentId, start: value.start, end: value.end };
}

export function savedCustomization(
  response: unknown,
  bookingId: string,
  patch: BookingCustomization & AssignmentPatch,
): SavedAssignment {
  const saved = isRecord(response) ? response.data : undefined;
  if (!isRecord(saved)) throw new Error('Invalid customization response');
  const assignedTimeSlot = savedTimeSlot(saved.assigned_time_slot);
  const assignedTeam = saved.assigned_team === null ? null : normalizeTeam(saved.assigned_team);
  const assignedTimeSlotOverwrite = normalizeAppointmentTimestamp(
    saved.assigned_time_slot_overwrite,
  );
  const resolved: Record<string, unknown> = {
    ...saved,
    assigned_time_slot: assignedTimeSlot?.documentId ?? null,
    assigned_team: assignedTeam?.documentId ?? null,
    assigned_time_slot_overwrite: assignedTimeSlotOverwrite,
  };
  if (
    typeof saved.documentId !== 'string' ||
    !saved.documentId.trim() ||
    typeof saved.confirmation_sent !== 'boolean' ||
    (assignedTeam !== null && assignedTimeSlot === null && assignedTimeSlotOverwrite === null) ||
    (saved.additional_hint_text !== null && typeof saved.additional_hint_text !== 'string') ||
    Object.entries(resolveAppointmentPatch(patch)).some(
      ([field, content]) => resolved[field] !== content,
    )
  ) {
    throw new Error('Invalid customization response');
  }
  return {
    bookingId,
    documentId: saved.documentId,
    confirmationSent: saved.confirmation_sent,
    assigned_time_slot: assignedTimeSlot,
    assigned_team: assignedTeam,
    assigned_time_slot_overwrite: assignedTimeSlotOverwrite,
    additional_hint_text: saved.additional_hint_text,
    assigned_visit_duration_ms: readVisitDuration_ms(saved.assigned_visit_duration_ms),
  };
}
