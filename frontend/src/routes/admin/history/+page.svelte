<script lang="ts">
  import type { PageData } from './$types';
  import { resolve } from '$app/paths';
  import { flushSync, onMount } from 'svelte';
  import { formatAdminDateTime } from '$lib/utils/dateFormat';
  import { JsonReadLimit, readBoundedJson } from '$lib/utils/readBoundedJson';
  import { comparisonTables, type DiffCellRow, type DiffTable } from './preview';
  import {
    comparisonLimitMessage,
    comparisonTimeout_ms,
    historyFields,
    historyRows,
    maxComparison_bytes,
    withinComparisonLimits,
    type ComparisonField,
    type ComparisonValues,
    type HistoryField,
    type HistorySelection,
  } from './history';

  let { data }: { data: PageData } = $props();
  const checkbox =
    'h-4 w-4 shrink-0 rounded border-gray-300 text-blue-600 focus:ring-2 focus:ring-blue-500';
  const columns = historyFields;
  let timeZone = $state<string>();
  onMount(() => {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });
  const failureMessage = 'Vergleich nicht verfügbar. Lade den Verlauf neu und versuche es erneut.';
  let since = $state('');
  let individual = $state(false);
  let selected = $state<HistoryField[]>([...columns]);
  const filterKey = $derived(data.user?.id ? `kjg:admin-history-filters:${data.user.id}` : null);
  const modeKey = $derived(filterKey && `${filterKey}:${data.bookingId ? 'booking' : 'all'}`);
  let chosen = $state.raw<HistorySelection | null>(null);
  let sessionModes: Partial<Record<string, boolean>> = {};

  $effect.pre(() => {
    const key = filterKey;
    since = '';
    selected = [...columns];
    sessionModes = {};
    if (!key) return;
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(key) ?? 'null');
      if (typeof saved?.since === 'string' && Number.isFinite(Date.parse(saved.since)))
        since = saved.since;
      if (Array.isArray(saved?.selected))
        selected = columns.filter((field) => saved.selected.includes(field));
    } catch {
      // Storage is optional; the filters still work in memory.
    }
  });

  $effect.pre(() => {
    const key = modeKey;
    individual = Boolean(data.bookingId);
    chosen = null;
    if (!key) return;
    const remembered = sessionModes[key];
    if (remembered !== undefined) {
      individual = remembered;
      return;
    }
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(key) ?? 'null');
      if (typeof saved?.individual === 'boolean') individual = saved.individual;
    } catch {
      // The current scope keeps its default until the admin changes it.
    }
  });

  $effect(() => {
    if (!filterKey || !modeKey) return;
    sessionModes[modeKey] = individual;
    try {
      window.sessionStorage.setItem(filterKey, JSON.stringify({ since, selected }));
      window.sessionStorage.setItem(modeKey, JSON.stringify({ individual }));
    } catch {
      // Some browser settings disallow session storage.
    }
  });
  let result = $state.raw<{
    selection: HistorySelection;
    tables: DiffTable[];
    fields?: ComparisonField[];
    message?: string;
    pending?: boolean;
    retry?: boolean;
  } | null>(null);
  const since_ms = $derived(Date.parse(since));
  const cutoff = $derived(Number.isFinite(since_ms) ? new Date(since_ms).toISOString() : '');
  const groups = $derived.by(() =>
    data.histories
      .map(({ id, name, history }) => ({
        id,
        name,
        rows: historyRows(history, cutoff, individual, selected),
      }))
      .filter((group) => group.rows.length)
      .sort((a, b) => b.rows[0].at.localeCompare(a.rows[0].at)),
  );
  const active = $derived(
    chosen?.cutoff === cutoff &&
      chosen.individual === individual &&
      chosen.fields.join() === selected.join()
      ? chosen
      : null,
  );
  const activeResult = $derived(result?.selection === active ? result : null);

  $effect(() => {
    const selection = active;
    result = null;
    if (!selection) {
      chosen = null;
      return;
    }
    const controller = new AbortController();
    void loadComparison(selection, controller.signal);
    return () => {
      controller.abort();
      stopWorker();
    };
  });

  async function loadComparison(
    selection: HistorySelection,
    cancelled: AbortSignal,
  ): Promise<void> {
    const timeout = AbortSignal.timeout(comparisonTimeout_ms);
    const signal = AbortSignal.any([cancelled, timeout]);

    try {
      const response = await fetch(resolve('/admin/history'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(selection),
        cache: 'no-store',
        redirect: 'error',
        signal,
      });
      if (response.status === 413) throw new JsonReadLimit();
      if (!response.ok) throw new Error();
      const fields = (await readBoundedJson(
        response.body,
        maxComparison_bytes,
        signal,
      )) as ComparisonField[];
      if (!withinComparisonLimits(fields)) throw new JsonReadLimit();
      result = { selection, fields, tables: comparisonTables(fields) };
      calculate(true);
    } catch (error) {
      if (!cancelled.aborted) {
        const message =
          timeout.aborted || error instanceof JsonReadLimit
            ? comparisonLimitMessage
            : failureMessage;
        result = { selection, tables: [], message };
      }
    }
  }
  let worker: Worker | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stopWorker(): void {
    worker?.terminate();
    worker = null;
    clearTimeout(timer);
  }

  function interrupt(message: string): void {
    stopWorker();
    if (result) result = { ...result, message, pending: false, retry: true };
  }

  function calculate(timed: boolean, childIndex?: number): void {
    const current = result;
    if (!current?.fields || current.selection !== active) return;
    stopWorker();
    result = { ...current, pending: true, retry: false, message: 'Vergleich wird berechnet …' };
    try {
      const task = new Worker(new URL('./comparison.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker = task;
      const failed = () => {
        if (worker === task) interrupt('Berechnung nicht verfügbar – Vorschau bleibt sichtbar.');
      };
      task.onerror = failed;
      task.onmessageerror = failed;
      task.onmessage = ({ data }: MessageEvent<DiffTable[]>) => {
        if (worker !== task || active !== current.selection) return;
        stopWorker();
        if (childIndex === undefined)
          result = { ...current, tables: data, pending: false, retry: false, message: undefined };
        else {
          const tables = current.tables.map((table) =>
            table.field !== 'Kinder'
              ? table
              : {
                  ...table,
                  groups: table.groups.map((group, i) =>
                    i === childIndex ? data[0].groups[0] : group,
                  ),
                },
          );
          result = {
            ...current,
            tables,
            pending: false,
            retry: true,
            message: 'Einzelvergleich für die vorläufige Zuordnung berechnet.',
          };
        }
      };
      if (timed)
        timer = setTimeout(
          () => interrupt('Zeitlimit erreicht – vorläufiger Vergleich.'),
          comparisonTimeout_ms,
        );
      if (childIndex === undefined) task.postMessage({ fields: current.fields });
      else {
        const child = current.tables.find((table) => table.field === 'Kinder')!.groups[childIndex];
        task.postMessage({ fixed: { field: 'Kinder', groups: [child] } });
      }
    } catch {
      interrupt('Berechnung nicht verfügbar – Vorschau bleibt sichtbar.');
    }
  }
</script>

<svelte:window onpagehide={() => flushSync(() => (chosen = null))} />
<svelte:head><title>Buchungsverlauf · KjG Admin</title></svelte:head>

{#if data.scopedReadLimited}
  <section class="space-y-4 rounded-lg bg-white p-4 shadow-sm" aria-labelledby="history-heading">
    <h2 id="history-heading" class="text-2xl font-bold">Buchungsverlauf</h2>
    <div role="alert" class="space-y-2">
      <p>
        Der Verlauf dieser Buchung überschreitet das Größen- oder Zeitlimit und kann nicht angezeigt
        werden.
      </p>
      <a href={resolve('/admin#bookings')} class="text-sm text-blue-700 underline"
        >Zur Buchungsübersicht</a
      >
    </div>
  </section>
{:else}
  <div
    class="grid items-start gap-6 lg:grid-cols-[minmax(18rem,1fr)_minmax(0,2fr)] lg:[&>section]:max-h-[calc(100dvh-3rem)] lg:[&>section]:overflow-y-auto lg:[&>section]:overscroll-contain"
  >
    <section class="space-y-4">
      <h2 class="text-2xl font-bold">Buchungsverlauf</h2>
      {#if data.bookingId}
        <a href={resolve('/admin/history')} class="text-sm text-blue-700 underline"
          >Verlauf aller Buchungen anzeigen</a
        >
      {/if}
      <div class="space-y-4 rounded-lg bg-white p-4 shadow-sm">
        <label class="block"
          >Änderungen seit
          <input class="block rounded border p-2" type="datetime-local" bind:value={since} />
        </label>
        {#if since}
          <button class="text-sm text-blue-700 underline" onclick={() => (since = '')}
            >Gesamter Verlauf</button
          >
        {/if}
        <label class="flex items-center gap-2"
          ><input class={checkbox} type="checkbox" bind:checked={individual} /> Einzelne Änderungen anzeigen</label
        >
        <details>
          <summary class="cursor-pointer"
            >Spalten filtern ({selected.length}/{columns.length})</summary
          >
          <div class="my-2 flex gap-4 text-sm text-blue-700">
            <button class="underline" onclick={() => (selected = [...columns])}
              >Alle auswählen</button
            >
            <button class="underline" onclick={() => (selected = [])}>Auswahl aufheben</button>
          </div>
          <div class="grid gap-2 sm:grid-cols-2">
            {#each columns as field (field)}
              <label class="inline-flex items-center gap-2"
                ><input class={checkbox} type="checkbox" bind:group={selected} value={field} />
                {field}</label
              >
            {/each}
          </div>
        </details>
      </div>
      {#each groups as group (group.id)}
        <article class="rounded-lg bg-white p-4 shadow-sm">
          <h3 class="font-semibold">{group.name}</h3>
          <ul class="mt-2 divide-y divide-gray-200">
            {#each group.rows as row (row.id)}
              {@const isSelected =
                active?.bookingId === group.id &&
                active.afterId === row.afterId &&
                active.beforeId === row.beforeId}
              <li
                class="rounded border-l-4 px-2 py-2 {isSelected
                  ? 'border-blue-600 bg-blue-50'
                  : 'border-transparent'}"
              >
                <time class="text-sm text-gray-600" datetime={row.at}>
                  {timeZone ? formatAdminDateTime(row.at, timeZone) : ''}
                </time>
                {#if row.deleted}
                  <p>Buchung gelöscht</p>
                {/if}
                {#if row.fields.length}
                  <p>
                    {row.beforeId === null ? 'Erster erfasster Stand: ' : ''}{row.fields.join(
                      ' · ',
                    )}
                  </p>
                  <button
                    type="button"
                    class="text-sm text-blue-700 underline"
                    aria-controls="history-comparison"
                    aria-pressed={isSelected}
                    onclick={() =>
                      (chosen = {
                        bookingId: group.id,
                        beforeId: row.beforeId,
                        afterId: row.afterId,
                        cutoff,
                        individual,
                        fields: [...selected],
                      })}>{isSelected ? 'Ausgewählt' : 'Vergleichen'}</button
                  >
                {/if}
              </li>
            {/each}
          </ul>
        </article>
      {:else}
        <p role="status">
          {selected.length
            ? 'Keine passenden Änderungen im Zeitraum.'
            : 'Wähle mindestens eine Spalte aus.'}
        </p>
      {/each}
    </section>
    <section
      id="history-comparison"
      class="space-y-4 rounded-lg bg-white p-4 shadow-sm"
      aria-labelledby="diff-heading"
    >
      <h2 id="diff-heading" class="text-xl font-bold">Änderungsvergleich</h2>
      {#if !activeResult?.tables.length}
        <p class="text-sm text-gray-600" role="status">
          {activeResult?.message ??
            (active ? 'Vergleich wird geladen …' : 'Wähle einen Eintrag in der Liste aus.')}
        </p>
      {:else}
        {#if activeResult.message}
          <span role="status" class="rounded bg-gray-100 px-2 py-1 text-sm"
            >{activeResult.message}</span
          >
          {#if activeResult.pending}
            <button
              class="text-sm text-blue-700 underline"
              onclick={() => interrupt('Abgebrochen – vorläufiger Vergleich.')}>Abbrechen</button
            >
          {:else if activeResult.retry}
            <button class="text-sm text-blue-700 underline" onclick={() => calculate(false)}
              >Alle ohne Zeitlimit berechnen</button
            >
          {/if}
        {/if}
        {#each activeResult.tables as { field, groups } (field)}
          <table class="w-full table-fixed border-collapse text-left">
            <caption class="pb-2 text-left font-semibold">{field}</caption>
            <thead class="bg-gray-50 text-sm">
              <tr
                ><th scope="col" class="border p-3">Vorher</th><th scope="col" class="border p-3"
                  >Nachher</th
                ></tr
              >
            </thead>
            {#each groups as { heading, status, rows }, index (index)}
              <tbody>
                {#if heading}
                  <tr>
                    <th scope="rowgroup" colspan="2" class="border bg-gray-50 p-3 break-words">
                      {status ? `${heading} · ${status}` : heading}
                      {#if activeResult.retry && status && rows.some((row) => !row.parts)}
                        <button
                          class="text-sm text-blue-700 underline"
                          onclick={() => calculate(false, index)}>Nur dieses Kind berechnen</button
                        >
                      {/if}
                    </th>
                  </tr>
                {/if}
                {#each rows as row, rowIndex (rowIndex)}
                  <tr class="align-top">
                    {@render comparisonCell(row, 'before')}
                    {@render comparisonCell(row, 'after')}
                  </tr>
                {/each}
              </tbody>
            {/each}
          </table>
        {/each}
      {/if}
    </section>
  </div>
{/if}

{#snippet comparisonCell({ values, label, parts }: DiffCellRow, side: keyof ComparisonValues)}
  <td class="border p-3 break-words whitespace-pre-wrap"
    >{#if values[side] !== null}{#if label}<span class="block text-sm font-medium">{label}</span
        >{/if}{#if !parts}{values[
          side
        ]}{:else}{#each parts as part, index (index)}{#if side === 'before' && part.removed}<del
              class="bg-red-100 text-red-900">{part.value}</del
            >{:else if side === 'after' && part.added}<ins class="bg-green-100 text-green-900"
              >{part.value}</ins
            >{:else if !part.added && !part.removed}{part.value}{/if}{/each}{/if}{/if}</td
  >
{/snippet}
