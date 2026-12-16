import type { EmailSendResult, ReconciledSentStatus } from '$lib/stores/emailSelectionStore.svelte';

export const UNCERTAIN_DELIVERY_MESSAGE =
  'Die E-Mail-Zustellung konnte nicht bestätigt werden. Prüfe vor einem erneuten Versand den Versandstatus.';

function projectOutcome(outcome: unknown): EmailSendResult {
  if (
    outcome === null ||
    typeof outcome !== 'object' ||
    Array.isArray(outcome) ||
    !('success' in outcome) ||
    typeof outcome.success !== 'boolean' ||
    ('error' in outcome && typeof outcome.error !== 'string') ||
    ('deliveryUncertain' in outcome && (outcome.deliveryUncertain !== true || outcome.success))
  ) {
    return {
      success: false,
      deliveryUncertain: true,
      error: UNCERTAIN_DELIVERY_MESSAGE,
    };
  }
  return {
    success: outcome.success,
    ...('error' in outcome ? { error: outcome.error as string } : {}),
    ...('deliveryUncertain' in outcome ? { deliveryUncertain: true } : {}),
  };
}

export function projectEmailSendResults(
  bookingIds: readonly string[],
  outcomes: unknown,
): Record<string, EmailSendResult> {
  const entries =
    outcomes !== null && typeof outcomes === 'object' && !Array.isArray(outcomes)
      ? (outcomes as Record<string, unknown>)
      : {};
  return Object.fromEntries(
    bookingIds.map((bookingId) => [
      bookingId,
      projectOutcome(Object.hasOwn(entries, bookingId) ? entries[bookingId] : undefined),
    ]),
  );
}

function projectReconciledStatus(value: unknown): ReconciledSentStatus | undefined {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !('confirmationSent' in value) ||
    typeof value.confirmationSent !== 'boolean'
  ) {
    return undefined;
  }
  if ('confirmationDocumentId' in value) {
    if (typeof value.confirmationDocumentId !== 'string' || !value.confirmationDocumentId.trim()) {
      return undefined;
    }
    return {
      confirmationSent: value.confirmationSent,
      confirmationDocumentId: value.confirmationDocumentId,
    };
  }
  return value.confirmationSent ? undefined : { confirmationSent: false };
}

export function projectReconciledSentStatuses(
  bookingIds: readonly string[],
  value: unknown,
): Record<string, ReconciledSentStatus> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  const statuses = value as Record<string, unknown>;
  return Object.fromEntries(
    bookingIds.flatMap((bookingId) => {
      const status = projectReconciledStatus(
        Object.hasOwn(statuses, bookingId) ? statuses[bookingId] : undefined,
      );
      return status ? [[bookingId, status]] : [];
    }),
  );
}
