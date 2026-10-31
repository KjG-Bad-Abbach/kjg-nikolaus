/**
 * booking-confirmation controller
 */

import { factories, type Core } from '@strapi/strapi';
import { AssignmentError } from '../services/assignment';
import {
  ConfirmationInputError,
  ConfirmationNotFoundError,
  validatePreviewConfirmation,
  validateSendConfirmations,
} from '../../../utils/ConfirmationEmail';

function authorizeAdmin(ctx): boolean {
  if (ctx.state.auth?.strategy?.name !== 'users-permissions' || !ctx.state.user?.id) {
    ctx.unauthorized('Sign in as an admin to manage confirmations.');
    return false;
  }
  if (ctx.state.user.role?.type !== 'admin') {
    ctx.forbidden('Only admins may manage confirmations.');
    return false;
  }
  return true;
}

async function saveAssignment(
  ctx,
  controller,
  strapi: Core.Strapi,
  confirmationId: string | null
): Promise<unknown> {
  if (!authorizeAdmin(ctx)) return;
  const user = ctx.state.user;
  try {
    const saved = await strapi.service('api::booking-confirmation.assignment').mutate({
      confirmationId,
      data: ctx.request.body?.data,
      actor: { id: user.id },
      now: new Date(),
    });
    const response = controller.transformResponse(await controller.sanitizeOutput(saved, ctx));
    ctx.status = confirmationId === null ? 201 : 200;
    return response;
  } catch (error) {
    if (error instanceof AssignmentError) return ctx[error.response](error.message);
    const operation = confirmationId === null ? 'create' : 'update';
    const classification =
      error instanceof TypeError ? 'TypeError' : error instanceof Error ? 'Error' : 'unknown';
    strapi.log.error(`Admin assignment failed: ${operation}/${classification}`);
    return ctx.internalServerError('Assignment could not be saved. Reload and retry.');
  }
}

function contentError(
  ctx,
  strapi: Core.Strapi,
  error: unknown,
  operation: 'preview' | 'send'
): unknown {
  if (error instanceof ConfirmationInputError) return ctx.badRequest(error.message);
  if (error instanceof ConfirmationNotFoundError) return ctx.notFound('Booking not found');
  const classification =
    error instanceof TypeError ? 'TypeError' : error instanceof Error ? 'Error' : 'unknown';
  strapi.log.error(`Admin confirmation failed: ${operation}/${classification}`);
  return ctx.internalServerError('Confirmation operation failed. Reload and retry.');
}

export default factories.createCoreController(
  'api::booking-confirmation.booking-confirmation',
  ({ strapi }) => ({
    async create(ctx): Promise<unknown> {
      return saveAssignment(ctx, this, strapi, null);
    },

    async update(ctx): Promise<unknown> {
      return saveAssignment(ctx, this, strapi, ctx.params.id);
    },

    async previewEmail(ctx): Promise<unknown> {
      if (!authorizeAdmin(ctx)) return;
      try {
        const input = ctx.request.body;
        validatePreviewConfirmation(input);
        ctx.body = await strapi
          .service('api::booking-confirmation.booking-confirmation')
          .previewConfirmation(input);
      } catch (error) {
        return contentError(ctx, strapi, error, 'preview');
      }
    },

    async sendEmails(ctx): Promise<unknown> {
      if (!authorizeAdmin(ctx)) return;
      try {
        // Validate request body before dispatch.
        const input = ctx.request.body;
        validateSendConfirmations(input);
        // Call service method with the browser's explicit time zone.
        ctx.body = await strapi
          .service('api::booking-confirmation.booking-confirmation')
          .sendConfirmationEmails({
            ...input,
            customizations: input.customizations ?? {},
          });
      } catch (error) {
        return contentError(ctx, strapi, error, 'send');
      }
    },
  })
);
