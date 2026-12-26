// API layer: parse the request, delegate to server/service.
import { getSessionUser } from "#server/utils/campaign";
import { listAccessTokens } from "#server/service/account/tokens.service";

/** GET /api/account/tokens — the caller's tokens (secret excluded). */
export default defineEventHandler(async (event) => {
  const user = await getSessionUser(event);
  return listAccessTokens(user.id);
});
