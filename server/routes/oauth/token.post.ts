// POST /oauth/token — swap the code for an access token (RFC 6749 §4.1.3,
// with PKCE). The token is a personal access token of the user who approved:
// it shows up under Settings → 访问令牌 and can be revoked there.
import { OAuthClient } from "#server/entities/oauthClient.entity";
import { createAccessToken } from "#server/service/account/tokens.service";

export default defineEventHandler(async (event) => {
  setHeader(event, "Cache-Control", "no-store");
  setHeader(event, "Pragma", "no-cache");
  const form =
    (await readBody<Record<string, unknown>>(event).catch(() => null)) ?? {};
  const s = (k: string) =>
    typeof form[k] === "string" ? (form[k] as string) : "";
  const fail = (status: number, error: string, error_description: string) => {
    setResponseStatus(event, status);
    return { error, error_description };
  };
  if (s("grant_type") !== "authorization_code") {
    return fail(
      400,
      "unsupported_grant_type",
      "Only authorization_code is supported",
    );
  }
  const client = s("client_id")
    ? await AppDataSource.getRepository(OAuthClient).findOneBy({
        clientId: s("client_id"),
      })
    : null;
  if (!client) return fail(401, "invalid_client", "Unknown client");
  // the code is spent whichever way this goes
  const rec = takeCode(s("code"));
  if (!rec)
    return fail(400, "invalid_grant", "The code is invalid or has expired");
  if (
    rec.clientId !== client.clientId ||
    rec.redirectUri !== s("redirect_uri")
  ) {
    return fail(
      400,
      "invalid_grant",
      "The code was issued to another client or redirect URI",
    );
  }
  if (!pkceMatches(rec.codeChallenge, s("code_verifier"))) {
    return fail(400, "invalid_grant", "PKCE verification failed");
  }
  const made = await createAccessToken(rec.userId, {
    name: client.name || "MCP client",
    expiresInDays: TOKEN_DAYS,
  });
  return {
    access_token: made.secret,
    token_type: "Bearer",
    expires_in: TOKEN_DAYS * 86_400,
    scope: rec.scope,
  };
});
