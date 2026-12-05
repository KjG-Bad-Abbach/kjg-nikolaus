/**
 * booking-history controller
 */

import { factories } from "@strapi/strapi";

const uid = "api::booking-history.booking-history";

export default factories.createCoreController(uid, ({ strapi }) => ({
  async find(ctx) {
    await this.validateQuery(ctx);
    const query = await this.sanitizeQuery(ctx);
    const { booking, ...otherFilters } = (query.filters ?? {}) as Record<
      string,
      unknown
    > & {
      booking?: { documentId?: { $eq?: unknown } };
    };
    const documentId = booking?.documentId?.$eq;
    if (
      typeof documentId === "string" &&
      Object.keys(booking).length === 1 &&
      Object.keys(booking.documentId).length === 1
    ) {
      // Only expand the existing scope after Strapi validates and sanitizes access
      // to the relation filter. Retained identity is never a public query field.
      query.filters = {
        $and: [
          otherFilters,
          {
            $or: [
              { booking_document_id: documentId },
              { booking_document_id: { $null: true }, booking },
            ],
          },
        ],
      };
    }
    const { results, pagination } = await strapi.service(uid).find(query);
    return this.transformResponse(await this.sanitizeOutput(results, ctx), {
      pagination,
    });
  },
}));
