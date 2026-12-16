import { createRequire } from "node:module";
import type { Core } from "@strapi/strapi";
import { provision } from "./provisioning";
import { registerBookingHistory } from "./utils/bookingHistory";

type RecipientFields = Pick<Record<string, unknown>, "to" | "cc" | "bcc">;
type MailComposer = new (options: RecipientFields) => {
  compile(): { getEnvelope(): { to: string[] } };
};

function loadMailComposer(): MailComposer {
  // Use the same installed Nodemailer as the provider, including its address normalization.
  const providerRequire = createRequire(
    require.resolve("@strapi/provider-email-nodemailer"),
  );
  return providerRequire("nodemailer/lib/mail-composer");
}

function addGlobalEmailCopies(strapi: Core.Strapi): void {
  const { defaultCc, defaultBcc } = strapi.config.get<{
    defaultCc?: string;
    defaultBcc?: string;
  }>("plugin::email.settings", {});
  if (!defaultCc && !defaultBcc) return;

  const MailComposer = loadMailComposer();
  const provider = strapi.plugin("email").provider;
  const send: (options: Record<string, unknown>) => Promise<{
    accepted: string[];
  }> = provider.send.bind(provider);
  provider.send = async (
    options: Record<string, unknown>,
  ): Promise<unknown> => {
    const { to, cc, bcc } = options;
    const originalRecipients = new Set(
      new MailComposer({ to, cc, bcc }).compile().getEnvelope().to,
    );
    const result = await send({
      ...options,
      ...(defaultCc && { cc: [cc ?? [], defaultCc] }),
      ...(defaultBcc && { bcc: [bcc ?? [], defaultBcc] }),
    });
    if (!result.accepted.some((address) => originalRecipients.has(address))) {
      throw new Error("SMTP accepted no original email recipients");
    }
    return result;
  };
}

export default {
  /**
   * An asynchronous bootstrap function that runs before
   * your application gets started.
   *
   * This gives you an opportunity to set up your data model,
   * run jobs, or perform some special logic.
   */
  async bootstrap({ strapi }: { strapi: Core.Strapi }): Promise<void> {
    // Strapi initializes the email provider in its plugin bootstrap.
    addGlobalEmailCopies(strapi);
    await provision(strapi);
    registerBookingHistory(strapi);
  },
};
