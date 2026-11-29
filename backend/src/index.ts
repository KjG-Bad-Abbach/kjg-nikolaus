import type { Core } from "@strapi/strapi";
import { provision } from "./provisioning";

export default {
  /**
   * An asynchronous register function that runs before
   * your application is initialized.
   *
   * This gives you an opportunity to extend code.
   */
  register({ strapi }: { strapi: Core.Strapi }): void {
    strapi
      .plugin("graphql")
      ?.service("extension")
      .shadowCRUD("api::booking-confirmation.booking-confirmation")
      .disableMutations();
    strapi
      .plugin("graphql")
      ?.service("extension")
      .shadowCRUD("api::team.team")
      .disable();
  },

  /**
   * An asynchronous bootstrap function that runs before
   * your application gets started.
   *
   * This gives you an opportunity to set up your data model,
   * run jobs, or perform some special logic.
   */
  async bootstrap({ strapi }: { strapi: Core.Strapi }): Promise<void> {
    await provision(strapi);
  },
};
