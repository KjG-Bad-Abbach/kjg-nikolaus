import type { Core } from "@strapi/strapi";
import { afterEach, describe, expect, it, vi } from "vitest";
import createConfigController from "@/api/config/controllers/config";
import createConfigService from "@/api/config/services/config";

vi.mock("@strapi/strapi", () => ({
  factories: {
    createCoreController: (_uid: string, extension: unknown) => extension,
    createCoreService: (_uid: string, extension: unknown) => extension,
  },
}));

function createHarness(config: Record<string, unknown> | null) {
  const service = createConfigService({ strapi: {} as Core.Strapi });
  const strapi = { service: vi.fn(() => service) };
  const core = {
    find: vi.fn(async () => ({
      data: config ? { ...config } : null,
      meta: { preserved: true },
    })),
  };
  const controller = createConfigController({
    strapi: strapi as unknown as Core.Strapi,
  });
  Object.setPrototypeOf(controller, core);
  return { controller, core };
}

afterEach(() => vi.unstubAllEnvs());

describe("find", () => {
  it.each([
    ["https://booking.example.org", "https://api.example.org"],
    ["", ""],
  ])(
    "find_EnvironmentUrls_Expect_CurrentFieldsAndPreservedCoreData",
    async (baseUrl, apiBaseUrl) => {
      // Arrange
      const config = {
        api_token: "existing-browser-token",
        max_time_slots: 3,
        privacy_policy_link: "https://booking.example.org/privacy",
      };
      const savedConfig = structuredClone(config);
      const { controller, core } = createHarness(config);
      vi.stubEnv("EXTERNAL_FRONTEND_URL", baseUrl);
      vi.stubEnv("PUBLIC_EXTERNAL_API_BASE_URL", apiBaseUrl);
      const ctx = {};

      // Act
      const response = await controller.find(ctx);

      // Assert
      expect(core.find).toHaveBeenCalledExactlyOnceWith(ctx);
      expect(response).toEqual({
        data: {
          ...config,
          external_frontend_url: baseUrl || null,
          external_api_base_url: apiBaseUrl || null,
        },
        meta: { preserved: true },
      });
      expect(config).toEqual(savedConfig);
    }
  );

  it("find_ChangedEnvironment_Expect_NewUrlsInResponse", async () => {
    // Arrange
    const { controller } = createHarness({
      api_token: "existing-browser-token",
    });
    vi.stubEnv("EXTERNAL_FRONTEND_URL", "https://old.example.org");
    vi.stubEnv("PUBLIC_EXTERNAL_API_BASE_URL", "https://old-api.example.org");
    await controller.find({});

    // Act
    vi.stubEnv("EXTERNAL_FRONTEND_URL", "https://new.example.org");
    vi.stubEnv("PUBLIC_EXTERNAL_API_BASE_URL", "https://new-api.example.org");
    const response = await controller.find({});

    // Assert
    expect(response.data).toMatchObject({
      external_frontend_url: "https://new.example.org",
      external_api_base_url: "https://new-api.example.org",
    });
  });

  it("find_MissingConfig_Expect_CoreEmptyResponsePreserved", async () => {
    // Arrange
    const { controller } = createHarness(null);

    // Act
    const response = await controller.find({});

    // Assert
    expect(response).toEqual({ data: null, meta: { preserved: true } });
  });
});
