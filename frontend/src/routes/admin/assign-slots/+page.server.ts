import type { Actions, PageServerLoad } from './$types';
import { fail } from '@sveltejs/kit';
import {
  normalizeAppointmentTimestamp,
  resolveAppointmentPatch,
} from '@kjg/booking-completion/appointment';
import { authenticateAdmin } from '$lib/server/adminAuth';
import { createAdminReadContext, readAdminTimeSlots } from '$lib/server/adminBookingReads';
import { savedCustomization } from '$lib/server/savedCustomization';
import type { AssignmentPatch } from '$lib/types/admin';

export const load: PageServerLoad = async (event) => {
  const context = await createAdminReadContext(event);
  // Fetch all bookings with full population through the shared parent
  await event.parent();
  try {
    const timeSlots = await readAdminTimeSlots(context);
    return { timeSlots, error: null };
  } catch {
    return {
      timeSlots: [],
      error: 'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.',
    };
  }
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

export const actions = {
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
