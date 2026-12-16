export const childFields = {
  name: 'Name',
  identification_trait: 'Erkennungsmerkmal',
  speech: 'Text für den Nikolaus',
} as const;
type ChildField = keyof typeof childFields;
export const childFieldKeys = Object.keys(childFields) as ChildField[];
export type Child = Record<ChildField, string>;
export type Children = { children: Child[]; notes: string };

export function childSnapshot(child: Child): string {
  return JSON.stringify(childFieldKeys.map((key) => child[key]));
}

export const historyFields = [
  'Name',
  'E-Mail',
  'Kontakt',
  'Adresse',
  'Geschenkablage',
  'Gewählte Zeitfenster',
  'Kinder',
  'Zugewiesener Zeitslot',
  'Versandstatus',
] as const;

export type HistoryField = (typeof historyFields)[number];
export type ComparisonValues = { before: string | null; after: string | null };
export type ChildComparisonGroup = {
  heading: string;
  status?: 'Zum Vergleich zugeordnet' | 'Hinzugefügt' | 'Entfernt';
  rows: (ComparisonValues & { label?: string })[];
};
export type ComparisonField =
  | ({ field: Exclude<HistoryField, 'Kinder'> } & ComparisonValues)
  | { field: 'Kinder'; before: Children; after: Children };
export type HistorySelection = {
  bookingId: string;
  beforeId: string | null;
  afterId: string;
  cutoff: string;
  individual: boolean;
  fields: HistoryField[];
};

type Version = {
  id: string;
  at: string;
  fields: Record<HistoryField, string | number>;
  slotTiming?: string | number;
  deleted?: true;
};
type HistoryRow = {
  id: string;
  beforeId: string | null;
  afterId: string;
  at: string;
  fields: HistoryField[];
  deleted?: true;
};

function changedFields(
  entry: Version,
  before: Version | undefined,
  selected: HistoryField[],
): HistoryField[] {
  // Empty fields use an empty string on the server and marker zero in the list.
  return selected.filter((field) => {
    if (!before) return Boolean(entry.fields[field]);
    if (entry.fields[field] !== before.fields[field]) return true;
    return (
      field === 'Zugewiesener Zeitslot' &&
      entry.slotTiming !== undefined &&
      before.slotTiming !== undefined &&
      entry.slotTiming !== before.slotTiming
    );
  });
}

export function historyRows(
  history: Version[],
  cutoff: string,
  individual: boolean,
  selected: HistoryField[],
): HistoryRow[] {
  const changes = history
    .flatMap((entry, index) => {
      if (entry.at < cutoff) return [];
      const before = history[index - 1];
      const fields = changedFields(entry, before, selected);
      return fields.length || entry.deleted
        ? [
            {
              id: entry.id,
              beforeId: before?.id ?? null,
              afterId: entry.id,
              at: entry.at,
              fields,
              ...(entry.deleted ? { deleted: entry.deleted } : {}),
            },
          ]
        : [];
    })
    .reverse();
  if (individual || !changes.length) return changes;
  const baseline = history.filter((entry) => entry.at < cutoff).at(-1);
  const latest = history[history.length - 1];
  const fields = changedFields(latest, baseline, selected);
  return fields.length || latest.deleted
    ? [{ ...changes[0], beforeId: baseline?.id ?? null, afterId: latest.id, fields }]
    : [];
}

export const comparisonTimeout_ms = 30_000;
export const maxComparison_bytes = 1_048_576;
const maxField_bytes = 131_072;
export const comparisonLimitMessage =
  'Vergleich nicht angezeigt: Größen- oder Zeitlimit erreicht. Wähle weniger Spalten oder einen kürzeren Zeitraum.';

export function withinFieldLimit(value: string): boolean {
  return value.length <= maxField_bytes && new TextEncoder().encode(value).length <= maxField_bytes;
}

export function joinHistoryText(parts: (string | null)[], separator: string): string {
  return parts.filter(Boolean).join(separator);
}

export function withinChildrenLimit({ children, notes }: Children): boolean {
  return withinFieldLimit(
    joinHistoryText(
      [
        ...children.map((child) =>
          joinHistoryText(
            childFieldKeys.map((key) => child[key]),
            '\n',
          ),
        ),
        notes,
      ],
      '\n\n',
    ),
  );
}

export function withinComparisonLimits(fields: ComparisonField[]): boolean {
  return (
    fields.every((entry) =>
      (['before', 'after'] as const).every((side) =>
        entry.field === 'Kinder'
          ? withinChildrenLimit(entry[side])
          : withinFieldLimit(entry[side] ?? ''),
      ),
    ) && new TextEncoder().encode(JSON.stringify(fields)).length <= maxComparison_bytes
  );
}
