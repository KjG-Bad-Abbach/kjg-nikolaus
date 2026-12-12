import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import * as installedAppointment from '@kjg/booking-completion/appointment';
import type { AdminBooking, AssignmentPatch, DailyTeam } from '$lib/types/admin';
import {
  canAssignToSlot,
  planningAssignmentPatch,
  planningCandidate,
  planningDayWarning,
  teamDayWarning,
  planningTimeOverride,
  hasFamilyVisiblePlanningChange,
  getSavedTeamRoutes,
  getPlanningWork,
  getSavedSlotAssignments,
  getPlanningConflicts,
  getPlanningConflictCheck,
  getPlanningInterval,
  planningOverlapWarning,
} from './bookingPlanning';

type AppointmentPatch = Parameters<typeof installedAppointment.resolveAppointmentPatch>[0] & {
  additional_hint_text?: string;
};

const canonicalAppointment = createRequire(import.meta.url)(
  '../../../../shared/booking-completion/appointment.js',
) as typeof installedAppointment;

describe.each([
  ['installed package', installedAppointment],
  ['canonical shared source', canonicalAppointment],
])('appointment timestamps (%s)', (_, appointment) => {
  it.each<[unknown, boolean]>([
    ['2026-12-06', true],
    ['2028-02-29', true],
    ['', false],
    ['2026-2-01', false],
    ['2026-02-29', false],
    ['2026-04-31', false],
    ['2026-13-01', false],
    ['2026-00-01', false],
    ['2026-12-00', false],
    ['2026-12-06T00:00:00Z', false],
    [' 2026-12-06 ', false],
    [' \t ', false],
    [undefined, false],
    [null, false],
    [[], false],
    [{}, false],
    [42, false],
  ])('IsCalendarDate_%j_Expect_ExactRealCalendarLabelValidity%s', (value, expected) => {
    // Arrange
    const date = value;
    // Act
    const valid = appointment.isCalendarDate(date);
    // Assert
    expect(valid).toBe(expected);
  });

  it.each<[string, AppointmentPatch, AppointmentPatch]>([
    [
      'slot clearing',
      { assigned_time_slot: null, additional_hint_text: 'Keep this hint' },
      { assigned_time_slot: null, additional_hint_text: 'Keep this hint' },
    ],
    [
      'explicit override clearing',
      { assigned_time_slot: null, assigned_time_slot_overwrite: null },
      { assigned_time_slot: null, assigned_team: null, assigned_time_slot_overwrite: null },
    ],
    [
      'omitted slot',
      { assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z' },
      { assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z' },
    ],
    [
      'slot reassignment',
      {
        assigned_time_slot: 'slot-b',
        assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
      },
      {
        assigned_time_slot: 'slot-b',
        assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
      },
    ],
    [
      'independent hint',
      { additional_hint_text: 'Keep this hint' },
      { additional_hint_text: 'Keep this hint' },
    ],
    ['empty patch', {}, {}],
    [
      'full cleanup',
      { assigned_time_slot: null, assigned_team: null, assigned_time_slot_overwrite: null },
      { assigned_time_slot: null, assigned_team: null, assigned_time_slot_overwrite: null },
    ],
  ])(
    'ResolveAppointmentPatch_%s_Expect_ResolvedFieldsWithoutMutatingInput',
    (_, patch, expected) => {
      // Arrange
      const before = structuredClone(patch);
      // Act
      const resolved = appointment.resolveAppointmentPatch(patch);
      // Assert
      expect(resolved).toEqual(expected);
      expect(patch).toEqual(before);
    },
  );

  it('ResolveAppointmentPatch_ClearSlotWithNonemptyOverride_Expect_DirectVisitWithoutMutatingInput', () => {
    // Arrange
    const patch = {
      assigned_time_slot: null,
      assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
    };
    const before = structuredClone(patch);
    // Act
    const resolved = appointment.resolveAppointmentPatch(patch);
    // Assert
    expect(resolved).toEqual(before);
    expect(patch).toEqual(before);
  });

  it.each<AppointmentPatch>([
    { assigned_time_slot: null, assigned_team: 'team-a' },
    { assigned_team: null, assigned_time_slot_overwrite: null },
    { assigned_team: null, assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z' },
  ])(
    'ResolveAppointmentPatch_ExplicitFieldCombination%j_Expect_PassThroughWithoutMutation',
    (patch) => {
      // Arrange
      const before = structuredClone(patch);
      // Act
      const resolved = appointment.resolveAppointmentPatch(patch);
      // Assert
      expect(resolved).toEqual(before);
      expect(patch).toEqual(before);
    },
  );

  it.each([
    ['2028-02-29T19:30:00.123+01:00', '2028-02-29T18:30:00.123Z'],
    ['2026-12-06T18:30:00Z', '2026-12-06T18:30:00.000Z'],
    ['2026-12-06T18:30:00.1Z', '2026-12-06T18:30:00.100Z'],
    ['2026-12-06T18:30:00.12Z', '2026-12-06T18:30:00.120Z'],
    ['2026-12-06T18:30:00-05:00', '2026-12-06T23:30:00.000Z'],
  ])(
    'NormalizeAppointmentTimestamp_%s_Expect_CanonicalInstantAndEquivalentDisplay',
    (value, expected) => {
      // Arrange
      const timestamp = value;
      // Act
      const valid = appointment.isAppointmentTimestamp(timestamp);
      const normalized = appointment.normalizeAppointmentTimestamp(timestamp);
      const originalDisplay = appointment.formatAppointmentTimestamp(timestamp, 'Europe/Berlin');
      const canonicalDisplay = appointment.formatAppointmentTimestamp(expected, 'Europe/Berlin');
      // Assert
      expect(valid).toBe(true);
      expect(normalized).toBe(expected);
      expect(originalDisplay).toBe(canonicalDisplay);
    },
  );

  it.each([
    undefined,
    12,
    '',
    'After sunset',
    '2026-12-06T18:30',
    '2026-02-29T18:30:00Z',
    '2026-02-30T18:30:00Z',
    '2026-12-06T24:00:00Z',
    '2026-12-06T18:60:00Z',
    '2026-12-06T18:30:60Z',
    '2026-12-06T18:30:00+24:00',
    '2026-12-06T18:30:00+01:60',
    '2026-12-06T18:30:00.1234Z',
  ])('AppointmentTimestamp_%j_Expect_RejectionWithoutTruncationOrFormatting', (value) => {
    // Arrange
    const timestamp = value;
    // Act
    const valid = appointment.isAppointmentTimestamp(timestamp);
    // Assert
    expect(valid).toBe(false);
    expect(() => appointment.normalizeAppointmentTimestamp(timestamp)).toThrow(TypeError);
    if (typeof timestamp === 'string') {
      expect(() => appointment.formatAppointmentTimestamp(timestamp, 'Europe/Berlin')).toThrow(
        TypeError,
      );
    }
  });

  it.each([
    ['Europe/Berlin', 'Sonntag 06.12.2026 um 00:30 Uhr'],
    ['Asia/Tokyo', 'Sonntag 06.12.2026 um 08:30 Uhr'],
    ['America/New_York', 'Samstag 05.12.2026 um 18:30 Uhr'],
  ])('FormatAppointmentTimestamp_%s_Expect_LocalizedInstant', (timeZone, expected) => {
    // Arrange
    const timestamp = '2026-12-05T23:30:00.000Z';
    // Act
    const formatted = appointment.formatAppointmentTimestamp(timestamp, timeZone);
    // Assert
    expect(formatted).toBe(expected);
    expect(formatted).not.toContain(timestamp);
  });

  it('AppointmentTimestamp_Null_Expect_ClearWithoutEpochFallback', () => {
    // Arrange
    const timestamp = null;
    // Act
    const valid = appointment.isAppointmentTimestamp(timestamp);
    const normalized = appointment.normalizeAppointmentTimestamp(timestamp);
    const formatted = appointment.formatAppointmentTimestamp(timestamp, 'Europe/Berlin');
    // Assert
    expect(valid).toBe(false);
    expect(normalized).toBeNull();
    expect(formatted).toBe('');
  });

  it.each([
    {
      inventory: 'no usable slots',
      ends: [],
      expected_ms: null,
    },
    {
      inventory: 'odd number of usable slots',
      ends: ['19:25:00.000+01:00', '18:05:00.000Z', '18:15:00.000Z'],
      expected_ms: 15 * 60_000,
    },
    {
      inventory: 'even number of usable slots with fractional midpoint',
      ends: ['18:20:00.000Z', '18:10:00.001Z'],
      expected_ms: 15 * 60_000 + 1,
    },
  ])('MedianSlotDuration_$inventory_Expect_PositiveDurationsOnly', ({ ends, expected_ms }) => {
    // Arrange
    const start = '2026-12-06T18:00:00.000Z';
    const slots = [
      ...ends.map((end) => ({ start, end: `2026-12-06T${end}` })),
      { start: '2026-12-06T18:00:00', end: '2026-12-06T18:01:00Z' },
      { start, end: undefined },
      { start, end: start },
      { start, end: '2026-12-06T17:55:00Z' },
    ];

    // Act
    const duration_ms = appointment.medianSlotDuration_ms(slots);

    // Assert
    expect(duration_ms).toBe(expected_ms);
  });
});

describe('browser allocation intent', () => {
  it.each([
    {
      zone: 'Europe/Berlin',
      effective: '2027-03-28T00:55:00.000Z',
      clock: '02:00',
      roundedDayOffset_d: 0,
      onGrid: '2027-03-28T01:00:00.000Z',
      rounded: null,
    },
    {
      zone: 'America/Nuuk',
      effective: '2027-03-27T01:30:00.000Z',
      clock: '00:00',
      roundedDayOffset_d: 1,
      onGrid: '2027-03-26T02:00:00.000Z',
      rounded: '2027-03-27T02:00:00.000Z',
    },
  ])(
    'PlanningTimeOverride_SpringForwardIn($zone)_Expect_ValidateTheRequestedLocalDayAndMinute',
    ({ zone, effective, clock, roundedDayOffset_d, onGrid, rounded }) => {
      // Arrange
      vi.stubEnv('TZ', zone);
      const booking = assignedBooking(false, effective);
      try {
        // Act
        const direct = planningTimeOverride(booking, clock, null);
        const fromRounding = (): string | null =>
          planningTimeOverride(booking, clock, roundedDayOffset_d);

        // Assert
        expect(direct).toBe(onGrid);
        if (rounded === null) expect(fromRounding).toThrow(TypeError);
        else expect(fromRounding()).toBe(rounded);
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it.each([
    {
      zone: 'Europe/Berlin',
      day: '2030-12-06',
      clock: '00:30',
      reference: '06.12.2030 00:30 - 01:00 Uhr',
      originalLabel: '06.12.2030 00:30 Uhr',
      nearbyLabel: '06.12.2030 00:45 Uhr',
      overrideLabel: '07.12.2030 03:15 Uhr',
      editedLabel: '07.12.2030 00:30 Uhr',
      reassignedLabel: '05.12.2030 19:00 Uhr',
      movedLabel: '07.12.2030 18:00 Uhr',
      composed: '2030-12-06T23:30:00.000Z',
      edited: '2030-12-07T09:15:00.000Z',
      moved: '2030-12-07T17:00:00.000Z',
    },
    {
      zone: 'America/New_York',
      day: '2030-12-05',
      clock: '18:30',
      reference: '05.12.2030 18:30 - 19:00 Uhr',
      originalLabel: '05.12.2030 18:30 Uhr',
      nearbyLabel: '05.12.2030 18:45 Uhr',
      overrideLabel: '06.12.2030 21:15 Uhr',
      editedLabel: '06.12.2030 18:30 Uhr',
      reassignedLabel: '05.12.2030 13:00 Uhr',
      movedLabel: '07.12.2030 12:00 Uhr',
      composed: '2030-12-07T23:30:00.000Z',
      edited: '2030-12-07T15:15:00.000Z',
      moved: '2030-12-07T17:00:00.000Z',
    },
    {
      zone: 'Asia/Tokyo',
      day: '2030-12-06',
      clock: '08:30',
      reference: '06.12.2030 08:30 - 09:00 Uhr',
      originalLabel: '06.12.2030 08:30 Uhr',
      nearbyLabel: '06.12.2030 08:45 Uhr',
      overrideLabel: '07.12.2030 11:15 Uhr',
      editedLabel: '07.12.2030 08:30 Uhr',
      reassignedLabel: '06.12.2030 03:00 Uhr',
      movedLabel: '07.12.2030 02:00 Uhr',
      composed: '2030-12-06T23:30:00.000Z',
      edited: '2030-12-07T01:15:00.000Z',
      moved: '2030-12-06T17:00:00.000Z',
    },
  ])(
    'PlanningTeamAndClock_Zone($zone)_Expect_FixedTeamDateExplicitUnchangedOverrideAndExactClear',
    ({ zone, day, clock, composed, edited, moved, ...labels }) => {
      // Arrange
      const start = '2030-12-05T23:30:47.123Z';
      const script = String.raw`
        import { registerHooks } from 'node:module';
        // Node 22.18+ strips types by default but still needs relative extensions.
        registerHooks({
          resolve(specifier, context, next) {
            return next(/^\.\.?\/[^.]+$/.test(specifier) && context.parentURL?.endsWith('.ts')
              ? specifier + '.ts' : specifier, context);
          },
        });
        const [moduleUrl, start, clock] = process.argv.slice(1);
        const {
          planningAssignmentPatch, planningCandidate, planningDayWarning, planningTimeOverride,
          planningDate, localPlanningTime, getPlanningAppointment, formatPlanningSlot,
          formatPlanningAppointment,
        } = await import(moduleUrl);
        const original = { documentId: 'original', start, end: '2030-12-06T00:00:47.123Z' };
        const other = {
          documentId: 'other', start: '2030-12-05T17:00:00.000Z', end: '2030-12-05T17:30:00.000Z',
        };
        const destination = {
          documentId: 'destination', start: '2030-12-05T18:00:00.000Z', end: '2030-12-05T18:30:00.000Z',
        };
        const team = { documentId: 'tomorrow', name: 'Tomorrow', date: '2030-12-07' };
        const later = { ...team, documentId: 'later', name: 'Later' };
        const withOverride = (override) => ({ confirmation: {
          confirmation_sent: false, assigned_time_slot: original, assigned_time_slot_overwrite: override,
        } });
        const initial = { confirmation: {
          ...withOverride('2030-12-09T20:45:43.987Z').confirmation, assigned_time_slot: other,
        } };
        const select = planningAssignmentPatch(initial, original, team);
        const selected = planningCandidate(initial, select, [original], [team]);
        const switchTeam = planningAssignmentPatch(selected, original, later);
        const switched = planningCandidate(selected, switchTeam, [original], [later]);
        const move = planningAssignmentPatch(switched, other, later);
        const moved = planningCandidate(switched, move, [other], [later]);
        const sameDayOverride = withOverride('2030-12-05T23:45:58.999Z');
        const clear = planningTimeOverride(sameDayOverride, clock, null);
        const cleared = planningCandidate(
          sameDayOverride, { assigned_time_slot_overwrite: clear }, [original], [],
        );
        const effectiveDayOverride = withOverride('2030-12-07T02:15:43.987Z');
        const effectiveDateEdit = planningTimeOverride(effectiveDayOverride, clock, null);
        const reassign = planningAssignmentPatch(effectiveDayOverride, destination, null);
        const reassigned = planningCandidate(effectiveDayOverride, reassign, [destination], []);
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const label = (booking) => formatPlanningAppointment(booking, zone);
        console.log(JSON.stringify({
          zone, day: planningDate(start), clock: localPlanningTime(cleared),
          reference: formatPlanningSlot(original, zone),
          select, teamDay: planningDate(getPlanningAppointment(selected)),
          dayWarning: planningDayWarning(initial, selected, original),
          edit: planningTimeOverride(selected, '10:15', null),
          sameTeam: planningAssignmentPatch(selected, original, team),
          switchTeam, sourceWarning: planningDayWarning(selected, switched, original),
          move, moveWarning: planningDayWarning(switched, moved, other),
          effectiveDateEdit, reassign,
          unassign: planningAssignmentPatch(cleared, null, null),
          clear, exactInstant: getPlanningAppointment(cleared),
          unchangedClock: planningTimeOverride(cleared, clock, null),
          originalLabel: label(cleared),
          nearbyLabel: label(sameDayOverride),
          overrideLabel: label(effectiveDayOverride),
          editedLabel: label(withOverride(effectiveDateEdit)),
          reassignedLabel: label(reassigned),
          movedLabel: label(moved),
        }));
      `;

      // Act
      const output = execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          script,
          new URL('./bookingPlanning.ts', import.meta.url).href,
          start,
          clock,
        ],
        { env: { ...process.env, TZ: zone }, encoding: 'utf8' },
      );

      // Assert
      expect(JSON.parse(output)).toEqual({
        ...labels,
        zone,
        day,
        clock,
        select: {
          assigned_time_slot: 'original',
          assigned_team: 'tomorrow',
          assigned_time_slot_overwrite: composed,
        },
        teamDay: '2030-12-07',
        dayWarning: expect.stringContaining('anderen Tag'),
        edit: edited,
        sameTeam: {},
        switchTeam: { assigned_team: 'later', assigned_time_slot_overwrite: composed },
        sourceWarning: expect.stringContaining(
          'Teamtag 07.12.2030, nicht zum Tag des gewählten Zeitslots',
        ),
        move: { assigned_time_slot: 'other', assigned_time_slot_overwrite: moved },
        moveWarning: expect.stringContaining(
          'Teamtag 07.12.2030, nicht zum Tag des gewählten Zeitslots',
        ),
        effectiveDateEdit: '2030-12-06T23:30:00.000Z',
        reassign: { assigned_time_slot: 'destination', assigned_time_slot_overwrite: null },
        unassign: { assigned_time_slot: null },
        clear: null,
        exactInstant: start,
        unchangedClock: null,
      });
    },
  );

  const slot = {
    documentId: 'slot-a',
    start: new Date(2026, 11, 6, 18, 0, 42, 123).toISOString(),
    end: new Date(2026, 11, 6, 18, 30).toISOString(),
  };
  const nextSlot = {
    ...slot,
    documentId: 'slot-b',
    start: new Date(2026, 11, 6, 19).toISOString(),
    end: new Date(2026, 11, 6, 19, 30).toISOString(),
  };
  const team: DailyTeam = { documentId: 'team-a', name: 'North', date: '2026-12-07' };
  const otherTeam: DailyTeam = { ...team, documentId: 'team-b', name: 'South' };
  const custom = new Date(2026, 11, 8, 20, 45, 43, 987).toISOString();
  const composed = new Date(2026, 11, 7, 19).toISOString();

  function assignedBooking(sent: boolean, override: string | null): AdminBooking {
    return {
      id: 'booking-a',
      documentId: 'booking-a',
      contact_person: { first_name: 'Alex', last_name: 'Family', email: 'alex@example.test' },
      confirmation: {
        id: 'confirmation-a',
        assigned_time_slot: slot,
        assigned_team: null,
        assigned_time_slot_overwrite: override,
        confirmation_sent: sent,
      },
    };
  }

  it('CanAssignToSlot_OccupancyDestinationAndOverride_Expect_DestinationCapacityOnly', () => {
    // Arrange
    const narrow = { ...slot, max_bookings: 1 };
    const wide = { ...nextSlot, max_bookings: 2 };
    const current = assignedBooking(false, null);
    const other = {
      ...current,
      documentId: 'booking-b',
      confirmation: { ...current.confirmation!, assigned_time_slot: wide },
    };
    const assignments = getSavedSlotAssignments([current, other, { ...other, id: 'raw-copy' }]);

    // Act
    const allowed = {
      current: canAssignToSlot(current.documentId, narrow, assignments, false),
      clear: canAssignToSlot(current.documentId, null, assignments, false),
      unknownDestination: canAssignToSlot('new-booking', undefined, assignments, true),
      narrow: canAssignToSlot('new-booking', narrow, assignments, false),
      wide: canAssignToSlot('new-booking', wide, assignments, false),
    };
    assignments.set('third-booking', wide.documentId);

    // Assert
    expect(allowed).toEqual({
      current: true,
      clear: true,
      unknownDestination: false,
      narrow: false,
      wide: true,
    });
    expect(canAssignToSlot('new-booking', narrow, assignments, true)).toBe(true);
    expect(canAssignToSlot('new-booking', wide, assignments, false)).toBe(false);
  });

  it.each([true, false])(
    'GetPlanningConflicts_EmptyProjectedCandidate%s_Expect_NoOverlapForEitherEmptySideOrSavedFlags',
    (candidateEmpty) => {
      // Arrange
      const shortSlot = {
        ...slot,
        documentId: 'short-slot',
        start: '2026-12-06T18:00:00.000Z',
        end: '2026-12-06T18:00:00.001Z',
      };
      const candidate = assignedBooking(
        false,
        candidateEmpty ? '2026-12-08T20:15:00.000Z' : '2026-12-08T20:00:00.000Z',
      );
      const other = assignedBooking(
        false,
        candidateEmpty ? '2026-12-08T20:00:00.000Z' : '2026-12-08T20:15:00.000Z',
      );
      other.documentId = 'other';
      Object.assign(candidate.confirmation!, {
        assigned_team: team,
        assigned_time_slot: candidateEmpty ? shortSlot : nextSlot,
      });
      Object.assign(other.confirmation!, {
        assigned_team: team,
        assigned_time_slot: candidateEmpty ? nextSlot : shortSlot,
      });
      const inventory = [candidate, other];

      // Act
      const conflicts = getPlanningConflicts(candidate, inventory);
      const work = getPlanningWork(inventory, getSavedSlotAssignments(inventory));

      // Assert
      expect(conflicts).toEqual([]);
      expect(work.flagged).toEqual([]);
      expect(work.conflicts.size).toBe(0);
    },
  );

  it.each([
    [
      'sent preserved across row change',
      true,
      nextSlot,
      new Date(2026, 11, 8, 20, 50).toISOString(),
      true,
    ],
    ['unsent reset', false, nextSlot, new Date(2026, 11, 8, 20, 50).toISOString(), false],
    ['current relation no-op', false, slot, new Date(2026, 11, 8, 20, 50).toISOString(), true],
    [
      'same team other row composed day',
      false,
      nextSlot,
      new Date(2026, 11, 7, 19, 5).toISOString(),
      true,
    ],
    [
      'composed endpoint touching',
      false,
      nextSlot,
      new Date(2026, 11, 7, 19, 30).toISOString(),
      false,
    ],
  ] as const)(
    'GetPlanningConflicts_Candidate%s_Expect_ExistingAssignmentIntentSelfExclusionAndUniqueFlagUnion',
    (_name, sent, targetSlot, blockerStart, overlap) => {
      // Arrange
      const booking = assignedBooking(sent, new Date(2026, 11, 8, 20, 45).toISOString());
      booking.time_slots = [slot];
      booking.confirmation!.assigned_team = team;
      const blocker = {
        ...assignedBooking(false, blockerStart),
        documentId: 'blocker',
        time_slots: [],
      };
      Object.assign(blocker.confirmation!, { assigned_time_slot: nextSlot, assigned_team: team });
      const inventory = [booking, blocker, { ...blocker, id: 'raw-copy' }];
      const before = structuredClone(inventory);

      // Act
      const patch = planningAssignmentPatch(booking, targetSlot, team);
      const candidate = planningCandidate(booking, patch, [slot, nextSlot], [team]);
      const conflicts = getPlanningConflicts(candidate, inventory);
      const saved = [candidate, blocker, blocker];
      const work = getPlanningWork(saved, getSavedSlotAssignments(saved));

      // Assert
      expect(conflicts.map((conflict) => conflict.documentId)).toEqual(overlap ? ['blocker'] : []);
      expect(work.flagged.map((flagged) => flagged.documentId)).toEqual(
        overlap ? ['booking-a', 'blocker'] : targetSlot === nextSlot ? ['booking-a'] : [],
      );
      expect(inventory).toEqual(before);
    },
  );

  it.each([
    ['inside shifted duration', '2026-12-09T00:18:59.999Z', true, false, true],
    ['exact endpoint', '2026-12-09T00:19:18.877Z', true, false, false],
    ['same endpoint minute', '2026-12-09T00:19:00.000Z', true, false, false],
    ['before start touching', '2026-12-08T23:35:59.999Z', true, false, false],
    ['before start overlapping', '2026-12-08T23:36:00.000Z', true, false, true],
    ['different team', '2026-12-09T00:18:00.000Z', false, false, false],
    ['self', '2026-12-09T00:18:00.000Z', true, true, false],
  ] as const)(
    'GetPlanningWork_Overlap%s_Expect_EffectiveUtcMinuteIntervalsOriginalDurationAndUniqueOptionalFlags',
    (_name, otherStart, sameTeam, self, overlap) => {
      // Arrange
      const preferred = assignedBooking(false, '2026-12-08T23:50:01.000Z');
      preferred.time_slots = [slot];
      Object.assign(preferred.confirmation!, {
        assigned_time_slot: {
          ...slot,
          start: '2026-12-06T18:00:42.123Z',
          end: '2026-12-06T18:30:00.000Z',
        },
        assigned_team: team,
      });
      const optional = {
        ...assignedBooking(false, otherStart),
        documentId: self ? preferred.documentId : 'optional',
        time_slots: [],
      };
      Object.assign(optional.confirmation!, {
        assigned_time_slot: {
          ...nextSlot,
          start: '2026-12-07T09:00:00.000Z',
          end: '2026-12-07T09:15:00.000Z',
        },
        assigned_team: sameTeam ? { ...team, date: '2026-12-01' } : otherTeam,
      });
      const input = self
        ? [preferred, preferred]
        : [preferred, optional, { ...optional, id: 'raw-copy' }];
      const before = structuredClone(input);

      // Act
      const work = getPlanningWork(input, getSavedSlotAssignments(input));

      // Assert
      expect(work.flagged.map((booking) => booking.documentId)).toEqual(
        overlap ? ['booking-a', 'optional'] : [],
      );
      expect(work.remaining).toEqual([]);
      expect(work.teamless).toEqual([]);
      expect(work.optional).toHaveLength(self ? 0 : 1);
      expect(input).toEqual(before);
    },
  );

  it('GetPlanningWork_RepeatedDocumentIdentities_Expect_UniqueSavedGroupsAndOptionalSeparation', () => {
    // Arrange
    const preferred = { ...assignedBooking(false, null), time_slots: [slot, slot] };
    const remaining = {
      ...preferred,
      documentId: 'remaining',
      confirmation: undefined,
    };
    const complete = {
      ...preferred,
      documentId: 'complete',
      confirmation: { ...preferred.confirmation!, assigned_team: team },
    };
    const optional = { ...remaining, documentId: 'optional', time_slots: [] };
    const optionalAssigned = { ...preferred, documentId: 'optional-assigned', time_slots: [] };
    const flagged = {
      ...preferred,
      documentId: 'flagged',
      time_slots: [{ ...slot, documentId: 'other-slot' }],
    };
    const bookings = [remaining, preferred, complete, optional, optionalAssigned, flagged];
    const input = [...bookings, ...bookings.map((booking) => ({ ...booking, id: 'raw-copy' }))];
    const before = structuredClone(input);

    // Act
    const work = getPlanningWork(input, getSavedSlotAssignments(input));

    // Assert
    expect(work.remaining.map((booking) => booking.documentId)).toEqual(['remaining']);
    expect(work.teamless.map((booking) => booking.documentId)).toEqual(['booking-a', 'flagged']);
    expect(work.optional.map((booking) => booking.documentId)).toEqual([
      'optional',
      'optional-assigned',
    ]);
    expect(work.optionalUnassignedCount).toBe(2);
    expect(work.flagged.map((booking) => booking.documentId)).toEqual(['flagged']);
    expect(input).toEqual(before);
  });

  it.each([undefined, null, 0, 20 * 60_000])(
    'GetPlanningConflictCheck_DirectVisitDuration%j_Expect_OverlapOrExplicitIncompleteCheck',
    (assigned_visit_duration_ms) => {
      // Arrange
      const directStart = '2026-12-06T18:15:00Z';
      const direct = assignedBooking(false, directStart);
      Object.assign(direct.confirmation!, {
        assigned_time_slot: null,
        assigned_team: team,
        assigned_visit_duration_ms,
      });
      const slotted = { ...assignedBooking(false, null), documentId: 'slotted' };
      Object.assign(slotted.confirmation!, {
        assigned_time_slot: {
          ...slot,
          start: '2026-12-06T18:30:00Z',
          end: '2026-12-06T18:40:00Z',
        },
        assigned_team: team,
      });
      const bookings = [direct, slotted];
      const knownDuration = assigned_visit_duration_ms === 20 * 60_000;

      // Act
      const work = getPlanningWork(bookings, getSavedSlotAssignments(bookings));
      const directCheck = getPlanningConflictCheck(direct, bookings);
      const slottedCheck = getPlanningConflictCheck(slotted, bookings);
      const warning = planningOverlapWarning(slotted, bookings, 'UTC');

      // Assert
      expect(getSavedTeamRoutes(bookings).get(team.documentId)).toEqual([direct, slotted]);
      expect(getPlanningInterval(direct)?.end_min).toBe(
        knownDuration ? Date.parse('2026-12-06T18:35:00Z') / 60_000 : undefined,
      );
      expect(directCheck).toEqual({
        overlaps: knownDuration ? [slotted] : [],
        incomplete: !knownDuration,
      });
      expect(slottedCheck).toEqual({
        overlaps: knownDuration ? [direct] : [],
        incomplete: !knownDuration,
      });
      expect(warning).toContain(
        knownDuration ? 'Zeitkonflikt im Team' : 'Konfliktprüfung unvollständig',
      );
      expect([...work.incompleteConflictChecks]).toEqual(
        knownDuration ? [] : ['booking-a', 'slotted'],
      );
    },
  );

  it.each(['UTC', 'Europe/Berlin', 'America/Los_Angeles'])(
    'GetSavedTeamRoutes_DeviceZone%s_Expect_UniqueMembershipEffectiveLocalMinuteAndGermanIdentityOrder',
    (timeZone) => {
      // Arrange
      vi.stubEnv('TZ', timeZone);
      try {
        const visits = [
          ['later-date', 'Aaron', new Date(2026, 11, 8, 1), null],
          ['z-name', 'Zoe', new Date(2026, 11, 7, 18, 0, 0), null],
          ['b-tie', 'Änne', new Date(2026, 11, 7, 18, 0, 1), null],
          ['a-tie', 'Anne', new Date(2026, 11, 7, 18, 0, 59, 999), null],
          ['earlier-minute', 'Zoe', new Date(2026, 11, 7, 17, 59, 59), null],
          ['override-first', 'Zoe', new Date(2026, 11, 9, 20), new Date(2026, 11, 6, 23, 59)],
        ] as const;
        const bookings = visits.map(([documentId, firstName, start, override]) => {
          const booking = assignedBooking(false, override?.toISOString() ?? null);
          return {
            ...booking,
            documentId,
            contact_person: { first_name: firstName, last_name: 'Family', email: 'a@example.test' },
            time_slots: [],
            confirmation: {
              ...booking.confirmation!,
              assigned_time_slot: { ...slot, start: start.toISOString() },
              assigned_team: team,
            },
          };
        });
        const unassigned = assignedBooking(false, null);
        const secondTeamVisit = {
          ...assignedBooking(false, null),
          documentId: 'second-team',
          confirmation: { ...assignedBooking(false, null).confirmation!, assigned_team: otherTeam },
        };
        const input = [unassigned, ...bookings, secondTeamVisit, bookings[0]];
        const before = structuredClone(input);

        // Act
        const routes = getSavedTeamRoutes(input);

        // Assert
        expect([...routes.keys()].sort()).toEqual([team.documentId, otherTeam.documentId]);
        expect(routes.get(team.documentId)?.map((booking) => booking.documentId)).toEqual([
          'override-first',
          'earlier-minute',
          'a-tie',
          'b-tie',
          'z-name',
          'later-date',
        ]);
        expect(routes.get(otherTeam.documentId)).toEqual([secondTeamVisit]);
        expect(input).toEqual(before);
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it('GetSavedTeamRoutes_DaylightSavingFold_Expect_LocalMinuteNameTieRatherThanInstantOrder', () => {
    // Arrange
    vi.stubEnv('TZ', 'Europe/Berlin');
    try {
      const bookings = [
        ['early-instant', 'Zoe', '2026-10-25T00:30:00.000Z'],
        ['late-instant', 'Anne', '2026-10-25T01:30:59.999Z'],
      ].map(([documentId, firstName, override]) => {
        const booking = assignedBooking(false, override);
        return {
          ...booking,
          documentId,
          contact_person: { first_name: firstName, last_name: 'Family', email: 'a@example.test' },
          confirmation: { ...booking.confirmation!, assigned_team: team },
        };
      });

      // Act
      const routes = getSavedTeamRoutes(bookings);

      // Assert
      expect(routes.get(team.documentId)?.map((booking) => booking.documentId)).toEqual([
        'late-instant',
        'early-instant',
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([
    [team, custom, true],
    [team, composed, false],
    [team, null, true],
    [{ ...team, date: '2026-12-06' }, null, false],
    [null, custom, false],
  ] as const)(
    'TeamDayWarning_Team%jOverride%s_Expect_OnlyCurrentCandidateTeamMismatch%s',
    (assignedTeam, override, mismatch) => {
      // Arrange
      const booking = assignedBooking(false, composed);
      booking.confirmation!.assigned_team = assignedTeam;
      const patch = { assigned_time_slot_overwrite: override };
      const before = structuredClone(booking);
      // Act
      const candidate = planningCandidate(booking, patch, [], []);
      const warning = teamDayWarning(candidate);
      // Assert
      if (mismatch) {
        expect(warning).toContain('Teamtag 07.12.2026 (North)');
        expect(warning).toContain('Die Teamzugehörigkeit bleibt erhalten');
        expect(planningDayWarning(booking, candidate)).toBe(warning);
      } else expect(warning).toBeNull();
      expect(candidate.confirmation?.assigned_team).toEqual(assignedTeam);
      expect(candidate.confirmation?.assigned_time_slot).toEqual(slot);
      expect(candidate.confirmation?.assigned_time_slot_overwrite).toBe(override);
      expect(booking).toEqual(before);
    },
  );

  it.each([
    [false, null],
    [false, custom],
    [true, null],
    [true, custom],
  ] as const)(
    'PlanningCandidate_TeamRemovalSent%sOverride%s_Expect_ConditionalCleanupWithoutChangingIntentOrSlot',
    (sent, override) => {
      // Arrange
      const booking = assignedBooking(sent, override);
      booking.confirmation!.assigned_team = team;
      const patch: AssignmentPatch = { assigned_team: null };
      // Act
      const candidate = planningCandidate(booking, patch, [slot], [team]);
      // Assert
      expect(candidate.confirmation).toMatchObject({
        assigned_time_slot: slot,
        assigned_team: null,
        assigned_time_slot_overwrite: sent ? override : null,
        confirmation_sent: sent,
      });
      expect(hasFamilyVisiblePlanningChange(booking, patch)).toBe(!sent && override !== null);
      const warning = planningDayWarning(booking, candidate, slot);
      if (!sent && override !== null) expect(warning).toContain('anderen Tag');
      else expect(warning).toBeNull();
      expect(patch).toEqual({ assigned_team: null });
      expect(booking.confirmation!.assigned_time_slot_overwrite).toBe(override);
    },
  );

  it.each([
    [false, null],
    [false, custom],
    [true, null],
    [true, custom],
  ] as const)(
    'PlanningAssignmentPatch_Sent%sOverride%s_Expect_CurrentFlagTransitionAndOneAtomicIntent',
    (sent, override) => {
      // Arrange
      const booking = assignedBooking(sent, override);
      const before = structuredClone(booking);
      // Act
      const patch = planningAssignmentPatch(booking, nextSlot, team);
      // Assert
      expect(patch).toEqual({
        assigned_time_slot: nextSlot.documentId,
        assigned_team: team.documentId,
        ...(!sent || override === null
          ? { assigned_time_slot_overwrite: sent ? slot.start : composed }
          : {}),
      });
      expect(booking).toEqual(before);
    },
  );

  it.each([
    ['first assignment', false, false, null],
    ['sent appointment already on team day', true, false, composed],
    ['same team from another row', false, true, composed],
  ] as const)(
    'PlanningDayWarning_CrossDay%s_Expect_SourceSlotApprovalEvenWithoutAppointmentDayChange',
    (_, sent, sameTeam, override) => {
      // Arrange
      const booking = assignedBooking(sent, override);
      if (sameTeam) booking.confirmation!.assigned_team = team;
      if (!sent && !sameTeam) booking.confirmation = undefined;
      const patch = planningAssignmentPatch(booking, nextSlot, team);
      const candidate = planningCandidate(booking, patch, [slot, nextSlot], [team]);
      const before = structuredClone(booking);

      // Act
      const warning = planningDayWarning(booking, candidate, nextSlot);

      // Assert
      expect(warning).toContain('Team North gehört zum Teamtag 07.12.2026');
      expect(warning).toContain('nicht zum Tag des gewählten Zeitslots');
      expect(teamDayWarning(candidate)).toBeNull();
      expect(booking).toEqual(before);
    },
  );

  it.each([
    'clock-only',
    'source-null chooser',
    'team removal',
    'non-team selection',
    'same-day team selection',
  ] as const)(
    'PlanningDayWarning_%s_Expect_NoSourceSlotTeamApprovalForUnchangedAppointmentDay',
    (operation) => {
      // Arrange
      const booking = assignedBooking(true, composed);
      booking.confirmation!.assigned_team = team;
      const targetSlot =
        operation === 'same-day team selection' ? { ...nextSlot, start: composed } : nextSlot;
      const patch: AssignmentPatch =
        operation === 'clock-only'
          ? { assigned_time_slot_overwrite: new Date(2026, 11, 7, 20).toISOString() }
          : operation === 'team removal'
            ? { assigned_team: null }
            : { assigned_time_slot: targetSlot.documentId };
      if (operation === 'non-team selection') booking.confirmation!.assigned_team = null;
      const candidate = planningCandidate(booking, patch, [slot, targetSlot], [team]);
      const sourceSlot =
        operation === 'clock-only' || operation === 'source-null chooser' ? undefined : targetSlot;

      // Act
      const warning = planningDayWarning(booking, candidate, sourceSlot);

      // Assert
      expect(warning).toBeNull();
      expect(candidate.confirmation?.assigned_time_slot?.documentId).toBe(
        operation === 'clock-only' || operation === 'team removal'
          ? slot.documentId
          : nextSlot.documentId,
      );
    },
  );

  it.each([false, true])(
    'PlanningAssignmentPatch_UnchangedRelationsSent%s_Expect_NoCustomTimeReset',
    (sent) => {
      // Arrange
      const booking = assignedBooking(sent, custom);
      booking.confirmation!.assigned_team = team;
      // Act
      const patch = planningAssignmentPatch(booking, slot, team);
      // Assert
      expect(patch).toEqual({});
      expect(booking.confirmation!.assigned_time_slot_overwrite).toBe(custom);
    },
  );

  it.each([false, true])(
    'PlanningAssignmentPatch_SameCalendarTeamSwitchSent%s_Expect_ComposedOverrideIncludedOnlyWhenCleanupWouldLoseIt',
    (sent) => {
      // Arrange
      const booking = assignedBooking(sent, composed);
      booking.confirmation!.assigned_time_slot = nextSlot;
      booking.confirmation!.assigned_team = team;
      // Act
      const patch = planningAssignmentPatch(booking, nextSlot, otherTeam);
      // Assert
      expect(patch).toEqual({
        assigned_team: otherTeam.documentId,
        ...(!sent ? { assigned_time_slot_overwrite: composed } : {}),
      });
      expect(hasFamilyVisiblePlanningChange(booking, patch)).toBe(false);
    },
  );

  it('PlanningAssignmentPatch_UnsentWithoutTeam_Expect_NewSlotDateAndClearedCustomTime', () => {
    // Arrange
    const booking = assignedBooking(false, custom);
    const differentDay = { ...nextSlot, start: new Date(2026, 11, 9, 19).toISOString() };
    // Act
    const patch = planningAssignmentPatch(booking, differentDay, null);
    const candidate = planningCandidate(booking, patch, [differentDay], []);
    // Assert
    expect(patch).toEqual({
      assigned_time_slot: nextSlot.documentId,
      assigned_time_slot_overwrite: null,
    });
    expect(candidate.confirmation?.assigned_time_slot).toEqual(differentDay);
    expect(planningDayWarning(booking, candidate)).toContain('anderen Tag');
  });

  it('PlanningAssignmentPatch_SentSlotWithSameInstant_Expect_NoOverrideRepresentationChange', () => {
    // Arrange
    const booking = assignedBooking(true, null);
    const sameInstant = { ...slot, documentId: 'slot-same-instant' };
    // Act
    const patch = planningAssignmentPatch(booking, sameInstant, null);
    // Assert
    expect(patch).toEqual({ assigned_time_slot: sameInstant.documentId });
    expect(hasFamilyVisiblePlanningChange(booking, patch)).toBe(true);
  });

  it('PlanningAssignmentPatch_SentSlotWithDifferentInstant_Expect_ExplicitPriorInstantAndNoTeamOrFlagField', () => {
    // Arrange
    const booking = assignedBooking(true, null);
    const before = structuredClone(booking);

    // Act
    const patch = planningAssignmentPatch(booking, nextSlot, null);
    const candidate = planningCandidate(booking, patch, [slot, nextSlot], []);

    // Assert
    expect(patch).toEqual({
      assigned_time_slot: nextSlot.documentId,
      assigned_time_slot_overwrite: slot.start,
    });
    expect(candidate.confirmation).toMatchObject({
      assigned_time_slot: nextSlot,
      assigned_time_slot_overwrite: slot.start,
      confirmation_sent: true,
    });
    expect(hasFamilyVisiblePlanningChange(booking, patch)).toBe(true);
    expect(booking).toEqual(before);
  });

  it('PlanningAssignmentPatch_SentInvalidAppointment_Expect_NoComposableIntent', () => {
    // Arrange
    const booking = assignedBooking(true, 'Invalid stored appointment');
    // Act
    const compose = (): AssignmentPatch => planningAssignmentPatch(booking, nextSlot, team);
    // Assert
    expect(compose).toThrow('Provide a valid saved appointment.');
    expect(booking.confirmation?.assigned_time_slot).toEqual(slot);
  });

  it.each([null, team])(
    'PlanningAssignmentPatch_SentWithoutAppointmentTeam%j_Expect_NewSlotCompositionWithoutMutatingSentFlag',
    (selectedTeam) => {
      // Arrange
      const booking = assignedBooking(true, null);
      booking.confirmation!.assigned_time_slot = null;
      const before = structuredClone(booking);

      // Act
      const patch = planningAssignmentPatch(booking, nextSlot, selectedTeam);
      const candidate = planningCandidate(booking, patch, [nextSlot], [team]);

      // Assert
      expect(patch).toEqual({
        assigned_time_slot: nextSlot.documentId,
        ...(selectedTeam
          ? { assigned_team: team.documentId, assigned_time_slot_overwrite: composed }
          : {}),
      });
      expect(candidate.confirmation).toMatchObject({
        assigned_time_slot: nextSlot,
        assigned_team: selectedTeam,
        assigned_time_slot_overwrite: selectedTeam ? composed : null,
        confirmation_sent: true,
      });
      expect(hasFamilyVisiblePlanningChange(booking, patch)).toBe(true);
      expect(booking).toEqual(before);
    },
  );

  it('PlanningTimeOverride_OriginalClockOnTeamDay_Expect_RetainedEffectiveDateAndVisibleMismatchOnSlotReset', () => {
    // Arrange
    const booking = assignedBooking(false, new Date(2026, 11, 7, 20).toISOString());
    booking.confirmation!.assigned_team = team;
    // Act
    const override = planningTimeOverride(booking, '18:00', null);
    const candidate = planningCandidate(
      booking,
      { assigned_time_slot_overwrite: null },
      [slot],
      [team],
    );
    // Assert
    expect(override).toBe(new Date(2026, 11, 7, 18).toISOString());
    expect(planningDayWarning(booking, candidate)).toContain('Teamtag 07.12.2026');
    expect(candidate.confirmation?.assigned_team).toEqual(team);
    expect(candidate.confirmation?.assigned_time_slot).toEqual(slot);
  });

  const subMinuteSlotStart = '2026-12-06T17:00:42.250Z';
  const subMinuteSlotDate = new Date(subMinuteSlotStart);

  it.each([
    ['NoOverrideAndNewClock', '2026-12-06T17:00:00Z', null, { hour_h: 20, minute_min: 15 }],
    [
      'NextDayOverrideAndOriginalClock',
      subMinuteSlotStart,
      '2026-12-07T18:23:14.125Z',
      { hour_h: subMinuteSlotDate.getHours(), minute_min: subMinuteSlotDate.getMinutes() },
    ],
  ] as const)(
    'PlanningTimeOverride_%s_Expect_EffectiveLocalDateAndEditedMinutePrecision',
    (_, originalStart, savedOverride, { hour_h, minute_min }) => {
      // Arrange
      const booking = assignedBooking(false, savedOverride);
      booking.confirmation!.assigned_time_slot = {
        ...slot,
        start: originalStart,
        end: '2026-12-06T17:30:00Z',
      };
      const effective = new Date(savedOverride ?? originalStart);
      const clockTime = [hour_h, minute_min].map((part) => String(part).padStart(2, '0')).join(':');

      // Act
      const override = planningTimeOverride(booking, clockTime, null);

      // Assert
      const edited = new Date(override!);
      expect([edited.getFullYear(), edited.getMonth(), edited.getDate()]).toEqual([
        effective.getFullYear(),
        effective.getMonth(),
        effective.getDate(),
      ]);
      expect(edited.getHours()).toBe(hour_h);
      expect(edited.getMinutes()).toBe(minute_min);
      expect(edited.getSeconds()).toBe(0);
      expect(edited.getMilliseconds()).toBe(0);
      expect(override).toBe(edited.toISOString());
    },
  );
});
