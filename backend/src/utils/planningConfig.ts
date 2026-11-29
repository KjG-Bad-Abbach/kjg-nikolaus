import type { Core, Data } from "@strapi/strapi";

const configUid = "api::config.config";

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
  // The singleton config row serializes assignment reads/writes across processes,
  // including creation when there is no confirmation row to lock yet.
  // Team mutations share this lock before their own reads/writes.
  await trx(strapi.db.metadata.get(configUid).tableName)
    .select("id")
    .orderBy("id")
    .forUpdate()
    .first();
  return strapi.documents(configUid).findFirst();
}
