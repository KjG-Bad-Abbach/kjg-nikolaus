import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import * as installedAppointment from '@kjg/booking-completion/appointment';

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
      {
        assigned_time_slot: null,
        assigned_time_slot_overwrite: null,
        additional_hint_text: 'Keep this hint',
      },
    ],
    [
      'explicit override clearing',
      { assigned_time_slot: null, assigned_time_slot_overwrite: null },
      { assigned_time_slot: null, assigned_time_slot_overwrite: null },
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

  it('ResolveAppointmentPatch_ClearSlotWithNonemptyOverride_Expect_RejectionWithoutMutatingInput', () => {
    // Arrange
    const patch = {
      assigned_time_slot: null,
      assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
    };
    const before = structuredClone(patch);
    // Act
    const resolve = (): unknown => appointment.resolveAppointmentPatch(patch);
    // Assert
    expect(resolve).toThrow(TypeError);
    expect(resolve).toThrow(
      'Cannot clear the assigned slot and set an appointment override together.',
    );
    expect(patch).toEqual(before);
  });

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
});
