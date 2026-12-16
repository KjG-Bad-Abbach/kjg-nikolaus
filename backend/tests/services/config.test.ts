import type { Core } from "@strapi/strapi";
import { buildBookingUrl } from "@kjg/booking-completion/booking-link";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import createConfigService from "@/api/config/services/config";

vi.mock("@strapi/strapi", () => ({
  factories: {
    createCoreService: (_uid: string, extension: unknown) => extension,
  },
}));

beforeEach(() => {
  vi.stubEnv("EXTERNAL_FRONTEND_URL", "");
  vi.stubEnv("PUBLIC_EXTERNAL_API_BASE_URL", "");
});

afterEach(() => vi.unstubAllEnvs());

describe("getPublicUrls", () => {
  it("getPublicUrls_ChangedEnvironment_Expect_CurrentNormalizedUrls", () => {
    // Arrange
    const service = createConfigService({ strapi: {} as Core.Strapi });
    vi.stubEnv("EXTERNAL_FRONTEND_URL", "https://old.example.org");
    vi.stubEnv("PUBLIC_EXTERNAL_API_BASE_URL", "https://old-api.example.org");
    expect(service.getPublicUrls()).toEqual({
      external_frontend_url: "https://old.example.org",
      external_api_base_url: "https://old-api.example.org",
    });

    // Act
    vi.stubEnv(
      "EXTERNAL_FRONTEND_URL",
      " https://booking.example.org/visits/ "
    );
    vi.stubEnv("PUBLIC_EXTERNAL_API_BASE_URL", " https://api.example.org ");
    const urls = service.getPublicUrls();

    // Assert
    expect(urls).toEqual({
      external_frontend_url: "https://booking.example.org/visits/",
      external_api_base_url: "https://api.example.org",
    });
  });

  it.each([
    ...[
      "",
      "not-a-url",
      "ftp://example.org",
      "https://user:password@example.org",
    ].map((value) => ({
      baseUrl: value,
      apiBaseUrl: value,
      expected: { external_frontend_url: null, external_api_base_url: null },
    })),
    {
      baseUrl: "https://booking.example.org",
      apiBaseUrl: "",
      expected: {
        external_frontend_url: "https://booking.example.org",
        external_api_base_url: null,
      },
    },
    {
      baseUrl: "not-a-url",
      apiBaseUrl: "https://api.example.org",
      expected: {
        external_frontend_url: null,
        external_api_base_url: "https://api.example.org",
      },
    },
  ])(
    "getPublicUrls_Environment%j_Expect_IndependentValidatedFields",
    ({ baseUrl, apiBaseUrl, expected }) => {
      // Arrange
      const service = createConfigService({ strapi: {} as Core.Strapi });
      vi.stubEnv("EXTERNAL_FRONTEND_URL", baseUrl);
      vi.stubEnv("PUBLIC_EXTERNAL_API_BASE_URL", apiBaseUrl);

      // Act
      const urls = service.getPublicUrls();

      // Assert
      expect(urls).toEqual(expected);
    }
  );
});

describe("buildBookingUrl", () => {
  it.each([undefined, "not-a-url"])(
    "buildBookingUrl_UnusableBase_%s_Expect_Null",
    (baseUrl) => {
      // Arrange
      const bookingId = "booking-document";

      // Act
      const result = buildBookingUrl(baseUrl, bookingId);

      // Assert
      expect(result).toBeNull();
    }
  );
});

describe("getBookingUrl", () => {
  it.each([
    [
      "https://example.com///",
      'a&"/?',
      "https://example.com/?id=a%26%22%2F%3F",
    ],
    [
      " http://example.com/ ",
      "id",
      "http://example.com/?id=id",
    ],
    [
      "https://example.com/visits/",
      "a #=%ä",
      "https://example.com/visits/?id=a%20%23%3D%25%C3%A4",
    ],
  ])(
    "getBookingUrl_Base_%s_Expect_NormalizedUrlAndEncodedId",
    (baseUrl, bookingId, expected) => {
      // Arrange
      const service = createConfigService({ strapi: {} as Core.Strapi });
      vi.stubEnv("EXTERNAL_FRONTEND_URL", baseUrl);

      // Act
      const result = service.getBookingUrl(bookingId);

      // Assert
      expect(result).toBe(expected);
      expect(new URL(result).searchParams.get("id")).toBe(bookingId);
    }
  );

  it("getBookingUrl_BaseWithQueryAndFragment_Expect_ExistingStringAppendBehavior", () => {
    // Arrange
    const service = createConfigService({ strapi: {} as Core.Strapi });
    vi.stubEnv(
      "EXTERNAL_FRONTEND_URL",
      " https://EXAMPLE.com/visits/?locale=de#guide// "
    );

    // Act
    const result = service.getBookingUrl("a%2Fb");

    // Assert
    expect(result).toBe("https://EXAMPLE.com/visits/?locale=de#guide/?id=a%252Fb");
  });

  it.each([
    undefined,
    "",
    "   ",
    "javascript:alert(1)",
    "mailto:mail@example.com",
    "/relative",
    "https://",
    "not-a-url",
    "ftp://example.org",
    "https://user:password@example.org",
  ])("getBookingUrl_UnusableBaseUrl_%s_Expect_ActionableError", (baseUrl) => {
    // Arrange
    const service = createConfigService({ strapi: {} as Core.Strapi });
    vi.stubEnv("EXTERNAL_FRONTEND_URL", baseUrl);
    vi.stubEnv("PUBLIC_EXTERNAL_API_BASE_URL", "https://api.example.org");

    // Act
    const getUrl = () => service.getBookingUrl("booking-document");

    // Assert
    expect(getUrl).toThrow(
      "Set EXTERNAL_FRONTEND_URL to a valid public HTTP(S) URL in the backend environment, then restart before sending booking emails."
    );
  });
});
