import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@strapi/strapi", () => ({
  factories: { createCoreService: (_uid, create) => create },
}));

import createService from "@/api/booking/services/booking";
import createConfigService from "@/api/config/services/config";
import defaults from "@/locales/de.json";
import { renderRichTextEmail } from "@/utils/RichTextEmail";

function getFailureDiagnostic(
  log: ReturnType<typeof vi.spyOn>
): Record<string, unknown> {
  expect(log.mock.calls).toEqual([
    ["verification_email_failed", expect.any(String)],
  ]);
  return JSON.parse(log.mock.calls[0][1]);
}

describe("sendVerificationEmail", () => {
  let config: any;
  let booking: any;
  let send: ReturnType<typeof vi.fn>;
  let service: any;
  let findFirst: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubEnv("EXTERNAL_FRONTEND_URL", "https://example.com///");
    config = {
      verification_email_subject_template: "Verified {{first_name}}",
      verification_email_body_template: [
        {
          type: "paragraph",
          children: [
            {
              text: "Hello {{first_name}} {{last_name}} {{email}} {{phone_number}}",
            },
          ],
        },
        { type: "paragraph", children: [{ text: "{{button('Continue')}}" }] },
      ],
    };
    booking = {
      contact_person: {
        first_name: "Alex",
        last_name: "Doe",
        email: "alex@example.com",
        phone_number: "123",
      },
    };
    send = vi.fn().mockResolvedValue(undefined);
    findFirst = vi.fn(async () => config);
    service = (createService as any)({
      strapi: {
        service: () => createConfigService({ strapi: {} as any }),
        documents: (uid) =>
          uid === "api::config.config"
            ? { findFirst }
            : { findOne: async () => booking },
        plugins: { email: { services: { email: { send } } } },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("sendVerificationEmail_ConfiguredTemplate_Expect_DeliveredContent", async () => {
    // Arrange
    const bookingId = "booking-1";
    // Act
    const result = await service.sendVerificationEmail(bookingId);
    // Assert
    expect(result).toEqual({ success: true });
    expect(send).toHaveBeenCalledOnce();
    const email = send.mock.calls[0][0];
    expect(email.to).toBe("alex@example.com");
    expect(email.subject).toBe("Verified Alex");
    expect(email.html).toContain("Hello Alex Doe alex@example.com 123");
    expect(email.html).toContain('href="https://example.com/?id=booking-1"');
    expect(email.text).toContain(
      "[Continue](https://example.com/?id=booking-1)"
    );
  });

  it("sendVerificationEmail_UntrustedValues_Expect_EscapedContentAndEncodedId", async () => {
    // Arrange
    booking.contact_person.first_name = '<img src=x onerror="alert(1)">';
    config.verification_email_body_template[0].children.push({
      text: "<script>literal</script>",
    });
    // Act
    await service.sendVerificationEmail('booking&"');
    // Assert
    const email = send.mock.calls[0][0];
    expect(email.html).not.toContain("<img");
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;literal&lt;/script&gt;");
    expect(email.html).toContain(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"
    );
    expect(email.html).toContain(
      'href="https://example.com/?id=booking%26%22"'
    );
    expect(email.text).not.toMatch(/<a\b|<div\b/);
  });

  it.each([
    [undefined, undefined],
    [null, null],
    ["", []],
    [" \t\n ", [{ type: "paragraph", children: [{ text: " \n " }] }]],
  ])(
    "sendVerificationEmail_EmptyTemplates_%j_%j_Expect_LocalizedSubjectHtmlAndTextWithoutMutation",
    async (subjectTemplate, bodyTemplate) => {
      // Arrange
      config.verification_email_subject_template = subjectTemplate;
      config.verification_email_body_template = bodyTemplate;
      const original = structuredClone(config);
      // Act
      await service.sendVerificationEmail("booking-1");
      // Assert
      const email = send.mock.calls[0][0];
      const expected = renderRichTextEmail({
        subjectTemplate: defaults.verification_email_subject_template,
        bodyTemplate: defaults.verification_email_body_template,
        parameters: booking.contact_person,
        bookingUrl: "https://example.com/?id=booking-1",
        buttonLabel: "Buchung vervollständigen/bearbeiten",
        css: "",
      });
      expect(email.subject).toBe(expected.subject);
      expect(email.text).toBe(expected.text);
      for (const output of [email.html, email.text]) {
        expect(output).toContain("Hallo Alex Doe,");
        expect(output).toContain("https://example.com/?id=booking-1");
        expect(output).toContain(
          defaults.verification_email_body_template.at(-1)!.children[0].text
        );
        expect(output).not.toContain("{{");
      }
      expect(config).toEqual(original);
      expect(findFirst).toHaveBeenCalledOnce();
    }
  );

  it.each(["subject", "body"])(
    "sendVerificationEmail_Missing%s_Expect_IndependentSelectionAndPreservedWhitespace",
    async (missing) => {
      // Arrange
      config.verification_email_subject_template = " Custom {{first_name}} ";
      config.verification_email_body_template = [
        { type: "paragraph", children: [{ text: " Custom {{first_name}} " }] },
      ];
      config[`verification_email_${missing}_template`] = "";

      // Act
      await service.sendVerificationEmail("booking-1");

      // Assert
      const email = send.mock.calls[0][0];
      expect(email.subject).toBe(
        missing === "subject"
          ? defaults.verification_email_subject_template
          : " Custom Alex "
      );
      for (const output of [email.html, email.text])
        expect(output).toContain(
          missing === "body" ? "Hallo Alex Doe," : " Custom Alex "
        );
    }
  );

  it.each([" /uploads/custom.png ", " \t "])(
    "sendVerificationEmail_ImageUrl%s_Expect_MeaningfulImagesPreservedWithoutNewRenderingSupport",
    async (url) => {
      // Arrange
      config.verification_email_subject_template = " Custom {{first_name}} ";
      config.verification_email_body_template = [
        {
          type: "image",
          image: { url },
          children: [{ type: "text", text: "" }],
        },
      ];
      const original = structuredClone(config);

      // Act
      await service.sendVerificationEmail("booking-1");

      // Assert
      const email = send.mock.calls[0][0];
      expect(email.subject).toBe(" Custom Alex ");
      for (const output of [email.html, email.text])
        expect(output.includes("Hallo Alex Doe,")).toBe(!url.trim());
      expect(email.text).not.toContain(
        "Du hast deine E-Mail erfolgreich verifiziert."
      );
      expect(config).toEqual(original);
      expect(findFirst).toHaveBeenCalledOnce();
    }
  );

  it("sendVerificationEmail_UnsafeBaseUrl_Expect_ActionableErrorWithoutDelivery", async () => {
    // Arrange
    vi.stubEnv("EXTERNAL_FRONTEND_URL", "javascript:alert(1)");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    // Act
    const result = service.sendVerificationEmail("booking-1");
    // Assert
    await expect(result).rejects.toThrow(
      "Set EXTERNAL_FRONTEND_URL to a valid public HTTP(S) URL in the backend environment, then restart"
    );
    expect(send).not.toHaveBeenCalled();
    expect(getFailureDiagnostic(log)).toEqual({
      stage: "configuration",
      category: "invalid-configuration",
      reference: expect.any(String),
    });
  });

  it.each([
    ["input", "", "invalid-input", "Booking ID is required"],
    ["lookup", "booking-1", "booking-not-found", "Booking not found"],
  ])(
    "sendVerificationEmail_FailureAt%s_Expect_ActionableErrorWithoutDelivery",
    async (stage, bookingId, category, message) => {
      // Arrange
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      booking = null;
      // Act
      const result = service.sendVerificationEmail(bookingId);
      // Assert
      await expect(result).rejects.toThrow(message);
      expect(send).not.toHaveBeenCalled();
      expect(getFailureDiagnostic(log)).toEqual({
        stage,
        category,
        reference: expect.any(String),
      });
    }
  );

  it.each([
    {
      mode: "production",
      debug: "true",
      code: "EAUTH",
      responseCode: 535,
      category: "smtp-authentication",
    },
    {
      mode: undefined,
      debug: "true",
      code: "EAUTH",
      responseCode: 535,
      category: "smtp-authentication",
    },
    {
      mode: "development",
      debug: undefined,
      code: "EAUTH",
      responseCode: 535,
      category: "smtp-authentication",
    },
    {
      mode: "development",
      debug: "true",
      code: "EAUTH",
      responseCode: 535,
      category: "smtp-authentication",
      diagnostics: { smtpCode: "EAUTH", smtpResponseCode: 535 },
    },
    {
      mode: "development",
      debug: "true",
      code: "constructor",
      responseCode: 999,
      category: "unknown-transport-error",
    },
  ])(
    "sendVerificationEmail_ProviderFailure[$mode/$debug/$code]_Expect_SafeRejectionAndDiagnostics",
    async ({ mode, debug, code, responseCode, category, diagnostics }) => {
      // Arrange
      vi.stubEnv("NODE_ENV", mode);
      vi.stubEnv("VERIFICATION_EMAIL_DEBUG", debug);
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const secret = "alex@example.com SMTP password hunter2";
      const providerError = Object.assign(new Error(secret), {
        code,
        responseCode,
        status: 418,
        expose: true,
        command: `AUTH PLAIN ${secret}`,
        response: `535 ${secret}`,
        rejected: [booking.contact_person.email],
        stack: secret,
        cause: new Error(secret),
      });
      send.mockRejectedValue(providerError);

      // Act
      const error = await service
        .sendVerificationEmail("booking-1")
        .catch((rejection) => rejection);

      // Assert
      expect(send).toHaveBeenCalledOnce();
      const diagnostic = getFailureDiagnostic(log);
      const { reference } = diagnostic;
      expect(reference).toMatch(
        /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
      );
      expect(diagnostic).toEqual({
        stage: "transport",
        category,
        reference,
        ...diagnostics,
      });
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBe(providerError);
      expect(error.message).toBe(
        `Verification email failed (reference: ${reference}).`
      );
      expect(Object.getOwnPropertyNames(error)).toEqual(["message"]);
    }
  );
});
