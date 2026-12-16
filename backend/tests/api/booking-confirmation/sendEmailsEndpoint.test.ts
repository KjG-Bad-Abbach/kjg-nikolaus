import { describe, it, expect, vi } from 'vitest';
import createController from '../../../src/api/booking-confirmation/controllers/booking-confirmation';
import schema from '../../../src/api/booking-confirmation/content-types/booking-confirmation/schema.json';

/**
 * Integration tests for POST /api/booking-confirmations/send-emails endpoint
 */
describe('Existing sendEmails controller characterization', () => {
  function setup(body: unknown): any {
    const service = { sendConfirmationEmails: vi.fn() };
    const controller = createController({
      strapi: {
        contentType: () => schema,
        service: () => service,
        log: { error: vi.fn() },
      } as any,
    });
    const ctx = {
      state: {
        user: { id: 42, role: { type: 'admin' } },
        auth: { strategy: { name: 'users-permissions' } },
      },
      request: { body },
      body: undefined,
      badRequest: vi.fn(),
      internalServerError: vi.fn(),
    };
    return { controller, service, ctx };
  }

  it.each([{}, { bookingIds: 'booking' }, { bookingIds: [] }])(
    'SendEmails_InvalidRequest_%j_Expect_RejectionBeforeService',
    async (body) => {
      // Arrange
      const { controller, service, ctx } = setup(body);
      // Act
      await controller.sendEmails(ctx);
      // Assert
      expect(ctx.badRequest).toHaveBeenCalledWith(expect.stringMatching(/bookingIds/));
      expect(service.sendConfirmationEmails).not.toHaveBeenCalled();
    }
  );

  it.each([undefined, { booking: { additional_hint_text: 'Saved hint' } }])(
    'SendEmails_Customizations_%j_Expect_ExistingEnvelopeAndResults',
    async (customizations) => {
      // Arrange
      const { controller, service, ctx } = setup({
        bookingIds: ['booking'],
        customizations,
        timeZone: 'Europe/Berlin',
      });
      const result = { results: { booking: { success: true } } };
      service.sendConfirmationEmails.mockResolvedValue(result);
      // Act
      await controller.sendEmails(ctx);
      // Assert
      expect(service.sendConfirmationEmails).toHaveBeenCalledExactlyOnceWith({
        bookingIds: ['booking'],
        customizations: customizations ?? {},
        timeZone: 'Europe/Berlin',
      });
      expect(ctx.body).toBe(result);
    }
  );

  it.each([new Error('Synthetic send failure'), 'Synthetic non-Error rejection'])(
    'SendEmails_ServiceFailure_%s_Expect_SanitizedErrorMapping',
    async (error) => {
      // Arrange
      const { controller, service, ctx } = setup({
        bookingIds: ['booking'],
        timeZone: 'Europe/Berlin',
      });
      service.sendConfirmationEmails.mockRejectedValue(error);
      // Act
      await controller.sendEmails(ctx);
      // Assert
      expect(ctx.internalServerError).toHaveBeenCalledWith(
        'Confirmation operation failed. Reload and retry.'
      );
    }
  );
});
