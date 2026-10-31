import type { Schema } from "@strapi/strapi";
import { hasConfigRichTextContent } from "@kjg/booking-completion/email";
import { isFilled } from "@kjg/booking-completion/string";
import localizedDefaults from "../locales/de.json";

type ConfigTextDefaults = {
  introduction_text: Schema.Attribute.BlocksValue;
  verification_email_subject_template: string;
  verification_email_body_template: Schema.Attribute.BlocksValue;
  confirmation_email_subject_template: string;
  confirmation_email_body_template: Schema.Attribute.BlocksValue;
};

export function selectConfigTextDefaults(
  config: Partial<ConfigTextDefaults>
): ConfigTextDefaults {
  return Object.fromEntries(
    Object.entries(localizedDefaults).map(([field, fallback]) => {
      const value = config[field];
      const populated =
        typeof fallback === "string"
          ? isFilled(value)
          : hasConfigRichTextContent(value);
      return [field, populated ? value : fallback];
    })
  ) as ConfigTextDefaults;
}
