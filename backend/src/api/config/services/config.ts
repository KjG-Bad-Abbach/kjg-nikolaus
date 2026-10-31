/**
 * config service
 */

import { factories } from "@strapi/strapi";

function readUrl(name: string): string | null {
  const value = process.env[name]?.trim();
  if (!value) return null;

  try {
    const url = new URL(value);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    ) {
      return value;
    }
  } catch {
    // Invalid deployment inputs must not prevent access to the setup UI.
  }
  return null;
}

function getPublicUrls(): {
  external_frontend_url: string | null;
  external_api_base_url: string | null;
} {
  return {
    external_frontend_url: readUrl("EXTERNAL_FRONTEND_URL"),
    external_api_base_url: readUrl("PUBLIC_EXTERNAL_API_BASE_URL"),
  };
}

export default factories.createCoreService("api::config.config", () => ({
  getPublicUrls,

  getBookingUrl(bookingId: string): string {
    const { external_frontend_url } = getPublicUrls();
    if (!external_frontend_url) {
      throw new Error(
        "Set EXTERNAL_FRONTEND_URL to a valid public HTTP(S) URL in the backend environment, then restart before sending booking emails."
      );
    }
    return `${external_frontend_url.replace(/\/+$/, "")}/?id=${encodeURIComponent(bookingId)}`;
  },
}));
