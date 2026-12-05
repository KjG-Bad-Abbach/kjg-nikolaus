import { expect, it } from 'vitest';
import { projectHistory } from './history.server';
import { historyRows } from './history';

const early = {
  id: 'early',
  documentId: 'early',
  start: '2099-12-01T10:00:00Z',
  end: '2099-12-01T10:30:00Z',
};
const late = {
  ...early,
  id: 'late',
  documentId: 'late',
  start: '2099-12-01T12:00:00Z',
  end: '2099-12-01T12:30:00Z',
};

function entry(
  day: number,
  state: Partial<Parameters<typeof projectHistory>[0][number]['state']> = {},
  assignment?: string | null,
): Parameters<typeof projectHistory>[0][number] {
  return {
    at: `2099-11-0${day}T08:00:00.000Z`,
    documentId: `version-${day}`,
    state: {
      id: 'booking',
      documentId: 'booking',
      contact_person: { first_name: '', last_name: '', email: '' },
      ...state,
    },
    assignment,
  };
}

it('historyRows_DeletedBookingWithoutFieldChanges_Expect_TombstoneInBothModes', () => {
  // Arrange
  const first = entry(1, { additional_notes: 'Preserved notes' });
  const deleted = { ...entry(2, first.state), deleted: true as const };

  // Act
  const [group] = projectHistory([first, deleted]);

  // Assert
  expect(group.history[1].notes).toBe('Preserved notes');
  for (const individual of [true, false]) {
    expect(historyRows(group.history, deleted.at, individual, ['Name'])).toEqual([
      expect.objectContaining({ id: deleted.documentId, deleted: true, fields: [] }),
    ]);
  }
});

it('projectHistory_ExplicitConfirmationRemoval_Expect_AssignedSlotCleared', () => {
  // Arrange
  const preferences = { time_slots: [early] };
  const assigned = entry(1, {
    ...preferences,
    confirmation: { id: 'confirmation', assigned_time_slot: early, confirmation_sent: false },
  });
  const detached = entry(2, { ...preferences, confirmation: null });

  // Act
  const [group] = projectHistory([assigned, detached]);

  // Assert
  expect(group.history[1].fields['Zugewiesener Zeitslot']).toBe('');
  expect(historyRows(group.history, detached.at, true, ['Zugewiesener Zeitslot'])).toEqual([
    expect.objectContaining({ id: detached.documentId, fields: ['Zugewiesener Zeitslot'] }),
  ]);
});

it('projectHistory_CompleteThenReorderedSnapshot_Expect_DisplayValuesAndNoSpuriousChanges', () => {
  // Arrange
  const children = [
    { id: 'child-a', name: 'Nova', speech: 'A poem' },
    { id: 'child-b', name: 'Orion', identification_trait: 'Red scarf' },
    { id: 'blank', name: '   ' },
  ];
  const state = {
    contact_person: {
      first_name: 'Synthetic',
      last_name: 'Parent',
      email: 'parent@example.test',
      phone_number: '00000',
    },
    location: { street: 'Example Way', house_number: '7', zip_code: '00000', place: 'Test Town' },
    present_location: 'Front step',
    additional_notes: 'Ring twice',
    children,
    time_slots: [late, early],
    confirmation: { id: 'sent', confirmation_sent: true, assigned_time_slot: early },
  };

  // Act
  const [group] = projectHistory([
    entry(1, state),
    entry(2, {
      ...state,
      children: [...children].reverse().map((child) => ({ ...child, id: `new-${child.id}` })),
      time_slots: [early, late],
    }),
  ]);
  const [first, second] = group.history;

  // Assert
  expect(group.name).toBe('Synthetic Parent');
  expect(first.fields).toMatchObject({
    Name: 'Synthetic Parent',
    'E-Mail': 'parent@example.test',
    Kontakt: '00000',
    Adresse: 'Example Way 7\n00000 Test Town',
    Geschenkablage: 'Front step',
    'Gewählte Zeitfenster': `${early.start} – ${early.end}\n${late.start} – ${late.end}`,
    Versandstatus: 'Versendet',
  });
  expect(first.notes).toBe('Ring twice');
  expect(first.children).toEqual([
    { name: 'Nova', identification_trait: '', speech: 'A poem' },
    { name: 'Orion', identification_trait: 'Red scarf', speech: '' },
  ]);
  expect(second.fields).toEqual(first.fields);
  expect(historyRows(group.history, second.at, false, ['Kinder', 'Gewählte Zeitfenster'])).toEqual(
    [],
  );
});

it('projectHistory_AssignmentChangesAndSparseSnapshots_Expect_OnlyRecordedTimesAndExplicitClearing', () => {
  // Arrange
  const override = '2099-12-01T13:00:00Z';
  const preferences = { time_slots: [early, late] };

  // Act
  const [group, unrelated] = projectHistory([
    entry(1, preferences, early.documentId),
    entry(2, { documentId: 'unrelated', ...preferences }),
    entry(3, {
      ...preferences,
      confirmation: {
        id: 'override',
        confirmation_sent: false,
        assigned_time_slot_overwrite: override,
      },
    }),
    entry(
      4,
      { confirmation: { id: 'missing', confirmation_sent: false, assigned_time_slot: early } },
      'missing',
    ),
    entry(5, preferences, null),
    entry(6, preferences),
  ]);

  // Assert
  expect(group.name).toBe('Buchung booking');
  expect(group.history.map(({ fields }) => fields['Zugewiesener Zeitslot'])).toEqual([
    'early',
    `early\n${override}`,
    'missing',
    '',
    '',
  ]);
  expect(group.history.map(({ slotTimes }) => slotTimes)).toEqual([
    JSON.stringify([early.start, early.end, null]),
    JSON.stringify([early.start, early.end, override]),
    JSON.stringify([null, null, null]),
    '',
    '',
  ]);
  expect(unrelated.history[0].slotTimes).toBe('');
});
