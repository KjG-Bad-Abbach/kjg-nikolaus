import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { createAdminReadContext, readBookingHistory } from '$lib/server/adminBookingReads';
import { JsonReadLimit } from '$lib/utils/readBoundedJson';
import { comparisonTimeout_ms, historyFields, type HistoryField } from './history';
import { projectHistory } from './history.server';

export const load = (async (event) => {
  event.setHeaders({ 'cache-control': 'private, no-store' });
  const context = await createAdminReadContext(event);
  const bookingId = event.url.searchParams.get('bookingId');
  if (bookingId === '') return { bookingId, histories: [] };
  const timeout = bookingId === null ? null : AbortSignal.timeout(comparisonTimeout_ms);
  try {
    const scope =
      bookingId !== null && timeout
        ? { bookingId, signal: AbortSignal.any([event.request.signal, timeout]) }
        : null;
    const groups = projectHistory(await readBookingHistory(context, scope));
    // The list needs equality across snapshots, not the underlying personal data.
    const values = new Map<string, number>([['', 0]]);
    function marker(value: string): number {
      if (!values.has(value)) values.set(value, values.size);
      return values.get(value)!;
    }
    return {
      bookingId,
      histories: groups.map((group) => ({
        ...group,
        history: group.history.map(({ id, at, fields, slotTiming, deleted }) => {
          const markers = {} as Record<HistoryField, number>;
          for (const field of historyFields) {
            markers[field] = marker(fields[field]);
          }
          return {
            id,
            at,
            fields: markers,
            ...(slotTiming === undefined ? {} : { slotTiming: marker(slotTiming) }),
            ...(deleted ? { deleted } : {}),
          };
        }),
      })),
    };
  } catch (failure) {
    if (failure instanceof JsonReadLimit || timeout?.aborted)
      return { bookingId, histories: [], scopedReadLimited: true };
    error(
      502,
      'Buchungsverlauf konnte nicht geladen werden. Bitte prüfe die Admin-Leseberechtigung und versuche es erneut.',
    );
  }
}) satisfies PageServerLoad;
