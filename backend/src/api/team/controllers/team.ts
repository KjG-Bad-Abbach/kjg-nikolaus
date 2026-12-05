/**
 * team controller
 */

import { factories, type Core } from "@strapi/strapi";
import { authorizeAdmin } from "../../../utils/authorizeAdmin";
import { TeamError, teamInput, type TeamOperation } from "../services/team";

function teamFailure(
  ctx,
  strapi: Core.Strapi,
  error: unknown,
  operation: string,
): unknown {
  if (error instanceof TeamError) return ctx[error.response](error.message);
  if (error instanceof Error && error.name === "ValidationError") {
    return ctx.badRequest(
      "Invalid team fields or query. Check the input and retry.",
    );
  }
  const classification =
    error instanceof TypeError
      ? "TypeError"
      : error instanceof Error
        ? "Error"
        : "unknown";
  strapi.log.error(
    `Admin team operation failed: ${operation}/${classification}`,
  );
  return ctx.internalServerError("Team operation failed. Reload and retry.");
}

async function mutateTeam(
  ctx,
  controller,
  strapi: Core.Strapi,
  operation: TeamOperation,
): Promise<unknown> {
  if (!authorizeAdmin(ctx, "teams")) return;
  try {
    const data =
      operation === "delete"
        ? null
        : teamInput(ctx.request.body?.data, operation === "create");
    await controller.validateQuery(ctx);
    const query = await controller.sanitizeQuery(ctx);
    if (data) await controller.validateInput(data, ctx);
    const saved = await strapi.service("api::team.team").mutate({
      operation,
      documentId: operation === "create" ? null : ctx.params.id,
      data: data ? await controller.sanitizeInput(data, ctx) : null,
      query,
      actor: { id: ctx.state.user.id },
      now: new Date(),
    });
    if (operation === "delete") {
      ctx.status = 204;
      return;
    }
    ctx.status = operation === "create" ? 201 : 200;
    return controller.transformResponse(
      await controller.sanitizeOutput(saved, ctx),
    );
  } catch (error) {
    return teamFailure(ctx, strapi, error, operation);
  }
}

export default factories.createCoreController(
  "api::team.team",
  ({ strapi }) => ({
    async find(ctx): Promise<unknown> {
      if (!authorizeAdmin(ctx, "teams")) return;
      try {
        return await super.find(ctx);
      } catch (error) {
        return teamFailure(ctx, strapi, error, "find");
      }
    },

    async create(ctx): Promise<unknown> {
      return mutateTeam(ctx, this, strapi, "create");
    },

    async update(ctx): Promise<unknown> {
      return mutateTeam(ctx, this, strapi, "update");
    },

    async delete(ctx): Promise<unknown> {
      return mutateTeam(ctx, this, strapi, "delete");
    },
  }),
);
