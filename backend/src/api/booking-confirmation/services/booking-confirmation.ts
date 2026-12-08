/**
 * booking-confirmation service
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { factories, type Core } from '@strapi/strapi';
import { trim } from '@kjg/booking-completion/string';
import {
  isAppointmentTimestamp,
  normalizeAppointmentTimestamp,
} from '@kjg/booking-completion/appointment';
import { lockPlanningConfig } from '../../../utils/planningConfig';
import { withBookingHistoryChange } from '../../../utils/bookingHistory';
import { confirmationDeliveryAssignment, hasConfirmationDeliveryChange } from './assignment';
import {
  ConfirmationInputError,
  ConfirmationNotFoundError,
  configuredConfirmationTimeZone,
  hasMissingConfirmationTemplates,
  normalizeConfirmationAppointment,
  renderConfirmationEmail,
  validatePreviewConfirmation,
  validateSendConfirmations,
  type PreviewConfirmationParams,
  type SendConfirmationEmailsParams,
} from '../../../utils/ConfirmationEmail';

interface SendEmailResult {
  success: boolean;
  error?: string;
  deliveryUncertain?: true;
}

interface SendConfirmationEmailsResponse {
  results: Record<string, SendEmailResult>;
}

async function readConfig(strapi: Core.Strapi, timeZone: string): Promise<any> {
  // Use one rendering configuration for the whole batch.
  const config = await strapi.documents('api::config.config').findFirst();
  if (!config) throw new Error('Config not found');
  const configuredTimeZone = configuredConfirmationTimeZone(config.time_zone);
  if (timeZone !== configuredTimeZone) {
    throw new ConfirmationInputError(
      'Request timeZone differs from current Config.time_zone. Refresh configuration data and preview before sending.'
    );
  }
  if (hasMissingConfirmationTemplates(config)) {
    strapi.log.warn('Confirmation email templates missing; using default content.');
  }
  return config;
}

function readMailCss(strapi: Core.Strapi): string {
  // Load CSS outside the side-effect-free content renderer.
  const local = path.join(__dirname, 'mail.css');
  const fallback = '/opt/app/src/api/booking-confirmation/services/mail.css';
  try {
    return readFileSync(existsSync(local) ? local : fallback, 'utf8');
  } catch {
    strapi.log.warn('Mail CSS not found, using inline styles');
    return '';
  }
}

async function readBooking(strapi: Core.Strapi, bookingId: string): Promise<any> {
  // Fetch booking with relations for preview and dispatch alike.
  return strapi.documents('api::booking.booking').findOne({
    documentId: bookingId,
    populate: {
      contact_person: true,
      location: true,
      children: true,
      time_slots: true,
      confirmation: { populate: { assigned_time_slot: true } },
    },
  });
}

async function recordSentConfirmation(
  strapi: Core.Strapi,
  bookingId: string,
  confirmationId: string,
  sentAssignment: ReturnType<typeof confirmationDeliveryAssignment>
): Promise<void> {
  await strapi.db.transaction(async ({ trx }) => {
    // Read under the same lock as assignment changes and other sends.
    await lockPlanningConfig(strapi, trx);
    const booking = await strapi.documents('api::booking.booking').findOne({
      documentId: bookingId,
      populate: { confirmation: { populate: ['assigned_time_slot'] } },
    });
    const current = booking?.confirmation;
    if (
      current?.documentId !== confirmationId ||
      hasConfirmationDeliveryChange(sentAssignment, confirmationDeliveryAssignment(current))
    ) {
      throw new Error('Booking confirmation changed.');
    }

    const uid = 'api::booking-confirmation.booking-confirmation';
    const saved = await withBookingHistoryChange(
      strapi,
      uid,
      { before: { confirmation_sent: false }, after: { confirmation_sent: true } },
      () => strapi.documents(uid).update({
        documentId: confirmationId,
        data: { confirmation_sent: true },
      })
    );
    if (saved?.confirmation_sent !== true) throw new Error('Sent flag was not persisted.');
  });
}

function sendFailure(strapi: Core.Strapi, transportInvoked: boolean): SendEmailResult {
  strapi.log.error('Confirmation email processing failed.');
  return transportInvoked
    ? {
        success: false,
        error: 'Email delivery could not be confirmed. Check sent status before retrying.',
        deliveryUncertain: true,
      }
    : { success: false, error: 'Confirmation operation failed. Reload and retry.' };
}

export default factories.createCoreService(
  'api::booking-confirmation.booking-confirmation',
  ({ strapi }) => ({
    async previewConfirmation(
      params: PreviewConfirmationParams
    ): Promise<{ subject: string; html: string; text: string }> {
      validatePreviewConfirmation(params);
      const config = await readConfig(strapi, params.timeZone);
      const booking = await readBooking(strapi, params.bookingId);
      if (!booking) throw new ConfirmationNotFoundError('Booking not found');
      return renderConfirmationEmail(
        booking,
        params.customization ?? {},
        config,
        readMailCss(strapi),
        strapi.service('api::config.config').getBookingUrl(booking.documentId)
      );
    },

    async sendConfirmationEmails(
      params: SendConfirmationEmailsParams
    ): Promise<SendConfirmationEmailsResponse> {
      validateSendConfirmations(params);
      const results: SendConfirmationEmailsResponse['results'] = Object.create(null);
      let config;
      try {
        config = await readConfig(strapi, params.timeZone);
      } catch (error) {
        const failure =
          error instanceof ConfirmationInputError
            ? { success: false, error: error.message }
            : sendFailure(strapi, false);
        for (const bookingId of params.bookingIds) results[bookingId] = failure;
        return { results };
      }
      const css = readMailCss(strapi);

      // Process each booking independently, preserving the per-booking result contract.
      for (const bookingId of new Set(params.bookingIds)) {
        let transportInvoked = false;
        try {
          const booking = await readBooking(strapi, bookingId);
          if (!booking) {
            results[bookingId] = { success: false, error: 'Booking not found' };
            continue;
          }
          // Delivery retains its eligibility checks; preview deliberately permits missing assignments.
          if (!booking.confirmation) {
            results[bookingId] = {
              success: false,
              error: 'Booking confirmation not found',
            };
            continue;
          }
          const savedAppointment = normalizeConfirmationAppointment(
            booking.confirmation,
            booking.documentId
          );
          if (
            !isAppointmentTimestamp(savedAppointment ?? booking.confirmation.assigned_time_slot?.start)
          ) {
            results[bookingId] = {
              success: false,
              error: 'No valid appointment assigned',
            };
            continue;
          }
          const customization = params.customizations?.[bookingId] ?? {};
          if (
            Object.entries(customization).some(([field, value]) =>
              field === 'assigned_time_slot_overwrite'
                ? normalizeAppointmentTimestamp(value) !== savedAppointment
                : value !== (booking.confirmation[field] ?? '')
            )
          ) {
            results[bookingId] = {
              success: false,
              error:
                'Customization differs from saved values. Save changes and refresh the preview before sending.',
            };
            continue;
          }
          // Build parameters and render subject, HTML and plain text using the preview's renderer.
          const content = renderConfirmationEmail(
            booking,
            {},
            config,
            css,
            strapi.service('api::config.config').getBookingUrl(booking.documentId)
          );
          // Dispatch cannot be rolled back, so keep it outside the database transaction.
          const email = {
            to: trim(booking.contact_person?.email),
            ...content,
          };
          const transport = strapi.plugins['email'].services.email;
          const send = transport.send.bind(transport);
          const confirmationId = booking.confirmation.documentId;
          const sentAssignment = confirmationDeliveryAssignment(booking.confirmation);
          // A thrown transport error cannot establish that no email was accepted.
          transportInvoked = true;
          await send(email);
          await recordSentConfirmation(strapi, bookingId, confirmationId, sentAssignment);
          results[bookingId] = { success: true };
        } catch (error) {
          results[bookingId] =
            !transportInvoked && error instanceof ConfirmationInputError
              ? { success: false, error: error.message }
              : sendFailure(strapi, transportInvoked);
        }
      }
      return { results };
    },
  })
);
