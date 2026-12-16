import { diffChars, diffWordsWithSpace } from 'diff';
import { pairChildren } from './association';
import type { ComparisonField } from './history';
import { comparisonTables, type DiffCellRow, type DiffTable } from './preview';

function highlight(row: DiffCellRow): DiffCellRow {
  const previous = row.values.before ?? '';
  const next = row.values.after ?? '';
  // Preserve whitespace without turning a partially edited field into a full replacement.
  const compare = row.label === 'Name' ? diffChars : diffWordsWithSpace;
  return { ...row, parts: compare(previous, next) };
}

self.onmessage = ({ data }: MessageEvent<{ fields: ComparisonField[] } | { fixed: DiffTable }>) => {
  const tables = 'fixed' in data ? [data.fixed] : comparisonTables(data.fields, pairChildren);
  for (const table of tables)
    for (const group of table.groups) group.rows = group.rows.map(highlight);
  self.postMessage(tables);
};
