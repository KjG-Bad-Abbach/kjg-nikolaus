import type { ChangeObject } from 'diff';
import { formatAdminDateTime, formatAdminDateTimeRange } from '$lib/utils/dateFormat';
import {
  childFields,
  childFieldKeys,
  childSnapshot,
  type Child,
  type ComparisonField,
  type ComparisonValues,
  type ChildComparisonGroup,
  type HistoryField,
} from './history';
type DiffPart = Pick<ChangeObject<string>, 'value' | 'added' | 'removed'>;
export type DiffCellRow = { label?: string; parts?: DiffPart[]; values: ComparisonValues };
type DiffGroup = Partial<Pick<ChildComparisonGroup, 'heading' | 'status'>> & {
  rows: DiffCellRow[];
};
export type DiffTable = {
  field: HistoryField;
  groups: DiffGroup[];
};

function slotLabel(value: string | null, timeZone: string): string {
  if (!value) return 'Nicht zugewiesen';
  const [start, end, override] = JSON.parse(value);
  const from = Date.parse(override ?? start);
  if (!Number.isFinite(from)) return 'Zeit nicht verfügbar';
  const duration = Date.parse(end) - Date.parse(start);
  return duration > 0
    ? formatAdminDateTimeRange(from, from + duration, timeZone)
    : formatAdminDateTime(from, timeZone);
}

function chosenSlotLabels(value: string | null, timeZone: string): string {
  if (!value) return '';
  return value
    .split('\n')
    .map((range) => {
      const [start, end] = range.split(' – ');
      return end
        ? formatAdminDateTimeRange(start, end, timeZone)
        : formatAdminDateTime(start, timeZone);
    })
    .join('\n');
}
export function childComparisonGroup(
  before: Child | null,
  after: Child | null,
): ChildComparisonGroup {
  return {
    heading: after?.name || before?.name || 'Kind',
    status: !before ? 'Hinzugefügt' : !after ? 'Entfernt' : 'Zum Vergleich zugeordnet',
    rows: childFieldKeys.flatMap((key) => {
      const previous = before?.[key] ?? null;
      const next = after?.[key] ?? null;
      return previous !== next && (previous || next)
        ? [{ label: childFields[key], before: previous, after: next }]
        : [];
    }),
  };
}

function unmatchedChildren(before: Child[], after: Child[]): [Child[], Child[]] {
  const counts = new Map<string, { child: Child; difference: number }>();
  // Cancel exact snapshots as a multiset; component IDs can change between versions.
  for (const [children, delta] of [
    [before, -1],
    [after, 1],
  ] as const) {
    for (const child of children) {
      const key = childSnapshot(child);
      const count = counts.get(key) ?? { child, difference: 0 };
      count.difference += delta;
      counts.set(key, count);
    }
  }
  const previous: Child[] = [];
  const next: Child[] = [];
  for (const { child, difference } of counts.values()) {
    const remaining = difference < 0 ? previous : next;
    for (let count = 0; count < Math.abs(difference); count++) remaining.push(child);
  }
  return [previous, next];
}

type PairChildren = (before: Child[], after: Child[]) => ChildComparisonGroup[];

// Match equal nonempty text first. Sorting by length resolves duplicate names and traits
// without constructing a quadratic candidate matrix on the UI thread.
function preliminaryPairs(before: Child[], after: Child[]): ChildComparisonGroup[] {
  const length = (child: Child) =>
    child.name.length + child.identification_trait.length + child.speech.length;
  const order = (children: Child[]) =>
    children.map((child) => ({ child })).sort((a, b) => length(a.child) - length(b.child));
  const previous = new Set(order(before));
  const next = new Set(order(after));
  const groups: ChildComparisonGroup[] = [];
  for (const key of childFieldKeys) {
    const candidates = new Map<string, { child: Child }[]>();
    for (const item of [...next].reverse()) {
      const value = item.child[key].trim().toLowerCase();
      if (!value) continue;
      const bucket = candidates.get(value) ?? [];
      bucket.push(item);
      candidates.set(value, bucket);
    }
    for (const item of previous) {
      const match = candidates.get(item.child[key].trim().toLowerCase())?.pop();
      if (!match) continue;
      groups.push(childComparisonGroup(item.child, match.child));
      previous.delete(item);
      next.delete(match);
    }
  }
  for (const { child } of previous) groups.push(childComparisonGroup(child, null));
  for (const { child } of next) groups.push(childComparisonGroup(null, child));
  return groups;
}

export function comparisonTables(
  fields: ComparisonField[],
  pair: PairChildren = preliminaryPairs,
): DiffTable[] {
  return fields.map((entry) => {
    if (entry.field !== 'Kinder') {
      const format =
        entry.field === 'Zugewiesener Zeitslot'
          ? slotLabel
          : entry.field === 'Gewählte Zeitfenster'
            ? chosenSlotLabels
            : null;
      const timeZone = format && new Intl.DateTimeFormat().resolvedOptions().timeZone;
      const values =
        format && timeZone
          ? { before: format(entry.before, timeZone), after: format(entry.after, timeZone) }
          : { before: entry.before, after: entry.after };
      return { field: entry.field, groups: [{ rows: [{ values }] }] };
    }
    const groups = pair(...unmatchedChildren(entry.before.children, entry.after.children));
    if (entry.before.notes !== entry.after.notes)
      groups.push({
        heading: 'Weitere Hinweise',
        rows: [{ before: entry.before.notes, after: entry.after.notes }],
      });
    return {
      field: entry.field,
      groups: groups.map((group) => ({
        ...group,
        rows: group.rows.map(({ label, ...values }) => ({ label, values })),
      })),
    };
  });
}
