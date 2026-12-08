/**
 * booking controller
 */

import { factories, type Core } from "@strapi/strapi";
import { withBookingHistoryChange } from "../../../utils/bookingHistory";

async function requireConfiguredDeadlines(
  strapi: Core.Strapi,
  ctx: { throw(status: number, message: string): never }
): Promise<string | Date> {
  const config = await strapi.documents("api::config.config").findFirst();
  if (!config?.route_planning_deadline || !config?.final_deadline) {
    ctx.throw(
      403,
      "Booking and editing are closed until both deadlines are configured."
    );
  }
  return config.route_planning_deadline;
}

export default factories.createCoreController(
  "api::booking.booking",
  ({ strapi }) => ({
    async sendVerificationEmail(ctx) {
      if (!ctx.params.id) {
        return ctx.badRequest("Booking ID is required");
      }

      return await strapi
        .service("api::booking.booking")
        .sendVerificationEmail(ctx.params.id);
    },

    async create(ctx) {
      const deadline_ms = new Date(
        await requireConfiguredDeadlines(strapi, ctx)
      ).getTime();
      if (!Number.isFinite(deadline_ms) || Date.now() >= deadline_ms) {
        ctx.throw(403, "The registration deadline has passed or is invalid.");
      }

      const data = (await this.sanitizeInput(ctx.request.body.data, ctx)) as {
        time_slots?: any[];
      };
      strapi.service("api::booking.booking").clean(data);

      let filterResult: any = {};
      if (data.time_slots) {
        // Sanitize time slots to keep only available ones for booking
        filterResult = await strapi
          .service("api::booking.booking")
          .sanitizeTimeSlots(data.time_slots);
        if (filterResult.neededToCleanUpFullyBookedTimeSlots) {
          data.time_slots = filterResult.filteredTimeSlotIds;
        }
      }

      ctx.request.body.data = data;
      const response = await withBookingHistoryChange(
        strapi,
        "api::booking.booking",
        data,
        (): Promise<{ meta: Record<string, unknown> }> => super.create(ctx)
      );

      if (filterResult.neededToCleanUpFullyBookedTimeSlots) {
        response.meta.concurrencyTimeSlotsError = true;
        return ctx.conflict(filterResult.message, response);
      }
      return response;
    },

    async update(ctx) {
      await requireConfiguredDeadlines(strapi, ctx);
      const data = (await this.sanitizeInput(ctx.request.body.data, ctx)) as {
        time_slots?: any[];
      };
      strapi.service("api::booking.booking").clean(data);

      let filterResult: any = {};
      if (data.time_slots) {
        // Sanitize time slots to keep only available ones for booking
        filterResult = await strapi
          .service("api::booking.booking")
          .sanitizeTimeSlots(data.time_slots, ctx.params.id);
        if (filterResult.neededToCleanUpFullyBookedTimeSlots) {
          data.time_slots = filterResult.filteredTimeSlotIds;
        }
      }

      ctx.request.body.data = data;
      const response = await withBookingHistoryChange(
        strapi,
        "api::booking.booking",
        data,
        (): Promise<{ meta: Record<string, unknown> }> => super.update(ctx)
      );

      if (filterResult.neededToCleanUpFullyBookedTimeSlots) {
        response.meta.concurrencyTimeSlotsError = true;
        return ctx.conflict(filterResult.message, response);
      }
      return response;
    },
  })
);
