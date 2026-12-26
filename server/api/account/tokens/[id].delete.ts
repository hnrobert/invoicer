// API layer: parse the request, delegate to server/service.
import { getSessionUser } from "#server/utils/campaign";
import { revokeAccessToken } from "#server/service/account/tokens.service";

/** DELETE /api/account/tokens/:id — revoke a token. */
export default defineEventHandler(async (event) => {
  const user = await getSessionUser(event);
  const id = Number(getRouterParam(event, "id"));
  return revokeAccessToken(user.id, id);
});
