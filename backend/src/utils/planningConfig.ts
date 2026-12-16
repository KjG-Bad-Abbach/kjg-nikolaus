import type { Core, Data } from "@strapi/strapi";

const configUid = "api::config.config";
// Reserved PostgreSQL two-integer key: KJG namespace, HIST writer.
const bookingHistoryLockKey = [0x4b4a4700, 0x48495354];

export function isPlanningOpen(
  config: Data.ContentType<typeof configUid> | null,
  now: Date,
): boolean {
  return Boolean(
    config?.route_planning_deadline &&
    now.getTime() > new Date(config.route_planning_deadline).getTime(),
  );
}

export async function lockPlanningConfig(
  strapi: Core.Strapi,
  trx: Core.Strapi["db"]["connection"],
): Promise<Data.ContentType<typeof configUid> | null> {
  // All booking writers take the advisory lock first, including when Config is missing.
  // Keep the row lock as well so existing Config edits cannot race planning checks.
  if (strapi.db.dialect?.client === "postgres") {
    await trx.raw("select pg_advisory_xact_lock(?, ?)", bookingHistoryLockKey);
  }
  await trx(strapi.db.metadata.get(configUid).tableName)
    .select("id")
    .orderBy("id")
    .forUpdate()
    .first();
  return strapi.documents(configUid).findFirst();
}
