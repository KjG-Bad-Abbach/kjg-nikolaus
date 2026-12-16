import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { PageData } from './$types';
import HistoryPage from './+page.svelte';
import {
  comparisonLimitMessage,
  comparisonTimeout_ms,
  historyFields,
  maxComparison_bytes,
  type ComparisonField,
} from './history';
import { comparisonTables, type DiffTable } from './preview';

const dates = ['2099-11-01T10:00:00.000Z', '2099-11-02T10:00:00.000Z'];
const bookingId = 'synthetic-booking';
const props: PageData = {
  publicConfig: { externalApiBaseUrl: 'https://api.example.test', externalApiToken: '' },
  user: {
    id: 1,
    username: 'Admin',
    email: 'admin@example.test',
    role: { id: 1, name: 'Admin', type: 'admin' },
  },
  logoutUnconfirmed: false,
  bookings: [],
  bookingsError: null,
  config: null,
  configError: null,
  bookingId,
  histories: [
    {
      id: bookingId,
      name: 'Synthetic Family',
      history: dates.map((at, index) => ({
        id: `version-${index}`,
        at,
        fields: Object.fromEntries(
          historyFields.map((field) => [field, field === 'Name' ? 1 : index + 1]),
        ) as Record<(typeof historyFields)[number], number>,
      })),
    },
  ],
};
const child = (name: string, speech: string) => ({ name, speech, identification_trait: '' });
const fields: ComparisonField[] = [
  {
    field: 'Kinder',
    before: { children: [child('Nova', '<b>Red</b> scarf'), child('Sky', 'Old poem')], notes: '' },
    after: { children: [child('Nova', '<b>Blue</b> scarf'), child('Sky', 'New poem')], notes: '' },
  },
  { field: 'Name', before: 'Old Family', after: 'New Family' },
];
const filterKey = 'kjg:admin-history-filters:1';
const otherAccountFilterKey = 'kjg:admin-history-filters:2';
const buttons = (name: string) => page.getByRole('button', { name, exact: true });
const comparisons = buttons('Vergleichen');
const reset = buttons('Gesamter Verlauf');
const date = page.getByLabelText('Änderungen seit');
const mode = page.getByRole('checkbox', { name: 'Einzelne Änderungen anzeigen' });
const comparison = page.getByRole('region', { name: 'Änderungsvergleich' });

class WorkerHarness {
  static tasks: WorkerHarness[] = [];
  onmessage: ((event: MessageEvent<DiffTable[]>) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  constructor() {
    WorkerHarness.tasks.push(this);
  }

  reply(tables: DiffTable[]): void {
    this.onmessage?.(new MessageEvent('message', { data: tables }));
  }
}

beforeEach(() => {
  sessionStorage.clear();
  WorkerHarness.tasks = [];
  vi.stubGlobal('Worker', WorkerHarness);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('HistoryPage_DeletedBooking_Expect_VisibleDeletionWithoutAComparison', async () => {
  // Arrange
  const [group] = props.histories;
  const [existing, deleted] = group.history;
  const data = {
    ...props,
    histories: [
      {
        ...group,
        history: [existing, { ...deleted, fields: existing.fields, deleted: true as const }],
      },
    ],
  };

  // Act
  render(HistoryPage, { data });

  // Assert
  const row = page.getByRole('listitem').filter({ hasText: 'Buchung gelöscht' });
  await expect.element(row).toBeVisible();
  await expect.element(row.getByRole('button', { name: 'Vergleichen' })).not.toBeInTheDocument();
});

it.each([true, false])(
  'HistoryPage_StorageAvailable%s_Expect_DateAndColumnsSharedAcrossScopesButModeIndependent',
  async (storageAvailable) => {
    // Arrange
    if (!storageAvailable) {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('Storage disabled');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('Storage disabled');
      });
    }
    const view = render(HistoryPage, { data: props });
    await expect.element(mode).toBeChecked();
    await expect.element(reset).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('link', { name: 'Verlauf aller Buchungen anzeigen' }))
      .toHaveAttribute('href', '/admin/history');
    await page.getByText('Spalten filtern', { exact: false }).click();
    const name = page.getByRole('checkbox', { name: 'Name', exact: true });

    // Act
    await date.fill('2099-11-02T00:00');
    await name.click();
    await view.rerender({ data: { ...props, bookingId: null } });

    // Assert
    await expect.element(mode).not.toBeChecked();
    await expect.element(date).toHaveValue('2099-11-02T00:00');
    await expect.element(name).not.toBeChecked();
    expect(comparisons.length).toBe(1);

    // Act
    await mode.click();
    await reset.click();
    await view.rerender({ data: props });

    // Assert
    await expect.element(mode).toBeChecked();
    await expect.element(date).toHaveValue('');
    await expect.element(reset).not.toBeInTheDocument();
    await expect.element(name).not.toBeChecked();
    expect(comparisons.length).toBe(2);

    // Act
    await view.rerender({ data: { ...props, bookingId: null } });

    // Assert
    await expect.element(mode).toBeChecked();
  },
);

it.each([null, 'later-booking'])(
  'HistoryPage_ScopeChangesTo%sWithoutFilterChange_Expect_WorkerTerminatedAndComparisonCleared',
  async (nextScope) => {
    // Arrange
    sessionStorage.setItem(`${filterKey}:all`, JSON.stringify({ individual: true }));
    const fetchComparison = vi.spyOn(window, 'fetch').mockResolvedValue(Response.json(fields));
    const view = render(HistoryPage, { data: props });
    await comparisons.first().click();
    await expect.element(comparison.getByText('Vergleich wird berechnet …')).toBeVisible();
    const [worker] = WorkerHarness.tasks;
    const signal = fetchComparison.mock.calls[0][1]?.signal;

    // Act
    await view.rerender({
      data: {
        ...props,
        bookingId: nextScope,
        histories: nextScope
          ? [{ ...props.histories[0], id: nextScope, name: 'Later Family' }]
          : props.histories,
      },
    });
    worker.reply(comparisonTables(fields));

    // Assert
    expect(signal?.aborted).toBe(true);
    expect(worker.terminate).toHaveBeenCalledOnce();
    await expect
      .element(comparison.getByText('Wähle einen Eintrag in der Liste aus.'))
      .toBeVisible();
    await expect.element(comparison.getByRole('table')).not.toBeInTheDocument();
    expect(comparisons.length).toBe(2);
    expect(fetchComparison).toHaveBeenCalledOnce();
  },
);

it('HistoryPage_RemountWithPersonalizedControls_Expect_DateColumnsAndModeRestored', async () => {
  // Arrange
  const view = render(HistoryPage, { data: props });
  await date.fill('2099-11-02T00:00');
  await mode.click();
  await page.getByText('Spalten filtern', { exact: false }).click();
  const name = page.getByRole('checkbox', { name: 'Name', exact: true });
  await name.click();
  await view.unmount();

  // Act
  render(HistoryPage, { data: props });

  // Assert
  await expect.element(date).toHaveValue('2099-11-02T00:00');
  await expect.element(mode).not.toBeChecked();
  await expect.element(page.getByText('Spalten filtern (8/9)')).toBeVisible();
});

it('HistoryPage_AccountSwitch_Expect_OnlyCurrentAccountsRestoredControlsAndRecentBookingsFirst', async () => {
  // Arrange
  const account = { ...props.user!, id: 2 };
  sessionStorage.setItem(
    otherAccountFilterKey,
    JSON.stringify({
      since: '2099-12-01T00:00',
      selected: ['Kinder'],
    }),
  );
  const allBookings = [
    props.histories[0],
    {
      id: 'later-booking',
      name: 'Later Family',
      history: [{ ...props.histories[0].history[0], at: '2099-11-15T10:00:00.000Z' }],
    },
  ];
  const view = render(HistoryPage, { data: { ...props, bookingId: null, histories: allBookings } });
  expect(page.getByRole('article').first().getByRole('heading').element().textContent).toBe(
    'Later Family',
  );

  // Act
  await view.rerender({
    data: { ...props, bookingId: null, histories: allBookings, user: account },
  });

  // Assert
  await expect.element(date).toHaveValue('2099-12-01T00:00');
  await expect.element(page.getByText('Spalten filtern (1/9)')).toBeVisible();
  await expect.element(page.getByText('Keine passenden Änderungen im Zeitraum.')).toBeVisible();

  // Act
  await view.rerender({ data: { ...props, bookingId: null, histories: allBookings, user: null } });

  // Assert
  await expect.element(date).toHaveValue('');
  await expect.element(page.getByText('Spalten filtern (9/9)')).toBeVisible();
});

it('HistoryPage_WorkerConstructorThrows_Expect_PlainValuesWithRetry', async () => {
  // Arrange
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        throw new Error('Worker unavailable');
      }
    },
  );
  vi.spyOn(window, 'fetch').mockResolvedValue(Response.json(fields));
  render(HistoryPage, { data: props });

  // Act
  await comparisons.first().click();

  // Assert
  await expect
    .element(comparison.getByRole('status'))
    .toHaveTextContent('Berechnung nicht verfügbar');
  await expect.element(comparison.getByText('New Family')).toBeVisible();
  await expect.element(buttons('Alle ohne Zeitlimit berechnen')).toBeVisible();
});

it('HistoryPage_ScopedReadLimit_Expect_DistinctNoticeAndOverviewLinkWithoutPartialControls', async () => {
  // Arrange
  const data: PageData = { ...props, histories: [], scopedReadLimited: true };

  // Act
  render(HistoryPage, { data });

  // Assert
  const notice = page.getByRole('alert');
  await expect.element(notice).toHaveTextContent('Größen- oder Zeitlimit');
  await expect
    .element(notice.getByRole('link', { name: 'Zur Buchungsübersicht' }))
    .toHaveAttribute('href', '/admin#bookings');
  await expect.element(date).not.toBeInTheDocument();
  await expect.element(comparison).not.toBeInTheDocument();
});

it('HistoryPage_SelectionAndPageHide_Expect_AbortPendingFetchAndIgnoreItsLateResponse', async () => {
  // Arrange
  const stale = Promise.withResolvers<Response>();
  const fetchComparison = vi
    .spyOn(window, 'fetch')
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(Response.json(fields));
  render(HistoryPage, { data: props });
  await comparisons.first().click();
  await expect.element(comparison.getByText('Vergleich wird geladen …')).toBeVisible();

  // Act
  await comparisons.click();
  stale.resolve(Response.json([{ field: 'Name', before: 'Stale', after: 'Result' }]));

  // Assert
  const [first, second] = fetchComparison.mock.calls;
  expect(first[1]?.signal?.aborted).toBe(true);
  expect(JSON.parse(String(second[1]?.body))).toEqual({
    bookingId,
    beforeId: null,
    afterId: 'version-0',
    cutoff: '',
    individual: true,
    fields: [...historyFields],
  });
  await expect.element(buttons('Ausgewählt')).toHaveAttribute('aria-pressed', 'true');
  await expect.element(comparison.getByRole('table', { name: 'Kinder' })).toBeVisible();
  expect(WorkerHarness.tasks).toHaveLength(1);

  // Act
  window.dispatchEvent(new Event('pagehide'));

  // Assert
  expect(second[1]?.signal?.aborted).toBe(true);
  expect(WorkerHarness.tasks[0].terminate).toHaveBeenCalledOnce();
  await expect.element(buttons('Ausgewählt')).not.toBeInTheDocument();
});

it.each(['new selection', 'deadline'] as const)(
  'HistoryPage_StalledBodyUntil%s_Expect_StreamCancelledWithoutShowingPartialValues',
  async (interruption) => {
    // Arrange
    const deadline = new AbortController();
    const responseStarted = Promise.withResolvers<void>();
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          controller.enqueue(new TextEncoder().encode('[{"field":"Name"'));
          responseStarted.resolve();
          return new Promise<void>(() => {});
        },
        cancel,
      },
      { highWaterMark: 0 },
    );
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
    vi.spyOn(window, 'fetch')
      .mockResolvedValueOnce(new Response(stream))
      .mockResolvedValueOnce(Response.json(fields));
    render(HistoryPage, { data: props });
    await comparisons.first().click();
    await responseStarted.promise;

    // Act
    if (interruption === 'deadline') deadline.abort();
    else await comparisons.click();

    // Assert
    expect(cancel).toHaveBeenCalledOnce();
    if (interruption === 'deadline') {
      await expect
        .element(comparison.getByRole('status'))
        .toHaveTextContent(comparisonLimitMessage);
      expect(WorkerHarness.tasks).toHaveLength(0);
    } else {
      await expect.element(comparison.getByText('New Family')).toBeVisible();
      expect(WorkerHarness.tasks).toHaveLength(1);
    }
  },
);

it('HistoryPage_ColumnSelectionChanges_Expect_ClearComparisonWithoutAnotherFetch', async () => {
  // Arrange
  const fetchComparison = vi.spyOn(window, 'fetch').mockResolvedValue(Response.json(fields));
  render(HistoryPage, { data: props });
  await comparisons.first().click();
  await expect.element(comparison.getByText('Vergleich wird berechnet …')).toBeVisible();
  await page.getByText('Spalten filtern', { exact: false }).click();

  // Act
  await buttons('Auswahl aufheben').click();

  // Assert
  expect(WorkerHarness.tasks[0].terminate).toHaveBeenCalledOnce();
  await expect.element(comparison.getByRole('table')).not.toBeInTheDocument();
  await expect.element(page.getByText('Wähle mindestens eine Spalte aus.')).toBeVisible();

  // Act
  await buttons('Alle auswählen').click();

  // Assert
  expect(comparisons.length).toBe(2);
  expect(fetchComparison).toHaveBeenCalledOnce();
});

it.each(['timeout', 'cancel', 'error', 'messageerror'] as const)(
  'HistoryPage_WorkerInterruption%s_Expect_RawPreviewAndLocalThenGlobalRetryWithoutFetch',
  async (interruption) => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fetchComparison = vi.spyOn(window, 'fetch').mockResolvedValue(Response.json(fields));
    render(HistoryPage, { data: props });
    await comparisons.first().click();
    await expect.element(comparison.getByText('Vergleich wird berechnet …')).toBeVisible();
    await expect.element(comparison.getByText('<b>Blue</b> scarf')).toBeVisible();
    expect(comparison.element().querySelector('b, ins, del')).toBeNull();
    const [initial] = WorkerHarness.tasks;
    expect(initial.postMessage).toHaveBeenCalledWith({ fields });

    // Act
    if (interruption === 'timeout') await vi.advanceTimersByTimeAsync(comparisonTimeout_ms);
    else if (interruption === 'cancel') await buttons('Abbrechen').click();
    else if (interruption === 'error') initial.onerror?.();
    else initial.onmessageerror?.();

    // Assert
    await expect
      .element(comparison.getByRole('status'))
      .toHaveTextContent(
        interruption === 'timeout'
          ? 'Zeitlimit erreicht'
          : interruption === 'cancel'
            ? 'Abgebrochen'
            : 'Berechnung nicht verfügbar',
      );
    expect(initial.terminate).toHaveBeenCalledOnce();
    await expect.element(comparison.getByText('New poem')).toBeVisible();
    if (interruption !== 'timeout') return;

    // Act
    await comparison
      .getByRole('rowgroup')
      .filter({ hasText: 'Nova' })
      .getByRole('button', { name: 'Nur dieses Kind berechnen' })
      .click();
    const local = WorkerHarness.tasks[1];
    const [plain] = comparisonTables(fields);
    const fixed = {
      field: 'Kinder' as const,
      groups: [plain.groups.find((group) => group.heading === 'Nova')!],
    };
    const localResult: DiffTable = {
      ...fixed,
      groups: [
        {
          ...fixed.groups[0],
          rows: [
            {
              ...fixed.groups[0].rows[0],
              parts: [
                { value: '<b>Red</b>', removed: true, added: false },
                { value: '<b>Blue</b>', added: true, removed: false },
                { value: ' scarf', added: false, removed: false },
              ],
            },
          ],
        },
      ],
    };
    local.reply([localResult]);

    // Assert
    expect(local.postMessage).toHaveBeenCalledExactlyOnceWith({ fixed });
    expect(local.terminate).toHaveBeenCalledOnce();
    await expect.element(comparison.getByRole('status')).toHaveTextContent('Einzelvergleich');
    expect(comparison.element().querySelector('ins')?.textContent).toBe('<b>Blue</b>');
    expect(comparison.element().querySelector('del')?.textContent).toBe('<b>Red</b>');
    await expect.element(comparison.getByText('New Family')).toBeVisible();
    await expect.element(comparison.getByText('New poem')).toBeVisible();
    expect(buttons('Nur dieses Kind berechnen').length).toBe(1);

    // Act
    await buttons('Alle ohne Zeitlimit berechnen').click();
    const global = WorkerHarness.tasks[2];
    await vi.advanceTimersByTimeAsync(comparisonTimeout_ms * 2);

    // Assert
    expect(global.postMessage).toHaveBeenCalledExactlyOnceWith({ fields });
    expect(global.terminate).not.toHaveBeenCalled();
    const remaining = plain.groups.find((group) => group.heading === 'Sky')!;
    global.reply([
      {
        ...plain,
        groups: [
          ...localResult.groups,
          {
            ...remaining,
            rows: [
              {
                ...remaining.rows[0],
                parts: [
                  { value: 'Old', removed: true, added: false },
                  { value: 'New', removed: false, added: true },
                  { value: ' poem', removed: false, added: false },
                ],
              },
            ],
          },
        ],
      },
    ]);
    flushSync();
    expect(global.terminate).toHaveBeenCalledOnce();
    await expect.element(comparison.getByRole('status')).not.toBeInTheDocument();
    expect(comparison.element().querySelectorAll('ins')[1]?.textContent).toBe('New');
    await expect
      .element(comparison.getByText('Nova · Zum Vergleich zugeordnet', { exact: true }))
      .toBeVisible();
    expect(fetchComparison).toHaveBeenCalledOnce();
  },
);

it.each([413, 502, 'stream', 'field'] as const)(
  'HistoryPage_FailedComparison%s_Expect_NoWorkerAndNoPartialValues',
  async (failure) => {
    // Arrange
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(maxComparison_bytes + 1));
      },
      cancel,
    });
    const response =
      failure === 'stream'
        ? new Response(stream)
        : failure === 'field'
          ? Response.json([{ field: 'Name', before: '', after: 'x'.repeat(131_073) }])
          : new Response(null, { status: failure });
    vi.spyOn(window, 'fetch').mockResolvedValue(response);
    render(HistoryPage, { data: props });

    // Act
    await comparisons.first().click();

    // Assert
    const status = comparison.getByRole('status');
    if (failure === 'stream') {
      const streamAssertionTimeout_ms = 1_000;
      await expect
        .poll(() => cancel.mock.calls.length, { timeout: streamAssertionTimeout_ms })
        .toBe(1);
    }
    await expect
      .element(status)
      .toHaveTextContent(failure === 502 ? 'Vergleich nicht verfügbar' : comparisonLimitMessage);
    expect(WorkerHarness.tasks).toHaveLength(0);
    await expect.element(comparison.getByRole('table')).not.toBeInTheDocument();
  },
);
