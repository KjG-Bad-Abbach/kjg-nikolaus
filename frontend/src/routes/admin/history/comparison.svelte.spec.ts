import { afterEach, expect, it, vi } from 'vitest';
import type { Child, ComparisonField } from './history';
import { comparisonTables, type DiffTable } from './preview';

type WorkerInput = { fields: ComparisonField[] } | { fixed: DiffTable };

function child(name: string, speech = '', identification_trait = ''): Child {
  return { name, speech, identification_trait };
}

function childrenField(before: Child[], after: Child[]): ComparisonField {
  return {
    field: 'Kinder',
    before: { children: before, notes: '' },
    after: { children: after, notes: '' },
  };
}

let handleMessage: Window['onmessage'];
const initialHandler = self.onmessage;
afterEach(() => {
  self.onmessage = initialHandler;
  vi.restoreAllMocks();
});

async function workerReply(input: WorkerInput): Promise<DiffTable[]> {
  // Dispatch the actual worker entry handler in this instrumented realm for coverage.
  if (!handleMessage) {
    await import('./comparison.worker');
    handleMessage = self.onmessage;
    self.onmessage = initialHandler;
  }
  const postMessage = vi.spyOn(self, 'postMessage').mockImplementation(() => {});
  handleMessage?.call(window, new MessageEvent('message', { data: structuredClone(input) }));
  const reply = postMessage.mock.calls[0]?.[0];
  postMessage.mockRestore();
  return reply as DiffTable[];
}

it('comparisonTables_SharedNameDuplicatesAndUnchangedSnapshots_Expect_LengthWeightedPlainPreview', () => {
  // Arrange
  const same = child('Sky', 'Unchanged');
  const field = childrenField(
    [child('Nova', 'A much longer poem here'), same, child('Nova', 'Hi'), same],
    [same, child('Nova', 'Hello'), child('Nova', 'A much longer story here')],
  );

  // Act
  const [{ groups }] = comparisonTables([field]);

  // Assert
  expect(groups).toEqual([
    {
      heading: 'Nova',
      status: 'Zum Vergleich zugeordnet',
      rows: [{ label: 'Text für den Nikolaus', values: { before: 'Hi', after: 'Hello' } }],
    },
    {
      heading: 'Nova',
      status: 'Zum Vergleich zugeordnet',
      rows: [
        {
          label: 'Text für den Nikolaus',
          values: { before: 'A much longer poem here', after: 'A much longer story here' },
        },
      ],
    },
    {
      heading: 'Sky',
      status: 'Entfernt',
      rows: [
        { label: 'Name', values: { before: 'Sky', after: null } },
        { label: 'Text für den Nikolaus', values: { before: 'Unchanged', after: null } },
      ],
    },
  ]);
});

it('worker_AmbiguousPreliminaryPairs_Expect_GlobalOptimumWithOnlyExcessUnmatched', async () => {
  // Arrange
  // Ada's closest candidate is Anna, but giving Anna to Eva lowers the total cost.
  const field = childrenField(
    [child('Ada'), child('Eva'), child('Tom')],
    [child('Anna'), child('Ari'), child('Liz'), child('Kit', 'A song')],
  );
  const [plain] = comparisonTables([field]);

  // Act
  const [highlighted] = await workerReply({ fields: [field] });

  // Assert
  expect(plain.groups.map(({ status }) => status)).toEqual([
    'Entfernt',
    'Entfernt',
    'Entfernt',
    'Hinzugefügt',
    'Hinzugefügt',
    'Hinzugefügt',
    'Hinzugefügt',
  ]);
  expect(highlighted.groups.map((group) => group.status)).toEqual([
    'Zum Vergleich zugeordnet',
    'Zum Vergleich zugeordnet',
    'Zum Vergleich zugeordnet',
    'Hinzugefügt',
  ]);
  expect(highlighted.groups.map((group) => group.rows[0].values)).toEqual([
    { before: 'Ada', after: 'Ari' },
    { before: 'Eva', after: 'Anna' },
    { before: 'Tom', after: 'Liz' },
    { before: null, after: 'Kit' },
  ]);
  expect(highlighted.groups[0].rows[0].parts).toEqual([
    expect.objectContaining({ value: 'A' }),
    expect.objectContaining({ value: 'da', removed: true }),
    expect.objectContaining({ value: 'ri', added: true }),
  ]);
});

it('worker_ReversedNearIdenticalNames_Expect_ExactNamePairsPreserveSpeechEdits', async () => {
  // Arrange
  const fields = [
    childrenField(
      [child('Ann Lee', 'Draws'), child('Annlee', 'Sings')],
      [child('Annlee', 'Dances'), child('Ann Lee', 'Paints')],
    ),
  ];

  // Act
  const [plain] = comparisonTables(fields);
  const [highlighted] = await workerReply({ fields });

  // Assert
  for (const { groups } of [plain, highlighted]) {
    expect(
      Object.fromEntries(groups.map(({ heading, rows }) => [heading, rows[0].values])),
    ).toEqual({
      'Ann Lee': { before: 'Draws', after: 'Paints' },
      Annlee: { before: 'Sings', after: 'Dances' },
    });
  }
});

it('worker_FixedChildRetry_Expect_SamePairWithWhitespacePreservedAndOnlyEditedWordsHighlighted', async () => {
  // Arrange
  const before = 'a  red scarf\nnext line';
  const after = 'a  blue scarf\nnext line';
  const [fixed] = comparisonTables([
    childrenField([child('Nova', before)], [child('Nova', after)]),
  ]);

  // Act
  const [table] = await workerReply({ fixed });

  // Assert
  expect(table.groups).toHaveLength(1);
  const [row] = table.groups[0].rows;
  expect(row.values).toEqual({ before, after });
  expect(
    row.parts
      ?.filter((part) => !part.added)
      .map((part) => part.value)
      .join(''),
  ).toBe(before);
  expect(
    row.parts
      ?.filter((part) => !part.removed)
      .map((part) => part.value)
      .join(''),
  ).toBe(after);
  expect(row.parts?.filter((part) => part.removed).map((part) => part.value)).toEqual(['red']);
  expect(row.parts?.filter((part) => part.added).map((part) => part.value)).toEqual(['blue']);
});

it('worker_AfterSideHasFewerChildren_Expect_CorrectDirectionAndRemovedUnpairedChild', async () => {
  // Arrange
  const field = childrenField(
    [child('Nova', 'Red scarf', 'Coat'), child('Orion', 'Different poem', 'Hat')],
    [child('Nova', 'Red scarf and mittens', 'Coat')],
  );

  // Act
  const [table] = await workerReply({ fields: [field] });

  // Assert
  expect(table.groups.map(({ heading, status }) => ({ heading, status }))).toEqual([
    { heading: 'Nova', status: 'Zum Vergleich zugeordnet' },
    { heading: 'Orion', status: 'Entfernt' },
  ]);
  expect(table.groups[0].rows[0].values).toEqual({
    before: 'Red scarf',
    after: 'Red scarf and mittens',
  });
  expect(table.groups[1].rows[0].parts).toEqual([
    expect.objectContaining({ value: 'Orion', removed: true }),
  ]);
});

it.each(['before', 'after'] as const)(
  'worker_NoChildrenOnSide%s_Expect_AllUnpairedAndChangedNotes',
  async (emptySide) => {
    // Arrange
    const full = { children: [child('Nova')], notes: 'Ring twice' };
    const empty = { children: [], notes: '' };
    const field: ComparisonField = {
      field: 'Kinder',
      before: emptySide === 'before' ? empty : full,
      after: emptySide === 'after' ? empty : full,
    };

    // Act
    const [table] = await workerReply({ fields: [field] });

    // Assert
    const [unpaired, notes] = table.groups;
    expect(unpaired.status).toBe(emptySide === 'before' ? 'Hinzugefügt' : 'Entfernt');
    expect(unpaired.rows[0].values[emptySide]).toBeNull();
    expect(notes.heading).toBe('Weitere Hinweise');
    expect(notes.rows[0].values[emptySide]).toBe('');
  },
);

it('comparisonTables_HistoricalSlotWithOverride_Expect_RecordedDurationStartingAtOverride', () => {
  // Arrange
  const start = '2099-12-01T10:00:00Z';
  const end = '2099-12-01T10:30:00Z';
  const override = '2099-12-01T12:00:00Z';
  const shiftedEnd = '2099-12-01T12:30:00Z';
  const formatter = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'short' });

  // Act
  const [assigned, noDuration] = comparisonTables([
    { field: 'Zugewiesener Zeitslot', before: '', after: JSON.stringify([start, end, override]) },
    {
      field: 'Zugewiesener Zeitslot',
      before: JSON.stringify([null, null, null]),
      after: JSON.stringify([null, null, override]),
    },
  ]);

  // Assert
  expect(assigned.groups[0].rows[0].values).toEqual({
    before: 'Nicht zugewiesen',
    after: formatter.formatRange(Date.parse(override), Date.parse(shiftedEnd)),
  });
  expect(noDuration.groups[0].rows[0].values).toEqual({
    before: 'Zeit nicht verfügbar',
    after: formatter.format(Date.parse(override)),
  });
});

it('worker_TooManyUnmatchedChildrenForFullAssignment_Expect_WorkLimitWhilePreviewRemainsAvailable', async () => {
  // Arrange
  const childCount = 101;
  const field = childrenField(
    Array.from({ length: childCount }, (_, index) => child(`Before ${index}`)),
    Array.from({ length: childCount }, (_, index) => child(`After ${index}`)),
  );
  const [{ groups }] = comparisonTables([field]);

  // Act
  const full = workerReply({ fields: [field] });

  // Assert
  await expect(full).rejects.toBeInstanceOf(RangeError);
  expect(groups.filter(({ status }) => status === 'Entfernt')).toHaveLength(childCount);
  expect(groups.filter(({ status }) => status === 'Hinzugefügt')).toHaveLength(childCount);
  expect(groups.flatMap(({ rows }) => rows).every(({ parts }) => parts === undefined)).toBe(true);
});
