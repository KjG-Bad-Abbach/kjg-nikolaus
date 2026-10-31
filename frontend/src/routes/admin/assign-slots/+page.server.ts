import type { Actions, PageServerLoad } from './$types';
import { fail } from '@sveltejs/kit';
import { authenticateAdmin } from '$lib/server/adminAuth';
import { createAdminReadContext, readAdminTimeSlots } from '$lib/server/adminBookingReads';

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

export const actions = {
  saveAssignment: async (event) => {
    const authentication = await authenticateAdmin(event);
    if (authentication.status !== 'authenticated') {
      return fail(authentication.status === 'forbidden' ? 403 : 401, {
        error: authenticationError,
      });
    }

    let form: FormData;
    try {
      form = await event.request.formData();
    } catch {
      return fail(400, { error: inputError });
    }
    const booking = form.get('bookingId');
    const slot = form.get('timeSlotId');
    if (typeof booking !== 'string' || !booking.trim() || typeof slot !== 'string') {
      return fail(400, { error: inputError });
    }
    const bookingId = booking.trim();
    const timeSlotId = slot.trim() || null;

    try {
      const context = await createAdminReadContext(event);
      const response = await context.fetch(
        `${context.internalApiBaseUrl}/api/booking-confirmations`,
        {
          ...context.options,
          method: 'POST',
          headers: { ...context.options.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: { booking: bookingId, assigned_time_slot: timeSlotId } }),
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
      const { data: saved } = await response.json();
      const savedSlotId =
        saved?.assigned_time_slot === null ? null : saved?.assigned_time_slot?.documentId;
      if (
        typeof saved?.documentId !== 'string' ||
        !saved.documentId.trim() ||
        typeof saved.confirmation_sent !== 'boolean' ||
        savedSlotId !== timeSlotId
      ) {
        throw new Error('Invalid assignment response');
      }
      return {
        assignment: {
          documentId: saved.documentId,
          bookingId,
          timeSlotId: savedSlotId,
          confirmationSent: saved.confirmation_sent,
        },
      };
    } catch {
      return fail(502, {
        error:
          'Die Zuweisung konnte nicht gespeichert werden. Versuche es erneut oder wähle einen anderen Zeitslot.',
      });
    }
  },
} satisfies Actions;
