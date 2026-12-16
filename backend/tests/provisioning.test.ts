import type { Core } from "@strapi/strapi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import lifecycle from "../src/index";
import createConfigService from "@/api/config/services/config";
import { ParameterReplacer } from "@/utils/ParameterReplacer";
import { RichTextBlocksToHtmlRenderer } from "@/utils/RichTextBlocksToHtmlRenderer";
import { RichTextBlocksToMarkdownRenderer } from "@/utils/RichTextBlocksToMarkdownRenderer";
import defaultEmailTemplates from "@/locales/de.json";
import configSchema from "../src/api/config/content-types/config/schema.json";

vi.mock("@strapi/strapi", () => ({
  factories: {
    createCoreService: (_uid: string, extension: unknown) => extension,
  },
}));

const EXPECTED_PERMISSIONS = [
  "api::config.config.find",
  "api::booking.booking.sendVerificationEmail",
  "api::booking.booking.create",
  "api::booking.booking.update",
  "api::booking.booking.findOne",
  "api::time-slot.time-slot.find",
  "api::time-slot.time-slot.findOne",
];

const HISTORY_FIND = "api::booking-history.booking-history.find";

const EXPECTED_PORTAL_PERMISSIONS = [
  "api::config.config.find",
  "api::booking.booking.find",
  HISTORY_FIND,
  "api::time-slot.time-slot.find",
  "api::booking-confirmation.booking-confirmation.find",
  "api::booking-confirmation.booking-confirmation.create",
  "api::booking-confirmation.booking-confirmation.update",
  "api::booking-confirmation.booking-confirmation.previewEmail",
  "api::booking-confirmation.booking-confirmation.sendEmails",
  "api::team.team.find",
  "api::team.team.create",
  "api::team.team.update",
  "api::team.team.delete",
  "plugin::users-permissions.user.me",
  "plugin::users-permissions.role.find",
  "plugin::users-permissions.auth.getSessions",
  "plugin::users-permissions.auth.logout",
];

const ENV_URLS = {
  external_frontend_url: "https://booking.example.org/path/",
  external_api_base_url: "https://api.example.org",
};

const CUSTOM_CONFIRMATION_BODY = [
  {
    type: "paragraph",
    children: [{ type: "text", text: "Custom confirmation body" }],
  },
];

function createHarness() {
  let config: Record<string, unknown> | null = null;
  const roleRows = [
    { id: 2, type: "authenticated" },
    { id: 1, type: "public" },
  ];
  const permissionRows: { id: number; action: string; role: number }[] = [];
  const tokenRows: {
    id: number;
    name: string;
    kind: "content-api" | "admin" | null;
    type: string;
    permissions: string[];
    key?: string;
  }[] = [];
  const configs = {
    findFirst: vi.fn(async () => config),
    create: vi.fn(async ({ data }) => {
      config = {
        documentId: "config-document",
        ...data,
      };
      return config;
    }),
    update: vi.fn(async ({ data }) => {
      config = { ...config, ...data };
      return config;
    }),
  };
  const roles = {
    findOne: vi.fn(
      async ({ where }) =>
        roleRows.find((role) =>
          Object.entries(where).every(([field, value]) => role[field] === value)
        ) ?? null
    ),
    create: vi.fn(async ({ data }) => {
      const role = { id: roleRows.length + 1, ...data };
      roleRows.push(role);
      return role;
    }),
  };
  const permissions = {
    findOne: vi.fn(
      async ({ where }) =>
        permissionRows.find((permission) =>
          Object.entries(where).every(
            ([field, value]) => permission[field] === value
          )
        ) ?? null
    ),
    create: vi.fn(async ({ data }) => {
      const permission = {
        id: Math.max(0, ...permissionRows.map(({ id }) => id)) + 1,
        ...data,
      };
      permissionRows.push(permission);
      return permission;
    }),
    deleteMany: vi.fn(async ({ where }) => {
      const extra = permissionRows.filter(
        ({ role, action }) =>
          role === where.role && !where.action.$notIn.includes(action)
      );
      for (const row of extra)
        permissionRows.splice(permissionRows.indexOf(row), 1);
      return { count: extra.length };
    }),
  };
  const tokens = {
    getByName: vi.fn(
      async (
        name: string,
        options: { includeDecryptedKey: boolean } | undefined
      ) => {
        const row = tokenRows.find(
          (token) => token.name === name && token.kind !== "admin"
        );
        if (!row) return null;
        const { key, ...token } = row;
        return {
          ...token,
          ...(options?.includeDecryptedKey && { accessKey: key }),
        };
      }
    ),
    create: vi.fn(async (data) => {
      const row = {
        id: tokenRows.length + 1,
        kind: "content-api" as const,
        ...data,
        key: "browser-public-test-token",
      };
      tokenRows.push(row);
      const { key, ...token } = row;
      return { ...token, accessKey: key };
    }),
    update: vi.fn(async (id: number, data) => {
      const row = tokenRows.find((token) => token.id === id);
      Object.assign(row, data, { kind: "content-api" });
      return row;
    }),
    hash: vi.fn((key: string) => `hash:${key}`),
    getByAccessKey: vi.fn(
      async (hash: string) =>
        tokenRows.find(({ key }) => key && `hash:${key}` === hash) ?? null
    ),
  };
  const tokenIdentities = {
    findOne: vi.fn(
      async ({ where }) =>
        tokenRows.find(({ name }) => name === where.name) ?? null
    ),
  };
  const timeSlots = { count: vi.fn(async () => 0) };
  const warn = vi.fn();
  const configService = createConfigService({ strapi: {} as Core.Strapi });
  const strapi = {
    config: { get: (_key: string, fallback: unknown) => fallback },
    documents: Object.assign(
      (uid: string) =>
        uid === "api::config.config" ? configs : timeSlots,
      { use: vi.fn() }
    ),
    service: vi.fn(
      (uid: string) =>
        ({
          "admin::api-token-content-api": tokens,
          "api::config.config": configService,
        })[uid]
    ),
    db: {
      transaction: vi.fn(async (callback) => callback()),
      query: (uid: string) =>
        ({
          "plugin::users-permissions.role": roles,
          "plugin::users-permissions.permission": permissions,
          "admin::api-token": tokenIdentities,
        })[uid],
    },
    log: { warn },
  } as unknown as Core.Strapi;

  return {
    strapi,
    configs,
    roles,
    roleRows,
    permissions,
    permissionRows,
    tokens,
    tokenRows,
    timeSlots,
    warn,
  };
}

beforeEach(() => {
  vi.stubEnv("EXTERNAL_FRONTEND_URL", "");
  vi.stubEnv("PUBLIC_EXTERNAL_API_BASE_URL", "");
});

afterEach(() => vi.unstubAllEnvs());

describe("bootstrap", () => {
  it.each([undefined, null, "Asia/Tokyo", "", "Europe/Zurich"])(
    "bootstrap_ConfiguredZone%j_Expect_MissingOnlySchemaDefaultAndNoRestartWrite",
    async (timeZone) => {
      // Arrange
      const { strapi, configs } = createHarness();
      await lifecycle.bootstrap({ strapi });
      await configs.update({ data: { time_zone: timeZone } });
      const original = await configs.findFirst();
      configs.update.mockClear();
      // Act
      await lifecycle.bootstrap({ strapi });
      await lifecycle.bootstrap({ strapi });
      // Assert
      const missing = timeZone === undefined || timeZone === null;
      expect(await configs.findFirst()).toEqual({
        ...original,
        time_zone: missing
          ? configSchema.attributes.time_zone.default
          : timeZone,
      });
      expect(configs.update).toHaveBeenCalledTimes(missing ? 1 : 0);
      if (missing)
        expect(configs.update).toHaveBeenCalledWith({
          documentId: "config-document",
          data: { time_zone: configSchema.attributes.time_zone.default },
        });
    }
  );
  it.each([
    "Invalid encrypted value format",
    "Unsupported encryption version: ciphertext-secret-sentinel",
    "Database read failed",
  ])(
    "bootstrap_KeyRecoveryFailure%s_Expect_OnlyNativeCiphertextErrorsWarnAndContinue",
    async (message) => {
      // Arrange
      const { strapi, configs, tokens, warn } = createHarness();
      const failure = new Error(message);
      tokens.getByName
        .mockResolvedValueOnce({
          id: 7,
          name: "Booking frontend",
          kind: "content-api",
          type: "custom",
          permissions: [...EXPECTED_PERMISSIONS],
        })
        .mockRejectedValueOnce(failure);

      // Act
      const result = lifecycle.bootstrap({ strapi });

      // Assert
      if (message === "Database read failed")
        await expect(result).rejects.toBe(failure);
      else {
        await expect(result).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining("cannot be recovered")
        );
      }
      expect(configs.create).not.toHaveBeenCalled();
      expect(tokens.create).not.toHaveBeenCalled();
      expect(warn.mock.calls.flat()).not.toContain(failure);
      expect(warn.mock.calls.flat().join(" ")).not.toContain(message);
      expect(warn.mock.calls.flat().join(" ")).not.toContain(
        "ciphertext-secret-sentinel"
      );
    }
  );

  it.each([
    { type: "full-access", permissions: [] },
    { type: "read-only", permissions: [] },
    { type: "custom", permissions: ["api::booking.booking.delete"] },
    {
      type: "custom",
      permissions: [
        ...EXPECTED_PERMISSIONS.slice(0, -1),
        "api::booking.booking.delete",
      ],
    },
  ])(
    "bootstrap_ManagedToken%j_Expect_ExactGrantsAndNoRestartWrite",
    async (grantState) => {
      // Arrange
      const { strapi, configs, tokens, tokenRows } = createHarness();
      tokenRows.push({
        id: 7,
        name: "Booking frontend",
        kind: "content-api",
        key: "preserved-key",
        ...grantState,
      });
      await configs.create({ data: { api_token: "preserved-key" } });

      // Act
      await lifecycle.bootstrap({ strapi });
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect(tokens.update).toHaveBeenCalledExactlyOnceWith(7, {
        type: "custom",
        permissions: EXPECTED_PERMISSIONS,
      });
      expect(tokenRows[0]).toEqual({
        id: 7,
        name: "Booking frontend",
        kind: "content-api",
        key: "preserved-key",
        type: "custom",
        permissions: EXPECTED_PERMISSIONS,
      });
      expect(tokens.getByName).not.toHaveBeenCalledWith("Booking frontend", {
        includeDecryptedKey: true,
      });
      expect((await configs.findFirst()).api_token).toBe("preserved-key");
    }
  );

  it.each([null, undefined, "", " \t\n "])(
    "bootstrap_EmptyConfigKey%j_Expect_ExactGrantsAndOnlyRecoverableKeyAssigned",
    async (emptyKey) => {
      // Arrange
      const { strapi, configs, tokens, tokenRows, warn } = createHarness();
      tokenRows.push({
        id: 7,
        name: "Booking frontend",
        kind: "content-api",
        type: "full-access",
        permissions: [],
      });
      await configs.create({ data: { api_token: emptyKey } });
      configs.update.mockClear();

      // Act
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect((await configs.findFirst()).api_token).toBe(emptyKey);
      expect(tokens.update).toHaveBeenCalledExactlyOnceWith(7, {
        type: "custom",
        permissions: EXPECTED_PERMISSIONS,
      });
      expect(tokenRows[0]).toMatchObject({
        type: "custom",
        permissions: EXPECTED_PERMISSIONS,
      });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("cannot be recovered")
      );
      expect(tokens.create).not.toHaveBeenCalled();
      tokenRows[0].key = "recovered-key";
      configs.update.mockClear();
      tokens.update.mockClear();

      // Act
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect(configs.update).toHaveBeenCalledExactlyOnceWith({
        documentId: "config-document",
        data: { api_token: "recovered-key" },
      });
      expect(tokens.update).not.toHaveBeenCalled();
      expect(warn.mock.calls.flat().join(" ")).not.toContain("recovered-key");
    }
  );

  it.each(["other-key", " other-key ", "\u00ad"])(
    "bootstrap_MissingManagedTokenAndNonemptyConfig%s_Expect_NewTokenWithoutOverwritingConfigOrOtherToken",
    async (configKey) => {
      // Arrange
      const { strapi, configs, tokens, tokenRows, warn } = createHarness();
      const other = {
        id: 5,
        name: "Unmanaged token",
        kind: "content-api" as const,
        type: "full-access",
        permissions: [],
        key: configKey,
      };
      tokenRows.push(other);
      await configs.create({ data: { api_token: configKey } });

      // Act
      await lifecycle.bootstrap({ strapi });
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect((await configs.findFirst()).api_token).toBe(configKey);
      expect(tokenRows[0]).toEqual(other);
      expect(tokens.create).toHaveBeenCalledOnce();
      expect(tokens.update).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("does not match")
      );
      expect(warn.mock.calls.flat().join(" ")).not.toContain("other-key");
    }
  );

  it.each([false, true])(
    "bootstrap_AdminKindNameCollisionConfigPresent%s_Expect_WarningAndNoTokenMutation",
    async (configPresent) => {
      // Arrange
      const { strapi, configs, tokens, tokenRows, permissionRows, warn } =
        createHarness();
      const unrelatedPublicGrant = {
        id: 1,
        action: "api::time-slot.time-slot.find",
        role: 1,
      };
      permissionRows.push(unrelatedPublicGrant);
      const collision = {
        id: 5,
        name: "Booking frontend",
        kind: "admin" as const,
        type: "full-access",
        permissions: [],
        key: "other-kind-secret",
      };
      tokenRows.push(collision);
      if (configPresent)
        await configs.create({ data: { api_token: "existing-config-key" } });
      configs.create.mockClear();

      // Act
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect(tokens.create).not.toHaveBeenCalled();
      expect(tokens.update).not.toHaveBeenCalled();
      expect(tokenRows).toEqual([collision]);
      expect(configs.create).not.toHaveBeenCalled();
      expect((await configs.findFirst())?.api_token).toBe(
        configPresent ? "existing-config-key" : undefined
      );
      expect(permissionRows.filter(({ role }) => role === 3)).toHaveLength(
        EXPECTED_PORTAL_PERMISSIONS.length
      );
      expect(permissionRows.filter(({ role }) => role === 1)).toEqual([
        unrelatedPublicGrant,
        { id: expect.any(Number), action: "api::config.config.find", role: 1 },
      ]);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("admin API token")
      );
      expect(warn.mock.calls.flat().join(" ")).not.toContain(
        "other-kind-secret"
      );
    }
  );

  it.each([false, true])(
    "bootstrap_ExistingAdminRole%s_Expect_RequiredGrantsRestoredWithoutReplacingRole",
    async (existingRole) => {
      // Arrange
      const { strapi, roles, roleRows, permissionRows, permissions, tokens } =
        createHarness();
      const adminRole = {
        id: 3,
        type: "admin",
        name: "Existing portal operators",
        description: "Preserved description",
      };
      if (existingRole) roleRows.push(adminRole);
      const unrelated = {
        id: 1,
        action: "api::booking.booking.delete",
        role: existingRole ? 3 : 2,
      };
      permissionRows.push(unrelated);

      // Act
      await lifecycle.bootstrap({ strapi });
      const firstGrants = structuredClone(permissionRows);
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect(roleRows.filter(({ type }) => type === "admin")).toEqual([
        existingRole ? adminRole : { id: 3, name: "Admin", type: "admin" },
      ]);
      expect(roles.create).toHaveBeenCalledTimes(existingRole ? 0 : 1);
      expect(permissionRows).toEqual(firstGrants);
      expect(
        permissionRows
          .filter(({ role }) => role === 3)
          .map(({ action }) => action)
          .sort()
      ).toEqual([...EXPECTED_PORTAL_PERMISSIONS].sort());
      expect(permissionRows).not.toContainEqual(
        expect.objectContaining({ action: HISTORY_FIND, role: 1 })
      );
      const missingAction = "api::booking-confirmation.booking-confirmation.update";
      const missingIndex = permissionRows.findIndex(
        ({ action, role }) => action === missingAction && role === 3
      );
      permissionRows.splice(missingIndex, 1);
      permissions.create.mockClear();

      // Act
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect(permissions.create).toHaveBeenCalledExactlyOnceWith({
        data: { action: missingAction, role: 3 },
      });
      if (existingRole) expect(permissionRows).not.toContainEqual(unrelated);
      else expect(permissionRows).toContainEqual(unrelated);
      expect(tokens.create).toHaveBeenCalledOnce();
    }
  );

  it.each([{ external_frontend_url: "", external_api_base_url: "" }, ENV_URLS])(
    "bootstrap_EmptyDatabaseUrls%j_Expect_MinimalTokenWithoutStoredUrls",
    async (urls) => {
      // Arrange
      const { strapi, configs, permissions, tokens, warn } = createHarness();
      vi.stubEnv("EXTERNAL_FRONTEND_URL", urls.external_frontend_url);
      vi.stubEnv("PUBLIC_EXTERNAL_API_BASE_URL", urls.external_api_base_url);

      // Act
      await lifecycle.bootstrap({ strapi });
      const config = await configs.findFirst();
      const confirmationBody = ParameterReplacer(
        config.confirmation_email_body_template,
        {
          first_name: "Alex",
          last_name: "Example",
          assigned_time_slot: "Assigned slot",
        }
      );
      const renderedBodies = [
        new RichTextBlocksToHtmlRenderer(confirmationBody).render(),
        new RichTextBlocksToMarkdownRenderer(confirmationBody, {
          escape: "lacy",
        }).render(),
      ];

      // Assert
      expect(strapi.service).toHaveBeenCalledWith(
        "admin::api-token-content-api"
      );
      expect(tokens.create).toHaveBeenCalledExactlyOnceWith({
        name: "Booking frontend",
        description: "Browser-public token for the booking frontend",
        type: "custom",
        lifespan: null,
        permissions: EXPECTED_PERMISSIONS,
      });
      expect(configs.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          api_token: "browser-public-test-token",
          max_time_slots: 3,
          time_zone: "Europe/Berlin",
          show_search_for_time_slots: false,
          ...defaultEmailTemplates,
        }),
      });
      expect(config.route_planning_deadline).toBeUndefined();
      expect(config.final_deadline).toBeUndefined();
      expect(config.introduction_text).toHaveLength(5);
      const introductionText = config.introduction_text[1].children[0].text;
      expect(introductionText).toBe(
        defaultEmailTemplates.introduction_text[1].children[0].text
      );
      for (const marker of ["???.", "20??", "??:??", "KjG ???."])
        expect(introductionText).toContain(marker);
      for (const renderedBody of renderedBodies) {
        expect(renderedBody).toContain("Alex Example");
        expect(renderedBody).toContain("Assigned slot");
        expect(renderedBody).not.toContain("{{");
      }
      for (const field of ["external_frontend_url", "external_api_base_url"]) {
        expect(configs.create.mock.calls[0][0].data).not.toHaveProperty(field);
        expect(config).not.toHaveProperty(field);
      }
      expect(permissions.create).toHaveBeenCalledWith({
        data: { action: "api::config.config.find", role: 1 },
      });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("Content Manager > Config")
      );
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("booking and editing are closed")
      );
      if (!urls.external_frontend_url) {
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining(
            "EXTERNAL_FRONTEND_URL and PUBLIC_EXTERNAL_API_BASE_URL in the backend environment"
          )
        );
      } else {
        expect(warn).not.toHaveBeenCalledWith(
          expect.stringContaining("in the backend environment")
        );
      }
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("Content Manager > Time Slot")
      );
      expect(warn.mock.calls.flat().join(" ")).not.toContain(
        "browser-public-test-token"
      );
    }
  );

  it("bootstrap_UnrelatedGrantsAndRestart_Expect_OnlyRequiredGrantsAdded", async () => {
    // Arrange
    const { strapi, configs, tokens, permissions, permissionRows } =
      createHarness();
    const existingGrants = [
      { id: 1, action: "api::time-slot.time-slot.find", role: 1 },
      { id: 2, action: "api::config.config.find", role: 2 },
    ];
    permissionRows.push(...existingGrants);

    // Act
    await lifecycle.bootstrap({ strapi });
    await lifecycle.bootstrap({ strapi });

    // Assert
    expect(tokens.create).toHaveBeenCalledOnce();
    expect(configs.create).toHaveBeenCalledOnce();
    expect(configs.update).not.toHaveBeenCalled();
    expect(permissions.create).toHaveBeenCalledWith({
      data: { action: "api::config.config.find", role: 1 },
    });
    expect(permissionRows.filter(({ role }) => role !== 3)).toEqual([
      ...existingGrants,
      { id: 3, action: "api::config.config.find", role: 1 },
    ]);
  });

  it("bootstrap_ConfiguredDatabase_Expect_PreservedConfigAndNoWarnings", async () => {
    // Arrange
    const { strapi, configs, tokens, tokenRows, timeSlots, warn } =
      createHarness();
    const existing = {
      documentId: "existing-config",
      max_time_slots: 1,
      time_zone: "Asia/Tokyo",
      api_token: "existing-browser-token",
      route_planning_deadline: "2099-12-01T00:00:00.000Z",
      final_deadline: "2099-12-05T00:00:00.000Z",
      verification_email_subject_template: "Custom subject",
      verification_email_body_template: CUSTOM_CONFIRMATION_BODY,
      introduction_text: CUSTOM_CONFIRMATION_BODY,
      confirmation_email_subject_template: "Custom confirmation subject",
      confirmation_email_body_template: CUSTOM_CONFIRMATION_BODY,
    };
    const savedConfig = structuredClone(existing);
    configs.findFirst.mockResolvedValue(existing);
    tokenRows.push({
      id: 1,
      name: "Booking frontend",
      kind: "content-api",
      type: "custom",
      permissions: [...EXPECTED_PERMISSIONS],
      key: existing.api_token,
    });
    timeSlots.count.mockResolvedValue(1);
    vi.stubEnv("EXTERNAL_FRONTEND_URL", "https://do-not-overwrite.example.org");
    vi.stubEnv(
      "PUBLIC_EXTERNAL_API_BASE_URL",
      "https://do-not-overwrite-api.example.org"
    );

    // Act
    await lifecycle.bootstrap({ strapi });

    // Assert
    expect(configs.create).not.toHaveBeenCalled();
    expect(configs.update).not.toHaveBeenCalled();
    expect(tokens.create).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(await configs.findFirst()).toEqual(savedConfig);
    expect((await configs.findFirst()).max_time_slots).toBe(1);
  });

  it.each(
    Object.entries(defaultEmailTemplates).flatMap(([field, value]) =>
      (typeof value === "string"
        ? [undefined, null, "", " \t\n "]
        : [
            undefined,
            null,
            [],
            [{ type: "paragraph", children: [{ text: " \t\n " }] }],
            [
              {
                type: "image",
                image: { url: " \t " },
                children: [{ text: "" }],
              },
            ],
            [{ type: "unknown", payload: "not supported" }],
            [null],
            [false],
            [{ type: "image", image: {} }],
          ]
      ).map((empty) => ({ [field]: empty }))
    )
  )(
    "bootstrap_MissingTextDefaults%j_Expect_OnlyMissingDefaultsFilledWithoutRestartWrite",
    async (missingTemplates) => {
      // Arrange
      const { strapi, configs, tokens } = createHarness();
      await lifecycle.bootstrap({ strapi });
      await configs.update({
        data: {
          max_time_slots: 1,
          confirmation_email_subject_template: "Custom confirmation subject",
          confirmation_email_body_template: CUSTOM_CONFIRMATION_BODY,
          ...missingTemplates,
        },
      });
      const savedConfig = await configs.findFirst();
      configs.update.mockClear();
      const expectedDefaults = Object.fromEntries(
        Object.keys(missingTemplates).map((field) => [
          field,
          defaultEmailTemplates[field],
        ])
      );

      // Act
      await lifecycle.bootstrap({ strapi });
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect(configs.update).toHaveBeenCalledExactlyOnceWith({
        documentId: "config-document",
        data: expectedDefaults,
      });
      expect(await configs.findFirst()).toEqual({
        ...savedConfig,
        ...expectedDefaults,
      });
      expect(tokens.create).toHaveBeenCalledOnce();
    }
  );

  it.each([
    [
      {
        type: "paragraph",
        children: [{ type: "text", text: " \n Custom text \t " }],
      },
    ],
    [
      {
        type: "image",
        image: { url: " /uploads/custom.png " },
        children: [{ type: "text", text: "" }],
      },
    ],
    [
      {
        type: "list",
        format: "unordered",
        children: [
          {
            type: "list-item",
            children: [{ type: "text", text: " Custom item " }],
          },
        ],
      },
    ],
    [{ type: "quote", children: [{ type: "text", text: " Custom quote " }] }],
    [{ type: "code", children: [{ type: "text", text: " Custom code " }] }],
  ])(
    "bootstrap_MeaningfulRichText%j_Expect_AllCustomContentPreservedExactly",
    async (block) => {
      // Arrange
      const { strapi, configs } = createHarness();
      await lifecycle.bootstrap({ strapi });
      const custom = Object.fromEntries(
        Object.entries(defaultEmailTemplates).map(([field, value]) => [
          field,
          typeof value === "string" ? " \t Custom subject \n " : [block],
        ])
      );
      await configs.update({ data: custom });
      const saved = structuredClone(await configs.findFirst());
      configs.update.mockClear();

      // Act
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect(await configs.findFirst()).toEqual(saved);
      expect(configs.update).not.toHaveBeenCalled();
    }
  );

  it.each([
    {},
    { max_time_slots: 1 },
    { privacy_policy_link: "https://booking.example.org/privacy" },
  ])(
    "bootstrap_EnvironmentUrls_Expect_NoPersistedUrlCopies",
    async (savedFields) => {
      // Arrange
      const { strapi, configs } = createHarness();
      await lifecycle.bootstrap({ strapi });
      await configs.update({ data: savedFields });
      const savedConfig = structuredClone(await configs.findFirst());
      configs.update.mockClear();
      vi.stubEnv(
        "EXTERNAL_FRONTEND_URL",
        ` ${ENV_URLS.external_frontend_url} `
      );
      vi.stubEnv(
        "PUBLIC_EXTERNAL_API_BASE_URL",
        ENV_URLS.external_api_base_url
      );

      // Act
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect(configs.update).not.toHaveBeenCalled();
      expect(await configs.findFirst()).toEqual(savedConfig);
      expect(strapi.service("api::config.config").getPublicUrls()).toEqual(
        ENV_URLS
      );
    }
  );

  it.each([
    "not-a-url",
    "ftp://booking.example.org",
    "https://user:password@booking.example.org",
  ])(
    "bootstrap_InvalidBaseUrl%s_Expect_UnsetUrlAndRecoveryWarning",
    async (value) => {
      // Arrange
      const { strapi, configs, warn } = createHarness();
      vi.stubEnv("EXTERNAL_FRONTEND_URL", value);

      // Act
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect(
        strapi.service("api::config.config").getPublicUrls()
          .external_frontend_url
      ).toBeNull();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(
          "EXTERNAL_FRONTEND_URL and PUBLIC_EXTERNAL_API_BASE_URL in the backend environment"
        )
      );
      expect(warn.mock.calls.flat().join(" ")).not.toContain(value);
    }
  );

  it.each([
    [null, "2099-12-05T00:00:00.000Z"],
    ["2099-12-01T00:00:00.000Z", null],
  ])(
    "bootstrap_PartialDeadlines_Expect_ClosedBookingWarning",
    async (routeDeadline, finalDeadline) => {
      // Arrange
      const { strapi, configs, warn } = createHarness();
      configs.findFirst.mockResolvedValue({
        documentId: "existing-config",
        route_planning_deadline: routeDeadline,
        final_deadline: finalDeadline,
      });

      // Act
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("booking and editing are closed")
      );
    }
  );

  it("bootstrap_TokenCreationFailure_Expect_NoConfigOrPublicGrant", async () => {
    // Arrange
    const { strapi, configs, permissions, tokens } = createHarness();
    tokens.create.mockRejectedValue(new Error("Token creation failed"));

    // Act
    const result = lifecycle.bootstrap({ strapi });

    // Assert
    await expect(result).rejects.toThrow("Token creation failed");
    expect(configs.create).not.toHaveBeenCalled();
    expect(permissions.create).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "bootstrap_ExistingTokenWithoutConfigRecoverable%s_Expect_ExactGrantsAndRecoveryOrWarningWithoutRotation",
    async (recoverable) => {
      // Arrange
      const { strapi, configs, tokens, tokenRows, permissionRows, warn } =
        createHarness();
      const unrelatedPublicGrant = {
        id: 1,
        action: "api::time-slot.time-slot.find",
        role: 1,
      };
      permissionRows.push(unrelatedPublicGrant);
      tokenRows.push({
        id: 42,
        name: "Booking frontend",
        kind: "content-api",
        type: "full-access",
        permissions: [],
        ...(recoverable && { key: "original-secret-key" }),
      });

      // Act
      await lifecycle.bootstrap({ strapi });

      // Assert
      expect(tokens.create).not.toHaveBeenCalled();
      expect(tokens.update).toHaveBeenCalledExactlyOnceWith(42, {
        type: "custom",
        permissions: EXPECTED_PERMISSIONS,
      });
      expect(tokenRows[0]).toMatchObject({
        type: "custom",
        permissions: EXPECTED_PERMISSIONS,
      });
      if (recoverable) {
        expect((await configs.findFirst()).api_token).toBe(
          "original-secret-key"
        );
        expect(configs.create).toHaveBeenCalledOnce();
      } else {
        expect(configs.create).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining("Config was not created")
        );
      }
      expect(permissionRows.filter(({ role }) => role === 3)).toHaveLength(
        EXPECTED_PORTAL_PERMISSIONS.length
      );
      expect(permissionRows.filter(({ role }) => role === 1)).toEqual([
        unrelatedPublicGrant,
        { id: expect.any(Number), action: "api::config.config.find", role: 1 },
      ]);
      expect(warn.mock.calls.flat().join(" ")).not.toContain(
        "original-secret-key"
      );
    }
  );
});
