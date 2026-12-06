import { isFilled } from '$lib/utils/string';

export function formatConfirmationHint(hint: string | null | undefined): string {
  return hint != null && isFilled(hint) ? hint : '—';
}
