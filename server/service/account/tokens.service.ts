import { IsNull } from "typeorm";
import { AppDataSource } from "#server/utils/database";
import { AccessToken } from "#server/entities/accessToken.entity";
import { generateToken } from "#server/utils/accessTokens";
import { logAudit } from "#server/utils/audit";
import type {
  AccessTokenCreateBody,
  AccessTokenCreatedResponse,
  AccessTokenPublic,
  OkResponse,
  TokensResponse,
} from "#shared/api";

/** A user may hold this many tokens that are not revoked. */
const MAX_ACTIVE = 20;

function toPublic(t: AccessToken): AccessTokenPublic {
  return {
    id: t.id,
    name: t.name,
    prefix: t.prefix,
    createdAt: t.createdAt.toISOString(),
    lastUsedAt: t.lastUsedAt ? t.lastUsedAt.toISOString() : null,
    expiresAt: t.expiresAt ? t.expiresAt.toISOString() : null,
  };
}

/** The caller's tokens that still work, newest first. */
export async function listAccessTokens(
  userId: string,
): Promise<TokensResponse> {
  const rows = await AppDataSource.getRepository(AccessToken).find({
    where: { userId, revokedAt: IsNull() },
    order: { id: "desc" },
  });
  return { ok: true, tokens: rows.map(toPublic) };
}

/**
 * Create a token. The secret is returned here and never again — only its
 * hash is stored.
 */
export async function createAccessToken(
  userId: string,
  body: AccessTokenCreateBody,
): Promise<AccessTokenCreatedResponse> {
  const name = (body?.name ?? "").trim().slice(0, 40);
  if (!name) {
    throw createError({ statusCode: 400, statusMessage: "Name is required" });
  }
  const repo = AppDataSource.getRepository(AccessToken);
  const active = await repo.count({ where: { userId, revokedAt: IsNull() } });
  if (active >= MAX_ACTIVE) {
    throw createError({ statusCode: 400, statusMessage: "Too many tokens" });
  }
  const days = Number(body?.expiresInDays);
  const expiresAt =
    Number.isFinite(days) && days > 0
      ? new Date(Date.now() + days * 86_400_000)
      : null;
  const { secret, hash, prefix } = generateToken();
  const saved = await repo.save(
    repo.create({ userId, name, tokenHash: hash, prefix, expiresAt }),
  );
  logAudit({
    actorId: userId,
    action: "account.token.create",
    target: prefix,
  });
  return { ok: true, token: toPublic(saved), secret };
}

/** Revoke one of the caller's tokens; it stops working at once. */
export async function revokeAccessToken(
  userId: string,
  id: number,
): Promise<OkResponse> {
  const repo = AppDataSource.getRepository(AccessToken);
  const t = await repo.findOneBy({ id, userId });
  if (!t) {
    throw createError({ statusCode: 404, statusMessage: "Token not found" });
  }
  if (!t.revokedAt) {
    t.revokedAt = new Date();
    await repo.save(t);
    logAudit({
      actorId: userId,
      action: "account.token.revoke",
      target: t.prefix,
    });
  }
  return { ok: true };
}
