// API layer: parse the request, delegate to server/service.
import { getSessionUser } from "#server/utils/campaign";
import { createAccessToken } from "#server/service/account/tokens.service";
import type { AccessTokenCreateBody } from "#shared/api";

/** POST /api/account/tokens — create a token; the secret is in the response. */
export default defineEventHandler(async (event) => {
  const user = await getSessionUser(event);
  const body = await readBody<AccessTokenCreateBody>(event);
  return createAccessToken(user.id, body ?? {});
});
