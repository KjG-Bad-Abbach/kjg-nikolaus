import type { Core } from "@strapi/strapi";
import { provision } from "./provisioning";
import { registerBookingHistory } from "./utils/bookingHistory";

export default {
  /**
   * An asynchronous bootstrap function that runs before
   * your application gets started.
   *
   * This gives you an opportunity to set up your data model,
   * run jobs, or perform some special logic.
   */
  async bootstrap({ strapi }: { strapi: Core.Strapi }): Promise<void> {
    await provision(strapi);
    registerBookingHistory(strapi);
  },
};
