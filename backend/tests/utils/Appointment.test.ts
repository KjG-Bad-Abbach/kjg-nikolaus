import { describe, expect, it } from 'vitest';
import {
  formatAppointmentTimestamp,
  isAppointmentTimestamp,
  normalizeAppointmentTimestamp,
  resolveAppointmentPatch,
} from '@kjg/booking-completion/appointment';

describe('Shared appointment timestamps', () => {
  const appointment = '2026-12-06T18:30:00.000Z';

  it.each([
    ['only slot cleared', { assigned_time_slot: null }, { assigned_time_slot: null }],
    [
      'both sources of appointment cleared',
      { assigned_time_slot: null, assigned_time_slot_overwrite: null },
      { assigned_time_slot: null, assigned_time_slot_overwrite: null, assigned_team: null },
    ],
    [
      'all allocation fields explicitly cleared',
      { assigned_time_slot: null, assigned_team: null, assigned_time_slot_overwrite: null },
      { assigned_time_slot: null, assigned_team: null, assigned_time_slot_overwrite: null },
    ],
  ])('ResolveAppointmentPatch_%s_Expect_OnlyRequiredClears', (_, patch, expected) => {
    // Arrange
    const original = structuredClone(patch);
    // Act
    const resolved = resolveAppointmentPatch(patch);
    // Assert
    expect(resolved).toStrictEqual(expected);
    expect(patch).toStrictEqual(original);
  });

  it.each([
    { assigned_time_slot: null, assigned_team: 'team' },
    { assigned_time_slot: null, assigned_team: 'team', assigned_time_slot_overwrite: null },
    { assigned_time_slot: null, assigned_time_slot_overwrite: appointment },
    { assigned_team: null, assigned_time_slot_overwrite: null },
    { assigned_team: null, assigned_time_slot_overwrite: appointment },
  ])(
    'ResolveAppointmentPatch_ExplicitFieldCombination_%j_Expect_PassThroughWithoutMutation',
    (patch) => {
      // Arrange
      const original = structuredClone(patch);
      // Act
      const resolved = resolveAppointmentPatch(patch);
      // Assert
      expect(resolved).toStrictEqual(original);
      expect(patch).toStrictEqual(original);
    }
  );

  it.each([
    ['2028-02-29T19:30:00.123+01:00', '2028-02-29T18:30:00.123Z'],
    ['2026-12-06T18:30:00Z', '2026-12-06T18:30:00.000Z'],
    ['2026-12-06T18:30:00.1Z', '2026-12-06T18:30:00.100Z'],
    ['2026-12-06T18:30:00.12Z', '2026-12-06T18:30:00.120Z'],
  ])('NormalizeAppointmentTimestamp_%s_Expect_CanonicalInstant', (value, expected) => {
    // Arrange / Act
    const timestamp = normalizeAppointmentTimestamp(value);
    // Assert
    expect(isAppointmentTimestamp(value)).toBe(true);
    expect(timestamp).toBe(expected);
  });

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
  ])('NormalizeAppointmentTimestamp_%j_Expect_RejectionWithoutTruncation', (value) => {
    // Arrange / Act
    const valid = isAppointmentTimestamp(value);
    // Assert
    expect(valid).toBe(false);
    expect(() => normalizeAppointmentTimestamp(value)).toThrow(/timestamp.*UTC offset.*null/);
  });

  it.each([
    ['Europe/Berlin', 'Sonntag 06.12.2026 um 00:30 Uhr'],
    ['Asia/Tokyo', 'Sonntag 06.12.2026 um 08:30 Uhr'],
    ['America/New_York', 'Samstag 05.12.2026 um 18:30 Uhr'],
  ])('FormatAppointmentTimestamp_%s_Expect_LocalizedInstant', (timeZone, expected) => {
    // Arrange
    const timestamp = '2026-12-05T23:30:00.000Z';
    // Act
    const formatted = formatAppointmentTimestamp(timestamp, timeZone);
    // Assert
    expect(formatted).toBe(expected);
    expect(formatted).not.toContain(timestamp);
  });

  it('AppointmentTimestamp_Null_Expect_ClearWithoutEpochFallback', () => {
    // Arrange
    const timestamp = null;
    // Act / Assert
    expect(normalizeAppointmentTimestamp(timestamp)).toBeNull();
    expect(formatAppointmentTimestamp(timestamp, 'Europe/Berlin')).toBe('');
  });
});
