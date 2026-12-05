import type { readBookingHistory } from '$lib/server/adminBookingReads';
import {
  childSnapshot,
  joinHistoryText,
  type Child,
  type Children,
  type HistoryField,
} from './history';

type HistoryEntries = Awaited<ReturnType<typeof readBookingHistory>>;

type Version = {
  id: string;
  at: string;
  deleted?: true;
  fields: Record<HistoryField, string>;
  slotTimes: string;
  slotTiming?: string;
} & Children;
function text(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value : '';
}

function joined(separator: string, ...values: unknown[]): string {
  return joinHistoryText(values.map(text), separator);
}

export function projectHistory(
  entries: HistoryEntries,
): { id: string; name: string; history: Version[] }[] {
  const groups = new Map<string, { id: string; name: string; history: Version[] }>();
  const assignments = new Map<string, string>();
  for (const { documentId, at, state, assignment, deleted } of entries) {
    const id = state.documentId;
    const person = state.contact_person;
    const addr = state.location;
    const slot = state.confirmation === null ? null : state.confirmation?.assigned_time_slot;
    const notes = text(state.additional_notes);
    const children = (state.children ?? [])
      .map((child): Child => ({
        name: text(child.name),
        identification_trait: text(child.identification_trait),
        speech: text(child.speech),
      }))
      .filter((child) => child.name || child.identification_trait || child.speech);
    if (assignment !== undefined || slot !== undefined)
      assignments.set(id, text(assignment !== undefined ? assignment : slot?.documentId));
    const assignedId = assignments.get(id);
    const recorded = assignedId
      ? [slot, ...(state.time_slots ?? [])].find(
          (item) => item?.documentId === assignedId && item.start && item.end,
        )
      : null;
    const override = state.confirmation?.assigned_time_slot_overwrite;
    const slotTimes =
      assignedId || override
        ? JSON.stringify([recorded?.start ?? null, recorded?.end ?? null, override ?? null])
        : '';
    const fields: Version['fields'] = {
      Name: joined(' ', person?.first_name, person?.last_name),
      'E-Mail': text(person?.email),
      Kontakt: text(person?.phone_number),
      Adresse: joined(
        '\n',
        joined(' ', addr?.street, addr?.house_number),
        joined(' ', addr?.zip_code, addr?.place),
      ),
      Geschenkablage: text(state.present_location),
      'Gewählte Zeitfenster': (state.time_slots ?? [])
        .map((item) => joined(' – ', item.start, item.end))
        .sort()
        .join('\n'),
      Kinder:
        children.length || notes ? JSON.stringify([children.map(childSnapshot).sort(), notes]) : '',
      'Zugewiesener Zeitslot': joined('\n', assignedId, override),
      Versandstatus: state.confirmation?.confirmation_sent === true ? 'Versendet' : '',
    };
    const name = fields.Name || `Buchung ${id}`;
    const group = groups.get(id) ?? { id, name, history: [] };
    group.name = name;
    group.history.push({
      id: documentId,
      at,
      fields,
      children,
      notes,
      slotTimes,
      ...(recorded ? { slotTiming: JSON.stringify([recorded.start, recorded.end]) } : {}),
      ...(deleted ? { deleted } : {}),
    });
    groups.set(id, group);
  }
  return [...groups.values()];
}
