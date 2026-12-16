# Global email copies

## Rationale

Operators can copy outgoing mail without editing individual templates.

## Concept overview

Backend environment → shared email provider → configured copies on every outgoing email.

## Acceptance criteria

- [x] Optional `SMTP_DEFAULT_CC` and `SMTP_DEFAULT_BCC` sit alongside `SMTP_DEFAULT_FROM` and each accepts one or more comma-separated email addresses.
- [x] The shared send path adds configured copies without removing message-specific recipients; unset or blank values leave mail unchanged.
- [x] SMTP acceptance of only global copies must not turn a rejected booking recipient into a successful send.
- [x] The shipped Compose file passes both settings through; the environment examples and a short README instruction show where to set them.
- [x] Behavioral tests use synthetic addresses and a local transport to verify delivery recipients and that BCC is not exposed in SMTP message headers.

## Notes

Copies may include private content and account or booking links.
Use only trusted mailboxes.

The guarantee covers all existing backend mail flows.
Raw MIME, custom recipient headers, and explicit SMTP envelopes have no current callers and are out of scope.

## Test changes

No tests deleted or merged.
