import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { sqlGet, takeParkedIdentity } from "./auth";
import { findEmailOwner } from "./emails";
import {
  isValidUsername,
  USERNAME_MSG,
  USERNAME_TAKEN_MSG,
} from "#shared/username";

/**
 * Identity endpoints as a Better Auth plugin — mounted under /api/auth/*,
 * so the GitHub link + session go through better-auth's own
 * internalAdapter + setSessionCookie (identical cookies to password login).
 *
 *   GET  /identity/lookup?q=<name|email>   does this account exist?
 *   POST /identity/signup-social          sign up with own details AND link
 *                                         a parked GitHub identity
 *
 * Why lookup: the sign-in page is also the sign-up page (one input, username
 * or e-mail). It needs to know whether to ask for a password or to unfold the
 * registration form — without leaking anything beyond existence.
 *
 * Why signup-social: social sign-in keys ONLY on the provider account id and
 * never reads the e-mail GitHub reports. An unlinked identity is parked (see
 * parkIdentity in utils/auth.ts) instead of creating a user, because the
 * user still has to choose a username / e-mail / password like everybody else.
 */
export function identityPlugin(): BetterAuthPlugin {
  return {
    id: "identity",
    endpoints: {
      "identity/lookup": createAuthEndpoint(
        "/identity/lookup",
        { method: "GET", requireHeaders: true },
        async (ctx) => {
          const q = String(ctx.query?.q ?? "")
            .trim()
            .toLowerCase()
            .slice(0, 80);
          if (!q) return { exists: false as const };
          if (q.includes("@")) return { exists: !!(await findEmailOwner(q)) };
          const row = await sqlGet<{ id: string }>(
            'SELECT id FROM "user" WHERE lower(name) = $1 LIMIT 1',
            [q],
          );
          return { exists: !!row };
        },
      ),

      "identity/signup-social": createAuthEndpoint(
        "/identity/signup-social",
        { method: "POST" },
        async (ctx) => {
          const body = (ctx.body ?? {}) as {
            token?: unknown;
            name?: unknown;
            email?: unknown;
            password?: unknown;
          };
          const token = typeof body.token === "string" ? body.token : "";
          const name = typeof body.name === "string" ? body.name.trim() : "";
          const email =
            typeof body.email === "string"
              ? body.email.trim().toLowerCase()
              : "";
          const password =
            typeof body.password === "string" ? body.password : "";
          if (!isValidUsername(name)) {
            throw new APIError("BAD_REQUEST", { message: USERNAME_MSG });
          }
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new APIError("BAD_REQUEST", { message: "Invalid e-mail" });
          }
          if (password.length < 8 || password.length > 128) {
            throw new APIError("BAD_REQUEST", {
              message: "Password must be 8–128 characters",
            });
          }
          // Consume FIRST: the token is single-use, so a replayed request
          // cannot link the same GitHub identity to a second account.
          const parked = await takeParkedIdentity(token);
          if (!parked) {
            throw new APIError("BAD_REQUEST", {
              message:
                "GitHub verification expired — start again with “Sign in with GitHub”.",
            });
          }
          // A username / e-mail may already be taken (the lookup only
          // advises) — report which one.
          const [nameTaken, emailOwner] = await Promise.all([
            sqlGet<{ id: string }>(
              'SELECT id FROM "user" WHERE lower(name) = $1 LIMIT 1',
              [name.toLowerCase()],
            ),
            findEmailOwner(email),
          ]);
          if (nameTaken) {
            throw new APIError("CONFLICT", { message: USERNAME_TAKEN_MSG });
          }
          if (emailOwner) {
            throw new APIError("CONFLICT", {
              message:
                "This e-mail is already linked to an account. Sign in to that account, or use a different e-mail.",
            });
          }
          // This GitHub account got linked while the user sat on the form.
          const alreadyLinked = await sqlGet<{ id: string }>(
            'SELECT id FROM "account" WHERE "providerId" = $1 AND "accountId" = $2 LIMIT 1',
            [parked.providerId, parked.accountId],
          );
          if (alreadyLinked) {
            throw new APIError("CONFLICT", {
              message:
                "This GitHub account is now linked to another account. Sign in with GitHub instead.",
            });
          }
          // Mirrors better-auth's own signUpEmail step by step (same hooks,
          // same credential-account shape, same session cookie), then adds
          // the GitHub link on top.
          const hash = await ctx.context.password.hash(password);
          const createdUser = await ctx.context.internalAdapter.createUser({
            email,
            name,
            emailVerified: true,
          });
          if (!createdUser) {
            throw new APIError("INTERNAL_SERVER_ERROR", {
              message: "Sign-up failed",
            });
          }
          await ctx.context.internalAdapter.linkAccount({
            userId: createdUser.id,
            providerId: "credential",
            accountId: createdUser.id,
            password: hash,
          });
          await ctx.context.internalAdapter.createAccount({
            userId: createdUser.id,
            providerId: parked.providerId,
            accountId: parked.accountId,
          });
          const session = await ctx.context.internalAdapter.createSession(
            createdUser.id,
          );
          if (!session) {
            throw new APIError("INTERNAL_SERVER_ERROR", {
              message: "Sign-in failed after sign-up",
            });
          }
          const user = createdUser;
          await setSessionCookie(ctx, { session, user });
          return { ok: true };
        },
      ),
    },
  };
}
