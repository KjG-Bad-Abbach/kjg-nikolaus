import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import * as installedBookingLink from '@kjg/booking-completion/booking-link';

const canonicalBookingLink = createRequire(import.meta.url)(
  '../../../../shared/booking-completion/booking-link.js',
) as typeof installedBookingLink;

describe.each([
  ['installed package', installedBookingLink],
  ['canonical shared source', canonicalBookingLink],
])('booking links (%s)', (_, { normalizePublicHttpUrl, buildBookingUrl }) => {
  it.each([
    [' https://booking.example.org/visits/ ', 'https://booking.example.org/visits/'],
    [
      ' https://EXAMPLE.com/visits/?locale=de#guide// ',
      'https://EXAMPLE.com/visits/?locale=de#guide//',
    ],
  ])(
    'normalizePublicHttpUrl_AcceptedBase_%j_Expect_TrimmedOriginalSpelling',
    (baseUrl, expected) => {
      // Arrange
      const configuredBase = baseUrl;

      // Act
      const normalized = normalizePublicHttpUrl(configuredBase);

      // Assert
      expect(normalized).toBe(expected);
    },
  );

  it.each([
    undefined,
    null,
    '',
    '   ',
    '/relative',
    'https://',
    'not-a-url',
    'ftp://example.org',
    'https://user@example.org',
    'https://:password@example.org',
  ])('BookingLink_UnusableBase_%j_Expect_Null', (baseUrl) => {
    // Arrange
    const bookingId = 'booking-document';

    // Act
    const normalized = normalizePublicHttpUrl(baseUrl);
    const link = buildBookingUrl(baseUrl, bookingId);

    // Assert
    expect(normalized).toBeNull();
    expect(link).toBeNull();
  });

  it.each([
    ['https://example.com///', 'a&"/?', 'https://example.com/?id=a%26%22%2F%3F'],
    [' http://example.com ', 'id', 'http://example.com/?id=id'],
    ['https://example.com/visits/', 'a #=%ä', 'https://example.com/visits/?id=a%20%23%3D%25%C3%A4'],
  ])('buildBookingUrl_Base_%j_Expect_NormalizedUrlAndEncodedId', (baseUrl, bookingId, expected) => {
    // Arrange
    const configuredBase = baseUrl;

    // Act
    const link = buildBookingUrl(configuredBase, bookingId);

    // Assert
    expect(link).toBe(expected);
    expect(new URL(link!).searchParams.get('id')).toBe(bookingId);
  });

  it('buildBookingUrl_BaseWithQueryAndFragment_Expect_ExistingStringAppendBehavior', () => {
    // Arrange
    const baseUrl = ' https://EXAMPLE.com/visits/?locale=de#guide// ';
    const bookingId = 'a%2Fb';

    // Act
    const link = buildBookingUrl(baseUrl, bookingId);

    // Assert
    expect(link).toBe('https://EXAMPLE.com/visits/?locale=de#guide/?id=a%252Fb');
  });
});
