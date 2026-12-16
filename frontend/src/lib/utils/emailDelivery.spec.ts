import { describe, expect, it } from 'vitest';
import { projectEmailSendResults, projectReconciledSentStatuses } from './emailDelivery';

const uncertain = {
  success: false,
  deliveryUncertain: true,
  error:
    'Die E-Mail-Zustellung konnte nicht bestätigt werden. Prüfe vor einem erneuten Versand den Versandstatus.',
};

describe('email delivery projection', () => {
  it.each([
    undefined,
    null,
    [],
    'lost',
    {},
    { a: null },
    { a: [] },
    { a: 'sent' },
    { a: {} },
    { a: { success: 'true' } },
    { a: { success: false, error: null } },
    { a: { success: false, deliveryUncertain: false } },
    { a: { success: false, deliveryUncertain: 'true' } },
    { a: { success: true, deliveryUncertain: true } },
  ])(
    'ProjectEmailSendResults_InvalidOrMissingOutcome%j_Expect_UncertainRequestedBooking',
    (outcomes) => {
      // Arrange
      const ids = ['a'];
      // Act
      const result = projectEmailSendResults(ids, outcomes);
      // Assert
      expect(result).toEqual({ a: uncertain });
    },
  );

  it.each([
    { success: true },
    { success: false },
    { success: false, error: '' },
    { success: false, error: 'Assign a slot first.' },
    {
      success: false,
      error: 'Email delivery could not be confirmed. Check sent status before retrying.',
      deliveryUncertain: true,
    },
    { success: false, error: 'Check sent status.', deliveryUncertain: true },
    { success: false, deliveryUncertain: true },
  ])('ProjectEmailSendResults_ValidOutcome%j_Expect_RequestedSupportedFieldsOnly', (outcome) => {
    // Arrange
    const outcomes = { a: { ...outcome, secret: 'unrelated' }, unrelated: { success: true } };
    // Act
    const result = projectEmailSendResults(['a', 'missing'], outcomes);
    // Assert
    expect(result).toEqual({ a: outcome, missing: uncertain });
  });

  it('ProjectEmailSendResults_PartialAndInheritedOutcomes_Expect_IndependentSuccessWithoutPrototypeClaims', () => {
    // Arrange
    const outcomes = Object.assign(Object.create({ inherited: { success: true } }), {
      a: { success: true },
      malformed: { success: false, error: 5 },
    });
    // Act
    const result = projectEmailSendResults(['a', 'malformed', 'inherited', '__proto__'], outcomes);
    // Assert
    expect(result).toEqual(
      Object.fromEntries([
        ['a', { success: true }],
        ['malformed', uncertain],
        ['inherited', uncertain],
        ['__proto__', uncertain],
      ]),
    );
    expect(projectEmailSendResults([], outcomes)).toEqual({});
  });
});

describe('reconciled sent status projection', () => {
  it.each([
    undefined,
    null,
    [],
    'lost',
    {},
    { a: null },
    { a: [] },
    { a: true },
    { a: {} },
    { a: { confirmationSent: 'true', confirmationDocumentId: 'confirmation-a' } },
    { a: { confirmationSent: true } },
    ...[true, false].flatMap((confirmationSent) =>
      [undefined, null, '', '  ', 42].map((confirmationDocumentId) => ({
        a: { confirmationSent, confirmationDocumentId },
      })),
    ),
  ])(
    'ProjectReconciledSentStatuses_InvalidOrMissingStatus%j_Expect_UnavailableWithoutClaimedDelivery',
    (value) => {
      // Arrange
      const bookingIds = ['a'];
      // Act
      const result = projectReconciledSentStatuses(bookingIds, value);
      // Assert
      expect(result).toEqual({});
    },
  );

  it.each([
    { confirmationSent: false },
    { confirmationSent: false, confirmationDocumentId: 'confirmation-a' },
    { confirmationSent: true, confirmationDocumentId: 'confirmation-a' },
  ])('ProjectReconciledSentStatuses_ValidStatus%j_Expect_RequestedMetadataOnly', (status) => {
    // Arrange
    const value = { a: { ...status, fullBooking: 'private' }, unrelated: status };
    // Act
    const result = projectReconciledSentStatuses(['a', 'missing'], value);
    // Assert
    expect(result).toEqual({ a: status });
  });

  it('ProjectReconciledSentStatuses_MixedAndInheritedEntries_Expect_PreserveOnlyIndependentRequestedMetadata', () => {
    // Arrange
    const status = { confirmationSent: true, confirmationDocumentId: 'confirmation-a' };
    const value = Object.assign(Object.create({ inherited: status }), {
      a: status,
      missingIdentity: { confirmationSent: true },
      noConfirmation: { confirmationSent: false },
    });
    // Act
    const result = projectReconciledSentStatuses(
      ['a', 'missingIdentity', 'noConfirmation', 'inherited', '__proto__'],
      value,
    );
    // Assert
    expect(result).toEqual({ a: status, noConfirmation: { confirmationSent: false } });
    expect(projectReconciledSentStatuses([], value)).toEqual({});
  });
});
