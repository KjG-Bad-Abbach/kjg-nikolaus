import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import * as installedEmail from '@kjg/booking-completion/email';
import { getSafeRichTextUrl } from './richText';

const canonicalEmail = createRequire(import.meta.url)(
  '../../../../shared/booking-completion/email.js',
) as typeof installedEmail;

const emailPolicies = [
  ['canonical shared source', canonicalEmail],
  ['installed package through frontend helper', { ...installedEmail, getSafeRichTextUrl }],
] as const;

describe.each(emailPolicies)('email policies (%s)', (_, policy) => {
  it.each([
    [undefined, undefined],
    [null, undefined],
    [12, undefined],
    ['', undefined],
    [' \t\n ', undefined],
    ['javascript:alert(1)', undefined],
    ['java\nscript:alert(1)', undefined],
    ['data:text/html,<script>alert(1)</script>', undefined],
    ['vbscript:msgbox(1)', undefined],
    ['file:///etc/passwd', undefined],
    ['https://[invalid', undefined],
    ['https://example.com/?x="&y=\'', 'https://example.com/?x="&y=\''],
    ['http://example.com', 'http://example.com'],
    [' HtTpS://example.com/path ', 'HtTpS://example.com/path'],
    ['mailto:mail@example.com', 'mailto:mail@example.com'],
    ['tel:+49123', 'tel:+49123'],
    ['/relative', '/relative'],
    ['./path', './path'],
    ['../path', '../path'],
    ['?query=value', '?query=value'],
    ['#anchor', '#anchor'],
    ['//example.com/path', '//example.com/path'],
  ])('getSafeRichTextUrl_Value_%j_Expect_%j', (value, expected) => {
    // Arrange
    const url = value;
    // Act
    const result = policy.getSafeRichTextUrl(url);
    // Assert
    expect(result).toBe(expected);
  });

  it.each([
    [null, false],
    ['plain text is not rich-text blocks', false],
    [[], false],
    [[{ type: 'paragraph', children: [{ text: ' \r\n ' }] }], false],
    [[{ type: 'paragraph' }], false],
    [{ children: 'not blocks' }, false],
    [[{ text: 1 }], false],
    [[{ text: ' value ' }], true],
    [[{ text: '\u00AD' }], true],
    [[{ type: 'image', image: { url: '/uploads/custom.png' }, children: [{ text: '' }] }], false],
    [[{ type: 'list', children: [{ type: 'list-item', children: [{ text: 'nested' }] }] }], true],
  ])('hasRichTextContent_Value_%j_Expect_%s', (value, expected) => {
    // Arrange
    const blocks = value;
    // Act
    const result = policy.hasRichTextContent(blocks);
    // Assert
    expect(result).toBe(expected);
  });

  it.each([
    { subject: undefined, body: [{ text: 'Body' }], missing: true },
    { subject: null, body: [{ text: 'Body' }], missing: true },
    { subject: ' \u00AD ', body: [{ text: 'Body' }], missing: true },
    { subject: 'Subject', body: undefined, missing: true },
    { subject: 'Subject', body: [], missing: true },
    { subject: 'Subject', body: 'not rich text', missing: true },
    { subject: 'Subject', body: [{ children: [{ text: ' \n ' }] }], missing: true },
    { subject: 'Subject', body: [{ children: [{ text: 'Body' }] }], missing: false },
    {
      subject: ' Subject ',
      body: [{ type: 'image', image: { url: ' /uploads/custom.png ' }, children: [{ text: '' }] }],
      missing: false,
    },
    {
      subject: 'Subject',
      body: [{ type: 'image', image: { url: ' \t\n ' }, children: [{ text: '' }] }],
      missing: true,
    },
    { subject: 'Subject', body: [{ type: 'image', image: {} }], missing: true },
    {
      subject: 'Subject',
      body: [{ type: 'unknown', image: { url: '/custom.png' } }],
      missing: true,
    },
  ])(
    'hasMissingConfirmationTemplates_Subject_$subject_Body_$body_Expect_$missing',
    ({ subject, body, missing }) => {
      // Arrange
      const config = {
        confirmation_email_subject_template: subject,
        confirmation_email_body_template: body,
      };
      // Act
      const result = policy.hasMissingConfirmationTemplates(config);
      // Assert
      expect(result).toBe(missing);
    },
  );
});
