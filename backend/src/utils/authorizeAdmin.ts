export function authorizeAdmin(
  ctx,
  resource: "confirmations" | "teams",
): boolean {
  if (
    ctx.state.auth?.strategy?.name !== "users-permissions" ||
    !ctx.state.user?.id
  ) {
    ctx.unauthorized(`Sign in as an admin to manage ${resource}.`);
    return false;
  }
  if (ctx.state.user.role?.type !== "admin") {
    ctx.forbidden(`Only admins may manage ${resource}.`);
    return false;
  }
  return true;
}
