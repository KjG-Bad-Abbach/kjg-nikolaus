// eslint-disable-next-line @typescript-eslint/no-require-imports -- Shared runtime must support CommonJS consumers.
const { isFilled } = require('./string.js');

function hasRichTextContent(value) {
  if (Array.isArray(value)) return value.some(hasRichTextContent);
  if (!value || typeof value !== 'object') return false;
  return (
    (typeof value.text === 'string' && value.text.trim().length > 0) ||
    (Array.isArray(value.children) && hasRichTextContent(value.children))
  );
}

function hasConfigRichTextContent(value) {
  return (
    hasRichTextContent(value) ||
    (Array.isArray(value) &&
      value.some(
        (node) =>
          node?.type === 'image' && typeof node.image?.url === 'string' && !!node.image.url.trim(),
      ))
  );
}

function hasMissingConfirmationTemplates(config) {
  return (
    !isFilled(config.confirmation_email_subject_template) ||
    !hasConfigRichTextContent(config.confirmation_email_body_template)
  );
}

function getSafeRichTextUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const href = value.trim();
  try {
    // A fixed HTTP base validates relative links without depending on browser globals during SSR.
    const { protocol } = new URL(href, 'https://rich-text.invalid/');
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(protocol) ? href : undefined;
  } catch {
    return undefined;
  }
}

exports.hasRichTextContent = hasRichTextContent;
exports.hasConfigRichTextContent = hasConfigRichTextContent;
exports.hasMissingConfirmationTemplates = hasMissingConfirmationTemplates;
exports.getSafeRichTextUrl = getSafeRichTextUrl;
