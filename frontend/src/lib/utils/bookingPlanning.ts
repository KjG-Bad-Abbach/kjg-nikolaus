import type {
  AdminBooking,
  AssignmentPatch,
  DailyTeam,
  PlanningTimeSlot,
  TimeSlot,
} from '$lib/types/admin';
import {
  formatAppointmentTimestamp,
  isAppointmentTimestamp,
  resolveAppointmentPatch,
} from '@kjg/booking-completion/appointment';
import { getBookingName } from './bookingName';
import { trim } from './string';

const textOrder = new Intl.Collator('de', { sensitivity: 'base' });
const houseNumberOrder = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

export function compareTeamNames(a: DailyTeam, b: DailyTeam): number {
  return textOrder.compare(a.name, b.name) || a.documentId.localeCompare(b.documentId);
}

export function formatBookingAddress(location: AdminBooking['location']): string {
  return `${trim(location?.street) || 'Straße fehlt'} ${trim(location?.house_number) || 'Hausnummer fehlt'}, ${trim(location?.zip_code) || 'PLZ fehlt'} ${trim(location?.place) || 'Ort fehlt'}`;
}

export function compareBookingLocations(a: AdminBooking, b: AdminBooking): number {
  return (
    textOrder.compare(trim(a.location?.place), trim(b.location?.place)) ||
    textOrder.compare(trim(a.location?.street), trim(b.location?.street)) ||
    houseNumberOrder.compare(trim(a.location?.house_number), trim(b.location?.house_number)) ||
    textOrder.compare(getBookingName(a), getBookingName(b)) ||
    a.documentId.localeCompare(b.documentId)
  );
}

export function hasBookingPreferences(booking: AdminBooking): boolean {
  return (booking.time_slots?.length ?? 0) > 0;
}

export function isPreferredSlot(booking: AdminBooking, slotId: string): boolean {
  return booking.time_slots?.some((slot) => slot.documentId === slotId) ?? false;
}

export function isOutsidePreferences(
  booking: AdminBooking,
  slotId: string | null | undefined,
): boolean {
  return !!slotId && hasBookingPreferences(booking) && !isPreferredSlot(booking, slotId);
}

export function countSlotAssignments(assignments: Map<string, string>, slotId: string): number {
  return Array.from(assignments.values()).filter((assignedSlotId) => assignedSlotId === slotId)
    .length;
}

export function isSlotAtCapacity(
  assignments: Map<string, string>,
  slot: PlanningTimeSlot,
): boolean {
  return countSlotAssignments(assignments, slot.documentId) >= slot.max_bookings;
}

export function canAssignToSlot(
  bookingId: string,
  slot: PlanningTimeSlot | null | undefined,
  assignments: Map<string, string>,
  allowCapacityOverride: boolean,
): boolean {
  // Can always uncheck
  if (slot === null) return true;
  if (!slot) return false;
  if (assignments.get(bookingId) === slot.documentId) return true;
  // Cannot check if at capacity
  if (!allowCapacityOverride && isSlotAtCapacity(assignments, slot)) return false;
  // Can check otherwise
  return true;
}

export function formatPlanningSlot(slot: TimeSlot, timeZone: string): string {
  const date = new Date(slot.start).toLocaleString('de-DE', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  return slot.label ? `${date} · ${slot.label}` : date;
}

function getPlanningAppointment(booking: AdminBooking): string | undefined {
  return (
    booking.confirmation?.assigned_time_slot_overwrite ??
    booking.confirmation?.assigned_time_slot?.start
  );
}

export function isSameLocalMinute(date: Date, slotDate: Date): boolean {
  return (
    date.getFullYear() === slotDate.getFullYear() &&
    date.getMonth() === slotDate.getMonth() &&
    date.getDate() === slotDate.getDate() &&
    date.getHours() === slotDate.getHours() &&
    date.getMinutes() === slotDate.getMinutes()
  );
}

export function planningAssignmentPatch(
  booking: AdminBooking,
  slot: TimeSlot | null,
  team: DailyTeam | null,
): AssignmentPatch {
  const current = booking.confirmation;
  const patch: AssignmentPatch = {};
  if ((current?.assigned_time_slot?.documentId ?? null) !== (slot?.documentId ?? null)) {
    patch.assigned_time_slot = slot?.documentId ?? null;
  }
  if (!slot) return patch;
  if ((current?.assigned_team?.documentId ?? null) !== (team?.documentId ?? null)) {
    patch.assigned_team = team?.documentId ?? null;
  }
  if (!Object.keys(patch).length) return patch;
  let override: string | null;
  if (current?.confirmation_sent) {
    const effective = getPlanningAppointment(booking);
    if (!isAppointmentTimestamp(effective)) {
      throw new TypeError('Provide a valid saved appointment.');
    }
    override =
      current.assigned_time_slot_overwrite ??
      (Date.parse(effective) === Date.parse(slot.start) ? null : new Date(effective).toISOString());
  } else {
    const date = new Date(slot.start);
    if (team) {
      const [year, month, day] = team.date.split('-').map(Number);
      date.setFullYear(year, month - 1, day);
      date.setSeconds(0, 0);
    }
    override = isSameLocalMinute(date, new Date(slot.start)) ? null : date.toISOString();
  }
  // Unsent relation writes otherwise clear the override, including an unchanged composed value.
  if (
    override !== (current?.assigned_time_slot_overwrite ?? null) ||
    (!current?.confirmation_sent && override !== null)
  ) {
    patch.assigned_time_slot_overwrite = override;
  }
  return patch;
}

function resolvePlanningPatch(booking: AdminBooking, patch: AssignmentPatch): AssignmentPatch {
  const resolved = { ...resolveAppointmentPatch(patch) };
  if (
    patch.assigned_team === null &&
    booking.confirmation?.assigned_team &&
    !booking.confirmation.confirmation_sent
  ) {
    resolved.assigned_time_slot_overwrite = null;
  }
  return resolved;
}

export function describeTeamRemoval(booking: AdminBooking): string {
  return booking.confirmation?.confirmation_sent
    ? 'Team entfernen · Termin und Zeitslot bleiben erhalten'
    : 'Team entfernen · Abweichende Terminzeit verwerfen; Zeitslot beibehalten';
}

export function planningCandidate(
  booking: AdminBooking,
  patch: AssignmentPatch,
  slots: TimeSlot[],
  teams: DailyTeam[],
): AdminBooking {
  return {
    ...booking,
    confirmation: {
      id: booking.confirmation?.id ?? '',
      confirmation_sent: booking.confirmation?.confirmation_sent ?? false,
      ...booking.confirmation,
      ...resolvePlanningPatch(booking, patch),
      assigned_time_slot:
        'assigned_time_slot' in patch
          ? (slots.find((slot) => slot.documentId === patch.assigned_time_slot) ?? null)
          : booking.confirmation?.assigned_time_slot,
      assigned_team:
        patch.assigned_time_slot === null
          ? null
          : 'assigned_team' in patch
            ? (teams.find((team) => team.documentId === patch.assigned_team) ?? null)
            : booking.confirmation?.assigned_team,
    },
  };
}

export function hasFamilyVisiblePlanningChange(
  booking: AdminBooking,
  patch: AssignmentPatch,
): boolean {
  const resolved = resolvePlanningPatch(booking, patch);
  return (
    ('assigned_time_slot' in resolved &&
      resolved.assigned_time_slot !==
        (booking.confirmation?.assigned_time_slot?.documentId ?? null)) ||
    ('assigned_time_slot_overwrite' in resolved &&
      resolved.assigned_time_slot_overwrite !==
        (booking.confirmation?.assigned_time_slot_overwrite ?? null))
  );
}

function planningDate(timestamp: string | undefined): string | null {
  if (!isAppointmentTimestamp(timestamp)) return null;
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function teamDayWarning(candidate: AdminBooking): string | null {
  const after = planningDate(getPlanningAppointment(candidate));
  const team = candidate.confirmation?.assigned_team;
  if (team && after !== team.date) {
    return `Der Termin liegt nicht am Teamtag ${team.date} (${team.name}). Die Teamzugehörigkeit bleibt erhalten. Möchtest du diese Abweichung zuweisen?`;
  }
  return null;
}

export function planningDayWarning(
  booking: AdminBooking,
  candidate: AdminBooking,
  sourceSlot?: TimeSlot,
): string | null {
  const teamWarning = teamDayWarning(candidate);
  if (teamWarning) return teamWarning;
  const before = planningDate(getPlanningAppointment(booking));
  const after = planningDate(getPlanningAppointment(candidate));
  if (before && after && before !== after) {
    return 'Der Termin wechselt auf einen anderen Tag. Möchtest du diese Abweichung zuweisen?';
  }
  const team = candidate.confirmation?.assigned_team;
  // A different slot-card day still needs approval when the effective appointment is unchanged.
  if (sourceSlot && team && planningDate(sourceSlot.start) !== team.date) {
    return `Das Team ${team.name} gehört zum Teamtag ${team.date}, nicht zum Tag des gewählten Zeitslots. Möchtest du diese Abweichung zuweisen?`;
  }
  return null;
}

export function formatPlanningAppointment(booking: AdminBooking, timeZone: string): string {
  const timestamp = getPlanningAppointment(booking);
  if (timestamp === undefined) return 'Kein Termin zugewiesen';
  if (!isAppointmentTimestamp(timestamp)) {
    return 'Gespeicherter Termin ungültig. Bitte im E-Mail-Bereich korrigieren.';
  }
  return formatAppointmentTimestamp(timestamp, timeZone);
}

export function localPlanningTime(booking: AdminBooking): string {
  const timestamp = getPlanningAppointment(booking);
  if (!isAppointmentTimestamp(timestamp)) return '';
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function planningTimeOverride(booking: AdminBooking, time: string): string | null {
  const timestamp = getPlanningAppointment(booking);
  if (!isAppointmentTimestamp(timestamp) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new TypeError('Provide a valid appointment and clock time.');
  }
  const date = new Date(timestamp);
  const [hours_h, minutes_min] = time.split(':').map(Number);
  date.setHours(hours_h, minutes_min, 0, 0);
  const original = booking.confirmation?.assigned_time_slot?.start;
  if (isAppointmentTimestamp(original)) {
    const slotDate = new Date(original);
    if (isSameLocalMinute(date, slotDate)) {
      return null;
    }
  }
  return date.toISOString();
}

export function getSavedSlotAssignments(bookings: AdminBooking[]): Map<string, string> {
  return new Map(
    bookings.flatMap((booking) => {
      const slotId = booking.confirmation?.assigned_time_slot?.documentId;
      return slotId ? [[booking.documentId, slotId] as const] : [];
    }),
  );
}

function comparePlanningAppointments(a: AdminBooking, b: AdminBooking): number {
  return (
    `${planningDate(getPlanningAppointment(a))}T${localPlanningTime(a)}`.localeCompare(
      `${planningDate(getPlanningAppointment(b))}T${localPlanningTime(b)}`,
    ) ||
    textOrder.compare(getBookingName(a), getBookingName(b)) ||
    a.documentId.localeCompare(b.documentId)
  );
}

export function getSavedTeamRoutes(bookings: AdminBooking[]): Map<string, AdminBooking[]> {
  const routes = new Map<string, AdminBooking[]>();
  const uniqueBookings = new Map(bookings.map((booking) => [booking.documentId, booking]));
  for (const booking of uniqueBookings.values()) {
    const teamId = booking.confirmation?.assigned_team?.documentId;
    if (!teamId) continue;
    const visits = routes.get(teamId);
    if (visits) visits.push(booking);
    else routes.set(teamId, [booking]);
  }
  for (const visits of routes.values()) visits.sort(comparePlanningAppointments);
  return routes;
}

export function getPlanningWork(
  bookings: AdminBooking[],
  assignments: Map<string, string>,
): {
  remaining: AdminBooking[];
  optional: AdminBooking[];
  optionalUnassignedCount: number;
  flagged: AdminBooking[];
} {
  const remaining: AdminBooking[] = [];
  const optional: AdminBooking[] = [];
  const flagged: AdminBooking[] = [];
  let optionalUnassignedCount = 0;
  for (const booking of bookings) {
    const assignedSlotId = assignments.get(booking.documentId);
    if (!hasBookingPreferences(booking)) {
      optional.push(booking);
      if (!assignedSlotId) optionalUnassignedCount++;
    } else if (!assignedSlotId) {
      remaining.push(booking);
    } else if (isOutsidePreferences(booking, assignedSlotId)) {
      flagged.push(booking);
    }
  }
  return { remaining, optional, optionalUnassignedCount, flagged };
}
