import { childFieldKeys, type Child, type ChildComparisonGroup } from './history';
import { childComparisonGroup } from './preview';

const MAX_ASSIGNMENT_WORK = 1_000_000;

function childTokens(child: Child): string[][] {
  return childFieldKeys.map((key) =>
    key === 'name' ? [...child[key]] : (child[key].match(/\S+/gu) ?? []),
  );
}

function normalizedEditDistance(before: string[], after: string[]): number {
  const length = Math.max(before.length, after.length);
  if (!before.length || !after.length) return length ? 1 : 0;
  if (before.length === after.length && before.every((token, index) => token === after[index]))
    return 0;
  const edits = Uint32Array.from({ length: after.length + 1 }, (_, index) => index);
  for (let row = 0; row < before.length; row++) {
    let diagonal = edits[0];
    edits[0] = row + 1;
    for (let column = 0; column < after.length; column++) {
      const above = edits[column + 1];
      edits[column + 1] = Math.min(
        above + 1,
        edits[column] + 1,
        diagonal + Number(before[row] !== after[column]),
      );
      diagonal = above;
    }
  }
  return edits[after.length] / length;
}

function minimumCostAssignment(costs: number[][]): number[] {
  const rowCount = costs.length;
  const columnCount = costs[0].length;
  const rowPotential = new Float64Array(rowCount + 1);
  const columnPotential = new Float64Array(columnCount + 1);
  const matchedRow = new Uint32Array(columnCount + 1);
  const previousColumn = new Uint32Array(columnCount + 1);

  // Rectangular Hungarian assignment: augment from each row, allowing earlier pairs to move.
  for (let row = 1; row <= rowCount; row++) {
    matchedRow[0] = row;
    const slack = new Float64Array(columnCount + 1).fill(Infinity);
    const used = new Uint8Array(columnCount + 1);
    let column = 0;
    do {
      used[column] = 1;
      const currentRow = matchedRow[column];
      let step = Infinity;
      let nextColumn = 0;
      for (let candidate = 1; candidate <= columnCount; candidate++) {
        if (used[candidate]) continue;
        const cost =
          costs[currentRow - 1][candidate - 1] -
          rowPotential[currentRow] -
          columnPotential[candidate];
        if (cost < slack[candidate]) {
          slack[candidate] = cost;
          previousColumn[candidate] = column;
        }
        if (slack[candidate] < step) {
          step = slack[candidate];
          nextColumn = candidate;
        }
      }
      for (let candidate = 0; candidate <= columnCount; candidate++) {
        if (used[candidate]) {
          rowPotential[matchedRow[candidate]] += step;
          columnPotential[candidate] -= step;
        } else {
          slack[candidate] -= step;
        }
      }
      column = nextColumn;
    } while (matchedRow[column]);

    while (column) {
      const previous = previousColumn[column];
      matchedRow[column] = matchedRow[previous];
      column = previous;
    }
  }

  const assignment = new Array<number>(rowCount);
  for (let column = 1; column <= columnCount; column++) {
    if (matchedRow[column]) assignment[matchedRow[column] - 1] = column - 1;
  }
  return assignment;
}

export function pairChildren(before: Child[], after: Child[]): ChildComparisonGroup[] {
  if (!before.length) return after.map((child) => childComparisonGroup(null, child));
  if (!after.length) return before.map((child) => childComparisonGroup(child, null));

  const [smaller, larger] = before.length <= after.length ? [before, after] : [after, before];
  // Text limits bound token edit work; bound the assignment's worst-case scans separately.
  if (smaller.length ** 2 * larger.length > MAX_ASSIGNMENT_WORK) throw new RangeError();
  const largerTokens = larger.map(childTokens);
  const costs = smaller.map((child) => {
    const tokens = childTokens(child);
    return largerTokens.map((candidate) =>
      tokens.reduce(
        (cost, field, index) => cost + normalizedEditDistance(field, candidate[index]),
        0,
      ),
    );
  });
  // Every row gets a comparison partner; this assignment makes no identity claim.
  const assignment = minimumCostAssignment(costs);
  const pairedColumns = new Set(assignment);
  const largerIsAfter = larger === after;
  const groups = assignment.map((column, row) =>
    largerIsAfter
      ? childComparisonGroup(smaller[row], larger[column])
      : childComparisonGroup(larger[column], smaller[row]),
  );
  larger.forEach((child, column) => {
    if (!pairedColumns.has(column))
      groups.push(
        largerIsAfter ? childComparisonGroup(null, child) : childComparisonGroup(child, null),
      );
  });
  return groups;
}
