export function hasRichTextContent(value: unknown): boolean;
export function hasConfigRichTextContent(value: unknown): boolean;
export function hasMissingConfirmationTemplates(config: {
  confirmation_email_subject_template?: string | null;
  confirmation_email_body_template?: unknown;
}): boolean;
export function getSafeRichTextUrl(value: unknown): string | undefined;
