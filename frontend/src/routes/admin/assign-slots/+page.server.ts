import type { Actions, PageServerLoad, RequestEvent } from './$types';
import { fail, type ActionFailure } from '@sveltejs/kit';
import {
  normalizeAppointmentTimestamp,
  resolveAppointmentPatch,
  isCalendarDate,
} from '@kjg/booking-completion/appointment';
import { authenticateAdmin } from '$lib/server/adminAuth';
import {
  createAdminReadContext,
  normalizeTeam,
  readAdminBookings,
  readAdminTeams,
  readAdminTimeSlots,
} from '$lib/server/adminBookingReads';
import { savedCustomization } from '$lib/server/savedCustomization';
import { timeSlotDurationErrorMessage } from '$lib/utils/timeSlotDuration';
import type { AssignmentPatch, DailyTeam } from '$lib/types/admin';

export const load: PageServerLoad = async (event) => {
  const context = await createAdminReadContext(event);
  // Fetch all bookings with full population through the shared parent
  await event.parent();
  let timeSlots: Awaited<ReturnType<typeof readAdminTimeSlots>> = [];
  let error: string | null = null;
  try {
    timeSlots = await readAdminTimeSlots(context);
  } catch (cause) {
    error =
      timeSlotDurationErrorMessage(cause) ??
      'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.';
  }
  let teams: DailyTeam[] | null = null;
  let teamsError: string | null = null;
  try {
    teams = await readAdminTeams(context);
  } catch {
    teamsError =
      'Teams konnten nicht geladen werden. Lade die Seite neu, um es erneut zu versuchen.';
  }
  return { timeSlots, error, teams, teamsError };
};

const inputError =
  'Wähle eine Buchung und einen gültigen Zeitslot aus oder hebe die Zuweisung auf. Versuche es danach erneut.';
const authenticationError = 'Melde dich als Admin an und versuche die Zuweisung erneut.';

function parseBookingId(form: FormData): string {
  const booking = form.get('bookingId');
  if (typeof booking !== 'string' || !booking.trim()) throw new Error('Invalid booking');
  return booking.trim();
}

function parseExpectedOwner(form: FormData): number | null {
  const owner = form.get('expectedOwnerId');
  if (owner === null) return null;
  if (
    typeof owner !== 'string' ||
    !/^[1-9]\d*$/.test(owner) ||
    !Number.isSafeInteger(Number(owner)) ||
    form.getAll('expectedOwnerId').length !== 1
  )
    throw new Error('Invalid account');
  return Number(owner);
}

const changedAccountError =
  'Das Konto hat sich geändert. Lade diese Seite neu, bevor du die Zuweisung änderst.';

function parseCapacityOverride(form: FormData): boolean | undefined {
  const value = form.get('allow_capacity_override');
  if (value === null) return undefined;
  if (typeof value !== 'string') throw new Error('Invalid capacity override');
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== 'boolean') throw new Error('Invalid capacity override');
  return parsed;
}

function parseAssignment(form: FormData): {
  bookingId: string;
  patch: AssignmentPatch;
  allowCapacityOverride: boolean | undefined;
} {
  const bookingId = parseBookingId(form);
  const allowCapacityOverride = parseCapacityOverride(form);
  const slot = form.get('timeSlotId');
  const team = form.get('teamId');
  const override = form.get('assigned_time_slot_overwrite');
  if (
    (slot !== null && typeof slot !== 'string') ||
    (team !== null && (typeof team !== 'string' || (team !== '' && !team.trim()))) ||
    (override !== null && typeof override !== 'string')
  ) {
    throw new Error('Invalid assignment');
  }
  const patch: AssignmentPatch = {};
  if (slot !== null) patch.assigned_time_slot = slot.trim() || null;
  if (typeof team === 'string') patch.assigned_team = team.trim() || null;
  if (override !== null) {
    patch.assigned_time_slot_overwrite = normalizeAppointmentTimestamp(JSON.parse(override));
  }
  if (Object.keys(patch).length === 0) throw new Error('Missing assignment patch');
  // Validate intent without submitting cleanup fields owned by the backend.
  resolveAppointmentPatch(patch);
  return { bookingId, patch, allowCapacityOverride };
}

async function mutateTeam(
  event: RequestEvent,
  operation: 'create' | 'rename' | 'delete',
): Promise<ActionFailure<{ error: string }> | { team: DailyTeam } | { deletedTeamId: string }> {
  const authentication = await authenticateAdmin(event);
  if (authentication.status !== 'authenticated') {
    return fail(authentication.status === 'forbidden' ? 403 : 401, {
      error: 'Melde dich als Admin an und versuche die Teamänderung erneut.',
    });
  }
  let name = '';
  let date = '';
  let teamId = '';
  try {
    const form = await event.request.formData();
    const allowed =
      operation === 'create'
        ? ['name', 'date']
        : operation === 'rename'
          ? ['teamId', 'name']
          : ['teamId'];
    if ([...form.keys()].some((key) => !allowed.includes(key))) throw new Error('Invalid fields');
    for (const key of allowed) {
      if (form.getAll(key).length !== 1 || typeof form.get(key) !== 'string') {
        throw new Error('Invalid team intent');
      }
    }
    name = String(form.get('name') ?? '').trim();
    date = String(form.get('date') ?? '');
    teamId = String(form.get('teamId') ?? '').trim();
    if (
      (operation !== 'delete' && !name) ||
      (operation === 'create' ? !isCalendarDate(date) : !teamId)
    )
      throw new Error('Invalid team intent');
  } catch {
    return fail(400, {
      error:
        'Gib einen Teamnamen und beim Erstellen ein gültiges Datum an. Das Teamdatum bleibt fest.',
    });
  }
  try {
    const context = await createAdminReadContext(event);
    const response = await context.fetch(
      `${context.internalApiBaseUrl}/api/teams${operation === 'create' ? '' : `/${encodeURIComponent(teamId)}`}`,
      {
        ...context.options,
        method: operation === 'create' ? 'POST' : operation === 'rename' ? 'PUT' : 'DELETE',
        headers: { ...context.options.headers, 'Content-Type': 'application/json' },
        ...(operation === 'delete'
          ? {}
          : { body: JSON.stringify({ data: operation === 'create' ? { name, date } : { name } }) }),
      },
    );
    if (response.status === 401) return fail(401, { error: 'Melde dich erneut als Admin an.' });
    if (response.status === 403) {
      return fail(403, {
        error: 'Prüfe deine Admin-Berechtigungen und die Routenplanungsfrist. Lade die Seite neu.',
      });
    }
    if (response.status === 404) {
      return fail(404, { error: 'Dieses Team existiert nicht mehr. Lade die Seite neu.' });
    }
    if (!response.ok) throw new Error('Team operation rejected');
    if (operation === 'delete') {
      if (response.status !== 204) throw new Error('Missing deletion acknowledgment');
      return { deletedTeamId: teamId };
    }
    const saved = normalizeTeam((await response.json()).data);
    if (
      (operation === 'create' && saved.date !== date) ||
      (operation === 'rename' && saved.documentId !== teamId)
    )
      throw new Error('Invalid team acknowledgment');
    return { team: saved };
  } catch {
    return fail(502, {
      error:
        'Die Teamänderung konnte nicht gespeichert werden. Versuche es erneut oder verwirf die Änderung.',
    });
  }
}

export const actions = {
  createTeam: (event) => mutateTeam(event, 'create'),
  renameTeam: (event) => mutateTeam(event, 'rename'),
  deleteTeam: (event) => mutateTeam(event, 'delete'),
  refreshAssignment: async (event) => {
    const authentication = await authenticateAdmin(event);
    if (authentication.status !== 'authenticated') {
      return fail(authentication.status === 'forbidden' ? 403 : 401, {
        error: authenticationError,
      });
    }

    let bookingId: string;
    let expectedOwnerId: number | null;
    try {
      const form = await event.request.formData();
      bookingId = parseBookingId(form);
      expectedOwnerId = parseExpectedOwner(form);
    } catch {
      return fail(400, {
        error: 'Gib eine Buchung an, um die aktuelle Zuweisung zu prüfen.',
      });
    }
    if (expectedOwnerId !== null && expectedOwnerId !== authentication.user.id) {
      return fail(409, { error: changedAccountError });
    }

    try {
      const context = await createAdminReadContext(event);
      const bookings = await readAdminBookings(context, bookingId);
      const booking = bookings[0];
      if (!booking) {
        return fail(404, {
          error: 'Diese Buchung existiert nicht mehr. Lade die Buchungen neu.',
        });
      }
      if (bookings.length !== 1 || booking.documentId !== bookingId) {
        throw new Error('Invalid assignment refresh response');
      }
      return {
        assignment:
          booking.confirmation === null
            ? null
            : savedCustomization({ data: booking.confirmation }, bookingId, {}),
      };
    } catch (error) {
      return fail(502, {
        error:
          timeSlotDurationErrorMessage(error) ??
          'Die aktuelle Zuweisung konnte nicht geprüft werden. Prüfe deine Verbindung und wiederhole die Prüfung vor einem erneuten Versuch.',
      });
    }
  },
  saveAssignment: async (event) => {
    const authentication = await authenticateAdmin(event);
    if (authentication.status !== 'authenticated') {
      return fail(authentication.status === 'forbidden' ? 403 : 401, {
        error: authenticationError,
      });
    }

    let payload: ReturnType<typeof parseAssignment>;
    let expectedOwnerId: number | null;
    try {
      const form = await event.request.formData();
      payload = parseAssignment(form);
      expectedOwnerId = parseExpectedOwner(form);
    } catch {
      return fail(400, { error: inputError });
    }
    if (expectedOwnerId !== null && expectedOwnerId !== authentication.user.id) {
      return fail(409, { error: changedAccountError });
    }

    try {
      const context = await createAdminReadContext(event);
      const assignmentData: AssignmentPatch & {
        booking: string;
        allow_capacity_override?: boolean;
      } = { booking: payload.bookingId, ...payload.patch };
      if (payload.allowCapacityOverride !== undefined) {
        assignmentData.allow_capacity_override = payload.allowCapacityOverride;
      }
      const response = await context.fetch(
        `${context.internalApiBaseUrl}/api/booking-confirmations`,
        {
          ...context.options,
          method: 'POST',
          headers: { ...context.options.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: assignmentData }),
        },
      );
      if (response.status === 401) return fail(401, { error: authenticationError });
      if (response.status === 403) {
        return fail(403, {
          error:
            'Prüfe deine Admin-Berechtigungen und die Routenplanungsfrist. Lade die Buchungen neu und versuche es erneut.',
        });
      }
      if (!response.ok) throw new Error('Assignment rejected');
      return {
        assignment: savedCustomization(await response.json(), payload.bookingId, payload.patch),
      };
    } catch (error) {
      return fail(502, {
        error:
          timeSlotDurationErrorMessage(error) ??
          'Die Zuweisung konnte nicht gespeichert werden. Versuche es erneut oder wähle einen anderen Zeitslot.',
      });
    }
  },
} satisfies Actions;
