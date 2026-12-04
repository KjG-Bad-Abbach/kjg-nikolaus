import { json } from '@sveltejs/kit';
import { authenticateAdmin, adminRequestOptions } from '$lib/server/adminAuth';
import { getServerApiConfig } from '$lib/server/config';
import { readBookingHistory } from '$lib/server/adminBookingReads';
import { JsonReadLimit, readBoundedJson } from '$lib/utils/readBoundedJson';
import type { RequestHandler } from './$types';
import {
  historyFields,
  comparisonTimeout_ms,
  historyRows,
  withinComparisonLimits,
  type ComparisonField,
  type HistorySelection,
} from './history';
import { projectHistory } from './history.server';

const headers = { 'cache-control': 'private, no-store' };
const maxSelection_bytes = 2_048;

function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function isSelection(input: unknown): input is HistorySelection {
  if (!input || typeof input !== 'object') return false;
  const { bookingId, beforeId, afterId, cutoff, individual, fields } = input as HistorySelection;
  return (
    isId(bookingId) &&
    (beforeId === null || isId(beforeId)) &&
    isId(afterId) &&
    typeof cutoff === 'string' &&
    (cutoff === '' ||
      (cutoff.length === 24 &&
        Number.isFinite(Date.parse(cutoff)) &&
        new Date(cutoff).toISOString() === cutoff)) &&
    typeof individual === 'boolean' &&
    Array.isArray(fields) &&
    fields.length > 0 &&
    fields.length <= historyFields.length &&
    fields.every((field) => historyFields.includes(field)) &&
    new Set(fields).size === fields.length
  );
}

export const POST: RequestHandler = async (event) => {
  if (event.request.headers.get('origin') !== event.url.origin)
    return json(null, { status: 403, headers });
  const auth = await authenticateAdmin(event);
  if (auth.status !== 'authenticated') return json(null, { status: 403, headers });

  const signal = AbortSignal.timeout(comparisonTimeout_ms);
  const deadline_ms = performance.now() + comparisonTimeout_ms;
  try {
    const selection = await readBoundedJson(event.request.body, maxSelection_bytes, signal);
    if (!isSelection(selection)) return json(null, { status: 400, headers });
    const { bookingId, beforeId, afterId, cutoff, individual, fields } = selection;
    // The admin JWT must have history read permission, and the query is scoped to the booking relation.
    const context = {
      fetch: event.fetch,
      internalApiBaseUrl: getServerApiConfig().internalApiBaseUrl,
      options: adminRequestOptions(auth.jwt),
    };
    const [group] = projectHistory(await readBookingHistory(context, { bookingId, signal }));
    const row =
      group &&
      historyRows(group.history, cutoff, individual, fields).find(
        (entry) => entry.beforeId === beforeId && entry.afterId === afterId,
      );
    if (!row) return json(null, { status: 404, headers });
    const before = group.history.find(({ id }) => id === beforeId);
    const after = group.history.find(({ id }) => id === afterId)!;
    const comparison = row.fields.map((field): ComparisonField => {
      if (field === 'Kinder') {
        return {
          field,
          before: { children: before?.children ?? [], notes: before?.notes ?? '' },
          after: { children: after.children, notes: after.notes },
        };
      }
      if (field === 'Zugewiesener Zeitslot')
        return { field, before: before?.slotTimes ?? '', after: after.slotTimes };
      if (field === 'Versandstatus')
        return {
          field,
          before: before ? before.fields[field] || 'Nicht versendet' : '',
          after: after.fields[field] || 'Nicht versendet',
        };
      return { field, before: before?.fields[field] ?? '', after: after.fields[field] };
    });
    if (!withinComparisonLimits(comparison) || performance.now() >= deadline_ms)
      throw new JsonReadLimit();
    return json(comparison, { headers });
  } catch (error) {
    const status = signal.aborted || error instanceof JsonReadLimit ? 413 : 502;
    return json(null, { status, headers });
  }
};
