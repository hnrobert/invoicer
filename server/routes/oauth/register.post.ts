// POST /oauth/register — dynamic client registration (RFC 7591). Any MCP
// client registers itself with the redirect URIs it listens on and gets a
// public client_id; nothing here is secret.
import { randomBytes } from "node:crypto";
import { OAuthClient } from "#server/entities/oauthClient.entity";

export default defineEventHandler(async (event) => {
  setHeader(event, "Cache-Control", "no-store");
  const body = await readBody<Record<string, unknown>>(event).catch(() => null);
  const uris = Array.isArray(body?.redirect_uris)
    ? (body.redirect_uris as unknown[]).filter(
        (u): u is string => typeof u === "string",
      )
    : [];
  if (!uris.length || !uris.every(isValidRedirectUri)) {
    throw createError({
      statusCode: 400,
      statusMessage:
        "invalid_redirect_uri: redirect_uris must be https URLs, or http on localhost",
    });
  }
  // grant types, response types and auth method asked for are noted, not
  // checked: clients list what they can do ("refresh_token", …); the
  // answer below says what this server does
  const ip =
    getRequestIP(event, { xForwardedFor: process.env.TRUST_PROXY === "1" }) ??
    "";
  if (!registrationAllowed(ip)) {
    throw createError({
      statusCode: 429,
      statusMessage: "Too many registrations",
    });
  }
  const name =
    typeof body?.client_name === "string" && body.client_name.trim()
      ? body.client_name.trim().slice(0, 80)
      : "MCP client";
  const repo = AppDataSource.getRepository(OAuthClient);
  const saved = await repo.save(
    repo.create({
      clientId: randomBytes(16).toString("base64url"),
      name,
      redirectUris: JSON.stringify(uris.slice(0, 10)),
    }),
  );
  setResponseStatus(event, 201);
  return {
    client_id: saved.clientId,
    client_name: saved.name,
    redirect_uris: uris.slice(0, 10),
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    client_id_issued_at: Math.floor(saved.createdAt.getTime() / 1000),
  };
});
