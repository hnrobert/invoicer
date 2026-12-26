/**
 * Personal access tokens: creation and verification of the
 * `Authorization: Bearer inv_…` credential (see AccessToken entity). Only
 * `node:crypto` and the raw Better Auth DB helpers are used, so this loads
 * outside Nitro as well.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { H3Event } from "h3";
import { sqlGet, sqlRun, type SessionUser } from "./auth";

/** `inv_` + 32 random bytes, base64url. */
const SECRET_RE = /^inv_[A-Za-z0-9_-]{43}$/;
/** How often `last_used_at` is refreshed for a token in use. */
const LAST_USED_EVERY_MS = 5 * 60_000;

export function hashToken(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/** A new secret, its hash to store, and the prefix to show. */
export function generateToken(): {
  secret: string;
  hash: string;
  prefix: string;
} {
  const secret = `inv_${randomBytes(32).toString("base64url")}`;
  return { secret, hash: hashToken(secret), prefix: secret.slice(0, 11) };
}

/** The Bearer credential of a request, if it carries one. */
export function bearerFromHeader(event: H3Event): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(getHeader(event, "authorization") ?? "");
  return m ? m[1]! : null;
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

async function userById(userId: string): Promise<SessionUser | null> {
  const u = await sqlGet<Record<string, unknown>>(
    'SELECT "id", "name", "email", "emailVerified", "image", "createdAt", "updatedAt", "displayName", "phone", "chineseId" FROM "user" WHERE "id" = $1',
    [userId],
  );
  return (u as unknown as SessionUser) ?? null;
}

/**
 * The user a Bearer secret belongs to, or null when it is malformed, unknown,
 * revoked or expired. A token in use has its `last_used_at` refreshed now and
 * then, so the settings page can show when each token was last seen.
 */
export async function userForAccessToken(
  secret: string,
): Promise<SessionUser | null> {
  if (!SECRET_RE.test(secret)) return null;
  const hash = hashToken(secret);
  const row = await sqlGet<{
    token_hash: string;
    user_id: string;
    expires_at: Date | null;
    revoked_at: Date | null;
    last_used_at: Date | null;
  }>(
    "SELECT token_hash, user_id, expires_at, revoked_at, last_used_at FROM access_tokens WHERE token_hash = $1",
    [hash],
  );
  if (!row || !sameHash(row.token_hash, hash)) return null;
  if (row.revoked_at) return null;
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now())
    return null;
  if (
    !row.last_used_at ||
    Date.now() - new Date(row.last_used_at).getTime() > LAST_USED_EVERY_MS
  ) {
    void sqlRun(
      "UPDATE access_tokens SET last_used_at = now() WHERE token_hash = $1",
      [hash],
    );
  }
  return userById(row.user_id);
}

/** Revoke the token whose secret is given, if it exists; no error otherwise. */
export async function revokeAccessTokenBySecret(secret: string): Promise<void> {
  if (!SECRET_RE.test(secret)) return;
  await sqlRun(
    "UPDATE access_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL",
    [hashToken(secret)],
  );
}
