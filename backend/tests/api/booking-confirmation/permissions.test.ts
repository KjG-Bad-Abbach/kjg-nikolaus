import { describe, it, expect, beforeEach, vi } from 'vitest';
import createController from '../../../src/api/booking-confirmation/controllers/booking-confirmation';
import schema from '../../../src/api/booking-confirmation/content-types/booking-confirmation/schema.json';

/**
 * Tests for permission enforcement on booking-confirmation endpoints
 */
describe('Booking Confirmation Permissions', () => {
  let controller: ReturnType<typeof createController>;
  let assignment: { mutate: ReturnType<typeof vi.fn> };

  function context(user: unknown, strategy: string): any {
    return {
      state: { user, auth: { strategy: { name: strategy } } },
      params: { id: 'confirmation-document' },
      request: {
        body: {
          data: {
            booking: 'booking-document',
            assigned_time_slot: 'slot-document',
          },
        },
      },
      unauthorized: vi.fn(),
      forbidden: vi.fn(),
      internalServerError: vi.fn(),
    };
  }

  beforeEach(() => {
    const mockStrapi: any = {
      contentType: () => schema,
      service: vi.fn(),
    };
    assignment = {
      mutate: vi.fn().mockResolvedValue({ documentId: 'confirmation-document' }),
    };
    mockStrapi.service.mockReturnValue(assignment);
    controller = createController({ strapi: mockStrapi });
    controller.sanitizeOutput = vi.fn(async (value) => value);
    controller.transformResponse = vi.fn((data) => ({ data, meta: {} }));
  });

  describe('Update endpoint access control', () => {
    it('Update_VerifiedAdmin_Expect_AuthenticatedActorForwardedToMutation', async () => {
      // Arrange
      const ctx = context({ id: 42, role: { type: 'admin' } }, 'users-permissions');
      // Act
      const result = await controller.update(ctx);
      // Assert
      expect(result).toMatchObject({ data: { documentId: 'confirmation-document' } });
      expect(assignment.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          actor: { id: 42 },
          confirmationId: 'confirmation-document',
        })
      );
    });

    it('Update_Public_Expect_UnauthorizedWithoutMutation', async () => {
      // Arrange
      const ctx = context(undefined, 'users-permissions');
      // Act
      await controller.update(ctx);
      // Assert
      expect(ctx.unauthorized).toHaveBeenCalled();
      expect(assignment.mutate).not.toHaveBeenCalled();
    });
  });

  describe('Create endpoint access control', () => {
    it('Create_VerifiedAdmin_Expect_OneAssignmentMutation', async () => {
      // Arrange
      const ctx = context({ id: 42, role: { type: 'admin' } }, 'users-permissions');
      // Act
      const result = await controller.create(ctx);
      // Assert
      expect(result).toMatchObject({ data: { documentId: 'confirmation-document' } });
      expect(assignment.mutate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          actor: { id: 42 },
          confirmationId: null,
          data: ctx.request.body.data,
        })
      );
    });

    it('Create_Public_Expect_UnauthorizedWithoutMutation', async () => {
      // Arrange
      const ctx = context(undefined, 'users-permissions');
      // Act
      await controller.create(ctx);
      // Assert
      expect(ctx.unauthorized).toHaveBeenCalled();
      expect(assignment.mutate).not.toHaveBeenCalled();
    });
  });

  describe('API Token based access', () => {
    it('Update_ApiTokenWithWritePermission_Expect_NoHumanActorOrMutation', async () => {
      // Arrange
      const ctx = context(undefined, 'api-token');
      // Act
      await controller.update(ctx);
      // Assert
      expect(ctx.unauthorized).toHaveBeenCalled();
      expect(assignment.mutate).not.toHaveBeenCalled();
    });
  });
});
