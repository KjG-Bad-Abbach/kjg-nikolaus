/**
 * config service
 */

import { factories } from "@strapi/strapi";
import {
  buildBookingUrl,
  normalizePublicHttpUrl,
} from "@kjg/booking-completion/booking-link";

function getPublicUrls(): {
  external_frontend_url: string | null;
  external_api_base_url: string | null;
} {
  // Invalid deployment inputs must not prevent access to the setup UI.
  return {
    external_frontend_url: normalizePublicHttpUrl(
      process.env.EXTERNAL_FRONTEND_URL
    ),
    external_api_base_url: normalizePublicHttpUrl(
      process.env.PUBLIC_EXTERNAL_API_BASE_URL
    ),
  };
}

export default factories.createCoreService("api::config.config", () => ({
  getPublicUrls,

  getBookingUrl(bookingId: string): string {
    const url = buildBookingUrl(process.env.EXTERNAL_FRONTEND_URL, bookingId);
    if (url === null) {
      throw new Error(
        "Set EXTERNAL_FRONTEND_URL to a valid public HTTP(S) URL in the backend environment, then restart before sending booking emails."
      );
    }
    return url;
  },
}));
