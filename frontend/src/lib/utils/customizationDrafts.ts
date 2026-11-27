import type { BookingCustomization } from '$lib/stores/emailSelectionStore.svelte';

export type CustomizationFieldEdits = {
  [Field in keyof BookingCustomization]?: {
    value: Exclude<BookingCustomization[Field], undefined>;
    version: string;
  };
};

export interface CustomizationDraft {
  schema: 1;
  userId: number;
  bookingId: string;
  fields: CustomizationFieldEdits;
}

const PREFIX = 'kjg:admin-customization:';
export const CUSTOMIZATION_DRAFT_OWNER_KEY = `${PREFIX}owner`;
const FIELD_NAMES: readonly (keyof BookingCustomization)[] = [
  'assigned_time_slot_overwrite',
  'additional_hint_text',
];

function withDraftStorage<T>(operation: () => T): T {
  try {
    return operation();
  } catch {
    throw new Error(
      'Browser draft storage could not be accessed or contains invalid data. Check browser storage permissions and available space, then retry. A local backup cannot be guaranteed.',
    );
  }
}

export function isCustomizationDraftOwnerId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function validateUserId(userId: number): void {
  if (!isCustomizationDraftOwnerId(userId)) throw new Error('Invalid draft owner.');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(record: Record<string, unknown>, keys: string[]): boolean {
  return (
    Object.keys(record).length === keys.length && keys.every((key) => Object.hasOwn(record, key))
  );
}

function validateFields(fields: unknown): asserts fields is CustomizationFieldEdits {
  if (
    !isRecord(fields) ||
    Object.entries(fields).some(
      ([field, edit]) =>
        !FIELD_NAMES.includes(field as keyof BookingCustomization) ||
        !isRecord(edit) ||
        !hasExactKeys(edit, ['value', 'version']) ||
        !(
          typeof edit.value === 'string' ||
          (field === 'assigned_time_slot_overwrite' && edit.value === null)
        ) ||
        typeof edit.version !== 'string' ||
        edit.version.length === 0,
    )
  ) {
    throw new Error('Invalid draft fields.');
  }
}

function draftKey(userId: number, bookingId: string): string {
  validateUserId(userId);
  if (typeof bookingId !== 'string' || bookingId.length === 0) throw new Error('Invalid booking.');
  return `${PREFIX}${JSON.stringify([userId, bookingId])}`;
}

function parseDraft(raw: string, userId: number, key: string): CustomizationDraft {
  const draft: unknown = JSON.parse(raw);
  if (
    !isRecord(draft) ||
    !hasExactKeys(draft, ['schema', 'userId', 'bookingId', 'fields']) ||
    draft.schema !== 1 ||
    draft.userId !== userId ||
    typeof draft.bookingId !== 'string' ||
    draftKey(userId, draft.bookingId) !== key
  ) {
    throw new Error('Invalid draft record.');
  }
  validateFields(draft.fields);
  if (Object.keys(draft.fields).length === 0) throw new Error('Empty draft record.');
  return draft as unknown as CustomizationDraft;
}

export function readCustomizationDraftOwner(storage: Storage): number | null {
  return withDraftStorage(() => {
    const raw = storage.getItem(CUSTOMIZATION_DRAFT_OWNER_KEY);
    if (raw === null) return null;
    const owner: unknown = JSON.parse(raw);
    if (!isCustomizationDraftOwnerId(owner)) throw new Error('Invalid draft owner.');
    return owner;
  });
}

export function setCustomizationDraftOwner(storage: Storage, userId: number): void {
  withDraftStorage(() => {
    validateUserId(userId);
    storage.setItem(CUSTOMIZATION_DRAFT_OWNER_KEY, JSON.stringify(userId));
  });
}

function requireOwner(storage: Storage, userId: number): void {
  validateUserId(userId);
  if (readCustomizationDraftOwner(storage) !== userId) throw new Error('Draft account changed.');
}

function workflowKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key?.startsWith(`${PREFIX}[`)) keys.push(key);
  }
  return keys;
}

function accountKeys(storage: Storage, userId: number): string[] {
  validateUserId(userId);
  return workflowKeys(storage).filter((key) => key.startsWith(`${PREFIX}[${userId},`));
}

export function readCustomizationDraftAccountIds(storage: Storage): number[] {
  return withDraftStorage(() => {
    const accounts = new Set<number>();
    for (const key of workflowKeys(storage)) {
      const match = /^\[([1-9]\d*),/.exec(key.slice(PREFIX.length));
      const userId = match === null ? null : Number(match[1]);
      if (isCustomizationDraftOwnerId(userId)) accounts.add(userId);
    }
    return [...accounts];
  });
}

export function readCustomizationDrafts(storage: Storage, userId: number): CustomizationDraft[] {
  return withDraftStorage(() => {
    requireOwner(storage, userId);
    return accountKeys(storage, userId).flatMap((key) => {
      const raw = storage.getItem(key);
      return raw === null ? [] : [parseDraft(raw, userId, key)];
    });
  });
}

export function writeCustomizationDraft(
  storage: Storage,
  userId: number,
  bookingId: string,
  fields: CustomizationFieldEdits,
): void {
  withDraftStorage(() => {
    requireOwner(storage, userId);
    const key = draftKey(userId, bookingId);
    validateFields(fields);
    if (Object.keys(fields).length === 0) return;
    const raw = storage.getItem(key);
    const previous = raw === null ? {} : parseDraft(raw, userId, key).fields;
    const draft: CustomizationDraft = {
      schema: 1,
      userId,
      bookingId,
      fields: { ...previous, ...fields },
    };
    storage.setItem(key, JSON.stringify(draft));
  });
}

export function acknowledgeCustomizationDraft(
  storage: Storage,
  userId: number,
  bookingId: string,
  attempted: CustomizationFieldEdits,
): void {
  withDraftStorage(() => {
    if (readCustomizationDraftOwner(storage) !== userId) return;
    const key = draftKey(userId, bookingId);
    const raw = storage.getItem(key);
    // A late response must never recreate a draft discarded during logout or account switching.
    if (raw === null) return;
    const draft = parseDraft(raw, userId, key);
    validateFields(attempted);
    for (const field of FIELD_NAMES) {
      if (attempted[field] && draft.fields[field]?.version === attempted[field].version) {
        delete draft.fields[field];
      }
    }
    if (Object.keys(draft.fields).length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(draft));
  });
}

export function clearCustomizationDrafts(storage: Storage, userId: number): void {
  withDraftStorage(() => {
    validateUserId(userId);
    // Retire other open pages before removing records, even when a later removal fails.
    if (readCustomizationDraftOwner(storage) === userId) {
      storage.removeItem(CUSTOMIZATION_DRAFT_OWNER_KEY);
    }
    for (const key of accountKeys(storage, userId)) storage.removeItem(key);
  });
}
