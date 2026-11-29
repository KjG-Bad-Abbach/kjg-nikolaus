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
  readAdminTeams,
  readAdminTimeSlots,
} from '$lib/server/adminBookingReads';
import { savedCustomization } from '$lib/server/savedCustomization';
import type { AssignmentPatch, DailyTeam } from '$lib/types/admin';

export const load: PageServerLoad = async (event) => {
  const context = await createAdminReadContext(event);
  // Fetch all bookings with full population through the shared parent
  await event.parent();
  let timeSlots: Awaited<ReturnType<typeof readAdminTimeSlots>> = [];
  let error: string | null = null;
  try {
    timeSlots = await readAdminTimeSlots(context);
  } catch {
    error = 'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.';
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

function parseAssignment(form: FormData): { bookingId: string; patch: AssignmentPatch } {
  const booking = form.get('bookingId');
  const slot = form.get('timeSlotId');
  const override = form.get('assigned_time_slot_overwrite');
  if (
    typeof booking !== 'string' ||
    !booking.trim() ||
    (slot !== null && typeof slot !== 'string') ||
    (override !== null && typeof override !== 'string')
  ) {
    throw new Error('Invalid assignment');
  }
  const patch: AssignmentPatch = {};
  if (slot !== null) patch.assigned_time_slot = slot.trim() || null;
  if (override !== null) {
    patch.assigned_time_slot_overwrite = normalizeAppointmentTimestamp(JSON.parse(override));
  }
  if (Object.keys(patch).length === 0) throw new Error('Missing assignment patch');
  // Validate intent without submitting cleanup fields owned by the backend.
  resolveAppointmentPatch(patch);
  return { bookingId: booking.trim(), patch };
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
  saveAssignment: async (event) => {
    const authentication = await authenticateAdmin(event);
    if (authentication.status !== 'authenticated') {
      return fail(authentication.status === 'forbidden' ? 403 : 401, {
        error: authenticationError,
      });
    }

    let payload: ReturnType<typeof parseAssignment>;
    try {
      payload = parseAssignment(await event.request.formData());
    } catch {
      return fail(400, { error: inputError });
    }

    try {
      const context = await createAdminReadContext(event);
      const response = await context.fetch(
        `${context.internalApiBaseUrl}/api/booking-confirmations`,
        {
          ...context.options,
          method: 'POST',
          headers: { ...context.options.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: { booking: payload.bookingId, ...payload.patch } }),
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
    } catch {
      return fail(502, {
        error:
          'Die Zuweisung konnte nicht gespeichert werden. Versuche es erneut oder wähle einen anderen Zeitslot.',
      });
    }
  },
} satisfies Actions;
