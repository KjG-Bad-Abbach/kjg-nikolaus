import { describe, expect, it, vi } from 'vitest';
import {
  acknowledgeCustomizationDraft,
  clearCustomizationDrafts,
  readCustomizationDraftOwner,
  readCustomizationDrafts,
  readCustomizationDraftAccountIds,
  setCustomizationDraftOwner,
  writeCustomizationDraft,
  type CustomizationDraft,
  type CustomizationFieldEdits,
} from './customizationDrafts';

const prefix = 'kjg:admin-customization:';
const ownerKey = `${prefix}owner`;
const draftKey = (userId: number, bookingId: string): string =>
  `${prefix}${JSON.stringify([userId, bookingId])}`;
const firstEdit = { value: 'Unsynced hint', version: 'edit-1' };

function createStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => entries.delete(key),
    setItem: (key, value) => entries.set(key, value),
  };
}

function createDraft(): CustomizationDraft {
  return {
    schema: 1,
    userId: 1,
    bookingId: 'booking-a',
    fields: { additional_hint_text: firstEdit },
  };
}

function ownedStorage(): Storage {
  const storage = createStorage();
  setCustomizationDraftOwner(storage, 1);
  return storage;
}

describe('customizationDrafts', () => {
  it('readCustomizationDraftAccountIds_MarkerAbsentAndInvalidRecords_Expect_AccountDiscoveryFromWorkflowKeysOnly', () => {
    // Arrange
    const storage = createStorage();
    storage.setItem(draftKey(1, 'current'), 'untrusted record content');
    storage.setItem(draftKey(2, 'foreign'), JSON.stringify({ userId: 999 }));
    storage.setItem(`${prefix}[2,broken`, 'not JSON');
    storage.setItem(`${prefix}[10,broken`, 'not JSON');
    storage.setItem(`${prefix}[unknown,broken`, 'not an account key');
    storage.setItem(`${prefix}[9007199254740992,broken`, 'unsafe account identity');
    storage.setItem('unrelated:[3,"booking"]', 'keep');

    // Act
    const accounts = readCustomizationDraftAccountIds(storage);

    // Assert
    expect(accounts).toEqual([1, 2, 10]);
    expect(readCustomizationDraftOwner(storage)).toBeNull();
    expect(storage.length).toBe(7);
  });

  it('writeCustomizationDraft_FieldPatches_Expect_MergedBookingFieldsAndExplicitNullValue', () => {
    // Arrange
    const storage = ownedStorage();
    writeCustomizationDraft(storage, 1, 'booking-a', {
      additional_hint_text: firstEdit,
      assigned_time_slot_overwrite: { value: '2030-12-06T18:30:00.000Z', version: 'edit-2' },
    });
    writeCustomizationDraft(storage, 1, 'booking-b', { additional_hint_text: firstEdit });

    // Act
    const latestHint = { value: 'Latest unsynced hint', version: 'edit-3' };
    const clearedOverride = { value: null, version: 'edit-4' };
    writeCustomizationDraft(storage, 1, 'booking-a', { additional_hint_text: latestHint });
    writeCustomizationDraft(storage, 1, 'booking-a', {
      assigned_time_slot_overwrite: clearedOverride,
    });

    // Assert
    const latestDraft = {
      ...createDraft(),
      fields: {
        additional_hint_text: latestHint,
        assigned_time_slot_overwrite: clearedOverride,
      },
    };
    expect(readCustomizationDrafts(storage, 1)).toEqual([
      latestDraft,
      { ...createDraft(), bookingId: 'booking-b' },
    ]);
    expect(JSON.parse(storage.getItem(draftKey(1, 'booking-a'))!)).toEqual(latestDraft);
  });

  it('writeCustomizationDraft_EmptyPatch_Expect_NoNewRecordOrChange', () => {
    // Arrange
    const storage = ownedStorage();
    writeCustomizationDraft(storage, 1, 'booking-a', { additional_hint_text: firstEdit });

    // Act
    writeCustomizationDraft(storage, 1, 'booking-a', {});
    writeCustomizationDraft(storage, 1, 'booking-b', {});

    // Assert
    expect(readCustomizationDrafts(storage, 1)).toEqual([createDraft()]);
    expect(storage.getItem(draftKey(1, 'booking-b'))).toBeNull();
  });

  it('readCustomizationDrafts_AccountAndBookingIdentities_Expect_NoCrossAccountReadsOrKeyCollisions', () => {
    // Arrange
    const storage = ownedStorage();
    const bookingId = 'booking-a",2,"other';
    writeCustomizationDraft(storage, 1, bookingId, { additional_hint_text: firstEdit });
    storage.setItem(
      draftKey(2, bookingId),
      JSON.stringify({ ...createDraft(), userId: 2, bookingId }),
    );

    // Act
    const drafts = readCustomizationDrafts(storage, 1);

    // Assert
    expect(drafts).toEqual([{ ...createDraft(), bookingId }]);
    expect(() => readCustomizationDrafts(storage, 2)).toThrow(/draft.*storage|draft.*account/i);
    expect(() => writeCustomizationDraft(storage, 2, bookingId, {})).toThrow();
    expect(storage.getItem(draftKey(2, bookingId))).not.toBeNull();
  });

  it('customizationDrafts_RemovedOwner_Expect_ReadAndWriteRejectedUntilExplicitInitialization', () => {
    // Arrange
    const storage = ownedStorage();
    writeCustomizationDraft(storage, 1, 'booking-a', { additional_hint_text: firstEdit });
    storage.removeItem(ownerKey);

    // Act
    // Assert
    expect(() => readCustomizationDrafts(storage, 1)).toThrow();
    expect(() =>
      writeCustomizationDraft(storage, 1, 'booking-b', {
        additional_hint_text: firstEdit,
      }),
    ).toThrow();
    expect(storage.getItem(draftKey(1, 'booking-b'))).toBeNull();
    expect(readCustomizationDraftOwner(storage)).toBeNull();
  });

  it.each([null, '2'])(
    'acknowledgeCustomizationDraft_Owner%s_Expect_NoResurrectionOrMutation',
    (owner) => {
      // Arrange
      const storage = ownedStorage();
      writeCustomizationDraft(storage, 1, 'booking-a', { additional_hint_text: firstEdit });
      if (owner === null) storage.removeItem(ownerKey);
      else storage.setItem(ownerKey, owner);
      const before = storage.getItem(draftKey(1, 'booking-a'));

      // Act
      acknowledgeCustomizationDraft(storage, 1, 'booking-a', { additional_hint_text: firstEdit });
      acknowledgeCustomizationDraft(storage, 1, 'booking-absent', {
        additional_hint_text: firstEdit,
      });

      // Assert
      expect(storage.getItem(draftKey(1, 'booking-a'))).toBe(before);
      expect(storage.getItem(draftKey(1, 'booking-absent'))).toBeNull();
    },
  );

  it.each([false, true])(
    'acknowledgeCustomizationDraft_ReloadAndAttemptIncludesOverride%s_Expect_OnlyMatchingVersionsRemoved',
    async (attemptIncludesOverride) => {
      // Arrange
      const storage = ownedStorage();
      const attempted: CustomizationFieldEdits = {
        additional_hint_text: firstEdit,
        ...(attemptIncludesOverride
          ? { assigned_time_slot_overwrite: { value: 'Same value', version: 'old-version' } }
          : {}),
      };
      writeCustomizationDraft(storage, 1, 'booking-a', attempted);
      const newer = { value: 'Same value', version: 'new-version' };
      writeCustomizationDraft(storage, 1, 'booking-a', { assigned_time_slot_overwrite: newer });
      vi.resetModules();
      const reloaded = await import('./customizationDrafts');

      // Act
      reloaded.acknowledgeCustomizationDraft(storage, 1, 'booking-a', attempted);

      // Assert
      expect(reloaded.readCustomizationDrafts(storage, 1)).toEqual([
        { ...createDraft(), fields: { assigned_time_slot_overwrite: newer } },
      ]);

      // Act
      reloaded.acknowledgeCustomizationDraft(storage, 1, 'booking-a', {
        assigned_time_slot_overwrite: newer,
      });
      reloaded.acknowledgeCustomizationDraft(storage, 1, 'booking-a', attempted);

      // Assert
      expect(storage.getItem(draftKey(1, 'booking-a'))).toBeNull();
      expect(readCustomizationDraftOwner(storage)).toBe(1);
    },
  );

  it('clearCustomizationDrafts_RecordRemovalFails_Expect_OwnerRetiredBeforeFailureAndLateAcknowledgmentIgnored', () => {
    // Arrange
    const storage = ownedStorage();
    writeCustomizationDraft(storage, 1, 'booking-a', { additional_hint_text: firstEdit });
    storage.setItem('unrelated', 'keep');
    const removeItem = storage.removeItem;
    vi.spyOn(storage, 'removeItem').mockImplementation((key) => {
      if (key !== ownerKey) throw new Error('private purge failure');
      removeItem(key);
    });

    // Act
    // Assert
    expect(() => clearCustomizationDrafts(storage, 1)).toThrow(/browser.*storage.*retry/i);
    expect(readCustomizationDraftOwner(storage)).toBeNull();

    // Act
    acknowledgeCustomizationDraft(storage, 1, 'booking-a', { additional_hint_text: firstEdit });

    // Assert
    expect(storage.getItem(draftKey(1, 'booking-a'))).toBe(JSON.stringify(createDraft()));
    expect(storage.getItem('unrelated')).toBe('keep');
  });

  it('clearCustomizationDrafts_AccountNamespace_Expect_InvalidRecordsRemovedAndOtherStoragePreserved', () => {
    // Arrange
    const storage = ownedStorage();
    storage.setItem(draftKey(1, 'booking-a'), 'invalid JSON');
    storage.setItem(`${prefix}[1,broken`, 'invalid record');
    storage.setItem(draftKey(10, 'booking-a'), 'other account');
    storage.setItem('unrelated', 'keep');

    // Act
    clearCustomizationDrafts(storage, 1);

    // Assert
    expect(storage.getItem(draftKey(1, 'booking-a'))).toBeNull();
    expect(storage.getItem(`${prefix}[1,broken`)).toBeNull();
    expect(readCustomizationDraftOwner(storage)).toBeNull();
    expect(storage.getItem(draftKey(10, 'booking-a'))).toBe('other account');
    expect(storage.getItem('unrelated')).toBe('keep');
  });

  it('clearCustomizationDrafts_OtherOwner_Expect_OwnerMarkerPreserved', () => {
    // Arrange
    const storage = ownedStorage();
    setCustomizationDraftOwner(storage, 2);

    // Act
    clearCustomizationDrafts(storage, 1);

    // Assert
    expect(readCustomizationDraftOwner(storage)).toBe(2);
  });

  it.each(['bad JSON', 'null', '[]', '"1"', '0', '-1', '1.5', '1e999'])(
    'readCustomizationDraftOwner_InvalidMarker%s_Expect_SanitizedActionableError',
    (raw) => {
      // Arrange
      const storage = createStorage();
      storage.setItem(ownerKey, raw);

      // Act
      // Assert
      expect(() => readCustomizationDraftOwner(storage)).toThrow(/browser.*storage.*retry/i);
    },
  );

  it.each([0, -1, 1.5, NaN, Infinity])(
    'setCustomizationDraftOwner_InvalidIdentity%s_Expect_NoMarkerWritten',
    (userId) => {
      // Arrange
      const storage = createStorage();

      // Act
      // Assert
      expect(() => setCustomizationDraftOwner(storage, userId)).toThrow();
      expect(readCustomizationDraftOwner(storage)).toBeNull();
    },
  );

  it.each([
    ['invalid JSON', '{private hint'],
    ['null', 'null'],
    ['array', '[]'],
    ['schema', JSON.stringify({ ...createDraft(), schema: 2 })],
    ['user identity', JSON.stringify({ ...createDraft(), userId: 2 })],
    ['booking identity', JSON.stringify({ ...createDraft(), bookingId: 'other' })],
    ['extra record key', JSON.stringify({ ...createDraft(), secret: 'private' })],
    ['empty fields', JSON.stringify({ ...createDraft(), fields: {} })],
    ['unknown field', JSON.stringify({ ...createDraft(), fields: { unknown: firstEdit } })],
    ['null edit', JSON.stringify({ ...createDraft(), fields: { additional_hint_text: null } })],
    [
      'null hint',
      JSON.stringify({
        ...createDraft(),
        fields: { additional_hint_text: { ...firstEdit, value: null } },
      }),
    ],
    [
      'invalid value',
      JSON.stringify({
        ...createDraft(),
        fields: { additional_hint_text: { ...firstEdit, value: 1 } },
      }),
    ],
    [
      'empty version',
      JSON.stringify({
        ...createDraft(),
        fields: { additional_hint_text: { ...firstEdit, version: '' } },
      }),
    ],
    [
      'numeric version',
      JSON.stringify({
        ...createDraft(),
        fields: { additional_hint_text: { ...firstEdit, version: 1 } },
      }),
    ],
    [
      'object version',
      JSON.stringify({
        ...createDraft(),
        fields: { additional_hint_text: { ...firstEdit, version: {} } },
      }),
    ],
    [
      'missing version',
      JSON.stringify({ ...createDraft(), fields: { additional_hint_text: { value: '' } } }),
    ],
    [
      'extra edit key',
      JSON.stringify({
        ...createDraft(),
        fields: { additional_hint_text: { ...firstEdit, secret: 'private' } },
      }),
    ],
  ])('readCustomizationDrafts_InvalidRecord%s_Expect_SanitizedActionableError', (_name, raw) => {
    // Arrange
    const storage = ownedStorage();
    storage.setItem(draftKey(1, 'booking-a'), raw);

    // Act
    // Assert
    expect(() => readCustomizationDrafts(storage, 1)).toThrow(/browser.*storage.*retry/i);
    expect(() => readCustomizationDrafts(storage, 1)).not.toThrow(/private/);
  });

  it.each(['getItem', 'setItem', 'removeItem', 'key', 'length'] as const)(
    'customizationDrafts_StorageFailure%s_Expect_SanitizedActionableError',
    (member) => {
      // Arrange
      const storage = ownedStorage();
      writeCustomizationDraft(storage, 1, 'booking-a', { additional_hint_text: firstEdit });
      const fail = (): never => {
        throw new Error('private hint or quota exceeded');
      };
      if (member === 'length') Object.defineProperty(storage, member, { get: fail });
      else vi.spyOn(storage, member).mockImplementation(fail);

      // Act
      const action =
        member === 'setItem'
          ? () =>
              writeCustomizationDraft(storage, 1, 'booking-b', { additional_hint_text: firstEdit })
          : member === 'removeItem'
            ? () => clearCustomizationDrafts(storage, 1)
            : () => readCustomizationDrafts(storage, 1);

      // Assert
      expect(action).toThrow(/browser.*storage.*retry/i);
      expect(action).not.toThrow(/private hint|quota exceeded/);
    },
  );
});
