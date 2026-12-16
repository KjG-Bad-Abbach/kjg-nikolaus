import {
  areChildrenComplete,
  areTimeSlotsComplete,
  isContactComplete,
  isStreetAddressComplete,
} from '@kjg/booking-completion';
import { isFilled, trim } from '@kjg/booking-completion/string';
import {
  formatAppointmentTimestamp,
  isAppointmentTimestamp,
  normalizeAppointmentTimestamp,
} from '@kjg/booking-completion/appointment';
import { selectConfigTextDefaults } from './ConfigTextDefaults';
import { renderRichTextEmail, richContent } from './RichTextEmail';
import configSchema from '../api/config/content-types/config/schema.json';

export { hasMissingConfirmationTemplates } from '@kjg/booking-completion/email';

export interface ConfirmationCustomization {
  assigned_time_slot_overwrite?: string | null;
  additional_hint_text?: string;
}

export interface PreviewConfirmationParams {
  bookingId: string;
  customization?: ConfirmationCustomization;
  timeZone: string;
}

export interface SendConfirmationEmailsParams {
  bookingIds: string[];
  customizations?: Record<string, ConfirmationCustomization>;
  timeZone: string;
}

export class ConfirmationInputError extends Error {}

export class ConfirmationNotFoundError extends Error {}

export function normalizeConfirmationAppointment(
  confirmation: { documentId?: string; assigned_time_slot_overwrite?: unknown } | null | undefined,
  bookingId: string
): string | null {
  try {
    return normalizeAppointmentTimestamp(confirmation?.assigned_time_slot_overwrite ?? null);
  } catch {
    throw new ConfirmationInputError(
      `Invalid appointment timestamp on confirmation ${confirmation?.documentId ?? bookingId}. Ask an administrator to repair it before previewing or sending.`
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
  );
}

function hasOnlyKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function isBookingId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value);
}

export function validateConfirmationTimeZone(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !value || value.trim() !== value || /^[+-]/.test(value)) {
    throw new ConfirmationInputError('A valid IANA timeZone from Config.time_zone is required.');
  }
  try {
    new Intl.DateTimeFormat('de-DE', { timeZone: value });
  } catch {
    throw new ConfirmationInputError(
      'The requested timeZone is not supported by this server runtime. Refresh Config.time_zone and select a runtime-supported email timezone in Content Manager > Config before previewing or sending.'
    );
  }
}

export function configuredConfirmationTimeZone(value: unknown): string {
  if (typeof value !== 'string' || !configSchema.attributes.time_zone.enum.includes(value)) {
    throw new ConfirmationInputError(
      'Config.time_zone is missing or unlisted. Select an email timezone in Content Manager > Config, then refresh data and preview before sending.'
    );
  }
  try {
    validateConfirmationTimeZone(value);
  } catch {
    throw new ConfirmationInputError(
      'Config.time_zone is not supported by this server runtime. Update the runtime timezone support or select a supported email timezone in Content Manager > Config, then refresh data and preview before sending.'
    );
  }
  return value;
}

export function validateConfirmationCustomization(
  value: unknown
): asserts value is ConfirmationCustomization {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ['assigned_time_slot_overwrite', 'additional_hint_text']) ||
    ('additional_hint_text' in value && typeof value.additional_hint_text !== 'string')
  ) {
    throw new ConfirmationInputError(
      'Customization must contain only an appointment timestamp or null and a plain-text hint.'
    );
  }
  if (
    'assigned_time_slot_overwrite' in value &&
    value.assigned_time_slot_overwrite !== null &&
    !isAppointmentTimestamp(value.assigned_time_slot_overwrite)
  ) {
    throw new ConfirmationInputError(
      'Provide an appointment timestamp with an explicit UTC offset or null to clear it.'
    );
  }
}

export function validatePreviewConfirmation(
  value: unknown
): asserts value is PreviewConfirmationParams {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ['bookingId', 'customization', 'timeZone']) ||
    !isBookingId(value.bookingId)
  ) {
    throw new ConfirmationInputError('A valid bookingId is required.');
  }
  validateConfirmationTimeZone(value.timeZone);
  if (value.customization !== undefined) validateConfirmationCustomization(value.customization);
}

export function validateSendConfirmations(
  value: unknown
): asserts value is SendConfirmationEmailsParams {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ['bookingIds', 'customizations', 'timeZone']) ||
    !Array.isArray(value.bookingIds) ||
    !value.bookingIds.length ||
    !value.bookingIds.every(isBookingId)
  ) {
    throw new ConfirmationInputError(
      'bookingIds must be a non-empty array of valid booking identifiers.'
    );
  }
  validateConfirmationTimeZone(value.timeZone);
  if (value.customizations !== undefined) {
    if (!isRecord(value.customizations))
      throw new ConfirmationInputError('Invalid customizations.');
    for (const [bookingId, customization] of Object.entries(value.customizations)) {
      if (!isBookingId(bookingId))
        throw new ConfirmationInputError('Customization booking identifier is invalid.');
      validateConfirmationCustomization(customization);
    }
  }
}

function textValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizedText(value: unknown): string {
  return trim(textValue(value));
}

function textNode(text: string): any {
  return { type: 'text', text };
}

function paragraph(text: string): any {
  return { type: 'paragraph', children: [textNode(text)] };
}

function heading(text: string): any {
  return { type: 'heading', level: 3, children: [textNode(text)] };
}

function list(items: string[], format: 'ordered' | 'unordered'): any {
  return {
    type: 'list',
    format,
    children: items.map((item) => ({
      type: 'list-item',
      children: [textNode(item)],
    })),
  };
}

function dateParts(
  value: unknown,
  timeZone: string,
  options: Intl.DateTimeFormatOptions
): Record<string, string> | null {
  if (typeof value !== 'string' || !value || !Number.isFinite(Date.parse(value))) return null;
  return Object.fromEntries(
    new Intl.DateTimeFormat('de-DE', { ...options, timeZone, hourCycle: 'h23' })
      .formatToParts(new Date(value))
      .map(({ type, value: part }) => [type, part])
  );
}

function formatSlot(value: unknown, timeZone: string): string {
  const parts = dateParts(value, timeZone, {
    weekday: 'long',
    day: 'numeric',
    month: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return parts
    ? `${parts.weekday} ${parts.day}.${parts.month}. um ${parts.hour}:${parts.minute} Uhr`
    : '';
}

function formatDeadline(value: unknown, timeZone: string): string {
  const parts = dateParts(value, timeZone, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return parts ? `${parts.day}.${parts.month}.${parts.year} ${parts.hour}:${parts.minute} Uhr` : '';
}

function formatLabeledHint(hint: string, label: string | undefined): string {
  if (label === undefined) return hint;
  if (!isFilled(hint)) return '';
  const labelAtJoin = label.trimEnd();
  return labelAtJoin ? `${labelAtJoin} ${hint.trimStart()}` : hint;
}

export function renderConfirmationEmail(
  booking: any,
  customization: ConfirmationCustomization,
  config: any,
  css: string,
  bookingUrl: string
): { subject: string; html: string; text: string } {
  const timeZone = configuredConfirmationTimeZone(config.time_zone);
  if (!Number.isInteger(config.max_time_slots) || config.max_time_slots < 1)
    throw new Error('Invalid completion configuration');
  const contact = Object.fromEntries(
    ['first_name', 'last_name', 'email', 'phone_number'].map((key) => [
      key,
      normalizedText(booking.contact_person?.[key]),
    ])
  );
  const location = Object.fromEntries(
    ['street', 'house_number', 'zip_code', 'place'].map((key) => [
      key,
      normalizedText(booking.location?.[key]),
    ])
  ) as {
    street: string;
    house_number: string;
    zip_code: string;
    place: string;
  };
  const children = (Array.isArray(booking.children) ? booking.children : []).map((child: any) => ({
    name: normalizedText(child?.name),
    identification_trait: normalizedText(child?.identification_trait),
    speech: normalizedText(child?.speech),
  }));
  const presentLocation = normalizedText(booking.present_location);
  const confirmation = { ...booking.confirmation, ...customization };
  // Determine time slot display text.
  // Only supplied fields overlay saved customization; a null override restores the assigned slot.
  const originalSlot = formatSlot(confirmation.assigned_time_slot?.start, timeZone);
  const overwrite = formatAppointmentTimestamp(
    normalizeConfirmationAppointment(confirmation, booking.documentId),
    timeZone
  );
  const assignedSlot = overwrite || originalSlot;
  // Build children names and count.
  const childrenNames = children.map((child: any) => child.name);
  const childrenList = children.length
    ? list(childrenNames, 'unordered')
    : paragraph('Keine Kinder angegeben');

  // Build warnings and todo lists from the same field-level completion decisions.
  const missing = [
    [!isContactComplete(contact), 'Kontaktdaten unvollständig', 'Kontaktdaten vervollständigen'],
    [!isStreetAddressComplete(location), 'Adresse fehlt oder ist unvollständig', 'Adresse angeben'],
    [!children.length, 'Keine Kinder angegeben', 'Kinderdaten eingeben'],
    [
      children.length > 0 && !areChildrenComplete(children),
      'Bitte ergänze noch fehlende Kinder-Details',
      'Fehlende Kinder-Details vervollständigen',
    ],
    [
      !areTimeSlotsComplete(booking.time_slots, config.max_time_slots),
      'Zeitslot-Präferenzen fehlen',
      'Zeitslot-Präferenzen wählen',
    ],
    [!isFilled(presentLocation), 'Ort für Geschenke fehlt', 'Ort für Geschenke angeben'],
  ].filter(([incomplete]) => incomplete);
  const warnings = missing.map(([, warning]) => warning as string);
  const todos = missing.map(([, , todo]) => todo as string);
  const parameters = {
    // Contact and address placeholders.
    ...contact,
    ...location,
    present_location: presentLocation,
    // Time slot placeholders.
    assigned_time_slot: assignedSlot,
    assigned_time_slot_original: originalSlot,
    assigned_time_slot_overwrite: overwrite,
    // Children placeholders.
    children_count: String(children.length),
    children_names: childrenNames.join(', '),
    children_list: richContent([childrenList]),
    // Hint placeholders; the HTML renderer converts newlines to safe br tags.
    additional_hint: textValue(confirmation.additional_hint_text),
    // Status placeholders.
    booking_status: warnings.length
      ? 'Unvollständig - Aktion erforderlich'
      : 'Vollständig und bestätigt',
    missing_info_warning: richContent(
      warnings.length ? [paragraph('Hinweis: Es sind noch Informationen erforderlich')] : []
    ),
    route_planning_deadline: formatDeadline(config.route_planning_deadline, timeZone),
    final_deadline: formatDeadline(config.final_deadline, timeZone),
    // Build booking summary, including notes and required child details.
    booking_summary: richContent([
      heading('Kontaktdaten'),
      paragraph(`${contact.first_name} ${contact.last_name}`.trim()),
      paragraph(contact.email),
      paragraph(contact.phone_number),
      heading('Adresse'),
      paragraph(`${location.street} ${location.house_number}`.trim()),
      paragraph(`${location.zip_code} ${location.place}`.trim()),
      paragraph(`Ort für Geschenke: ${presentLocation}`),
      heading('Zeitslot'),
      paragraph(assignedSlot),
      heading(`Kinder (${children.length})`),
      childrenList,
      ...children.flatMap((child: any) => [
        paragraph(child.identification_trait),
        paragraph(child.speech),
      ]),
      heading('Notizen'),
      paragraph(normalizedText(booking.additional_notes)),
    ]),
    warnings_list: richContent([
      warnings.length
        ? list(warnings, 'unordered')
        : paragraph('Alle Informationen sind vollständig.'),
    ]),
    todo_list: richContent([
      todos.length ? list(todos, 'ordered') : paragraph('Keine offenen Aufgaben.'),
    ]),
  };
  const templates = selectConfigTextDefaults(config);
  return renderRichTextEmail({
    subjectTemplate: templates.confirmation_email_subject_template,
    bodyTemplate: templates.confirmation_email_body_template,
    parameters,
    bodyTextOverrides: {
      additional_hint: (_placeholder, label: string | undefined): string =>
        formatLabeledHint(parameters.additional_hint, label),
    },
    bookingUrl,
    buttonLabel: 'Buchung ansehen',
    css,
  });
}
