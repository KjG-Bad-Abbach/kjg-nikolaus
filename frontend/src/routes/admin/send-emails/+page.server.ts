import type { PageServerLoad, Actions } from './$types';
import { error, fail } from '@sveltejs/kit';
import { normalizeAppointmentTimestamp } from '@kjg/booking-completion/appointment';
import type { BookingCustomization } from '$lib/stores/emailSelectionStore.svelte';
import { authenticateAdmin, requireAdmin } from '$lib/server/adminAuth';
import { createAdminReadContext, readAdminBookings } from '$lib/server/adminBookingReads';
import { savedCustomization } from '$lib/server/savedCustomization';
import { timeSlotDurationErrorMessage } from '$lib/utils/timeSlotDuration';
import { projectEmailSendResults, UNCERTAIN_DELIVERY_MESSAGE } from '$lib/utils/emailDelivery';

export const load: PageServerLoad = async (event) => {
  const { user } = await requireAdmin(event);
  const { config, bookings, bookingsError, configError } = await event.parent();
  if (bookingsError || configError || config === null) {
    throw error(
      500,
      timeSlotDurationErrorMessage(bookingsError) ??
        'Buchungen oder Konfiguration konnten nicht geladen werden. Bitte versuche es erneut.',
    );
  }
  const requestedBookingId = event.url.searchParams.get('bookingId');
  const focusBookingId =
    bookings.find((booking) => booking.documentId === requestedBookingId)?.documentId ?? null;
  return {
    userId: user.id,
    config,
    focusBookingId,
    bookingFocusError:
      requestedBookingId !== null && focusBookingId === null
        ? 'Die angefragte Buchung ist nicht verfügbar. Lade die Buchungen neu oder suche in der Liste. Es wurde keine Buchung ausgewählt.'
        : null,
  };
};

const inputError =
  'Gib Buchungs-IDs, gültige Anpassungen und die konfigurierte E-Mail-Zeitzone an. Lade die Seite neu und prüfe die aktuelle Vorschau vor dem Versand.';
const previewInputError =
  'Gib eine Buchung, gültige Anpassungen und die konfigurierte E-Mail-Zeitzone an. Lade die Seite neu und prüfe die aktuelle Vorschau.';
const authenticationError = 'Melde dich als Admin an, bevor du Bestätigungs-E-Mails versendest.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseCustomization(value: unknown): BookingCustomization {
  if (!isRecord(value)) throw new Error('Invalid customization');
  const customization: BookingCustomization = {};
  for (const [field, content] of Object.entries(value)) {
    if (field === 'assigned_time_slot_overwrite') {
      customization.assigned_time_slot_overwrite = normalizeAppointmentTimestamp(content);
    } else if (field === 'additional_hint_text' && typeof content === 'string') {
      customization.additional_hint_text = content;
    } else {
      throw new Error('Invalid customization');
    }
  }
  return customization;
}

function parseTimeZone(value: FormDataEntryValue | null): string {
  if (typeof value !== 'string' || !value || value.trim() !== value || /^[+-]/.test(value)) {
    throw new Error('Invalid time zone');
  }
  // Intl also accepts numeric offsets; delivery requires a named IANA zone instead.
  new Intl.DateTimeFormat('de-DE', { timeZone: value });
  return value;
}

function parsePreviewRequest(form: FormData): {
  bookingId: string;
  customization?: BookingCustomization;
  timeZone: string;
} {
  const bookingId = form.get('bookingId');
  const overrides = form.get('customization');
  if (typeof bookingId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(bookingId)) {
    throw new Error('Invalid booking');
  }
  const timeZone = parseTimeZone(form.get('timeZone'));
  if (overrides === null) return { bookingId, timeZone };
  if (typeof overrides !== 'string') throw new Error('Invalid customization');
  const customization = parseCustomization(JSON.parse(overrides));
  return { bookingId, customization, timeZone };
}

function parseBookingIds(form: FormData): string[] {
  const ids = form.get('bookingIds');
  if (typeof ids !== 'string') throw new Error('Missing booking IDs');
  const bookingIds: unknown = JSON.parse(ids);
  if (
    !Array.isArray(bookingIds) ||
    bookingIds.length === 0 ||
    bookingIds.some((id) => typeof id !== 'string' || !id.trim())
  ) {
    throw new Error('Invalid booking IDs');
  }
  return bookingIds;
}

function parseSendRequest(form: FormData): {
  bookingIds: string[];
  customizations: Record<string, BookingCustomization>;
  timeZone: string;
} {
  const bookingIds = parseBookingIds(form);
  const overrides = form.get('customizations');
  const timeZone = parseTimeZone(form.get('timeZone'));
  if (typeof overrides !== 'string') {
    throw new Error('Missing send inputs');
  }
  const customizations: unknown = JSON.parse(overrides);
  if (!isRecord(customizations)) throw new Error('Invalid send inputs');
  return {
    bookingIds,
    customizations: Object.fromEntries(
      Object.entries(customizations).map(([bookingId, customization]) => [
        bookingId,
        parseCustomization(customization),
      ]),
    ),
    timeZone,
  };
}

function parseCustomizationRequest(form: FormData): {
  bookingId: string;
  expectedOwnerId: number;
  customization: BookingCustomization;
} {
  const bookingId = form.get('bookingId');
  const owner = form.get('expectedOwnerId');
  const patch = form.get('customization');
  if (
    typeof owner !== 'string' ||
    !/^[1-9]\d*$/.test(owner) ||
    !Number.isSafeInteger(Number(owner))
  ) {
    throw new Error('Invalid draft owner');
  }
  if (typeof bookingId !== 'string' || !bookingId.trim() || typeof patch !== 'string') {
    throw new Error('Invalid customization inputs');
  }
  const customization = parseCustomization(JSON.parse(patch));
  if (Object.keys(customization).length === 0) {
    throw new Error('Invalid customization patch');
  }
  return { bookingId: bookingId.trim(), expectedOwnerId: Number(owner), customization };
}

export const actions = {
  reconcileSentStatus: async (event) => {
    const authentication = await authenticateAdmin(event);
    if (authentication.status !== 'authenticated') {
      return fail(authentication.status === 'forbidden' ? 403 : 401, {
        error: 'Melde dich als Admin an, bevor du den Versandstatus prüfst.',
      });
    }
    let bookingIds: string[];
    try {
      bookingIds = parseBookingIds(await event.request.formData());
    } catch {
      return fail(400, {
        error: 'Gib eine nicht leere Liste von Buchungs-IDs an, um den Versandstatus zu prüfen.',
      });
    }
    try {
      const context = await createAdminReadContext(event);
      const bookings = await readAdminBookings(context, null);
      return {
        sentStatuses: Object.fromEntries(
          bookings
            .filter((booking) => bookingIds.includes(booking.documentId))
            .map((booking) => [
              booking.documentId,
              booking.confirmation
                ? {
                    confirmationSent: booking.confirmation.confirmation_sent,
                    confirmationDocumentId: booking.confirmation.documentId,
                  }
                : { confirmationSent: false },
            ]),
        ),
      };
    } catch (error) {
      return fail(502, {
        error:
          timeSlotDurationErrorMessage(error) ??
          'Der Versandstatus konnte nicht geprüft werden. Prüfe deine Verbindung und wiederhole die Statusprüfung vor einem erneuten Versand.',
      });
    }
  },
  saveCustomization: async (event) => {
    const authenticationError = 'Melde dich als Admin an, bevor du Anpassungen speicherst.';
    const authentication = await authenticateAdmin(event);
    if (authentication.status !== 'authenticated') {
      return fail(authentication.status === 'forbidden' ? 403 : 401, {
        error: authenticationError,
      });
    }
    let payload: ReturnType<typeof parseCustomizationRequest>;
    try {
      payload = parseCustomizationRequest(await event.request.formData());
    } catch {
      return fail(400, {
        error: 'Gib eine Buchung, die aktuelle Konto-ID und mindestens ein anzupassendes Feld an.',
      });
    }
    if (payload.expectedOwnerId !== authentication.user.id) {
      return fail(409, {
        error:
          'Das Konto hat sich geändert. Lade diese Seite neu, bevor du Anpassungen speicherst.',
      });
    }
    try {
      const context = await createAdminReadContext(event);
      const response = await context.fetch(
        `${context.internalApiBaseUrl}/api/booking-confirmations`,
        {
          ...context.options,
          method: 'POST',
          headers: { ...context.options.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: { booking: payload.bookingId, ...payload.customization } }),
        },
      );
      if (response.status === 401) return fail(401, { error: authenticationError });
      if (response.status === 403) {
        return fail(403, {
          error:
            'Prüfe deine Admin-Berechtigungen und die Routenplanungsfrist. Lade die Buchungen neu und versuche es erneut.',
        });
      }
      if (!response.ok) throw new Error('Customization rejected');
      return {
        customization: savedCustomization(
          await response.json(),
          payload.bookingId,
          payload.customization,
        ),
      };
    } catch (error) {
      return fail(502, {
        error:
          timeSlotDurationErrorMessage(error) ??
          'Die Anpassungen konnten nicht gespeichert werden. Prüfe deine Verbindung und versuche es erneut.',
      });
    }
  },
  previewEmail: async (event) => {
    const authenticationError = 'Melde dich als Admin an, bevor du die E-Mail-Vorschau öffnest.';
    const authentication = await authenticateAdmin(event);
    if (authentication.status !== 'authenticated') {
      return fail(authentication.status === 'forbidden' ? 403 : 401, {
        error: authenticationError,
      });
    }
    let payload: ReturnType<typeof parsePreviewRequest>;
    try {
      payload = parsePreviewRequest(await event.request.formData());
    } catch {
      return fail(400, {
        error: previewInputError,
      });
    }
    try {
      const context = await createAdminReadContext(event);
      const response = await context.fetch(
        `${context.internalApiBaseUrl}/api/booking-confirmations/preview-email`,
        {
          ...context.options,
          method: 'POST',
          headers: { ...context.options.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      if (response.status === 401) return fail(401, { error: authenticationError });
      if (response.status === 400) return fail(400, { error: previewInputError });
      if (response.status === 403)
        return fail(403, {
          error: 'Prüfe deine Admin-Berechtigungen, bevor du die E-Mail-Vorschau öffnest.',
        });
      if (!response.ok) throw new Error('Preview rejected');
      const result: unknown = await response.json();
      if (
        !isRecord(result) ||
        typeof result.subject !== 'string' ||
        typeof result.html !== 'string' ||
        typeof result.text !== 'string'
      ) {
        throw new Error('Invalid preview response');
      }
      return { subject: result.subject, html: result.html, text: result.text };
    } catch {
      return fail(502, {
        error: 'Die E-Mail-Vorschau konnte nicht geladen werden. Bitte versuche es erneut.',
      });
    }
  },
  sendEmails: async (event) => {
    const authentication = await authenticateAdmin(event);
    if (authentication.status !== 'authenticated') {
      return fail(authentication.status === 'forbidden' ? 403 : 401, {
        error: authenticationError,
      });
    }

    let payload: ReturnType<typeof parseSendRequest>;
    try {
      payload = parseSendRequest(await event.request.formData());
    } catch {
      return fail(400, { error: inputError });
    }

    let context: Awaited<ReturnType<typeof createAdminReadContext>>;
    try {
      context = await createAdminReadContext(event);
    } catch {
      const error =
        'Der Versand der Bestätigungs-E-Mails konnte nicht gestartet werden. Prüfe deine Verbindung und versuche es erneut.';
      return fail(502, {
        error,
        results: Object.fromEntries(
          payload.bookingIds.map((bookingId) => [bookingId, { success: false, error }]),
        ),
      });
    }
    try {
      const response = await context.fetch(
        `${context.internalApiBaseUrl}/api/booking-confirmations/send-emails`,
        {
          ...context.options,
          method: 'POST',
          headers: { ...context.options.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      if (response.status === 401) return fail(401, { error: authenticationError });
      if (response.status === 400) return fail(400, { error: inputError });
      if (response.status === 403) {
        return fail(403, {
          error: 'Prüfe deine Admin-Berechtigungen, bevor du Bestätigungs-E-Mails versendest.',
        });
      }
      const result: unknown = await response.json();
      const results = projectEmailSendResults(
        payload.bookingIds,
        isRecord(result) ? result.results : undefined,
      );
      if (!response.ok || Object.values(results).some((outcome) => outcome.deliveryUncertain)) {
        return fail(502, { error: UNCERTAIN_DELIVERY_MESSAGE, results });
      }
      return {
        success: true,
        results,
      };
    } catch {
      return fail(502, {
        error: UNCERTAIN_DELIVERY_MESSAGE,
        results: projectEmailSendResults(payload.bookingIds, undefined),
      });
    }
  },
} satisfies Actions;
