import type { Core, Data } from "@strapi/strapi";
import configSchema from "./api/config/content-types/config/schema.json";
import { selectConfigTextDefaults } from "./utils/ConfigTextDefaults";

const TOKEN_NAME = "Booking frontend";
const DEFAULT_TIME_ZONE = configSchema.attributes.time_zone
  .default as Data.ContentType<"api::config.config">["time_zone"];
const CONFIG_FIND_ACTION = "api::config.config.find";
const TOKEN_PERMISSIONS = [
  CONFIG_FIND_ACTION,
  "api::booking.booking.sendVerificationEmail",
  "api::booking.booking.create",
  "api::booking.booking.update",
  "api::booking.booking.findOne",
  "api::time-slot.time-slot.find",
  "api::time-slot.time-slot.findOne",
];

const PORTAL_PERMISSIONS = [
  CONFIG_FIND_ACTION,
  "api::booking.booking.find",
  "api::booking-history.booking-history.find",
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

async function grantRolePermissions(
  strapi: Core.Strapi,
  roleId: number,
  actions: string[]
): Promise<void> {
  const permissions = strapi.db.query("plugin::users-permissions.permission");
  for (const action of actions) {
    const permission = await permissions.findOne({
      where: { action, role: roleId },
    });
    if (!permission) {
      await permissions.create({ data: { action, role: roleId } });
    }
  }
}

async function grantPublicConfigAccess(strapi: Core.Strapi): Promise<void> {
  const role = await strapi.db.query("plugin::users-permissions.role").findOne({
    where: { type: "public" },
  });
  if (!role) {
    throw new Error(
      "Initial setup: Public role is missing. Restore the Public role from a database backup, then restart."
    );
  }

  await grantRolePermissions(strapi, role.id, [CONFIG_FIND_ACTION]);
}

async function provisionPortalRole(strapi: Core.Strapi): Promise<void> {
  const roles = strapi.db.query("plugin::users-permissions.role");
  const role =
    (await roles.findOne({ where: { type: "admin" } })) ??
    (await roles.create({ data: { name: "Admin", type: "admin" } }));
  await strapi.db.query("plugin::users-permissions.permission").deleteMany({
    where: { role: role.id, action: { $notIn: PORTAL_PERMISSIONS } },
  });
  await grantRolePermissions(strapi, role.id, PORTAL_PERMISSIONS);
}

export async function provision(strapi: Core.Strapi): Promise<void> {
  const configs = strapi.documents("api::config.config");
  const config = await strapi.db.transaction(async () => {
    let current = await configs.findFirst();
    const tokens = strapi.service("admin::api-token-content-api");
    let token = await tokens.getByName(TOKEN_NAME);
    let tokenKey: string | undefined;
    if (!token) {
      const collision = await strapi.db.query("admin::api-token").findOne({
        where: { name: TOKEN_NAME },
        select: ["id", "kind"],
      });
      if (collision) {
        strapi.log.warn(
          `Initial setup: '${TOKEN_NAME}' belongs to an admin API token. Rename that token explicitly in Settings > API Tokens, then restart. No existing token or Config key was changed.`
        );
      } else {
        token = await tokens.create({
          name: TOKEN_NAME,
          description: "Browser-public token for the booking frontend",
          type: "custom",
          lifespan: null,
          permissions: TOKEN_PERMISSIONS,
        });
        tokenKey = token.accessKey;
      }
    } else if (
      token.type !== "custom" ||
      token.permissions.length !== TOKEN_PERMISSIONS.length ||
      TOKEN_PERMISSIONS.some((action) => !token.permissions.includes(action))
    ) {
      await tokens.update(token.id, {
        type: "custom",
        permissions: TOKEN_PERMISSIONS,
      });
    }

    const emptyConfigKey = !current?.api_token?.trim();
    if (token && emptyConfigKey && tokenKey === undefined) {
      try {
        const recovered = await tokens.getByName(TOKEN_NAME, {
          includeDecryptedKey: true,
        });
        tokenKey = recovered.accessKey;
      } catch (error) {
        // Native malformed-ciphertext errors mean recovery is unavailable, not a DB failure.
        if (
          !(error instanceof Error) ||
          (!error.message.startsWith("Unsupported encryption version:") &&
            error.message !== "Invalid encrypted value format")
        ) {
          throw error;
        }
      }
      if (!tokenKey) {
        strapi.log.warn(
          `Initial setup: the original key for API token '${TOKEN_NAME}' cannot be recovered. Recover it from secure storage into Config.api_token, or explicitly regenerate that token in Settings > API Tokens, then restart. No key was rotated and Config.api_token was not changed.`
        );
      }
    } else if (token && !emptyConfigKey) {
      const configuredToken = await tokens.getByAccessKey(
        tokens.hash(current.api_token)
      );
      if (configuredToken?.id !== token.id) {
        strapi.log.warn(
          `Initial setup: Config.api_token does not match API token '${TOKEN_NAME}'. Config.api_token and other tokens were preserved; only the named token's type and grants are managed. Verify the intended token in Settings > API Tokens and update Config explicitly if needed.`
        );
      }
    }

    if (!current && tokenKey) {
      current = await configs.create({
        data: {
          ...selectConfigTextDefaults({}),
          api_token: tokenKey,
          time_zone: DEFAULT_TIME_ZONE,
          max_time_slots: configSchema.attributes.max_time_slots.default,
          show_search_for_time_slots:
            configSchema.attributes.show_search_for_time_slots.default,
        },
      });
    } else if (current) {
      const missingValues = {
        ...(current.time_zone == null && {
          time_zone: DEFAULT_TIME_ZONE,
        }),
        ...(emptyConfigKey && tokenKey && { api_token: tokenKey }),
        ...Object.fromEntries(
          Object.entries(selectConfigTextDefaults(current)).filter(
            ([field, value]) => current[field] !== value
          )
        ),
      };
      if (Object.keys(missingValues).length) {
        current = await configs.update({
          documentId: current.documentId,
          data: missingValues,
        });
      }
    } else {
      strapi.log.warn(
        `Initial setup: Config was not created because no recoverable '${TOKEN_NAME}' content API token key is available. Resolve the token warning above, then restart. Startup continues with portal role and Public Config grant synchronization.`
      );
    }

    await grantPublicConfigAccess(strapi);
    await provisionPortalRole(strapi);
    return current;
  });

  if (config && (!config.route_planning_deadline || !config.final_deadline)) {
    strapi.log.warn(
      "Initial setup: booking and editing are closed. Next: set route_planning_deadline and final_deadline in Content Manager > Config."
    );
  }
  const publicUrls = strapi.service("api::config.config").getPublicUrls();
  const missingUrls = [
    ["EXTERNAL_FRONTEND_URL", publicUrls.external_frontend_url],
    ["PUBLIC_EXTERNAL_API_BASE_URL", publicUrls.external_api_base_url],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missingUrls.length) {
    strapi.log.warn(
      `Initial setup: set ${missingUrls.join(" and ")} in the backend environment and restart. Use browser-reachable absolute HTTP(S) URLs without credentials; EXTERNAL_FRONTEND_URL is used in booking emails. URLs are not editable in Config.`
    );
  }
  if (!(await strapi.documents("api::time-slot.time-slot").count({}))) {
    strapi.log.warn(
      "Initial setup: no time slots exist. Next: create this season's time slots in Content Manager > Time Slot. Configure SMTP and verify a booking email before opening bookings; see README.md."
    );
  }
}
