import { describe, expect, it } from 'vitest';
import { isolateEmailHtml } from './isolateEmailHtml';

describe('isolateEmailHtml', () => {
  it('IsolateEmailHtml_CanonicalWrapper_Expect_PolicyBeforeUntrustedContentAndUnchangedFormatting', () => {
    // Arrange
    const html =
      '\n <!doctype html>\n <html lang="de">\n <head><style>p{color:red}</style></head><body><p><strong>Visit</strong></p></body></html>';
    // Act
    const isolated = isolateEmailHtml(html);
    // Assert
    expect(isolated).toContain('<head><meta http-equiv="Content-Security-Policy"');
    expect(isolated).toContain(
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    );
    expect(isolated.endsWith(html.slice(html.indexOf('<head>') + '<head>'.length))).toBe(true);
  });

  it.each([
    '',
    '<p>Fragment</p>',
    '<img src="/trap"><!doctype html><html lang="de"><head></head></html>',
    '<!doctype html><html lang="de"><script>active()</script><head></head></html>',
    '<!doctype html><html lang="de" onload="active()"><head></head></html>',
    '<!doctype html><html lang="de"><head data-extra="unexpected"></head></html>',
    '\u00a0<!doctype html><html lang="de"><head></head></html>',
  ])('IsolateEmailHtml_UnsupportedPrelude%s_Expect_ClosedFailure', (html) => {
    // Arrange / Act / Assert
    expect(() => isolateEmailHtml(html)).toThrow(
      'Die E-Mail-Vorschau konnte nicht sicher dargestellt werden.',
    );
  });
});
