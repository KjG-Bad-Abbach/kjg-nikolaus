/**
 * team service
 */

import { factories, type Data } from "@strapi/strapi";
import { isCalendarDate } from "@kjg/booking-completion/appointment";
import {
  isPlanningOpen,
  lockPlanningConfig,
} from "../../../utils/planningConfig";

const uid = "api::team.team";
const bookingUid = "api::booking.booking";
export type TeamOperation = "create" | "update" | "delete";

export class TeamError extends Error {
  constructor(
    readonly response: "badRequest" | "forbidden" | "notFound" | "conflict",
    message: string,
  ) {
    super(message);
  }
}

export function teamInput(
  data: unknown,
  creating: boolean,
): { name: string; date?: string } {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new TeamError(
      "badRequest",
      "Provide team fields in the data object.",
    );
  }
  const fields = creating ? ["name", "date"] : ["name"];
  if (Object.keys(data).some((field) => !fields.includes(field))) {
    throw new TeamError(
      "badRequest",
      "Only the team name may change; its date is fixed.",
    );
  }
  const input = data as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) {
    throw new TeamError("badRequest", "Provide a nonblank team name.");
  }
  if (!creating) return { name };
  const date = input.date;
  if (!isCalendarDate(date)) {
    throw new TeamError(
      "badRequest",
      "Provide a real calendar date as YYYY-MM-DD.",
    );
  }
  return { name, date };
}

type TeamMutation = {
  query: Record<string, unknown>;
  actor: { id: number };
  now: Date;
} & (
  | {
      operation: "create";
      documentId: null;
      data: { name: string; date: string };
    }
  | { operation: "update"; documentId: string; data: { name: string } }
  | { operation: "delete"; documentId: string; data: null }
);

export default factories.createCoreService(uid, ({ strapi }) => ({
  async mutate({
    operation,
    documentId,
    data,
    query,
    actor,
    now,
  }: TeamMutation): Promise<Data.ContentType<typeof uid> | null> {
    return strapi.db.transaction(async ({ trx }) => {
      if (!isPlanningOpen(await lockPlanningConfig(strapi, trx), now)) {
        throw new TeamError(
          "forbidden",
          "Teams may change only after a valid route planning deadline.",
        );
      }
      const teams = strapi.documents(uid);
      if (operation === "create") return teams.create({ ...query, data });
      const current = await teams.findOne({ documentId });
      if (!current) {
        throw new TeamError("notFound", "Team not found. Reload the teams.");
      }
      const bookings = strapi.documents(bookingUid);
      const filters = { confirmation: { assigned_team: { documentId } } };
      if (operation === "delete") {
        const membership = await bookings.count({ filters });
        if (membership > 0) {
          throw new TeamError(
            "conflict",
            "Only empty teams can be deleted. Remove their assignments first.",
          );
        }
        await teams.delete({ ...query, documentId });
        return null;
      }
      const saved = await teams.update({ ...query, documentId, data });
      if (current.name.trim() !== data.name) {
        const assigned = await bookings.findMany({
          fields: ["documentId"],
          filters,
        });
        const change = {
          actor,
          before: { assigned_team_name: current.name },
          after: { assigned_team_name: data.name },
        };
        const bookingService = strapi.service(bookingUid);
        for (const booking of assigned) {
          await bookingService.addHistoryEntry(booking.documentId, change);
        }
      }
      return saved;
    });
  },
}));
