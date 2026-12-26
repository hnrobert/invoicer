/**
 * The OAuth pieces behind the MCP browser sign-in (MCP Authorization spec:
 * OAuth 2.1 authorization code + PKCE, dynamic client registration). What an
 * AI client does: register itself, open the browser on /oauth/authorize, the
 * user signs in on the site and approves, the client gets a code and swaps it
 * at /oauth/token for a personal access token — the same token Settings →
 * 访问令牌 lists, so it can be revoked there at any time.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { H3Event } from "h3";
import type { OAuthClient } from "#server/entities/oauthClient.entity";

/** The one scope: use the MCP endpoint as the user. */
export const SCOPES = ["mcp"] as const;

/** How long a user has to approve, and how long the code then lives. */
export const CODE_TTL_MS = 10 * 60_000;
/** Access tokens issued through the browser flow expire after this many days. */
export const TOKEN_DAYS = 30;

/**
 * The site's public origin: what metadata, issuer and redirects are built
 * on. The environment first, as in auth.ts — `runtimeConfig.siteUrl` is
 * fixed at build time unless NUXT_SITE_URL is set at runtime, while the
 * deployment sets SITE_URL / BETTER_AUTH_URL.
 */
export function publicBaseUrl(): string {
  const cfg = useRuntimeConfig();
  return (
    process.env.BETTER_AUTH_URL ||
    process.env.SITE_URL ||
    cfg.siteUrl ||
    `http://localhost:${process.env.PORT || 10752}`
  ).replace(/\/$/, "");
}

export const resourceUrl = (base: string): string => `${base}/mcp`;

/** RFC 9728: what a client learns about /mcp before it has a token. */
export function protectedResourceMetadata(base: string) {
  return {
    resource: resourceUrl(base),
    authorization_servers: [base],
    scopes_supported: [...SCOPES],
    bearer_methods_supported: ["header"],
  };
}

/** RFC 8414: the endpoints a client needs for the sign-in. */
export function authorizationServerMetadata(base: string) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    scopes_supported: [...SCOPES],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
  };
}

/**
 * A redirect URI the client may be sent back to: any https address, or plain
 * http on this machine only (localhost / 127.0.0.1 / ::1) — where a desktop
 * MCP client listens for the callback. Never a fragment.
 */
export function isValidRedirectUri(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  if (u.protocol !== "http:") return false;
  return (
    u.hostname === "localhost" ||
    u.hostname === "127.0.0.1" ||
    u.hostname === "[::1]"
  );
}

const b64url = (buf: Buffer): string => buf.toString("base64url");

/** S256 only: base64url(sha256(verifier)) must equal the challenge. */
export function pkceMatches(
  challenge: string,
  verifier: string | undefined,
): boolean {
  if (!verifier || verifier.length < 43 || verifier.length > 128) return false;
  const got = b64url(createHash("sha256").update(verifier).digest());
  const a = Buffer.from(got);
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function parseRedirectUris(json: string): string[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// ---------- authorization codes ----------
// In memory: they live ten minutes and one server process serves them.
interface CodeRecord {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  userId: string;
  expiresAt: number;
}
const codes = new Map<string, CodeRecord>();
const codeKey = (code: string) =>
  createHash("sha256").update(code).digest("hex");

export function issueCode(rec: Omit<CodeRecord, "expiresAt">): string {
  // out with the expired ones while we are here
  const now = Date.now();
  for (const [k, r] of codes) if (r.expiresAt < now) codes.delete(k);
  const code = b64url(randomBytes(32));
  codes.set(codeKey(code), { ...rec, expiresAt: now + CODE_TTL_MS });
  return code;
}

/** Take a code out — it can be used once, whatever happens next. */
export function takeCode(code: string): CodeRecord | null {
  const rec = codes.get(codeKey(code)) ?? null;
  codes.delete(codeKey(code));
  return rec && rec.expiresAt > Date.now() ? rec : null;
}

// ---------- registration throttle ----------
const REG_WINDOW_MS = 60 * 60_000;
const REG_MAX = 20;
const registrations = new Map<string, number[]>();

/** False once an address registered too many clients this hour. */
export function registrationAllowed(ip: string): boolean {
  const since = Date.now() - REG_WINDOW_MS;
  const kept = (registrations.get(ip) ?? []).filter((t) => t > since);
  if (kept.length >= REG_MAX) return false;
  registrations.set(ip, [...kept, Date.now()]);
  return true;
}

/** `Origin` (or `Referer`) of a browser form post must be the site itself. */
export function isSameOriginPost(event: H3Event, base: string): boolean {
  const source = getHeader(event, "origin") || getHeader(event, "referer");
  if (!source) return false;
  try {
    return new URL(source).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

// ---------- the authorization request ----------
/** An error from checking an authorization request; `error` is the OAuth code. */
export class AuthorizeError extends Error {
  constructor(
    public error: string,
    public description: string,
  ) {
    super(description);
  }
}

export interface AuthorizeRequest {
  responseType: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  state: string;
  resource: string;
}

export function parseAuthorize(p: Record<string, unknown>): AuthorizeRequest {
  const s = (k: string) => {
    const v = p[k];
    return typeof v === "string" ? v : "";
  };
  return {
    responseType: s("response_type"),
    clientId: s("client_id"),
    redirectUri: s("redirect_uri"),
    codeChallenge: s("code_challenge"),
    codeChallengeMethod: s("code_challenge_method"),
    scope: s("scope"),
    state: s("state"),
    resource: s("resource"),
  };
}

/**
 * Check the request against the registered client. A client that is unknown,
 * or a redirect URI it never registered, must not be redirected to — the
 * request could be forged — so those two errors say so.
 */
export function validateAuthorize(
  req: AuthorizeRequest,
  client: OAuthClient | null,
  base: string,
): void {
  if (!client) throw new AuthorizeError("invalid_request", "Unknown client");
  if (
    !req.redirectUri ||
    !parseRedirectUris(client.redirectUris).includes(req.redirectUri)
  )
    throw new AuthorizeError(
      "invalid_request",
      "Redirect URI not registered for this client",
    );
  if (req.responseType !== "code")
    throw new AuthorizeError(
      "unsupported_response_type",
      "Only response_type=code is supported",
    );
  if (
    req.codeChallengeMethod !== "S256" ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(req.codeChallenge)
  )
    throw new AuthorizeError(
      "invalid_request",
      "A PKCE code_challenge with method S256 is required",
    );
  if (req.resource && req.resource !== resourceUrl(base))
    throw new AuthorizeError(
      "invalid_target",
      "This server only issues tokens for its own /mcp",
    );
}

/** `redirect_uri?error=…&state=…` for a request that failed after the client checked out. */
export function failureRedirect(
  req: AuthorizeRequest,
  error: string,
  description: string,
): string {
  const u = new URL(req.redirectUri);
  u.searchParams.set("error", error);
  if (description) u.searchParams.set("error_description", description);
  if (req.state) u.searchParams.set("state", req.state);
  return u.toString();
}
