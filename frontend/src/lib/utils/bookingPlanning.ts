import type {
  AdminBooking,
  AssignmentInput,
  AssignmentPatch,
  DailyTeam,
  PlanningTimeSlot,
  TimeSlot,
} from '$lib/types/admin';
import {
  isAppointmentTimestamp,
  resolveAppointmentPatch,
} from '@kjg/booking-completion/appointment';
import { getBookingName } from './bookingName';
import {
  formatAdminCalendarDate,
  formatAdminDateTime,
  formatAdminDateTimeRange,
} from './dateFormat';
import { trim } from './string';

const textOrder = new Intl.Collator('de', { sensitivity: 'base' });
const houseNumberOrder = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

export function compareTeamNames(a: DailyTeam, b: DailyTeam): number {
  return textOrder.compare(a.name, b.name) || a.documentId.localeCompare(b.documentId);
}

export function formatBookingAddress(
  location: AdminBooking['location'],
  emptyAddress = 'Adresse fehlt',
): string {
  const street = trim(location?.street);
  const houseNumber = trim(location?.house_number);
  const zipCode = trim(location?.zip_code);
  const place = trim(location?.place);
  if (!street && !houseNumber && !zipCode && !place) return emptyAddress;
  return `${street || 'Straße fehlt'} ${houseNumber || 'Hausnummer fehlt'}, ${zipCode || 'PLZ fehlt'} ${place || 'Ort fehlt'}`;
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

export function canEditSlotAssignment(
  bookingId: string,
  slot: PlanningTimeSlot | null,
  assignments: Map<string, string>,
  allowCapacityOverride: boolean,
  canEdit: boolean,
  input: AssignmentInput | undefined,
): boolean {
  return (
    canEdit &&
    input === undefined &&
    canAssignToSlot(bookingId, slot, assignments, allowCapacityOverride)
  );
}

export function formatPlanningSlot(slot: TimeSlot, timeZone: string): string {
  const range = formatAdminDateTimeRange(slot.start, slot.end, timeZone);
  return slot.label ? `${range} · ${slot.label}` : range;
}

export function getPlanningAppointment(booking: AdminBooking): string | undefined {
  return (
    booking.confirmation?.assigned_time_slot_overwrite ??
    booking.confirmation?.assigned_time_slot?.start
  );
}

export function hasPlannedVisit(booking: AdminBooking): boolean {
  return (
    !!booking.confirmation?.assigned_team?.documentId &&
    isAppointmentTimestamp(getPlanningAppointment(booking))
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
  const effective = getPlanningAppointment(booking);
  if (current?.confirmation_sent && effective !== undefined) {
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
  const current = booking.confirmation;
  if (patch.assigned_time_slot === null && current?.assigned_time_slot) {
    // Resolve the effective override before deciding whether slot removal also clears the team.
    return resolveAppointmentPatch({
      ...patch,
      assigned_time_slot_overwrite:
        patch.assigned_time_slot_overwrite === undefined
          ? (current.assigned_time_slot_overwrite ?? null)
          : patch.assigned_time_slot_overwrite,
    });
  }
  const resolved = { ...resolveAppointmentPatch(patch) };
  if (patch.assigned_team === null && current?.assigned_team && !current.confirmation_sent) {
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
  const resolved = resolvePlanningPatch(booking, patch);
  return {
    ...booking,
    confirmation: {
      id: booking.confirmation?.id ?? '',
      confirmation_sent: booking.confirmation?.confirmation_sent ?? false,
      ...booking.confirmation,
      ...resolved,
      assigned_time_slot:
        'assigned_time_slot' in patch
          ? (slots.find((slot) => slot.documentId === patch.assigned_time_slot) ?? null)
          : booking.confirmation?.assigned_time_slot,
      assigned_team:
        'assigned_team' in resolved
          ? (teams.find((team) => team.documentId === resolved.assigned_team) ?? null)
          : booking.confirmation?.assigned_team,
      // The server snapshots the current median duration on detach; don't use the old slot's length.
      ...(patch.assigned_time_slot === null && booking.confirmation?.assigned_time_slot
        ? { assigned_visit_duration_ms: null }
        : {}),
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

export function planningDate(timestamp: string | undefined): string | null {
  if (!isAppointmentTimestamp(timestamp)) return null;
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function teamDayWarning(candidate: AdminBooking): string | null {
  const after = planningDate(getPlanningAppointment(candidate));
  const team = candidate.confirmation?.assigned_team;
  if (team && after !== team.date) {
    return `Der Termin liegt nicht am Teamtag ${formatAdminCalendarDate(team.date)} (${team.name}). Die Teamzugehörigkeit bleibt erhalten. Möchtest du diese Abweichung zuweisen?`;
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
    return `Das Team ${team.name} gehört zum Teamtag ${formatAdminCalendarDate(team.date)}, nicht zum Tag des gewählten Zeitslots. Möchtest du diese Abweichung zuweisen?`;
  }
  return null;
}

export function formatPlanningAppointment(booking: AdminBooking, timeZone: string): string {
  const timestamp = getPlanningAppointment(booking);
  if (timestamp === undefined) return 'Kein Termin zugewiesen';
  if (!isAppointmentTimestamp(timestamp)) {
    return 'Gespeicherter Termin ungültig. Bitte im E-Mail-Bereich korrigieren.';
  }
  return formatAdminDateTime(timestamp, timeZone);
}

export function localPlanningTime(booking: AdminBooking): string {
  const timestamp = getPlanningAppointment(booking);
  if (!isAppointmentTimestamp(timestamp)) return '';
  return localClockTime(new Date(timestamp));
}

function localClockTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export const VISIT_TIME_STEP_s = 300;
const millisecondsPerMinute_ms = 60_000;
const millisecondsPerSecond_ms = 1_000;
const VISIT_TIME_STEP_ms = VISIT_TIME_STEP_s * millisecondsPerSecond_ms;
export const VISIT_DAY_ms = 86_400_000;

export function roundedVisitTime_ms(value_ms: number): number | undefined {
  if (value_ms % millisecondsPerMinute_ms !== 0 || value_ms % VISIT_TIME_STEP_ms === 0) {
    return undefined;
  }
  return Math.round(value_ms / VISIT_TIME_STEP_ms) * VISIT_TIME_STEP_ms;
}

export function toLocalAppointment(timestamp: string | undefined): string {
  if (!isAppointmentTimestamp(timestamp)) return '';
  return `${planningDate(timestamp)}T${localClockTime(new Date(timestamp))}`;
}

function roundedLocalAppointment(date: Date, time: string, dayOffset_d: number): Date {
  // Shift only the calendar day in UTC, then resolve the target clock in local time.
  const nominalDay = new Date(0);
  nominalDay.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate() + dayOffset_d);
  const expected = `${nominalDay.toISOString().split('T')[0]}T${time}`;
  const rounded = new Date(expected);
  if (toLocalAppointment(rounded.toISOString()) !== expected) {
    throw new TypeError('The rounded local appointment does not exist.');
  }
  return rounded;
}

export function planningTimeOverride(
  booking: AdminBooking,
  time: string,
  roundedDayOffset_d: number | null,
): string | null {
  const timestamp = getPlanningAppointment(booking);
  if (!isAppointmentTimestamp(timestamp) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new TypeError('Provide a valid appointment and clock time.');
  }
  let date = new Date(timestamp);
  if (roundedDayOffset_d === null) {
    const [hours_h, minutes_min] = time.split(':').map(Number);
    date.setHours(hours_h, minutes_min, 0, 0);
  } else {
    date = roundedLocalAppointment(date, time, roundedDayOffset_d);
  }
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

function getUniqueBookings(bookings: AdminBooking[]): Iterable<AdminBooking> {
  return new Map(bookings.map((booking) => [booking.documentId, booking])).values();
}

export interface PlanningInterval {
  start_min: number;
  end_min: number;
}

export function getPlanningInterval(booking: AdminBooking): PlanningInterval | null {
  const slot = booking.confirmation?.assigned_time_slot;
  const appointment = getPlanningAppointment(booking);
  if (!isAppointmentTimestamp(appointment)) return null;
  const start_ms = Date.parse(appointment);
  const duration_ms = slot
    ? Date.parse(slot.end) - Date.parse(slot.start)
    : booking.confirmation?.assigned_visit_duration_ms;
  if (duration_ms == null || !Number.isSafeInteger(duration_ms) || duration_ms <= 0) return null;
  // Shift the original duration before reducing the effective endpoints to UTC minutes.
  return {
    start_min: Math.floor(start_ms / millisecondsPerMinute_ms),
    end_min: Math.floor((start_ms + duration_ms) / millisecondsPerMinute_ms),
  };
}

export function getPlanningConflictCheck(
  candidate: AdminBooking,
  bookings: AdminBooking[],
): { overlaps: AdminBooking[]; incomplete: boolean } {
  const teamId = candidate.confirmation?.assigned_team?.documentId;
  const overlaps: AdminBooking[] = [];
  if (!teamId) return { overlaps, incomplete: false };
  const interval = getPlanningInterval(candidate);
  if (!interval) return { overlaps, incomplete: true };
  let incomplete = false;
  for (const booking of getUniqueBookings(bookings)) {
    if (
      booking.documentId === candidate.documentId ||
      booking.confirmation?.assigned_team?.documentId !== teamId
    )
      continue;
    const other = getPlanningInterval(booking);
    if (!other) {
      incomplete = true;
    } else if (
      interval.start_min < interval.end_min &&
      other.start_min < other.end_min &&
      interval.start_min < other.end_min &&
      other.start_min < interval.end_min
    ) {
      overlaps.push(booking);
    }
  }
  return { overlaps: overlaps.sort(comparePlanningAppointments), incomplete };
}

export function getPlanningConflicts(
  candidate: AdminBooking,
  bookings: AdminBooking[],
): AdminBooking[] {
  return getPlanningConflictCheck(candidate, bookings).overlaps;
}

export function formatPlanningInterval(interval: PlanningInterval, timeZone: string): string {
  return formatAdminDateTimeRange(
    interval.start_min * millisecondsPerMinute_ms,
    interval.end_min * millisecondsPerMinute_ms,
    timeZone,
  );
}

export const planningConflictExplanation =
  'Berechnet mit der Dauer des ursprünglichen Zeitslots oder der gespeicherten Besuchsdauer. Fahrtzeiten, Verfügbarkeit und Pausen sind nicht geprüft.';

export const incompletePlanningConflictCheck =
  'Konfliktprüfung unvollständig: Mindestens ein Besuch im Team hat keine prüfbare Dauer oder Terminzeit.';

export function planningOverlapWarning(
  candidate: AdminBooking,
  bookings: AdminBooking[],
  timeZone: string,
): string | null {
  const { overlaps, incomplete } = getPlanningConflictCheck(candidate, bookings);
  if (overlaps.length === 0)
    return incomplete ? `${incompletePlanningConflictCheck}\nMöchtest du trotzdem zuweisen?` : null;
  const visits = overlaps.map(
    (booking) =>
      `${getBookingName(booking)}: ${formatPlanningInterval(getPlanningInterval(booking)!, timeZone)}`,
  );
  const incompleteWarning = incomplete ? `${incompletePlanningConflictCheck}\n` : '';
  return `Zeitkonflikt im Team ${candidate.confirmation!.assigned_team!.name}.\nGeplanter Besuch: ${formatPlanningInterval(getPlanningInterval(candidate)!, timeZone)}\n${visits.join('\n')}\n\n${planningConflictExplanation}\n${incompleteWarning}Möchtest du diese Überschneidung trotzdem zuweisen?`;
}

export function getSavedTeamRoutes(bookings: AdminBooking[]): Map<string, AdminBooking[]> {
  const routes = new Map<string, AdminBooking[]>();
  for (const booking of getUniqueBookings(bookings)) {
    const teamId = booking.confirmation?.assigned_team?.documentId;
    if (!teamId || !hasPlannedVisit(booking)) continue;
    const visits = routes.get(teamId);
    if (visits) visits.push(booking);
    else routes.set(teamId, [booking]);
  }
  for (const visits of routes.values()) visits.sort(comparePlanningAppointments);
  return routes;
}

export function getTeamRouteCounts(routes: Map<string, AdminBooking[]>): Map<string, number> {
  return new Map([...routes].map(([teamId, visits]) => [teamId, visits.length]));
}

export function getPlanningWork(
  bookings: AdminBooking[],
  assignments: Map<string, string>,
): {
  remaining: AdminBooking[];
  teamless: AdminBooking[];
  optional: AdminBooking[];
  optionalUnassignedCount: number;
  flagged: AdminBooking[];
  conflicts: Map<string, AdminBooking[]>;
  incompleteConflictChecks: Set<string>;
} {
  const remaining: AdminBooking[] = [];
  const teamless: AdminBooking[] = [];
  const optional: AdminBooking[] = [];
  const flagged: AdminBooking[] = [];
  let optionalUnassignedCount = 0;
  const conflicts = new Map<string, AdminBooking[]>();
  const incompleteConflictChecks = new Set<string>();
  for (const booking of getUniqueBookings(bookings)) {
    const assignedSlotId = assignments.get(booking.documentId);
    const assigned = hasPlannedVisit(booking);
    const { overlaps, incomplete } = getPlanningConflictCheck(booking, bookings);
    if (overlaps.length > 0) conflicts.set(booking.documentId, overlaps);
    if (incomplete) incompleteConflictChecks.add(booking.documentId);
    if (!hasBookingPreferences(booking)) {
      optional.push(booking);
      if (!assigned) optionalUnassignedCount++;
    } else if (!assigned) {
      if (isAppointmentTimestamp(getPlanningAppointment(booking))) teamless.push(booking);
      else remaining.push(booking);
    }
    if (isOutsidePreferences(booking, assignedSlotId) || overlaps.length > 0 || incomplete) {
      flagged.push(booking);
    }
  }
  remaining.sort(compareBookingLocations);
  teamless.sort(compareBookingLocations);
  return {
    remaining,
    teamless,
    optional,
    optionalUnassignedCount,
    flagged,
    conflicts,
    incompleteConflictChecks,
  };
}
