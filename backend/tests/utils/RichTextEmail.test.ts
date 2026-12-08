import { describe, expect, it } from "vitest";
import {
  hasRichTextContent,
  renderRichTextEmail,
  richContent,
  type EmailParameters,
} from "@/utils/RichTextEmail";

function renderEmail(
  overrides: Partial<Parameters<typeof renderRichTextEmail>[0]> = {}
): ReturnType<typeof renderRichTextEmail> {
  return renderRichTextEmail({
    subjectTemplate: "Hello {{name}}",
    bodyTemplate: [
      {
        type: "paragraph",
        children: [{ text: "{{subject}} {{name}} {{button}}" }],
      },
    ],
    parameters: { name: "Alex" },
    bookingUrl: "https://example.com/?id=booking-1",
    buttonLabel: "Open booking",
    css: ".text-calypso { color: blue; }",
    ...overrides,
  });
}

describe("RichTextEmail", () => {
  it("renderRichTextEmail_ScalarValuesAndLiteralMarkup_Expect_EscapingAtHtmlBoundary", () => {
    // Arrange
    const payload = "<img src=\"x\" onerror='alert(1)'> & {{name}}";
    // Act
    const result = renderEmail({
      parameters: { name: payload },
      bodyTemplate: [
        {
          type: "paragraph",
          children: [
            {
              text: "<script>literal</script> {{name}}\r\nsecond\rthird\nlast",
              bold: true,
            },
          ],
        },
      ],
    });
    // Assert
    expect(result.subject).toBe(`Hello ${payload}`);
    expect(result.html).toContain(
      "<title>Hello &lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt; &amp; {{name}}</title>"
    );
    expect(result.html).toContain("&lt;script&gt;literal&lt;/script&gt;");
    expect(result.html).toContain("<br />second<br />third<br />last");
    expect(result.html).toContain(
      '<strong class="font-bold">&lt;script&gt;literal&lt;/script&gt; &lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt; &amp; {{name}}<br />second<br />third<br />last</strong>'
    );
    expect(result.html).not.toMatch(/<img|<script/);
    expect(result.text).toContain(`${payload}\r\nsecond\rthird\nlast`);
    expect(result.text).toContain(
      `**<script>literal</script> ${payload}\r\nsecond\rthird\nlast**`
    );
    expect(result.text).not.toContain("<br");
  });

  it("renderRichTextEmail_StructuredPlaceholders_Expect_SafeBlocksAndIndependentText", () => {
    // Arrange
    const summary = richContent([
      { type: "heading", level: 3, children: [{ text: "Children" }] },
      {
        type: "list",
        format: "unordered",
        children: [
          {
            type: "list-item",
            children: [
              {
                text: "<script>Anna</script>",
                underline: true,
                strikethrough: true,
              },
            ],
          },
        ],
      },
    ]);
    const bodyTemplate = [
      {
        type: "paragraph",
        children: [
          {
            text: "Before {{summary}} after {{missing}} {{button('Custom <label>')}}",
          },
        ],
      },
    ];
    // Act
    const result = renderEmail({
      bodyTemplate,
      parameters: { summary },
      subjectTemplate: "{{summary}}",
    });
    // Assert
    expect(result.html).toContain(
      '<h3 class="text-2xl font-bold mb-2 text-calypso">Children</h3>'
    );
    expect(result.html).toContain(
      '<ul class="mb-4 ml-4 list-inside marker:text-calypso  list-disc">'
    );
    expect(result.html).toContain("&lt;script&gt;Anna&lt;/script&gt;");
    expect(result.html).toContain("Custom &lt;label&gt;");
    expect(result.html).not.toMatch(/<p[^>]*>[^<]*<(ul|h3|div)/);
    expect(result.text).toContain("### Children");
    expect(result.text).toContain("- ~~<script>Anna</script>~~");
    expect(result.text).toContain(
      "[Custom <label>](https://example.com/?id=booking-1)"
    );
    expect(result.text).not.toMatch(/<(ul|li|u|s|div|a)\b/);
    expect(result.subject).not.toContain("<ul");
    const bodyHtml = result.html.slice(result.html.indexOf("<body"));
    for (const output of [bodyHtml, result.text]) {
      expect(output).toMatch(
        /Before[\s\S]*Children[\s\S]*Anna[\s\S]* after[\s\S]*Custom/
      );
    }
    expect(bodyTemplate[0].children[0].text).toContain("{{summary}}");
  });

  it("renderRichTextEmail_JsonObjects_Expect_NoStructuredTrustOrMarkupEscapeHatch", () => {
    // Arrange
    const forged = JSON.parse(
      JSON.stringify(richContent([{ text: "forged" }]))
    );
    // Act
    const result = renderEmail({
      parameters: { name: forged },
      bodyTemplate: [
        null,
        {
          type: "paragraph",
          children: [{ text: "{{name}} <b>literal</b>", rawHTML: true }],
        },
      ],
    });
    // Assert
    expect(result.subject).toBe("Hello ");
    expect(result.html).toContain("&lt;b&gt;literal&lt;/b&gt;");
    expect(result.html).not.toContain("forged");
    expect(result.html).not.toContain("<b>");
  });

  it("renderRichTextEmail_LinksAndTemplateMetadata_Expect_OnlyTextAndUrlSubstitution", () => {
    // Arrange
    const bodyTemplate = [
      { type: "heading", level: "{{level}}", children: [{ text: "Heading" }] },
      {
        type: "{{type}}",
        children: [
          { type: "link", url: "{{url}}", children: [{ text: "Read" }] },
        ],
      },
      { type: "paragraph" },
    ];
    // Act
    const result = renderEmail({
      bodyTemplate,
      parameters: {
        level: "2",
        type: "script",
        url: 'https://example.com/?a="&b=2',
      },
    });
    // Assert
    expect(result.html).toContain("<h1 ");
    expect(result.html).not.toContain("<h2 ");
    expect(result.html).not.toContain("<script");
    expect(result.html).toContain(
      'href="https://example.com/?a=&quot;&amp;b=2"'
    );
    expect(result.text).toContain('[Read](https://example.com/?a="&b=2)');
  });

  it.each(["", "javascript:alert(1)"])(
    "renderRichTextEmail_InvalidBookingUrl_%s_Expect_DisabledLinks",
    (bookingUrl) => {
      // Arrange
      const overrides = { bookingUrl };
      // Act
      const result = renderEmail(overrides);
      // Assert
      expect(result.html).toContain("Open booking");
      expect(result.html).not.toContain("<a ");
      expect(result.text).toContain("Open booking");
      expect(result.text).not.toContain("](");
    }
  );

  it("renderRichTextEmail_EmptyTemplate_Expect_EmptyTextAndStyledWrapper", () => {
    // Arrange
    const overrides = { bodyTemplate: undefined };
    // Act
    const result = renderEmail(overrides);
    // Assert
    expect(result.text).toBe("");
    expect(result.html).toContain("KjG Nikolaus Buchung");
    expect(result.html).toContain(
      "<style>.text-calypso { color: blue; }</style>"
    );
  });

  it.each([
    [
      "unbound names with quoted arguments",
      "{{missing('label')}} {{other}}",
      {},
    ],
    ["empty string", "{{hint}}", { hint: "" }],
    ["whitespace string", "{{hint}}", { hint: " \r\n\t" }],
    ["empty structured value", "{{hint}}", { hint: richContent([]) }],
    [
      "blank structured paragraph",
      "{{hint}}",
      {
        hint: richContent([
          { type: "paragraph", children: [{ text: " \n", bold: true }] },
        ]),
      },
    ],
  ] satisfies [string, string, EmailParameters][])(
    "renderRichTextEmail_BlankPlaceholderParagraph_%s_Expect_OmittedInBothBodies",
    (_description, placeholder, parameters) => {
      // Arrange
      const bodyTemplate = [
        { type: "paragraph", children: [{ text: "Before" }] },
        {
          type: "paragraph",
          children: [
            { text: "\t ", italic: true },
            { text: placeholder, bold: true },
            { text: "\n " },
          ],
        },
        { type: "paragraph", children: [{ text: "After" }] },
      ];
      // Act
      const result = renderEmail({ bodyTemplate, parameters });
      // Assert
      expect(result.html.match(/<p class="mb-4">[\s\S]*?<\/p>/g)).toEqual([
        '<p class="mb-4">Before</p>',
        '<p class="mb-4">After</p>',
      ]);
      expect(result.text).toBe("\r\nBefore\r\n\r\nAfter\r\n");
    }
  );

  it("renderRichTextEmail_AuthoredBlankParagraphs_Expect_PreservedParagraphBreaks", () => {
    // Arrange
    const bodyTemplate = [
      { type: "paragraph" },
      { type: "paragraph", children: [{ text: "\t " }] },
    ];
    // Act
    const result = renderEmail({ bodyTemplate });
    // Assert
    expect(result.html).toContain(
      '<p class="mb-4"></p><p class="mb-4">\t </p>'
    );
    expect(result.text).toBe("\r\n\r\n\r\n\t \r\n");
  });

  it("renderRichTextEmail_NonblankParagraphs_Expect_MalformedSyntaxAndReplacementDataStayLiteral", () => {
    // Arrange
    const bodyTemplate = [
      {
        type: "paragraph",
        children: [{ text: " {{missing}} {{ hint }} " }],
      },
      {
        type: "paragraph",
        children: [{ text: " {{hint}} " }],
      },
    ];
    // Act
    const result = renderEmail({
      bodyTemplate,
      parameters: { hint: "{{missing}}" },
    });
    // Assert
    expect(result.html).toContain('<p class="mb-4">  {{ hint }} </p>');
    expect(result.html).toContain('<p class="mb-4"> {{missing}} </p>');
    expect(result.text).toBe("\r\n  {{ hint }} \r\n\r\n {{missing}} \r\n");
  });

  it("renderRichTextEmail_ParagraphsWithBlankTextAndStructure_Expect_LinksButtonsAndListItemsPreserved", () => {
    // Arrange
    const bodyTemplate = [
      {
        type: "paragraph",
        children: [
          {
            type: "link",
            url: "{{booking_url}}",
            children: [{ text: "{{missing}}" }],
          },
        ],
      },
      { type: "paragraph", children: [{ text: "{{button(' ')}}" }] },
      { type: "paragraph", children: [{ text: "{{list}}" }] },
    ];
    const list = richContent([
      { type: "list", children: [{ type: "list-item", children: [] }] },
    ]);
    // Act
    const result = renderEmail({ bodyTemplate, parameters: { list } });
    // Assert
    expect(result.html).toContain('<p class="mb-4"><a href=');
    expect(result.html).toContain('<div class="mt-6"><a href=');
    expect(result.html).toContain('<li class="mb-1"></li>');
    expect(result.text).toContain("[](https://example.com/?id=booking-1)");
    expect(result.text).toContain("[ ](https://example.com/?id=booking-1)");
    expect(result.text).toContain("- \r\n");
  });

  it.each([
    [null, false],
    [undefined, false],
    ["text", false],
    [[], false],
    [[{ type: "paragraph", children: [{ text: " \r\n " }] }], false],
    [[{ type: "paragraph" }], false],
    [{ children: "bad" }, false],
    [[{ text: 1 }], false],
    [[{ text: " value " }], true],
    [
      [
        {
          type: "list",
          children: [{ type: "list-item", children: [{ text: "nested" }] }],
        },
      ],
      true,
    ],
  ])("hasRichTextContent_Value_%j_Expect_%s", (value, expected) => {
    // Arrange
    const blocks = value;
    // Act
    const result = hasRichTextContent(blocks);
    // Assert
    expect(result).toBe(expected);
  });
});
